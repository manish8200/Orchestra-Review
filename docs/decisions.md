# Decisions, corrections and history

Operate in a trusted terminal. Keep the policy, scans, SQLite store and exported patch outside the agent's workspace. Keep a separate database for each repository. Import evidence only from known workflows. Treat filenames and suggestions as data.

## Request a correction

    node src/cli.ts request --demo --target REQ-003

Use the requirement or finding ID displayed in the dashboard. A downloaded review request is a reference for a human. The CLI creates a more detailed proposal with candidate paths, affected task IDs and revalidation steps. The upstream orchestrator must enforce its approved scope and persistent retry counts. Automatic execution is disabled. Unknown outcomes, absent paths or exhausted retries escalate. Three retries are allowed for regular work and five for designated reasoning roles, after the first attempt. A repeated request never authorizes a retry.

## Validate and record

Run from the review checkout. Replace example paths with trusted inputs. Use the same evidence flags for validation and approval.

    node src/cli.ts validate ../run --project ../repo --patch ../review.patch --proof ../proof.json --policy ../policy.json --aisoc ../scans.json
    node src/cli.ts decide ../run --project ../repo --patch ../review.patch --proof ../proof.json --policy ../policy.json --aisoc ../scans.json --db ../reviews.sqlite --action approve --note "Reviewed integration test results"
    node src/cli.ts decide ../run --db ../reviews.sqlite --action fix --target REQ-003 --note "Add a regression test for legacy records"
    node src/cli.ts history --db ../reviews.sqlite
    node src/cli.ts dashboard ../run --db ../reviews.sqlite --history

Validation returns 0 for eligibility, 2 for blocked and 1 for input errors. Eligibility is never automatic approval. Approval needs successful Orchestra gates, verified requirements, no outstanding issues or high findings, a trusted policy and a matching live snapshot. Review medium findings manually. The action and digest must be typed at an interactive terminal. Actions include approve, reject, comment and fix. The local receipt records the redacted report hash, policy and evidence binding through that report, action, note, snapshot and time. A changed report needs its own review. A receipt is a local annotation. It has no authenticated identity, cannot grant permission to agents, and cannot merge or deploy.

## Follow-up

Run the affected tests, integrated build and independent review in Orchestra. Repeat validation against the new run with fresh proof and scans. The dashboard reads static data at launch. Relaunch after changes. Historical reports and decisions never override current checks.

History lists the last 50 unique stored reports and up to 20 recent decisions per report. Reports are grouped by content hash. Repeated flags count reports, including different snapshots of the same workflow. Event span is elapsed time between available timestamps. Exports with --history include local notes. Do not share them without review.
