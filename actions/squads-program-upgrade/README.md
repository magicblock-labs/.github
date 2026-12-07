# Squads Program Upgrade

Opens a Squads v4 proposal that upgrades a Solana program from a verifiable build.

1. **Preflight** (read-only): the proposer is a multisig member with Initiate, and the program's upgrade authority is the Squads vault.
2. **Build** with `solana-verify` in the pinned `solana-verifiable-build` image, and check the cluster can deploy the binary: its SBPF version and, where the upgrade can't resize ProgramData, its size.
3. **Upload** the buffer and check its on-chain hash equals the build.
4. **Simulate** the exact bundle the vault will execute: buffer handover, `Upgrade`, and the otter-verify PDA write. This includes the rent the vault pays on first verification.
5. Only then **propose**: hand the buffer to the vault, then `vaultTransactionCreate` and `proposalCreate` in one transaction.

Members approve and execute in Squads, or on devnet with the [approval page](#approving-in-the-browser) or the bundled [command-line tools](#approving-and-managing-the-multisig-devnet). Upgrade and verification land atomically. If anything fails before the handover, the buffer is closed and its rent returned.

## Usage

Configure one GitHub environment per cluster, with the same names in each:

| Kind | Name | Value |
|---|---|---|
| secret | `RPC_URL` | RPC endpoint for the cluster |
| secret | `SQUADS_PROPOSER_KEYPAIR` | JSON keypair of an Initiate-only multisig member |
| variable | `SQUADS_MULTISIG_PDA` | Multisig whose vault is the upgrade authority |

For mainnet, restrict the environment to the default branch and add required reviewers. Keep the proposer keypair out of repository-level secrets.

```yaml
name: Propose Program Upgrade

on:
  workflow_dispatch:
    inputs:
      cluster:
        type: choice
        options: [devnet, mainnet]
      dry_run:
        type: boolean
        default: false

concurrency: program-upgrade-${{ inputs.cluster }}

permissions:
  contents: read

jobs:
  propose:
    runs-on: ubuntu-latest
    environment: ${{ inputs.cluster }}-program-upgrade
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: magicblock-labs/.github/actions/squads-program-upgrade@<sha>
        with:
          rpc-url: ${{ secrets.RPC_URL }}
          proposer-keypair: ${{ secrets.SQUADS_PROPOSER_KEYPAIR }}
          multisig: ${{ vars.SQUADS_MULTISIG_PDA }}
          program-id: <PROGRAM_ID>
          library-name: <crate_lib_name>
          dry-run: ${{ inputs.dry_run }}
```

See [`action.yml`](action.yml) for every input and output. Start each new setup with `dry-run: true`: it builds, uploads and simulates, then closes the buffer.

A program whose cluster-specific build is a Cargo feature (for example a `declare_id!` behind `devnet`) passes it with `cargo-args: --features devnet`; the same arguments go into the verify PDA.

`cargo build-sbf` builds SBPF v0 unless told otherwise. Clusters with SIMD-0500 active (devnet, since December 2026) only deploy SBPF v3, so set `arch: v3` together with a `solana-version` whose build image ships the v3 target: v4.4.2 does, v3.1.5 does not. Mainnet deploys v3 as well, so one build serves both clusters. `arch` is its own input because `cargo-args` reach `cargo build`, which has no `--arch`.

## Approving and managing the multisig (devnet)

On mainnet, members approve in the [Squads app](https://app.squads.so). Devnet has no app, so this folder ships a web page and two command-line tools, all signing **with the member's own key**:

| Tool | Does |
|---|---|
| [approval page](https://magicblock-labs.github.io/.github/) (`web/`) | lists open proposals, decodes them, then approves, rejects or executes with a browser wallet |
| `approve.mjs` | the same from a terminal, with a keypair file |
| `configure.mjs` | proposes adding or removing members, or changing the threshold or timelock |

All three refuse any cluster but devnet and share one decoder (`review.mjs`), so they accept and refuse the same proposals. The scripts refuse to run in CI (so voting keys never sit in a workflow) and sign nothing until you type the action word.

### Approving in the browser

Open **https://magicblock-labs.github.io/.github/** and connect a wallet extension (Phantom, Solflare, Backpack, …) that holds your member key and is set to devnet (Phantom: *Testnet Mode* in Developer Settings). It needs a little devnet SOL for fees.

For an upgrade, the page fetches the executable hash that the workflow recorded for that exact buffer and compares it with the buffer: Approve stays disabled until they match. Runs from action versions before the page don't leave that record, so for those, paste the hash from the job summary. When your approval reaches the threshold and there is no timelock, **Approve + execute** does both in one transaction. Every transaction is simulated, signature included, before it is sent.

The page uses `https://rpc.magicblock.app/devnet` and the MagicBlock upgrade multisig by default. Other devnet RPCs and multisigs can be added under *Settings* and are remembered by your browser only. Open proposals with no activity in 30 days are hidden; `approve.mjs list` still shows them. To work on the page: `npm ci && npm run dev:web`.

### Setup (once per member)

```sh
git clone https://github.com/magicblock-labs/.github magicblock-github
cd magicblock-github/actions/squads-program-upgrade
git checkout <sha>          # the same commit the workflow pins
npm ci --ignore-scripts
```

Each member needs a funded devnet keypair: a little SOL pays fees, and about 0.01 SOL more pays a config proposal's rent.

### Approving an upgrade

1. Run the workflow without `dry_run`. Its job summary shows the proposal number and the **executable hash** of the build, which the run also records as an annotation for the approval page.
2. Each member lists open proposals. For an upgrade, `list` shows the buffer's hash, the commit it was built from, and the exact command to review and vote:

   ```sh
   node approve.mjs --multisig <MULTISIG> --keypair ~/keys/me.json list
   ```

   **Compare that hash with the executable hash in the CI job summary for the same commit.** That comparison is the check: the printed hash belongs to the buffer itself, so on its own it proves nothing. If they match, run the printed command:

   ```sh
   node approve.mjs --multisig <MULTISIG> --keypair ~/keys/me.json <#> --hash <executable hash>
   ```

   The proposal is decoded before you're asked anything:
   - the upgraded program, its buffer, and where the buffer's lamports are refunded;
   - the buffer's hash, compared with `--hash`;
   - the verify-PDA record (repository, commit, build arguments);
   - other loader instructions, such as SetAuthority or Extend.

   Anything else is flagged **NOT DECODED, review manually**. If the buffer hash doesn't match, approval is blocked, but you can still reject. Approving an upgrade with no hash at all needs an explicit `--no-hash-check`.
3. Once the threshold is reached, any member with Execute runs the same command and types `execute`. That can be the last approver, in the same session.

You can also check the build hash independently: `solana-verify get-buffer-hash <buffer> -u devnet`.

### Adding a member or changing the rules

Any member with Initiate proposes the change. Members then approve and execute it like any other proposal:

```sh
# add an approver who can also execute, and raise the threshold
node configure.mjs --multisig <MULTISIG> --keypair ~/keys/me.json \
  --add <PUBKEY>:vote+execute --threshold 2

# remove a member, or set a timelock (seconds)
node configure.mjs --multisig <MULTISIG> --keypair ~/keys/me.json --remove <PUBKEY>
node configure.mjs --multisig <MULTISIG> --keypair ~/keys/me.json --timelock 3600

# then, per member
node approve.mjs --multisig <MULTISIG> --keypair ~/keys/me.json <#>
```

Flags can be combined and repeated in one proposal. `--add` takes permissions as `initiate`, `vote` and `execute` joined with `+`, and defaults to all three. Before signing, the script prints the resulting member list and refuses a change that would leave fewer voters than the threshold, or nobody able to initiate or execute.

Executing a config change makes every still-open proposal **stale**: it can no longer be voted on. Re-run the workflow for any upgrade that was pending.

### Roles

| Role | Permissions | Key lives |
|---|---|---|
| CI proposer | Initiate only | GitHub environment secret |
| Approver | Vote (+ Execute) | the member's machine, never GitHub |

Never give the CI key Vote or Execute. With them, anyone who can run the workflow could upgrade the program alone.

## Notes

- **Vault funding.** The vault pays about 0.003 SOL of rent the first time the otter-verify PDA is written. If it can't, the simulation fails and the error names the vault.
- **Program size.** Where SIMD-0433 is active (devnet), `Upgrade` resizes ProgramData to the new binary, so any size fits and every upgrade drops the previous headroom. Elsewhere, a binary larger than the current allocation needs an extend first. The error states how many bytes.
- **SBPF version.** Where SIMD-0500 is active (devnet), the build step rejects an SBPF v0–v2 binary before uploading it, instead of letting the simulation fail with `InvalidAccountData`. The job summary shows the version of every build.
- **Verify PDA.** The PDA records the repository, commit, library name, base image and build arguments (`arch`, `cargo-args`) used for the build, so OtterSec can rebuild the same binary. After members execute the upgrade, run [`verify-program-remote`](../verify-program-remote) to get the program marked verified. Remote verification is mainnet-only; on other clusters the PDA is written but not checked by OtterSec. Set `write-verify-pda: false` to skip it.
