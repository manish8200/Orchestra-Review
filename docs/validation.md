# Validation and release readiness

This is an alpha for engineering review. Use Node.js 24.12 or later. Run npm ci --ignore-scripts, npm run check, npm test and npm run build. Test the compiled CLI with node dist/cli.js report --demo. Inspect npm pack --dry-run for packaging scope. The package targets the public npm registry with the alpha tag. Verify the packed tarball and distribution tags before announcing availability.

| Phase | Included | Remaining limitations |
|---|---|---|
| 0–3 | Local CLI, evidence, SQLite, requirements and dashboard | Unsigned inputs and manual test links |
| 4 | Function and complexity hints, paired Git hunks | Text heuristics, no whole-program analysis |
| 5 | Configurable gates, changed-line coverage and AISOC decision import | Pinned local AISOC 0.5.2 or trusted external evidence required |
| 6 | Overlap, contract mismatch, duplication and dependency checks | No reliable per-line agent attribution or proof of semantic equivalence |
| 7 | Local decisions, targeted requests, retry checks and fresh validation | Actual correction and test execution stay in Orchestra |
| 8 | Five import adapters, SDK and read-only MCP summary | Optional local hooks for Claude Code, Cursor and Codex require client setup |
| 9 | Local history, recurring flags, retry counts, failure counts and elapsed time | No billing estimates or semantic retrieval |
| 10 | Cross-platform check configuration, compiled CLI, package allowlist and smoke tests | Browser accessibility, load testing, independent security review and release sign-off remain |
| 11 | Project queue, scheduled review, scope-limited correction handoff and npm workflow | Requires a running worker, configured agent and release permissions |

A compatibility run of AI Orchestra's sample_workflow.py used scripted agents with Python unittest execution. It produced SUCCESS for five tasks. The imported snapshot matched on Linux. Without a mapping the criterion remained unverified. With test_subtract explicitly linked to the build operation and exact command the criterion passed. A skipped source scope check still prevents local approval.

The automated suite uses jsdom. A separate headless Chromium 158 smoke test passed on the offline export and loopback server with scripts enabled and disabled at desktop and mobile widths. Navigation, search, detail panels and JSON download worked with the review API blocked. Inspect remote checks on the exact PR commit before considering release.

A second run initialized a temporary Git repository before executing the sample. With a test mapping, matching patch and a test-only policy requiring build, tests and review, the CLI reported eligibility. Changing calc.py then produced a stale workspace and exit code 2. This exercise did not run a live AISOC scan.
