# Session Monitoring

An Orca sidebar panel that answers "how far along is the plan?" for the repository you are looking at.

It reads the plan-board cards in `.plans/in-progress/` of the focused workspace and of every Git worktree of the same repository, and joins each task with the Codex or Claude Code session named on the card.

- **Control-tower cards** (`kind: control-tower`) come first. Each task shows its `Stage` as a pastel step bar, one hue per stage (planning lavender, gates peach, implementing sky, MR aqua, review pink, merged mint, verified and done sage), and what its session is doing now.
- **Plain plan cards** show checkbox progress.
- **Alerts** at the top: a session whose turn was interrupted, a turn open with no record for 20 minutes, a session file that cannot be found, a worker that reported a later `STAGE:` than the card records, a `Blocked` line, an unknown `Stage` value, and a card whose tasks are all finished but which is still in progress.
- **Status bar**: done / total of the first card, with counts of working tasks and tasks that need you.

The worker re-reads every 5 seconds while Orca runs. It only reads files; it writes nothing, contacts no agent and makes no network requests.

## Card format

A task carries optional Progress Tracking lines:

```markdown
## Tasks
- [ ] Task: AIPLATFORM-4359 revision loop fix
  - Stage: review
  - Session: codex:01a22a07-b9b3-79b1-bb4b-2b49ae3b2a81
  - Card: ./2026-11-30-revision-loop.md
  - MR: !229
  - Blocked: waiting for the shared DB
```

`Stage` is one of `todo planning gate1 implementing mr review gate2 merged verified done dropped`. Cards without these lines still work.

When the same card id exists in several worktrees, the copy in the worktree its frontmatter `worktree` names wins, then the newest `updated` date, then the newest file.

## Data sources

| Agent | Where | What |
|---|---|---|
| Codex | `$CODEX_HOME/sessions/**/rollout-*-<id>.jsonl`, `session_index.jsonl` | turn start, complete and abort; last message; commands, tool calls, file edits; model; title |
| Claude Code | `$CLAUDE_CONFIG_DIR/projects/*/<id>.jsonl` | user turns, `stop_reason`, tool use, last text, model, `ai-title` |

These files are not public APIs; a new agent version may change them.

## Permissions

- `workspace:read`: the focused workspace's path and branch.
- `workspace:write`: open a card in Orca's editor and toggle the right sidebar from the status bar item.

## Develop

```sh
orca plugin validate .
orca plugin test .
npx -p typescript tsc -p .
orca plugin dev load .
```

Helpers in `src/shared/` are copies: edit the repository's `shared/` and run `node scripts/sync-shared.mjs`.

Orca transpiles `src/` directly; there is no build step. `src/core/` holds the parsers and the join and has no Orca dependency. The panel is a plain HTML page in `panel/`: `render.js` turns a snapshot into markup and is tested in Node, `app.js` asks the worker and redraws. It is HTML rather than Orca components so the bars can use their own colours.

