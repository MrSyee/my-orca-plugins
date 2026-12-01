# shared

Code more than one plugin uses. Orca installs only the files inside a plugin's own folder, so a
plugin cannot import from here. `node scripts/sync-shared.mjs` copies this folder into
`plugins/<name>/src/shared/` of every plugin listed in `scripts/sync-shared.mjs`, and
`node scripts/sync-shared.mjs --check` fails when a copy differs. Edit files here, never the copies.

