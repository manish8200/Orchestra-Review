"""Creates an AI Orchestra run whose test step failed and prints its IDs."""
import json
from pathlib import Path
import sys

library, project, severity = sys.argv[1:4]
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(library).parent))
import orchestra_lib as lib  # noqa: E402


def result(task, role, **extra):
    return dict({'task_id': task, 'agent': lib.AGENT_NAMES[role], 'status': 'success', 'summary': 'done',
                 'findings': [], 'decisions': [], 'evidence': [], 'files_affected': [], 'blocking_issues': [],
                 'next_action': 'none', 'confidence_limits': 'fixture'}, **extra)


def task(name, role, paths, deps):
    return {'task_id': name, 'role': role, 'objective': 'work', 'allowed_paths': paths, 'acceptance_criteria': ['a'],
            'allowed_tools': ['Read'], 'limits': {}, 'output_schema': 'result', 'depends_on': deps}


root = Path(project).resolve()
(root / 'calc.py').write_text('x = 1\n')
wf = lib.Workflow.create(root, 'fixture', 'STANDARD')
for state in ('DISCOVERING', 'PLANNING'):
    wf.transition(state)
wf.data['acceptance_criteria'] = ['a']
wf.add_tasks([task('plan', 'planner', [], []), task('dev', 'developer', ['calc.py'], ['plan']),
              task('build', 'executor', [], ['dev'])])
findings = [] if severity == 'none' else [{'severity': severity, 'category': 'security', 'description': 'x'}]
wf.start_task('plan')
wf.finish_task('plan', result('plan', 'planner', findings=findings))
wf.transition('AWAITING_APPROVAL')
wf.record_approval('plan', note='fixture')
wf.transition('IMPLEMENTING')
wf.start_task('dev')
wf.finish_task('dev', result('dev', 'developer', files_affected=['calc.py']))
wf.transition('EXECUTING')
wf.start_task('build')
wf.finish_task('build', result('build', 'executor', status='failed', blocking_issues=['failed'],
                               evidence=[{'kind': 'test', 'command': 'test', 'exit_code': 1}]))
print(json.dumps({'workflow': wf.id, 'operation': wf.data['tasks']['build']['operation_id']}))
