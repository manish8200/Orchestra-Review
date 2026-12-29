# Connect the review ecosystem

Use Node.js 24.12 or newer. Follow the [installation guide](../README.md) and verify the CLI version. Do not place the installation, policy or review store under the agent-writable project. Treat recordings as private even though they omit message text.

## Phase 8 · Capture

Generate [hook fragments](hooks.md) using the installed CLI. Inspect the paths and append handlers alongside your existing AISOC controls. Run each IDE in the project root. No installer changes existing settings. Tool events are observations. Stop queues a project-specific reference. A missing event or interrupted session cannot prove success. A session stays with the project folder where it started, even if the agent moves to a subfolder.

## Phase 9 · Validate

Run `orchestra-review init` once and `orchestra-review policy validate`. Supply the policy explicitly to a review. If a policy already exists, inspect it before reusing it. For live checks, install the trusted AISOC 0.5.2 bundle outside the repository. Pass the absolute path to dist/aisoc.mjs. Supply the exact approved-base Git diff with --patch and test links with --proof. See [evidence format](verification.md) and [policy](policy.md). A coverage-only file for --aisoc alongside --aisoc-cli contains workflowId, snapshot and coverage with covered and total counts. It must not contain scans. Without required coverage the result stays unverified.

## Phase 10 · Notify and release

Run `orchestra-review updates check` for a single registry lookup or `orchestra-review updates enable` for daily notices on interactive dashboard launches. Hooks and scheduled workers do not make update requests. Use [release steps](release.md) to enable GitHub Actions and npm trusted publishing.

## Phase 11 · Review

From the project root, try one cycle before leaving a worker running.

    orchestra-review schedule run --project .
    orchestra-review schedule status --project .
    orchestra-review schedule watch --project . --interval 60

The foreground worker waits 60 seconds after each completed cycle by default. Pick 10–86400 seconds. Ctrl+C stops it. Use a single worker per project. It reads up to 100 tickets per cycle. Invalid tickets stay pending. `run` exits 1 for them, and `watch` reports them and continues. A ticket is removed only after a successful local database write. Multiple stops can refer to the same cumulative session stream. Identical reports deduplicate by content hash. Keep the private review store outside the project.

To include an Orchestra workflow, pass a specific run and evidence. Substitute real paths. The same flags work with watch. Start a new worker when selecting a new run. The command reads its inputs again each cycle.

    orchestra-review schedule run --project . --run .orchestra/state/wf-ID --policy /trusted/policy.json --proof /trusted/proof.json --patch /trusted/changes.patch --aisoc-cli /trusted/aisoc/dist/aisoc.mjs --aisoc /trusted/coverage.json

A one-shot cycle exits 2 when an Orchestra report fails eligibility, 1 on operational errors or 0 on successful processing. Hook-only success indicates ingestion. Hook observations remain separate from the Orchestra report and cannot satisfy acceptance gates. Use the returned db path and workflow.hash or a report hash to open a stored snapshot.

    orchestra-review dashboard --db /private/reviews.sqlite --hash HASH --history

Review history contains private notes. Refresh by reopening a newly saved hash. The scheduler is local and foreground only. It does not create an OS service or a cloud schedule.

## Correction handoff

Python 3.10+ and a trusted installed AI Orchestra library are needed only for this step. Use an active EXECUTING workflow with plan approval, a single completed developer scope and a failed executor operation with matching recorded test or build evidence. Obtain IDs from Orchestra status. Preview first.

    orchestra-review correct --project . --workflow wf-ID --task build --operation OPERATION_ID --library /trusted/ai-orchestra/skills/orchestra/scripts/orchestra_lib.py

Add `--enqueue` to request one pending developer fix through Orchestra's own retry and state controls. Preview can acquire a project lock. The command uses the first Python on PATH that is outside the project. The bridge checks the normalized library digest in bridge/remediate.py before loading the code. A changed library requires compatibility review. Repeated, halted, terminal, ambiguous or out-of-budget work stops. If interrupted during enqueue, inspect Orchestra state before resuming. Never replay blindly.

The worker cannot approve a fix, invoke an agent or run imported commands. Resume the owning Orchestra workflow to execute the pending task and rerun independent tests, AISOC and review on a fresh snapshot. Never reuse the old snapshot as evidence. No external API credentials are needed for recording or review.
