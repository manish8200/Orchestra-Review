import type { Review, Status } from "./types.ts";
// Read-only projection of AI Orchestra's state.json and events.jsonl.
// Do not forward arbitrary state fields (config, tool output, credentials) to the UI.
type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function record(value: unknown, name: string): RecordValue {
  if (!isRecord(value)) throw new Error('Expected object for ' + name);
  return value;
}

function array(value: unknown, name: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('Expected array for ' + name);
  return value;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function required(value: unknown, name: string): string {
  if (!str(value).trim()) throw new Error('Expected nonempty string for ' + name);
  return str(value);
}

function strings(value: unknown, name: string): string[] {
  return array(value, name).map(item => required(item, name));
}

function taskView(id: string, t: RecordValue, workflow: string): Review['tasks'][number] {
  if (!id.trim() || (t.task_id !== undefined && t.task_id !== id) ||
      (t.workflow_id !== undefined && t.workflow_id !== workflow)) throw new Error('Mismatched task identity');
  const attempts = t.attempts === undefined ? 0 : t.attempts;
  if (typeof attempts !== 'number' || !Number.isSafeInteger(attempts) || attempts < 0)
    throw new Error('Invalid attempt count');
  const result = record(t.result ?? {}, 'task result');
  const files = array(result.files_affected, 'files_affected').map(f =>
    required(isRecord(f) ? f.path : f, 'file path'));
  return {
    id, role: required(t.role, 'task role'), objective: str(t.objective), status: required(t.status, 'task status'),
    attempts, files: [...new Set(files)], parent: str(t.parent_task_id) || str(t.parent) || undefined,
    thread: str(t.thread_id) || undefined, operation: str(t.operation_id) || undefined
  };
}

function parseLinks(proof: unknown) {
  if (proof === undefined) return;
  const p = record(proof, 'proof');
  if (!Array.isArray(p.links)) throw new Error('Proof requires links');
  return {
    workflowId: required(p.workflowId, 'workflowId'),
    snapshot: required(p.snapshot, 'snapshot'),
    links: p.links.map(value => {
      const l = record(value, 'proof link');
      return {
        criterion: required(l.criterion, 'criterion'), task: required(l.task, 'task'),
        operation: required(l.operation, 'operation'), command: required(l.command, 'command'),
        test: required(l.test, 'test')
      };
    })
  };
}

type Link = NonNullable<ReturnType<typeof parseLinks>>['links'][number];
type Finding = {status: Status, reason: string};
type Note = NonNullable<Review['findings']>[number];

// AI Orchestra stores every agent remark as a finding. Only CRITICAL and HIGH ones stop a review.
const isBlocking = (severity: string) => ['CRITICAL', 'HIGH'].includes(severity.toUpperCase());

function note(id: string, title: string, severity: string, tasks: string[], detail: string): Note {
  const minor = ['LOW', 'INFO', 'INFORMATIONAL'].includes(severity.toUpperCase());
  return {
    id, title, severity: minor ? 'low' : 'medium', detail, tasks, paths: [], evidence: [],
    recommendation: 'Read this note before deciding. It does not block approval.'
  };
}

// Agents name the text of a finding freely, so fall back to its longest text value.
function wording(f: RecordValue): string {
  const known = f.title || f.description || f.reason || f.message;
  if (known) return str(known);
  const other = Object.entries(f).filter(([key]) => !['id', 'severity', 'type', 'category', 'file', 'path'].includes(key))
    .map(([, value]) => str(value)).sort((a, b) => b.length - a.length)[0];
  return other || str(f.category);
}

function inspect(link: Link, task: RecordValue | undefined, evidence: RecordValue[]): Finding {
  if (!task || task.role !== 'executor' || !str(task.operation_id).trim())
    return {status: 'unverified', reason: 'No executor attempt for this link.'};
  if (task.operation_id !== link.operation)
    return {status: 'stale', reason: 'The linked attempt has been superseded.'};
  const result = isRecord(task.result) ? task.result : {};
  if (result.task_id !== link.task || result.agent !== 'orchestra-executor')
    return {status: 'unverified', reason: 'Missing or mismatched executor result.'};
  const matches = (e: unknown): e is RecordValue =>
    isRecord(e) && e.kind === 'test' && e.command === link.command;
  const reported = array(result.evidence, 'executor evidence').filter(matches);
  const recorded = evidence.filter(e => e.task === link.task && e.operation_id === link.operation && matches(e));
  const all = [...reported, ...recorded];
  if (task.status === 'failed' || result.status === 'failed' ||
      all.some(e => Number.isInteger(e.exit_code) && e.exit_code !== 0))
    return {status: 'failed', reason: 'The linked test or executor task failed.'};
  if (task.status !== 'done' || result.status !== 'success' || array(result.blocking_issues, 'blocking_issues').length)
    return {status: 'unverified', reason: 'The executor has no successful final result.'};
  if (!reported.length || !recorded.length || all.some(e => e.exit_code !== 0))
    return {status: 'unverified', reason: 'Test command missing or exit codes inconclusive.'};
  return {status: 'verified', reason: 'Recorded executor test passed on the linked attempt.'};
}

export function review(state: unknown, events: unknown[], proof?: unknown): Review {
  const s = record(state, 'workflow');
  const id = required(s.workflow_id, 'workflow_id');
  const title = required(s.requirement, 'requirement');
  const tasks = new Map(Object.entries(record(s.tasks, 'tasks')).map(([k, t]) => [k, record(t, 'task')]));
  const rows = [...tasks].map(([k, t]) => taskView(k, t, id));
  const evidence = array(s.evidence, 'evidence').map(e => record(e, 'evidence entry'));
  const gates = record(s.gates ?? {}, 'gates');
  const snapshots = record(s.snapshots ?? {}, 'snapshots');
  const snapshot = str(snapshots.validated);
  const criteria = strings(s.acceptance_criteria, 'acceptance_criteria');
  if (new Set(criteria).size !== criteria.length) throw new Error('Duplicate acceptance criteria are ambiguous');
  const met = new Set(strings(s.acceptance_met, 'acceptance_met'));
  const mapping = parseLinks(proof);
  const issues: string[] = [];
  const notes: Note[] = [];
  const checks: Review['checks'] = Object.entries(gates).map(([name, raw]) => {
    const g = record(raw, 'gate');
    const status = g.passed === false ? 'failed' : g.passed !== true || g.skipped ? 'unverified' : 'verified';
    if (status === 'failed') issues.push('Failed gate · ' + name + ' — ' + str(g.detail));
    return {name, status, detail: str(g.detail) || (g.skipped ? 'Skipped' : '')};
  });
  if (!checks.length) issues.push('No Orchestra quality gates recorded.');
  if (!criteria.length) issues.push('No workflow acceptance criteria recorded.');
  if (mapping?.links.some(link => !criteria.includes(link.criterion)))
    issues.push('Proof contains links outside the recorded acceptance criteria.');
  const resolutions = record(s.finding_resolutions ?? {}, 'finding_resolutions');
  for (const row of rows) {
    if (row.status !== 'done') issues.push(row.id + ' · ' + row.status);
    const result = record(tasks.get(row.id)?.result ?? {}, 'result');
    array(result.findings, 'findings').forEach((f, i) => {
      if (Object.hasOwn(resolutions, row.id + '#' + i)) return;
      const detail = isRecord(f) ? [str(f.severity), wording(f)]
        .filter(Boolean).join(' · ') : str(f);
      const severity = isRecord(f) ? str(f.severity) : '';
      const text = detail || 'Finding ' + (i + 1);
      if (isBlocking(severity)) issues.push(row.id + ' · ' + text);
      else notes.push(note('note-' + row.id + '-' + i, 'Agent note', severity, [row.id], text));
    });
    for (const issue of array(result.blocking_issues, 'blocking_issues'))
      issues.push(row.id + ' · ' + (str(issue) || 'Blocking issue'));
  }
  array(s.objections, 'objections').filter(isRecord).forEach((objection, i) => {
    if (objection.resolved === true) return;
    const severity = str(objection.severity), text = str(objection.decision_challenged);
    // An objection without a severity cannot be judged minor.
    if (!severity || isBlocking(severity)) issues.push('Open objection · ' + text);
    else notes.push(note('note-objection-' + i, 'Open objection', severity, [], severity + ' · ' + text));
  });

  const requirements = criteria.map((text, i) => {
    const linked = mapping?.links.filter(l => l.criterion === text) ?? [];
    const owners = [...tasks].filter(([, t]) => strings(t.acceptance_criteria, 'task acceptance_criteria').includes(text))
      .map(([key]) => key);
    const summary = {
      id: 'REQ-' + String(i + 1).padStart(3, '0'), text,
      tasks: [...new Set([...owners, ...linked.map(l => l.task).filter(t => tasks.has(t))])],
      evidence: linked.map(l => l.test + ' · ' + l.task + ' / ' + l.operation + ' · ' + l.command)
    };
    const reasons: Finding[] = [];
    if (!linked.length) reasons.push({status:'unverified', reason:'No explicit test link for this criterion.'});
    else if (mapping?.workflowId !== id || mapping?.snapshot !== snapshot ||
        (snapshots.current !== undefined && snapshots.current !== snapshot) ||
        (isRecord(gates.snapshot) && gates.snapshot.passed === false))
      reasons.push({status:'stale', reason:'Workflow or snapshot does not match the validation record.'});
    else {
      if (!snapshot.trim() || !isRecord(gates.snapshot) || gates.snapshot.passed !== true || gates.snapshot.skipped)
        reasons.push({status:'unverified', reason:'Snapshot check unavailable or skipped.'});
      for (const link of linked) reasons.push(inspect(link, tasks.get(link.task), evidence));
    }
    if (!met.has(text)) reasons.push({status:'review', reason:'Orchestra did not record acceptance.'});
    const order: Status[] = ['failed', 'stale', 'unverified', 'review', 'verified'];
    const status = order.find(v => reasons.some(r => r.status === v))!;
    const reason = [...new Set(reasons.filter(r => r.status === status).map(r => r.reason))].join(' ');
    if (status !== 'verified') issues.push(summary.id + ' · ' + reason);
    return {...summary, status, reason};
  });
  const timeline = events.map(raw => {
    const e = record(raw, 'event');
    if (e.workflow_id !== id) throw new Error('Event workflow mismatch');
    return {
      time: required(e.ts, 'event time'), kind: required(e.event, 'event kind'), task: str(e.task_id),
      detail: [e.agent, e.action, e.result, e.error].map(str).filter(Boolean).join(' · ')
    };
  });
  const decisions = array(s.decisions, 'decisions').map(d => str(isRecord(d) ? d.text : d)).filter(Boolean);
  for (const a of array(s.approvals, 'approvals').filter(isRecord))
    decisions.push(['Approval', a.scope, a.by, a.at].map(str).filter(Boolean).join(' · '));
  return {
    version: 1, id, title, snapshot, profile: str(s.profile) || 'Unknown', verdict: str(s.verdict) || str(s.state) || 'Unknown',
    tasks: rows, events: timeline, checks, decisions, issues, requirements, findings: notes
  };
}
