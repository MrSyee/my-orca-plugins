# Usage Cost

An Orca plugin that shows what your coding agents cost, from the session files they already write.

- **Status bar**: the focused workspace's session, all-time cost in USD and KRW. The session is the
  Codex or Claude Code agent Orca runs in that workspace's terminal; when there is none, the newest
  session whose folder is inside the workspace (for example a Codex app chat).
- **Panel**: that session at the top, today's sessions ranked by cost (subagents folded into their
  parent), today's cost per model with cache hit rate, and today's total pinned to the bottom.

Costs are **API list-price estimates**. Subscription billing such as GitHub Copilot's premium
requests is counted differently and will not match.

## Data

| Source | What it reads |
|---|---|
| Codex `$CODEX_HOME/sessions/**/*.jsonl` | `token_count` cumulative totals turned into per-call input, cached input and output; the model from `turn_context`; parent from `session_meta` |
| Codex `session_index.jsonl` | session titles |
| Claude Code `$CLAUDE_CONFIG_DIR/projects/*/*.jsonl` | `message.usage` per API message (counted once even when split over content blocks), `ai-title` |

Files touched in the last 14 days are read once in full, then only what is appended. Prices live in
`src/core/prices.ts` (USD per 1M tokens, with cache read and write multipliers, from vendor docs
checked 2026-11-26). A model without a price counts as 0 and is listed in the panel.

Other tools may price differently. For example 9router records Claude Opus 5.5 at older rates
($5 / $25, cache read 0.1x) where this plugin uses $4 / $20 and 0.05x, so its totals come out about
twice as high for the same calls.

## Exchange rate

The worker fetches USD to KRW from `https://open.er-api.com/v6/latest/USD` once a day and keeps it
in plugin storage. Behind a TLS-inspecting proxy (Zscaler and the like) Orca's worker does not trust
the proxy's root, so after a certificate error it retries with the operating system's roots. This is
the plugin's only network request.

## Permissions

- `workspace:read`: the focused workspace's path.
- `agent:read`: which agent session runs in that workspace's terminal.
- `workspace:write`: toggle the right sidebar from the status bar item.
- `storage:own`: keep the exchange rate.

## Develop

```sh
orca plugin validate .
orca plugin test .
npx -p typescript tsc -p .
```

