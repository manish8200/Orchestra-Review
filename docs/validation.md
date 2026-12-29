# MVP validation and scope

| Phase | Delivered | Remaining |
|---|---|---|
| 0 | Node CLI, v1 report type, proof schema, SQLite, local trust boundaries | External adapter SDK |
| 1 | Run, event, attempt, operation, decision, file and gate import, snapshot comparison, optional diff | Live capture, duration metrics and historical per-attempt files when absent upstream |
| 2 | Exact criterion links, stale evidence checks, executor result and command matching | Automatic mapping and authenticated per-case test output |
| 3 | Local dashboard, filters, linked details, timeline, offline HTML and JSON | Dedicated role-specific layouts and rendered browser accessibility testing |

A local run of manish8200/AI-Orchestra examples/sample_workflow.py used scripted agents with real Python unittest execution. It produced SUCCESS for five tasks. The imported snapshot matched on Linux. Without a mapping the criterion remained unverified. With test_subtract explicitly linked to the build operation and the exact command the criterion passed. This was a compatibility exercise with sample data.

The Node tests exercise the adapter, malformed input, stale and conflicting evidence, redaction, SQLite integrity, CLI, HTTP, workspace drift, Git patch attribution and DOM interactions. DOM tests use jsdom with modal and scrolling shims. No full browser rendering, Windows, macOS or remote CI run was verified.

Next work covers deeper review of behavior and architecture, AISOC policies, semantic conflicts, approved fixes with retry controls, additional adapters, analytics and release validation. The CLI never grants approvals or changes Orchestra retry behavior.
