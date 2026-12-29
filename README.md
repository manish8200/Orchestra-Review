# Orchestra Review · 0.3.0-alpha.1

Read-only local review of AI Orchestra workflows. The dashboard separates the source verdict from per-requirement evidence. Start with **Needs attention**, select a requirement, then follow the linked task to its file list and execution history. Use **Changes** to identify shared paths and inspect any supplied diff.

## Run on Node.js 24.12 or later

No runtime installation is needed. From the extracted folder run

    npm start

Open the printed loopback URL. Ctrl+C stops the server. The demo uses synthetic records, including one failed test and one missing link.

To review your own completed run, substitute its actual directory and project root. On Windows, quote paths containing spaces.

    node src/cli.ts dashboard "/path/to/project/.orchestra/state/wf-ID" --project "/path/to/project"

The run must contain state.json and may contain events.jsonl. The optional --project flag recomputes the AI Orchestra snapshot at import time. It reads project files, skips .git, .orchestra, node_modules, __pycache__ and .venv directories, and rejects symlinks. Use the same OS and a quiet working tree. Without this flag the report only checks imported records. Reimport after changes.

## Evidence and code

    node src/cli.ts dashboard examples --proof examples/proof.json

For real runs, create a trusted mapping as described in [verification](docs/verification.md). A missing link remains unverified even if Orchestra returned SUCCESS. A passing command cannot prove the supplied test name or its coverage. No test commands in the records are executed. For a combined code review, generate a patch from the approved baseline in the reviewed Git project, outside the project directory.

    git -c core.quotePath=false diff --no-ext-diff --no-textconv --no-renames --output=../review.patch HEAD
    node /path/to/Orchestra-Review/src/cli.ts dashboard .orchestra/state/wf-ID --project . --proof ../proof.json --patch ../review.patch

HEAD covers tracked changes since the current commit. Replace HEAD with the approved base commit if agents made commits. Untracked files are excluded. Only standard unquoted a/ and b/ paths are supported. Patch limit is 4 MiB. Manually confirm the patch source, scope and timing. Missing paths are review prompts. A shared file alone does not establish a conflict.

## Reports and storage

    node src/cli.ts html --demo > review.html
    node src/cli.ts report --demo > review.json
    node src/cli.ts import --demo --db ../reviews.sqlite
    node src/cli.ts dashboard --db ../reviews.sqlite --hash HASH_PRINTED_BY_IMPORT

The first two commands assume a UTF-8 shell. The dashboard can also download JSON. SQLite persistence is opt-in and stores redacted report snapshots. Hashes detect corruption when compared with a trusted identifier. Historical reports describe the import time. Keep exports and storage outside reviewed repositories.

## Boundaries

Use trusted input directories and a private machine. Anyone with local access to the port can read the report. The server accepts GET requests on loopback and has no approval, execution or publishing endpoint. Redaction is best effort. Reports, HTML, patches and SQLite may still contain proprietary source, credentials or personal data. Inspect before sharing. Imported data and proof links are unsigned. No background watchers, automatic corrections, semantic conflict detection or AISOC policy enforcement are included.

## Development

    npm ci --ignore-scripts
    npm run check
    npm test

The TypeScript CLI runs directly on Node. The UI uses browser DOM APIs and local assets. The project is private by default. GitHub Actions checks the source on pushes and PRs. No release workflow is configured. See [validation](docs/validation.md) and the versioned report contract in src/types.ts.
