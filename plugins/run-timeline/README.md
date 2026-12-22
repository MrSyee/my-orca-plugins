# Run Timeline

An Orca plugin that shows what a Codex or Claude Code session did, turn by turn, from the session
files the agents already write. Inspired by [agent-run-inspector](https://github.com/th-yong/agent-run-inspector).

- **Sessions**: sessions touched in the last 2 days as collapsed cards, grouped as running, stalled
  (an open turn with no new record for 20 minutes) and idle. Running ones sort by start, the rest by
  last record, newest first. Click one to expand it. Other machines carry a host badge and a tab.
- **Turns**: one row per prompt with its step count and duration, newest on top; the newest is open
  and followed.
- **Steps**: the last 5 steps of the open turn on one time axis, earlier ones folded behind
  "이전 N개 더 보기". A running step flows (CSS only). Failed tool calls are red.
- **Tokens and cost**: each turn row shows its tokens and API list-price cost. Hover a step (or
  click to pin it) for the model call behind it: model, input, cache hit, output and cost. Steps
  one call produced (its thinking and tool calls) share that call, and the card says so.
- **Full content**: expanding a turn shows its full prompt above the steps. Clicking a step opens what went
  through it: a tool's input and output, the thinking (Codex keeps only a summary), or the reply.
  Text is read from the session file only when opened, up to 60k characters per part.

## Data

| Source | What it reads |
|---|---|
| Codex `sessions/**/*.jsonl` | `task_started`/`task_complete` for turns; `function_call`, `custom_tool_call` and their outputs paired by `call_id`; `reasoning` and assistant messages as thinking and response spans |
| Claude Code `projects/*/*.jsonl` | typed user prompts for turns; `tool_use`/`tool_result` paired by id; `thinking` and `text` blocks; sidechain lines skipped |

Thinking and response have no start record, so they are drawn from the previous record to their own.

A model call is matched to the steps written since the previous call: Codex `token_usage_record`
(or `token_count` last usage in older files), Claude Code `message.usage` counted once per
message id. Prices are copied from usage-cost (`src/core/prices.ts`) and are estimates, not bills.

## Other machines

Every folder under `~/.orca/remote-usage/<host>/` (or `$ORCA_REMOTE_USAGE_DIR`) with `codex/` and
`claude/` inside is one more host, the same mirror usage-cost reads. Keeping it fresh is outside the
plugin, for example an `rsync` launch agent every 30 seconds. The mirror's delay is the delay you see.

## Permissions

- `workspace:read`, `agent:read`: the worker reports the session running in the focused workspace. The
  panel starts with every session collapsed and does not open it on its own.

## Develop

```sh
orca plugin validate .
orca plugin test .
npx -p typescript tsc -p .
```
