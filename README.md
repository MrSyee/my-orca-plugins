# my-orca-plugins

Orca plugins for following coding-agent work, kept in one repository. Each plugin lives in its own
folder under `plugins/` and is installed, tested and released on its own.

| Plugin | What it shows |
|---|---|
| [session-monitoring](plugins/session-monitoring) | plan-board cards in progress, each task's stage, and what the Codex or Claude Code session on the card is doing now |
| [usage-cost](plugins/usage-cost) | the focused session's API-list cost in the status bar, and today's cost by session and model in a sidebar panel |
| [run-timeline](plugins/run-timeline) | each session's turns, and the tool calls, thinking and replies inside a turn on a timeline, local and mirrored machines |

## Layout

```text
plugins/<name>/        one Orca plugin: orca-plugin.json, src/ (worker), panel/ (HTML panel)
shared/                code several plugins use; copied into plugins/<name>/src/shared/
scripts/sync-shared.mjs
```

Orca installs only the files inside a plugin's folder, so a plugin cannot import from `shared/`.
Edit `shared/`, then run `node scripts/sync-shared.mjs`. `node scripts/sync-shared.mjs --check` fails
when a copy is stale.

## Develop

```sh
node scripts/sync-shared.mjs --check
cd plugins/<name>
orca plugin validate .
orca plugin test .
npx -p typescript tsc -p .
orca plugin dev load .     # prints the --approve fingerprint the first time
```

## Release

Each plugin is a catalog entry with `source.path: plugins/<name>`. `orca plugin release-entry plugins/<name>`
prints the entry for the committed HEAD.

