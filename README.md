# Orchestra Review · 0.9.0-alpha.3

Local review of AI Orchestra workflows. The dashboard separates the source verdict from per-requirement evidence. Start with **Needs attention**, select a requirement, then follow the linked task to its file list and execution history. Use **Changes** to identify shared paths and inspect any supplied diff.

[Explore the synthetic demo](https://orchestra-review.ruddykelp8.chatgpt.site) · [Contributing](https://github.com/manish8200/Orchestra-Review/blob/main/CONTRIBUTING.md) · [Security](https://github.com/manish8200/Orchestra-Review/blob/main/SECURITY.md)

## 1. Install or upgrade

Use [Node.js](https://nodejs.org/) **24.12 or newer**. In PowerShell, macOS Terminal or a Linux shell, check the public alpha version and install it.

```sh
node --version
npm view @manish8200/orchestra-review dist-tags
npm install -g @manish8200/orchestra-review@alpha
npm list -g @manish8200/orchestra-review --depth=0
orchestra-review dashboard --demo
```

Open the local URL printed in the terminal. Press Ctrl+C to stop. To try the demo without a global installation, run `npx @manish8200/orchestra-review@alpha dashboard --demo`.

**Check the version before continuing.** The demo works on 0.9.0-alpha.1. The remaining setup steps require **0.9.0-alpha.3 or newer**. If npm still shows alpha.1, install this revision from a trusted checkout of the repository containing this README. Run the following in its root, outside the project under review.

```sh
npm ci --ignore-scripts
npm run check
npm test
npm pack
npm install -g ./manish8200-orchestra-review-0.9.0-alpha.3.tgz
orchestra-review --version
```

If the command is missing, reopen your terminal and check `npm prefix -g`. Add that directory on Windows or its `bin` subdirectory on macOS or Linux to PATH. If an older version persists, check `Get-Command orchestra-review -All` in PowerShell or `type -a orchestra-review` in Bash.

## 2. Create and check your policy

```sh
orchestra-review --version
orchestra-review init
orchestra-review policy validate
```

Run `init` once. It preserves any existing policy. Validation prints the path, normally `~/.orchestra-review/policy.json`. Both commands accept `--policy <path>`. Validation checks the rules themselves. To apply them, supply the printed path explicitly during review. The starter requires AISOC evidence and changed-line coverage.

## 3. Review an AI Orchestra run

From your project root, replace `wf-ID` with an actual run folder containing `state.json` and replace the policy path with the one printed above.

```sh
orchestra-review dashboard ".orchestra/state/wf-ID" --project . --policy "/absolute/path/to/policy.json"
```

Optional `events.jsonl` adds execution history. The project check reads local files, excluding .git, .orchestra, node_modules, __pycache__ and .venv directories. It rejects symlinks. Use the same OS and a quiet working tree. Reimport after edits. Missing evidence keeps the review unverified. See [AISOC and coverage](https://github.com/manish8200/Orchestra-Review/blob/main/docs/policy.md).

## 4. Connect your tools

- [Claude Code, Codex and Cursor](https://github.com/manish8200/Orchestra-Review/blob/main/docs/hooks.md) – print a configuration fragment for your client and merge it alongside existing AISOC hooks. Installation leaves client settings unchanged.
- [Schedule reviews and queue corrections](https://github.com/manish8200/Orchestra-Review/blob/main/docs/ecosystem.md) – after a test session ends, run `orchestra-review schedule run --project .` and `orchestra-review schedule status --project .` from the same project root. The owning workflow executes any approved fixes.
- [Update notifications](https://github.com/manish8200/Orchestra-Review/blob/main/docs/updates.md) – run `orchestra-review updates check` once or `orchestra-review updates enable` for daily checks on interactive dashboard launches. Install upgrades manually using step 1.

To uninstall, run `npm uninstall -g @manish8200/orchestra-review`. Remove any added recording hooks first. Local policies and databases are preserved.

## Explore the demo

In the demo, open **Findings** and follow the possible contract mismatch from a renamed field to a consumer using its old name. In **Requirements**, inspect the failing legacy record test. The public example uses synthetic data. Run your own reviews locally.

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

HEAD covers tracked changes since the current commit. Replace HEAD with the approved base commit if agents made commits. Untracked files are excluded. Only standard unquoted a/ and b/ paths are supported. Patch limit is 4 MiB. Manually confirm the patch source, scope and timing. Missing paths are review prompts. A shared file alone does not establish a conflict.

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

    node src/cli.ts request --demo --target REQ-003
    node src/cli.ts dashboard --demo --policy examples/policy.json
    node src/cli.ts history --db ../reviews.sqlite

The stricter demo intentionally lacks AISOC scans and coverage. Use one private database per repository. To share only counts with an MCP client, launch Node with arguments `src/cli.ts mcp --demo` or replace the demo with a fixed local run directory. The stdio server implements the [2025-06-18 lifecycle](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle) and one zero-argument tool named `review_summary`. It cannot change reports or read client-selected paths.

## Development

    npm ci --ignore-scripts
    npm run check
    npm test
    npm run build
    npm pack --dry-run

The TypeScript CLI runs directly on Node. The UI uses browser DOM APIs and local assets. The npm package targets public access on the alpha tag. Workflow data stays local. GitHub Actions checks the source on pushes and PRs. The [release workflow](https://github.com/manish8200/Orchestra-Review/blob/main/docs/release.md) needs an npm trusted publisher and a protected GitHub environment. See [validation](https://github.com/manish8200/Orchestra-Review/blob/main/docs/validation.md) and the versioned report contract in src/types.ts.
