# Importing external activity

These local adapters turn exported metadata into a common review. Try the synthetic examples from the repository root.

```sh
node src/cli.ts report examples/providers/codex.jsonl --provider codex
node src/cli.ts report examples/providers/claude-code.jsonl --provider claude-code
node src/cli.ts report examples/providers/cursor.jsonl --provider cursor
node src/cli.ts report examples/providers/github-actions.json --provider github-actions
node src/cli.ts report examples/providers/custom.json --provider custom
```

Each import covers one run, thread, conversation or session. For the first three formats, supply one JSON object per line or a JSON array. Other formats use a single JSON object. The parser accepts up to 16 MiB and 50,000 records per list. Individual file readers may impose stricter limits.

| Provider | Accepted metadata | Interpretation |
|---|---|---|
| [Codex](https://developers.openai.com/codex/noninteractive) | Non-interactive JSON events with a thread_id and typed items | Completed file_change items can report paths. A failed item, nonzero command exit or failed turn surfaces as a failure. |
| [Claude Code](https://code.claude.com/docs/en/headless) | Stream JSON records with session_id or [hook](https://code.claude.com/docs/en/hooks) records | Tool requests are observations. A failed tool result is a separate event linked by operation ID. A PostToolUse edit path is retained only if a trusted exporter explicitly sets is_error to false. |
| [Cursor](https://cursor.com/docs/agent/hooks) | Hook records with conversation_id and hook_event_name | afterFileEdit and afterTabFileEdit report paths. Generation IDs label related activity. Absolute paths may differ from a relative Git diff. |
| [GitHub Actions](https://docs.github.com/en/rest/actions/workflow-jobs) | Jobs response with jobs, job IDs and run IDs | A successful completed job appears as done. Steps appear in the timeline. Combine all pages for the same run before import. |
| Custom | Local JSON with id and tasks | The producer declares task metadata. Approval, snapshot, checks and decisions are discarded. |

## SDK example

Use this TypeScript in the source checkout with Node 24.12 or later.

```ts
import { adapt } from './src/adapters.ts'
import { redact } from './src/storage.ts'

const report = redact(adapt('custom', {
  id: 'run-16',
  title: 'Update the message formatter',
  tasks: [{
    id: 'task-3', role: 'developer', status: 'done',
    objective: 'Format labels', attempts: 1, files: ['src/formatter.ts'],
    thread: 'worker-1', operation: 'op-8'
  }],
  events: [{ task: 'task-3', kind: 'edit', timestamp: '2026-12-29T08:00:00Z' }]
}))
console.log(report.tasks)
```

Each task needs a unique id and role. Optional fields include parent, thread, operation, objective, files, attempts and status. Recognized custom statuses are done, failed, running and pending. A missing attempt count displays as zero recorded attempts. Unknown statuses remain unknown. Events require kind. Any supplied task ID must exist in the same export. For textual input call `adapt(provider, parseProviderInput(provider, text))` with both functions imported from the adapters module.

## Trust and privacy

An imported observation can represent one tool action, not necessarily a separate agent. Thread metadata comes from the source session, agent or generation. Do not infer the number of agents from the task count. Missing timestamps stay blank. Unknown event types provide timeline metadata only. A job status or successful tool call does not establish requirement coverage. External reports have an unverified provenance check, an empty validated snapshot and no approvals.

Keep raw logs outside the repository. Prefer filtered metadata exports. The adapters omit shell command bodies, message text, edit contents and tool outputs. Free-form titles, paths, identifiers and job names can still contain sensitive data. Inspect any export before sharing it. The examples test the supported input shapes without installing hooks, reading IDE state or starting agents. Provider upgrades can change these shapes.
