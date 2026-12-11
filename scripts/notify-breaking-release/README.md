# Notify Breaking Release on Telegram

Reusable GitHub Actions workflow for submitting breaking releases to Slack human review before announcing them on Telegram.

## Trigger contract

A Slack review draft is submitted **only** when all of the following hold:

1. The GitHub Release is published (`draft: false`) and stable (`prerelease: false`).
2. The release notes contain an explicit `## Breaking Changes` (or `### Breaking Changes`) heading with non-empty content (ignoring HTML comments, fenced code examples, GitHub's `**Full Changelog**:` footer, and placeholders like `None` or `N/A`).

A reviewer in Slack can then **Approve & Send**, **Edit**, or **Deny** the announcement via `breaking-release-relay`. Non-breaking releases exit cleanly without posting.

## Setup

Configure org-level (or repo-level) Actions secrets:

- `BREAKING_REVIEW_URL` (required for live submissions; base URL of `breaking-release-relay`)
- `BREAKING_REVIEW_TOKEN` (required for live submissions; bearer token matching the relay's `API_TOKEN`)

Telegram credentials (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, optional `TELEGRAM_MESSAGE_THREAD_ID`) live in `breaking-release-relay`, not in GitHub Actions.

## Caller workflow example

```yaml
name: Notify Breaking Release on Telegram

on:
  release:
    types: [published]
  workflow_dispatch:
    inputs:
      tag:
        description: Release tag to announce (for example v0.20.0)
        required: true
        type: string
      dry_run:
        description: Render the Telegram message without posting
        required: false
        type: boolean
        default: true

jobs:
  notify:
    uses: magicblock-labs/.github/.github/workflows/notify-breaking-release.yml@main
    with:
      product_name: Ephemeral Rollups SDK
      tag: ${{ inputs.tag }}
      dry_run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry_run || false }}
    secrets: inherit
```

## Testing locally

```bash
node --test scripts/notify-breaking-release/*.test.mjs
```
