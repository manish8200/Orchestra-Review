import { test } from 'node:test';
import assert from 'node:assert/strict';
import { review } from '../src/review.ts';

function fixture() {
  const criterion = 'Subtract 3 from 5';
  const run = {kind:'test', command:'python -m unittest -q', exit_code:0};
  const executor = {
    task_id:'run', operation_id:'attempt2', role:'executor', attempts:2, status:'done',
    result:{task_id:'run', agent:'orchestra-executor', status:'success', evidence:[run]}
  };
  const state = {
    workflow_id:'wf-1', requirement:'Implement subtract', acceptance_criteria:[criterion],
    acceptance_met:[criterion], snapshots:{validated:'abc'}, gates:{snapshot:{passed:true, skipped:false}},
    tasks:{
      dev:{task_id:'dev', role:'developer', status:'done', acceptance_criteria:[criterion],
        result:{files_affected:['calc.py', {path:'calc.py'}]}}, run:executor
    },
    evidence:[{...run, task:'run', operation_id:'attempt2'}]
  };
  const link = {criterion, task:'run', operation:'attempt2', command:run.command, test:'test_subtract'};
  const proof = {workflowId:'wf-1', snapshot:'abc', links:[link]};
  return {state, proof, executor, link, run};
}

test('projects file attribution, attempts, exact criterion, executor and timeline', () => {
  const {state, proof} = fixture();
  const events = [{workflow_id:'wf-1', ts:'2026-01-01', task_id:'run', event:'task_end', result:'success'}];
  const before = structuredClone(state);
  const r = review(state, events, proof);
  assert.deepEqual(state,before);
  assert.equal(r.requirements[0].status,'verified');
  assert.deepEqual(r.requirements[0].tasks,['dev','run']);
  assert.deepEqual(r.tasks[0].files,['calc.py']);
  assert.equal(r.tasks[1].attempts,2);
  assert.equal(r.events[0].detail,'success');
  assert.deepEqual(r.issues,[]);
});

test('acceptance and command records alone cannot prove requirement coverage', () => {
  const {state, proof, link} = fixture();
  assert.equal(review(state,[]).requirements[0].status,'unverified');
  state.acceptance_met = [];
  assert.equal(review(state,[],proof).requirements[0].status,'review');
  link.criterion += ' extra';
  assert.equal(review(state,[],proof).requirements[0].status,'unverified');
});

test('mismatched evidence, malformed zero and superseded attempts fail closed', () => {
  const {state, proof, executor, run} = fixture();
  const status = () => review(state,[],proof).requirements[0].status;
  executor.role = 'developer';
  assert.equal(status(),'unverified');
  executor.role = 'executor';
  state.evidence[0].operation_id = 'attempt1';
  assert.equal(status(),'unverified');
  state.evidence[0].operation_id = 'attempt2';
  Object.assign(run,{exit_code:false});
  assert.equal(status(),'unverified');
  run.exit_code = 1;
  assert.equal(status(),'failed');
  executor.operation_id = 'attempt3';
  assert.equal(status(),'stale');
});

test('skipped, changed and mismatched snapshots never verify', () => {
  const {state, proof} = fixture();
  state.gates.snapshot.skipped = true;
  assert.equal(review(state,[],proof).requirements[0].status,'unverified');
  state.gates.snapshot.skipped = false;
  assert.equal(review(state,[],{...proof,workflowId:'wf-2'}).requirements[0].status,'stale');
  assert.equal(review(state,[],{...proof,snapshot:'def'}).requirements[0].status,'stale');
  state.gates.snapshot.passed = false;
  assert.equal(review(state,[],proof).requirements[0].status,'stale');
});

test('every explicit link must pass and unknown operations remain visible', () => {
  const {state, proof, link, executor} = fixture();
  proof.links.push({...link, command:'another test'});
  assert.equal(review(state,[],proof).requirements[0].status,'unverified');
  executor.status = 'unknown';
  const r = review(state,[],proof);
  assert.ok(r.issues.some(s => s.includes('unknown')));
  assert.equal(r.requirements[0].status,'unverified');
});

test('rejects ambiguous identity, malformed state and cross-workflow logs', () => {
  const {state, proof} = fixture();
  assert.throws(() => review(null,[]));
  assert.throws(() => review(state,[{workflow_id:'wf-2'}]),/workflow mismatch/);
  assert.throws(() => review(state,[],{...proof,links:[{}]}),/criterion/);
  state.acceptance_criteria.push(state.acceptance_criteria[0]);
  assert.throws(() => review(state,[]),/Duplicate/);
});

test('findings keep their wording whatever the field is called', () => {
  const {state, proof} = fixture();
  const dev:any = state.tasks.dev;
  dev.result.findings = [{id:'F1', severity:'INFORMATIONAL', text:'syntax check only'}, {severity:'HIGH', text:'key in log'},
    {id:'F3', severity:'INFORMATIONAL', type:'verification', statement:'all tests pass', evidence_ref:'E2'}, {severity:'LOW', category:'tests', file:'a.js'}];
  const r = review(state,[],proof);
  assert.equal(r.findings![0].detail,'INFORMATIONAL · syntax check only');
  assert.deepEqual(r.findings!.slice(1,3).map(f => f.detail),['INFORMATIONAL · all tests pass','LOW · tests']);
  assert.deepEqual(r.issues,['dev · HIGH · key in log']);
});

test('only serious findings and objections stop a review, the rest stay visible', () => {
  const {state, proof} = fixture();
  const dev:any = state.tasks.dev, run:any = state;
  dev.result.findings = [{severity:'INFORMATIONAL', description:'naming'}, 'plain note', {severity:'high', title:'leak'}];
  run.objections = [{severity:'LOW', decision_challenged:'layout'}, {severity:'CRITICAL', decision_challenged:'storage'},
    {decision_challenged:'unrated'}, {severity:'HIGH', decision_challenged:'closed', resolved:true}];
  const r = review(state,[],proof);
  assert.deepEqual(r.issues,['dev · high · leak','Open objection · storage','Open objection · unrated']);
  assert.deepEqual(r.findings!.map(f => [f.id, f.severity]),
    [['note-dev-0','low'],['note-dev-1','medium'],['note-objection-0','low']]);
  run.finding_resolutions = {'dev#2':{}};
  assert.ok(!review(state,[],proof).issues.some(i => i.includes('leak')));
});
