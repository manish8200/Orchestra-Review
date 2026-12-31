"""Optional, local AI Orchestra integration. Does not invoke agents or shell commands."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import types

PINS = {
    '0141e067512a473808865d62eb1ee8ecbc9874ef3983e82b115975aff51e1bd3',  # 0.2.1
    '071ba271031ed0cc8cd18ddf82d96e0cc810666a4d68aecb0e72f7d57f88ff0e',  # 0.2.2
}


def require(condition):
    if not condition:
        raise ValueError('unsafe or ineligible operation')


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    for key in ['project', 'workflow', 'task', 'operation', 'library']:
        parser.add_argument('--' + key, required=True)
    parser.add_argument('--enqueue', action='store_true')
    a = parser.parse_args()
    for key in (a.workflow, a.task, a.operation):
        require(re.fullmatch(r'[A-Za-z0-9_-]{1,180}', key))
    root = Path(a.project).resolve(strict=True)
    source = Path(a.library).resolve(strict=True)
    require(source.is_file() and source.stat().st_size < 200000 and root not in source.parents)
    code = source.read_text(encoding='utf-8').rstrip()
    require(hashlib.sha256(code.encode()).hexdigest() in PINS)
    # Execute exactly the verified, normalized source with isolated Python imports.
    lib = types.ModuleType('orchestra_lib')
    exec(compile(code, str(source), 'exec'), lib.__dict__)
    run = root / '.orchestra' / 'state' / a.workflow
    for f in (run/'state.json', run/'events.jsonl'):
        require(f.resolve(strict=True) == f and f.is_file() and f.stat().st_nlink == 1)
    lock = root / '.orchestra' / 'cli.lock'
    require(not lock.is_symlink() and (not lock.exists() or (lock.is_file() and lock.stat().st_nlink == 1)))
    with lib.project_lock(root):
        wf = lib.Workflow.load(root, a.workflow)
        d = wf.data
        require(d['workflow_id'] == a.workflow and wf.state == 'EXECUTING')
        require(wf.has_approval('plan'))
        wf._require_approval_before_implementation()
        tasks = d['tasks']
        t = tasks[a.task]
        require(t['role'] == 'executor' and t['status'] == 'failed' and t['operation_id'] == a.operation)
        require(0 < t['attempts'] < min(4, wf.attempt_limit(t)))
        require(not any(x['status'] in lib.HALTED_TASK_STATES or x['status']=='running' or
                        x.get('parent_task_id') == a.task for x in tasks.values()))
        failed = [e for e in d['evidence'] if e.get('task') == a.task and
                  e.get('operation_id') == a.operation and e.get('kind') in ('build','test') and
                  type(e.get('exit_code')) is int and e['exit_code'] > 0]
        require(failed and t['result']['status']=='failed' and t['result']['agent']=='orchestra-executor')
        require(all(any(e.get('kind')==f['kind'] and e.get('command')==f.get('command') and
                        e.get('exit_code')==f['exit_code'] for e in t['result']['evidence']) for f in failed))
        require(not any(f.get('severity') in ('HIGH','CRITICAL') for item in tasks.values()
                        for f in (item.get('result') or {}).get('findings',[]) if isinstance(f,dict)))
        dev = [x for x in tasks.values() if x['role']=='developer' and x['status']=='done']
        require(len(dev)==1 and dev[0]['allowed_paths'])
        failure = 'Build failed' if failed[0]['kind']=='build' else 'Tests failed'
        fix = lib.remediation_task(wf, a.task, failure, 'developer')
        require(set(fix['allowed_paths']) == set(dev[0]['allowed_paths']))
        fix['allowed_tools'] = dev[0]['allowed_tools']
        fix['limits'] = dev[0]['limits']
        lib.validate_task(fix, d['config'])
        require(d['counters']['remediation_rounds'] < wf.limits['max_remediation_rounds'])
        if a.enqueue:
            decision = lib.decide_retry(wf, a.task, failure)
            require(decision['action']=='remediate' and decision['route']=='developer')
            wf.transition('REMEDIATING', reason='Review requested targeted correction')
            wf.add_tasks([fix])
        print(json.dumps({'status':'queued' if a.enqueue else 'preview', 'task':fix['task_id'],
                          'role':'developer', 'allowed_paths':fix['allowed_paths'],
                          'executionAuthorized':False}))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('Correction stopped. Inspect Orchestra state, scope, retry limits and library version before continuing.')
