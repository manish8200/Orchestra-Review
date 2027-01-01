# Engineering standards and AISOC

Pass a reviewed JSON policy to the CLI with `--policy examples/policy.json`. Keep the trusted copy outside the agent-writable workspace. Review the snapshot, approved base revision, patch and input provenance before accepting results. The checker evaluates records locally and never runs commands in imported content.

## Policy version 1

| Setting | Meaning |
| --- | --- |
| `version` | Required integer 1 |
| `requiredChecks` | Nonempty array of unique source gate names, matched exactly. Add names such as `lint` or `api_compatibility` when the upstream integration actually records them. |
| `minimumChangedLineCoverage` | Optional percentage from 0 through 100. Applies only to changed executable lines. |
| `requireAISOC` | Required boolean. Set true to require one scan per non-deleted path in the supplied patch. |
| `blockAt` | Optional minimum detection severity, LOW, MEDIUM, HIGH (default) or CRITICAL. |
| `coverageExceptions` | Optional list of `{"workflowId", "reason", "expires"}`. Accepts a measured coverage shortfall for that one workflow until the given time, such as `2027-02-01T00:00:00Z`. The check detail records the reason. It does not cover missing or stale coverage, or any other check. |
| `aisocPolicyVersion` | Optional exact approved AISOC policy version. Pin this for reproducible checks. |

Every policy check must be verified to pass. The snapshot gate and evidence for every requirement are always required. Missing, duplicated or skipped source gates cannot satisfy policy. A requirement link verifies consistency with an executor record. Inspect actual test coverage separately. A successful source gate is a recorded result and can be inaccurate. An unverified mandatory check needs evidence. A stale check needs a fresh run. A failed check needs remediation. An AISOC approval request must be resolved independently. Supplying a policy never grants approval.

## Evidence

Supply a separate JSON file via `--aisoc` for changed-line counts and AISOC results. Use `--patch` for the reviewed diff and `--project` for a live comparison. This example shows the expected metadata, with placeholder IDs.

```json
{
  "workflowId": "wf-example",
  "snapshot": "validated-snapshot-from-orchestra",
  "coverage": { "covered": 43, "total": 50 },
  "scans": [
    {
      "path": "src/messages.ts",
      "decision": {
        "action": "allow",
        "destination": "external",
        "policyVersion": "approved-aisoc-policy-version",
        "riskLevel": "NONE",
        "detections": []
      }
    }
  ]
}
```

1. From trusted CI, compute covered and total changed executable lines for the reviewed diff. Omit coverage only when no minimum is configured. A zero denominator remains unverified. `orchestra-review review --lcov` computes these counts for you.
2. On that same snapshot run `aisoc scan --file src/messages.ts --destination external --json` for each applicable file. Preserve nonzero decisions for review. Extract the fields in the example and each detection's `severity` from the JSON that [AISOC](https://www.npmjs.com/package/@manish8200/aisoc) prints. Keep reports and raw output private. Discard `sanitizedContent`, descriptions, reasons and other free text.
3. Bind the results to the workflow ID and validated snapshot. Use repository-relative paths with forward slashes. The adapter checks exact path membership against the supplied patch, ignoring explicit Git deletions. Empty patches and deletion-only patches require manual review. Missing evidence, mismatched IDs or mixed policy versions cannot pass.

AISOC block and redact decisions always fail. An approval requirement stays open. A detection meeting the configured threshold fails even with an allow decision. An aggregate risk level at or above the threshold also fails. Scan metadata is unsigned. A matching wrapper cannot prove file contents, patch completeness, scanner execution or the accuracy of the supplied counts. Use a trusted evidence producer and review excluded or untracked files separately.

## Live AISOC scans

For AI Orchestra workflow directories, use `--aisoc-cli /absolute/path/to/node_modules/@manish8200/aisoc/dist/aisoc.mjs` with `--project`, `--patch` and `--policy`. Install `@manish8200/aisoc@0.5.2` in a trusted directory outside the reviewed project and initialize its policy with `aisoc init` first. Keep the AISOC config and audit database outside agent-controlled directories. For tests, set `ORCHESTRA_TEST_AISOC` to this same absolute CLI path to enable the optional live integration test.

The scanner checks the bundled CLI digest against the pinned 0.5.2 artifact and compares the live project with the validated snapshot before and after scanning. Use a stable checkout without concurrent writers. These comparisons cannot rule out transient modifications. The supplied patch determines scope. Confirm its completeness separately. The scanner rejects symlinks, hard-linked inputs and paths outside snapshot coverage. Explicit deletions must be absent on disk. The limit is 250 patch entries, 10 seconds per scan, 120 seconds for the scan loop and 1 MiB of output per process.

Each external-destination decision is computed locally using the installed policy. AISOC may write its own audit metadata. Orchestra Review retains only path and decision metadata and checks exit codes against the returned action. Configuration errors, inconsistent versions, process failures and malformed results stop evaluation. No coverage measurements are generated by AISOC.
