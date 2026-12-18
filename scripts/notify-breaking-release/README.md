# Notify Breaking Release on Telegram

Reusable GitHub Actions workflow for submitting published breaking releases to Slack human review before announcing them on Telegram.

## Trigger contract

A Slack review draft is submitted **only** when all of the following hold:

1. The GitHub Release is published (`draft: false`) and stable (`prerelease: false`).
2. The release notes contain an explicit `## Breaking Changes` (or `### Breaking Changes`) heading with non-empty content (ignoring HTML comments, fenced code examples, GitHub's `**Full Changelog**:` footer, and placeholders like `None` or `N/A`).

A reviewer in Slack can then **Approve & Send**, **Edit**, or **Deny** the announcement via `breaking-release-relay`, which owns the final Telegram message. Non-breaking releases exit cleanly without posting.

## Setup

Configure org-level (or repo-level) Actions secrets:

- `BREAKING_REVIEW_URL` (base URL of `breaking-release-relay`)
- `BREAKING_REVIEW_TOKEN` (bearer token matching the relay's `API_TOKEN`)

Telegram credentials (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, optional `TELEGRAM_MESSAGE_THREAD_ID`) live in `breaking-release-relay`, not in GitHub Actions.

## Caller workflow example

```yaml
name: Notify Breaking Release on Telegram

on:
  release:
    types: [published]

jobs:
  notify:
    uses: magicblock-labs/.github/.github/workflows/notify-breaking-release.yml@main
    with:
      product_name: Ephemeral Rollups SDK
    secrets: inherit
```

## Testing locally

```bash
node --test scripts/notify-breaking-release/parse-breaking.test.mjs
```
