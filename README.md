# Orchestra Review

**See the evidence behind an AI-built change before you approve it.**

Orchestra Review is a local dashboard and CLI for [AI Orchestra](https://github.com/manish8200/ai-orchestra) runs. It shows which requirements have a passing test linked to them, which checks failed or were skipped, what each agent changed, and what still needs a person. It runs on your machine, never executes imported commands and leaves the decision to you.

Try it with synthetic data. Requires Node.js 24.12 or later.

```
npx @manish8200/orchestra-review@alpha dashboard --demo
```

This is an alpha (0.9.0-alpha.6). [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Works with

| Tool | Role |
| --- | --- |
| [AISOC](https://www.npmjs.com/package/@manish8200/aisoc) | Protect. Keeps secrets, personal data and protected files out of what AI coding tools send to their model. |
| [AI Orchestra](https://github.com/manish8200/ai-orchestra) | Build. Runs a change through guarded agents and quality gates in Claude Code. |
| Orchestra Review | Review. Shows the evidence behind a run before a person approves it. |

Each tool works on its own. Orchestra Review reads AI Orchestra run directories and can check [AISOC scan results](docs/policy.md) against a policy. Approval needs a run from AI Orchestra 0.2.0 or later. Runs from 0.1.x can be displayed, but they lack operation IDs and the `workflow_safety` gate, and they hash the project differently, so `--project` reports them as stale.

Approval also needs the STANDARD or DEEP profile. The QUICK profile skips the independent review and the tests gate, so its runs can be displayed but not approved. AI Orchestra picks QUICK for small, low-risk changes. Start the request with `standard` to choose the fuller profile.

## How it works

The dashboard separates the source verdict from per-requirement evidence. Start with **Needs attention**, select a requirement, then follow the linked task to its file list and execution history. Use **Changes** to identify shared paths and inspect any supplied diff.

## 1. Install

Use [Node.js](https://nodejs.org/) **24.12 or newer**. In PowerShell, macOS Terminal or a Linux shell, check the public alpha version and install it.

```sh
node --version
npm view @manish8200/orchestra-review dist-tags
npm install -g @manish8200/orchestra-review@alpha
npm list -g @manish8200/orchestra-review --depth=0
orchestra-review dashboard --demo
```

Open the local URL printed in the terminal. Press Ctrl+C to stop. To try the demo without a global installation, run `npx @manish8200/orchestra-review@alpha dashboard --demo`.

**Check the version before continuing.** The remaining setup steps require **0.9.0-alpha.3 or newer**. If npm shows an older version, install from a trusted checkout of this repository. Run the following in its root, outside the project under review.

```sh
npm ci --ignore-scripts
npm run check
npm test
npm pack
npm install -g ./manish8200-orchestra-review-0.9.0-alpha.6.tgz
orchestra-review --version
```

If the command is missing, reopen your terminal and check `npm prefix -g`. Add that directory on Windows or its `bin` subdirectory on macOS or Linux to PATH. If an older version persists, check `Get-Command orchestra-review -All` in PowerShell or `type -a orchestra-review` in Bash.

## 2. Create and check your policy

```sh
orchestra-review --version
orchestra-review init
orchestra-review policy validate
```

## 3. Review an AI Orchestra run

From your project root, after a run finishes (0.9.0-alpha.6 or newer):

```sh
orchestra-review review
```

It takes the latest run, builds the patch against `HEAD` including new files, runs AISOC if `@manish8200/aisoc@0.5.2` is on PATH, and uses the policy from step 2. For each requirement it asks which test proves it. It cannot check that the named test does. Press Enter to leave a requirement unproven. It lists what blocks approval and opens the dashboard, where History shows each saved review of this run with its snapshot, blocker count and your decisions.

- `--base <commit>` is needed if commits were made during the run.
- `--links <file>` answers the test questions without a terminal, as `{"requirement text": "test name"}`.
- `--lcov <file>` calculates coverage of the changed lines from a report you create after your last edit, saved outside the project. With Node: `node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination=<file>`. Test files, blank lines and single-line comments are not counted. Node also marks block comment lines as run, which can raise the figure. Coverage stays unverified if a changed code file is missing from the report. Nothing proves which tests produced it.
- `--aisoc <file>` supplies [changed line counts](https://github.com/manish8200/Orchestra-Review/blob/main/docs/policy.md) computed elsewhere, instead of `--lcov`.
- `--approve --note "..."` asks you to confirm the approval in the terminal.

Files changed before the run and untouched since are left out and listed. Files ignored by Git are not in the patch. Patch and links are saved under `~/.orchestra-review/projects`, outside the project.

To supply each input yourself, use the commands below.

From your project root, replace `wf-ID` with an actual run folder containing `state.json` and replace the policy path with the one printed above.

```sh
orchestra-review dashboard ".orchestra/state/wf-ID" --project . --policy "/absolute/path/to/policy.json"
```

Optional `events.jsonl` adds execution history. The project check reads local files, excluding .git, .orchestra, node_modules, __pycache__ and .venv directories. It rejects symlinks. Use the same OS and a quiet working tree. Reimport after edits. Missing evidence keeps the review unverified. See [AISOC and coverage](https://github.com/manish8200/Orchestra-Review/blob/main/docs/policy.md).

## 4. Connect your tools

- [Claude Code, Codex and Cursor](https://github.com/manish8200/Orchestra-Review/blob/main/docs/hooks.md) – print a configuration fragment for your client and merge it alongside existing AISOC hooks, or use `orchestra-review hooks install` to preview a reversible setup and `--apply` to make it. Installing the package leaves client settings unchanged.
- [Schedule reviews and queue corrections](https://github.com/manish8200/Orchestra-Review/blob/main/docs/ecosystem.md) – after a test session ends, run `orchestra-review schedule run --project .` and `orchestra-review schedule status --project .` from the same project root. The owning workflow executes any approved fixes.
- [Update notifications](https://github.com/manish8200/Orchestra-Review/blob/main/docs/updates.md) – run `orchestra-review updates check` once or `orchestra-review updates enable` for daily checks on interactive dashboard launches. Install upgrades manually using step 1.

To uninstall, run `npm uninstall -g @manish8200/orchestra-review`. Remove any added recording hooks first. Local policies and databases are preserved.

## Explore the demo

In the demo, open **Findings** to see a file that more than one task changed. In **Requirements**, inspect the failing legacy record test. The public example uses synthetic data. Run your own reviews locally.

```mermaid
flowchart TD
  A["Workflow and test links"] --> B["Local review"]
  C["Patch and policy evidence"] --> B
  B --> D["Checks and findings"]
  D --> E["Dashboard or offline report"]
  E --> F["Human decision"]
```

The examples below use a source checkout. With a global installation replace `node src/cli.ts` with `orchestra-review` and supply real paths for example files.

## Evidence and code

    node src/cli.ts dashboard examples --proof examples/proof.json

For real runs, create a trusted mapping as described in [verification](https://github.com/manish8200/Orchestra-Review/blob/main/docs/verification.md). A missing link remains unverified even if Orchestra returned SUCCESS. A passing command cannot prove the supplied test name or its coverage. No test commands in the records are executed. For a combined code review, generate a patch from the approved baseline in the reviewed Git project, outside the project directory.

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

Use trusted input directories and a private machine. Anyone with local access to the port can read the report. The server accepts GET requests on loopback and has no approval, execution or publishing endpoint. Redaction is best effort. Reports, HTML, patches and SQLite may still contain proprietary source, credentials or personal data. Inspect before sharing. Imported data and proof links are unsigned. Only the interactive CLI records human decisions. The separate correct command can enqueue a pending task when explicitly enabled. Review requests never grant execution or publication authority. Treat imported evidence as untrusted data.

## Review workflow

1. Open **Findings** for potential contract mismatches, dependency conflicts, import cycles and shared paths. Inspect the hunk evidence and paired diff in **Changes**. [Analysis limits](https://github.com/manish8200/Orchestra-Review/blob/main/docs/analysis.md)
2. Use a trusted [engineering policy and AISOC export](https://github.com/manish8200/Orchestra-Review/blob/main/docs/policy.md). Missing mandatory checks and skipped scope checks block approval. Evidence is evaluated locally.
3. Export a review request from the details panel or generate a scoped plan with the CLI. After the owning workflow performs a correction, import fresh evidence. [Decisions and history](https://github.com/manish8200/Orchestra-Review/blob/main/docs/decisions.md)
4. For other tools, [import metadata](https://github.com/manish8200/Orchestra-Review/blob/main/docs/adapters.md) from Codex, Claude Code, Cursor, GitHub Actions or a custom adapter. These reports cannot qualify for approval.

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

The TypeScript CLI runs directly on Node. The UI uses browser DOM APIs and local assets. The npm package targets public access on the alpha tag. Workflow data stays local. GitHub Actions checks the source on pushes and PRs. Publishing a GitHub prerelease runs the npm release workflow; see [release](docs/release.md). See [validation](docs/validation.md) and the versioned report contract in src/types.ts.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
