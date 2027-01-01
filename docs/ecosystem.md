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

The foreground worker waits 60 seconds after each completed cycle by default. Pick 10–86400 seconds. Ctrl+C stops it. It reads up to 100 tickets per cycle. Invalid tickets stay pending. `run` exits 1 for them, and `watch` reports them and continues. A ticket is removed only after a successful local database write. Multiple stops can refer to the same cumulative session stream. Identical reports deduplicate by content hash. Keep the private review store outside the project.

To supervise several projects with one worker, register each once. `--all` processes their hook records in turn. A project that fails, is busy or has exhausted its retries is reported and the others continue. `--run` and the evidence flags still need `--project`.

    orchestra-review schedule register --project /path/to/first
    orchestra-review schedule register --project /path/to/second
    orchestra-review schedule watch --all
    orchestra-review schedule projects
    orchestra-review schedule unregister --project /path/to/first

To include an Orchestra workflow, pass a specific run and evidence. Substitute real paths. The same flags work with watch. Start a new worker when selecting a new run. The command reads its inputs again each cycle.

    orchestra-review schedule run --project . --run .orchestra/state/wf-ID --policy /trusted/policy.json --proof /trusted/proof.json --patch /trusted/changes.patch --aisoc-cli /trusted/aisoc/dist/aisoc.mjs --aisoc /trusted/coverage.json

A one-shot cycle exits 2 when an Orchestra report fails eligibility, 1 on operational errors or bad tickets, or 0 on successful processing. Bad tickets take precedence over a blocked report. Hook-only success indicates ingestion. Hook observations remain separate from the Orchestra report and cannot satisfy acceptance gates. Use the returned db path and workflow.hash or a report hash to open a stored snapshot.

    orchestra-review dashboard --db /private/reviews.sqlite --hash HASH --history

Review history contains private notes. Refresh by reopening a newly saved hash. The scheduler is local and foreground only. It does not create an OS service or a cloud schedule.

### Lease and retries

One worker at a time can process a project. It holds a lease and renews it while it works. A second `run` exits 1, and a second `watch` waits and tries again. Ctrl+C releases the lease. A worker that was killed or crashed frees it within 10 minutes.

A bad ticket is a ticket failure. It stays in the queue and does not use the retry budget. A cycle failure stops the whole cycle, for example an unreadable review database or a missing `--run` directory. Four cycle failures in a row, the first attempt and three retries, exhaust the budget and stop the worker. A successful cycle resets the count. A killed or crashed worker is not counted in the retry budget. Inspect the queue and evidence, then reset the counter from an interactive terminal.

    orchestra-review schedule resume --project .

Resuming only resets the retry counter. It approves and runs nothing.

`schedule status` works while a worker is running. It shows the pending ticket count, recent reports and `worker`, with `failures` (consecutive cycle failures) and `expiry` (lease end in milliseconds since 1970, or 0 when free).

Set `ORCHESTRA_REVIEW_NOTICES=1` to have `run` and `watch` print a line to stderr for `blocked`, `review-ready`, `stale` and `retries-exhausted`. Each report is announced once. The `retries-exhausted` notice can appear again after a resume.

## Correction handoff

Python 3.10+ and a trusted installed AI Orchestra library are needed only for this step. Use an active EXECUTING workflow with plan approval, a single completed developer scope and a failed executor operation with matching recorded test or build evidence. Obtain IDs from Orchestra status. Preview first.

    orchestra-review correct --project . --workflow wf-ID --task build --operation OPERATION_ID --library /trusted/ai-orchestra/skills/orchestra/scripts/orchestra_lib.py

Add `--enqueue` to request one pending developer fix through Orchestra's own retry and state controls. Preview can acquire a project lock. The command uses the first Python on PATH that is outside the project. The bridge checks the normalized library digest in bridge/remediate.py before loading the code. A changed library requires compatibility review. Repeated, halted, terminal, ambiguous or out-of-budget work stops. If interrupted during enqueue, inspect Orchestra state before resuming. Never replay blindly.

The worker cannot approve a fix, invoke an agent or run imported commands. Resume the owning Orchestra workflow to execute the pending task and rerun independent tests, AISOC and review on a fresh snapshot. Never reuse the old snapshot as evidence. No external API credentials are needed for recording or review.
