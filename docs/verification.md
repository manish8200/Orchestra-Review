# Reading a verification result

The importer reads an AI Orchestra workflow directory containing `state.json` and an optional `events.jsonl`. Each log entry must identify the same workflow. The report preserves upstream verdicts and gate results, recorded decisions, task roles, explicit parent and thread IDs where supplied, attempt counts and reported file paths. An attempt count includes the initial execution. File lists come from agent results. By default the importer only examines saved records. Add `--project <root>` to compare the local working tree with the validated snapshot once at import time. A mismatch marks previously verified criteria stale. A skipped gate is displayed as unverified.

## Linking a requirement to a test

An optional proof file supplied via `--proof <file>` records a reviewer's mapping. For example, if the executor ran a suite containing a subtraction test, supply the following structure with the actual workflow, validated snapshot and operation IDs.

```json
{
  "workflowId": "wf-1",
  "snapshot": "abc",
  "links": [{
    "criterion": "Subtract 3 from 5",
    "task": "run",
    "operation": "attempt2",
    "command": "python -m unittest -q",
    "test": "test_subtract"
  }]
}
```

Use the exact text from `acceptance_criteria`, the executor's task ID and current `operation_id`, the command in the executor's test record and a label identifying the test case. Use one link per required test. Requirement numbers are display positions within a run. Duplicate workflow criteria are rejected to avoid mapping a test to the wrong entry.

A **verified** criterion requires all of the following.

- The criterion appears in `acceptance_met` and has at least one explicit link.
- The workflow ID and validated snapshot match the proof. The imported snapshot gate passed without a skip. A recorded current snapshot must match as well.
- Every linked task is a completed executor task with a successful matching agent result and no recorded blocking issues.
- For each linked operation the exact test command occurs both in the task result and in the workflow evidence for that task and attempt. Every matching exit code is numeric zero.

A failed test or executor result is **failed**. A changed snapshot, workflow mismatch or superseded attempt is **stale**. Missing or inconclusive evidence is **unverified**. Passing evidence without recorded acceptance requires **review**. These states apply per criterion. Always check other gates and open issues before accepting any work.

## Limits

The review checks consistency among supplied records. Anyone able to edit the files could fabricate matching records. The test label is supplied by the reviewer. A successful suite command alone cannot establish that a named test ran, that it covered the business requirement, or that it executed on the linked snapshot. Confirm those points against trusted test output and the tested revision. Re-run validation and import fresh evidence after any change. Importing a workflow never executes the commands in its records and never grants approval.
