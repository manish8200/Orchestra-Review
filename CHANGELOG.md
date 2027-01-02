# Changelog

## 0.9.0-alpha.7 (unreleased)

- `--aisoc-cli` and `review` accept AISOC 0.5.3 in place of 0.5.2. AISOC 0.5.3 only adds retries when its audit database is briefly locked, with no CLI or output changes.

## 0.9.0-alpha.6 (2027-01-01)

- `review` collects the evidence for a run in one command. It picks the latest finished run, builds the patch from a Git commit, finds AISOC, asks which test proves each requirement and opens the result.
- `review --lcov` calculates coverage of the changed lines. A changed code file missing from the report leaves coverage unverified.
- The dashboard opened by `review` shows the run's saved reviews, each with its snapshot, blocker count and decisions.
- A policy can accept a coverage shortfall for one workflow until a set time, with a recorded reason. Older versions reject a policy that uses this.
- `schedule register` and `--all` let one worker process the hook records of several projects.

## 0.9.0-alpha.5 (2027-01-01)

- `hooks install`, `status` and `uninstall` set up and remove the recorder reversibly, and `hooks test` checks it with synthetic events.
- `doctor` reports the local installation.
- The scheduled worker has a lease, retries and local notices, and `schedule resume` restarts it.
- `schedule watch` now stops after four failed cycles in a row until `schedule resume`.
- `--aisoc-cli` also checks the pinned AISOC `cli.mjs`.
- Agent findings show their wording instead of only a severity, whatever field the agent used.
- `correct` accepts the AI Orchestra 0.2.2 library as well as 0.2.1.

## 0.9.0-alpha.4 (2026-12-31)

- `--aisoc-cli` accepts forward slashes on Windows, and a failed live scan says whether to check the CLI path or the run.
- Agent findings that use a `text` field show their wording instead of only a severity.
- The README explains that approval needs a STANDARD or DEEP AI Orchestra run.

## 0.9.0-alpha.3 (2026-12-31)

- `init` and `policy validate` create and check a policy file.
- `hooks` prints configuration for Claude Code, Codex and Cursor.
- `schedule` runs reviews after a session ends, and `updates` checks npm for new versions when asked.
- `--aisoc-cli` runs AISOC scans on the supplied patch.
- `correct` queues one targeted fix in a failed AI Orchestra run.
- Releases can be published to npm from a GitHub release.

## 0.9.0-alpha.2 (2026-12-29)

- Only CRITICAL and HIGH agent findings and objections block approval. Lower or unrated findings are listed under Findings. An objection without a severity still blocks.
- A field moved within a file is no longer reported as a possible contract mismatch.
- Control characters from imported records are escaped in error messages and the approval prompt.
- Approval says when a run needs AI Orchestra 0.2.0 or later.
- Licensed under Apache-2.0.

## 0.9.0-alpha.1 (2026-12-29)

First public alpha.
