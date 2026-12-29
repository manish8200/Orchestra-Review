# Orchestra Review

**See the evidence behind an AI-built change before you approve it.**

Orchestra Review is a local dashboard and CLI for [AI Orchestra](https://github.com/manish8200/ai-orchestra) runs. It shows which requirements have a passing test linked to them, which checks failed or were skipped, what each agent changed, and what still needs a person. It runs on your machine, never executes imported commands and leaves the decision to you.

Try it with synthetic data. Requires Node.js 24.12 or later.

```
npx @manish8200/orchestra-review@alpha dashboard --demo
```

This is an alpha (0.9.0-alpha.2). [Hosted demo](https://orchestra-review.ruddykelp8.chatgpt.site) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Works with

| Tool | Role |
| --- | --- |
| [AISOC](https://www.npmjs.com/package/@manish8200/aisoc) | Protect. Keeps secrets, personal data and protected files out of what AI coding tools send to their model. |
| [AI Orchestra](https://github.com/manish8200/ai-orchestra) | Build. Runs a change through guarded agents and quality gates in Claude Code. |
| Orchestra Review | Review. Shows the evidence behind a run before a person approves it. |

Each tool works on its own. Orchestra Review reads AI Orchestra run directories and can check [AISOC scan results](docs/policy.md) against a policy. Approval needs a run from AI Orchestra 0.2.0 or later. Runs from 0.1.x can be displayed, but they lack operation IDs and the `workflow_safety` gate, and they hash the project differently, so `--project` reports them as stale.

## How it works

The dashboard separates the source verdict from per-requirement evidence. Start with **Needs attention**, select a requirement, then follow the linked task to its file list and execution history. Use **Changes** to identify shared paths and inspect any supplied diff.

In the demo, open **Findings** and follow the possible contract mismatch from a renamed field to a consumer using its old name. In **Requirements**, inspect the failing legacy record test.

```mermaid
flowchart TD
  A["Workflow and test links"] --> B["Local review"]
  C["Patch and policy evidence"] --> B
  B --> D["Checks and findings"]
  D --> E["Dashboard or offline report"]
  E --> F["Human decision"]
```

## Run

To run the public alpha from npm, select the alpha tag explicitly.

    npx @manish8200/orchestra-review@alpha dashboard --demo

To review a local run from npm, replace the two paths below.

    npx @manish8200/orchestra-review@alpha dashboard "/path/to/project/.orchestra/state/wf-ID" --project "/path/to/project"

The remaining commands use the source checkout. With the installed package, replace `node src/cli.ts` with `orchestra-review`. To run the demo from source without installing dependencies, use the following command.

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

HEAD covers tracked changes since the current commit. Replace HEAD with the approved base commit if agents made commits. Untracked files are excluded, so run `git add --intent-to-add .` first if the change created files. Only standard unquoted a/ and b/ paths are supported. Patch limit is 4 MiB. Manually confirm the patch source, scope and timing. A reported path missing from the patch, or a patch path no agent reported, blocks approval. A shared file alone does not establish a conflict.

## Reports and storage

    node src/cli.ts html --demo > review.html
    node src/cli.ts report --demo > review.json
    node src/cli.ts import --demo --db ../reviews.sqlite
    node src/cli.ts dashboard --db ../reviews.sqlite --hash HASH_PRINTED_BY_IMPORT

The first two commands assume a UTF-8 shell. The dashboard can also download JSON. SQLite persistence is opt-in and stores redacted report snapshots. Hashes detect corruption when compared with a trusted identifier. Historical reports describe the import time. Keep exports and storage outside reviewed repositories.

## Boundaries

Use trusted input directories and a private machine. Anyone with local access to the port can read the report. The server accepts GET requests on loopback and has no approval, execution or publishing endpoint. Redaction is best effort. Reports, HTML, patches and SQLite may still contain proprietary source, credentials or personal data. Inspect before sharing. Imported data and proof links are unsigned. Only the interactive CLI records decisions. Review requests never grant execution or publication authority. Treat imported evidence as untrusted data.

## Review workflow

1. Open **Findings** for potential contract mismatches, dependency conflicts, import cycles and shared paths. Inspect the hunk evidence and paired diff in **Changes**. [Analysis limits](docs/analysis.md)
2. Use a trusted [engineering policy and AISOC export](docs/policy.md). Missing mandatory checks and skipped scope checks block approval. Evidence is evaluated locally.
3. Export a review request from the details panel or generate a scoped plan with the CLI. After the owning workflow performs a correction, import fresh evidence. [Decisions and history](docs/decisions.md)
4. For other tools, [import metadata](docs/adapters.md) from Codex, Claude Code, Cursor, GitHub Actions or a custom adapter. These reports cannot qualify for approval.

```
node src/cli.ts request --demo --target REQ-003
node src/cli.ts dashboard --demo --policy examples/policy.json
node src/cli.ts history --db ../reviews.sqlite
```

Open CRITICAL and HIGH agent findings and objections block approval. Lower severities, and findings recorded without a severity, are listed under **Findings** for you to read.

The stricter demo intentionally lacks AISOC scans and coverage. Use one private database per repository. To share only counts with an MCP client, launch Node with arguments `src/cli.ts mcp --demo` or replace the demo with a fixed local run directory. The stdio server implements the [2025-06-18 lifecycle](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle) and one zero-argument tool named `review_summary`. It cannot change reports or read client-selected paths.

## Development

    npm ci --ignore-scripts
    npm run check
    npm test
    npm run build
    npm pack --dry-run

The TypeScript CLI runs directly on Node. The UI uses browser DOM APIs and local assets. The npm package targets public access on the alpha tag. Workflow data stays local. GitHub Actions checks the source on pushes and PRs. No release workflow is configured. See [validation](docs/validation.md) and the versioned report contract in src/types.ts.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
