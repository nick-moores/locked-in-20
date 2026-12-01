# Security

This is a personal project, but reports are welcome. If you find a way to read or change someone's tracker data without their passphrase or connector URL, please open a [private security advisory](../../security/advisories/new) on this repository instead of a public issue.

## How it's protected

- **No secrets in the code.** Every key, passphrase and token comes from environment variables in the Vercel project (listed in the README).
- **Sync** (`api/data.js`) needs the sync passphrase. Checks are timing-safe, and the endpoint refuses everything if `SYNC_PASSPHRASE` isn't set.
- **Claude's connector** (`api/mcp/[secret].js`) only answers at a URL containing `MCP_SECRET`, which must be at least 32 characters. Anything else gets a 404.
- **The coach's read-only passphrase** can't save, and never receives urge-session notes.

## If you run your own copy

- Use a long, random sync passphrase. The endpoint has no rate limit, so a short one could be guessed.
- Generate `MCP_SECRET` with something like `openssl rand -hex 32`, and treat the connector URL like a password.
- Mark these as Sensitive in Vercel: `SYNC_PASSPHRASE`, `SYNC_VIEW_PASSPHRASE`, `MCP_SECRET`, `USDA_API_KEY`, and the Redis token.
