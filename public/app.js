'use strict';
const $ = selector => document.querySelector(selector);
function el(tag, cls, ...children) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children.filter(child => child != null));
  return node;
}
function button(cls, callback, ...children) {
  const node = el('button', cls, ...children);
  node.onclick = callback;
  return node;
}
const label = value => String(value).replaceAll('_', ' ').replaceAll('-', ' ').toLowerCase().replace(/^./, x => x.toUpperCase());
function tone(value) {
  switch (String(value).toLowerCase()) {
    case 'verified': case 'success': case 'done': case 'passed': case 'completed': return 'good';
    case 'failed': case 'blocked': case 'error': case 'critical': case 'high': return 'bad';
    case 'medium': case 'review': case 'stale': case 'pending': case 'warning': case 'needs_review': case 'unknown': case 'partial': return 'warn';
    default: return 'muted';
  }
}
const badge = value => el('span', 'badge ' + tone(value), label(value));
const panel = (title, ...items) => el('section', 'panel', el('h2', '', title), ...items);
const empty = text => el('p', 'empty', text);
const meta = (...items) => el('div', 'meta', ...items.filter(Boolean).map(item => el('span', '', item)));
function openDetails(title, ...items) {
  const heading = el('h2', '', title);
  heading.id = 'detail-heading';
  $('#details').replaceChildren(heading, ...items);
  const modal = $('dialog');
  if (!modal.open) {
    if (modal.showModal) modal.showModal();
    else modal.setAttribute('open','');
  }
  modal.scrollTop = 0;
}
$('dialog').onclick = event => {
  if(!event.currentTarget.close){
    if(event.target.closest('form')) {event.preventDefault();event.currentTarget.removeAttribute('open');}
    return;
  }
  if (event.target === $('dialog') && event.clientX < $('dialog').getBoundingClientRect().left) $('dialog').close();
};
function download(data,filename='orchestra-review.json') {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function render(data) {
  const {requirements, tasks, events, checks, issues, decisions} = data;
  const files = new Map();
  for (const task of tasks) for (const file of new Set(task.files.map(f=>f.replaceAll('\\','/')))) {
    if (!files.has(file)) files.set(file, []);
    files.get(file).push(task);
  }
  const patches=new Map((data.patch||[]).map(p=>[p.path,p.diff]));
  for(const path of patches.keys()) if(!files.has(path)) files.set(path,[]);
  const fileRows = Array.from(files, ([name, owners]) => ({name, owners, status: !owners.length ? 'unreported' : owners.length > 1 ? 'shared' : 'single task'}));
  const gaps = requirements.filter(r => r.status !== 'verified');
  const verified = requirements.length - gaps.length;
  const passing = checks.filter(c => c.status === 'verified').length;
  const pivot = (name, count, caption) => button('metric', () => navigate(name),
    el('strong', '', count), el('small', '', caption));
  const strip = el('div', 'strip');
  const groups = ['verified', 'failed', 'stale', 'review', 'unverified'];
  // A single SVG makes the proportional bar independent of inline CSS.
  const chart = document.createElementNS('http://www.w3.org/2000/svg','svg');
  chart.setAttribute('viewBox','0 0 ' + Math.max(1,requirements.length) + ' 1');
  chart.setAttribute('preserveAspectRatio','none');
  chart.setAttribute('aria-hidden','true');
  let offset = 0;
  for (const key of groups) {
    const count = requirements.filter(r => r.status === key).length;
    if (!count) continue;
    const segment = document.createElementNS(chart.namespaceURI, 'rect');
    segment.setAttribute('x', String(offset));
    segment.setAttribute('height','1');
    segment.setAttribute('width', String(count));
    segment.setAttribute('class',tone(key));
    chart.append(segment);
    offset += count;
  }
  strip.replaceChildren(chart);
  const summary = button('metric coverage', () => navigate('Requirements'),
    el('div', 'line', el('small', '', 'Requirements with passing evidence'), el('b', '', verified + ' / ' + requirements.length)), strip);
  $('#summary').replaceChildren(
    el('div', 'identity', el('code', '', data.id),badge(data.source||'archive'), el('span', '', label(data.profile) + ' profile')),
    el('h1', '', data.title),
    el('div', 'stats', summary, pivot('Overview', passing + '/' + checks.length, 'Checks passed'),
      pivot('Agents', tasks.length, 'Agent tasks'), pivot('Changes', files.size, 'File paths'),
      pivot('Timeline', events.length, 'Events'))
  );
  $('#export').disabled = false;
  $('#export').onclick = () => download(data);
  function row(title, status, detail, click) {
    const content = [el('div', 'grow', el('strong', '', title), detail), status ? badge(status) : null];
    return click ? button('row', click, ...content, el('span','arrow','›')) : el('div','row', ...content);
  }
  const eventRow = e => row(label(e.kind), null, el('div', '', meta(e.time, e.task), el('p', '', e.detail)));
  const taskRow = t => row(label(t.role), t.status, el('div', '', meta(t.id, t.thread, t.attempts + (t.attempts === 1 ? ' attempt' : ' attempts'), t.files.length + ' files'),
    el('p','',t.objective)), () => {
      const history = events.filter(e => e.task === t.id);
      openDetails(label(t.role), badge(t.status), el('p','', t.objective),
        meta(t.id, t.thread && 'Thread ' + t.thread, t.parent && 'Parent ' + t.parent, t.operation, t.attempts + (t.attempts === 1 ? ' attempt' : ' attempts')),
        panel('Reported changes', ...t.files.map(path => el('code', 'path', path)), !t.files.length ? empty('No files reported.') : null),
        panel('Task history', ...history.map(eventRow), !history.length ? empty('No linked events.') : null));
    });
  const findings=data.findings||[];
  const history=data.history||[];
  const requestButton = id => button('request', () => download({
    workflow:data.id, snapshot:data.snapshot, target:id, action:'review-request', executionAuthorized:false
  },'review-request.json'), 'Download review request');
  function comparePatch(diff) {
    const before=[], after=[];
    let inHunk=false;
    for(const line of diff.split('\n')){
      if(line.startsWith('@@'))inHunk=true;
      if(!inHunk)continue;
      if(!line.startsWith('+'))before.push(line);
      if(!line.startsWith('-'))after.push(line);
    }
    return el('div','split',panel('Before',el('pre','diff',before.join('\n'))),
      panel('After',el('pre','diff',after.join('\n'))));
  }
  const findingRow=f=>row(f.title,f.severity,meta(f.id,...f.paths),()=>{
    openDetails(f.title,badge(f.severity),el('p','',f.detail),meta(f.id,...f.tasks),
      panel('Evidence',...f.evidence.map(e=>el('code','path',e))),
      panel('Recommended check',el('p','decision',f.recommendation)),
      ...f.paths.filter(p=>patches.has(p)).map(p=>fileRow(fileRows.find(file=>file.name===p))),
      requestButton(f.id));
  });
  function trends(){
    if(!history.length)return empty('Use --history with a repository-specific --db to display saved reviews.');
    const counts=new Map();
    for(const run of history)for(const flag of run.flags)counts.set(flag,(counts.get(flag)||0)+1);
    const recurring=[...counts].filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]);
    const current=history[0], previous=history[1];
    const delta=previous?current.retries-previous.retries:0;
    return el('div','stack',panel('Recent activity',
      el('p','decision',history.length+' saved reports'+(previous?' · Retry change from previous report '+(delta>0?'+':'')+delta:'')),
      ...recurring.map(([flag,n])=>row(flag,null,meta(n+' reports'))),
      !recurring.length?empty('No repeated flags in the saved reports.'):null),
      panel('Review history',...history.map(h=>row(h.workflow,null,
        meta(h.time+' UTC',h.blockers?h.blockers+' blockers':'No blockers',h.snapshot?'Snapshot '+h.snapshot.slice(0,12):'No snapshot',h.verified+'/'+h.total+' requirements',h.retries+' retries',h.failures+' failures',
          h.durationSeconds===null?'Duration unavailable':h.durationSeconds+'s event span'),
        ()=>openDetails(h.workflow,el('code','path',h.hash),
          panel('Flags',...h.flags.map(x=>el('p','decision',x))),
          panel('Local decisions',...h.decisions.map(x=>el('p','decision',x))))))));
  }
  const reqRow = r => row(r.text, r.status, meta(r.id, r.tasks.length + ' tasks', r.evidence.length + ' evidence records'), () => {
    const related = tasks.filter(t => r.tasks.includes(t.id));
    openDetails(r.text, badge(r.status), meta(r.id), el('p','',r.reason),
      panel('Evidence', ...r.evidence.map(e => el('code','path',e)), !r.evidence.length ? empty('No evidence linked.') : null),
      requestButton(r.id), panel('Linked tasks', ...related.map(taskRow), !related.length ? empty('No tasks linked.') : null));
  });
  const fileRow = f => row(el('code','', f.name), f.status, meta(...f.owners.map(t => t.id + ' · ' + t.role)),
    () => openDetails(f.name, panel('Reported by', ...f.owners.map(taskRow), !f.owners.length ? empty('No reporting task.') : null),
      patches.has(f.name) ? comparePatch(patches.get(f.name)) : null, patches.has(f.name) ? panel('Supplied diff', el('pre','diff',patches.get(f.name))) : null));
  function overview() {
    const left = el('div','stack', panel('Needs attention',
      ...issues.filter(x => !/^(REQ-\d+ · |Failed gate · )/.test(x)).map(text => el('div','notice',text)),
      ...checks.filter(c => c.status !== 'verified').map(c => row(label(c.name),c.status,el('p','',c.detail))),
      ...gaps.map(reqRow),
      ...findings.filter(f=>f.severity!=='low').slice(0,5).map(findingRow),
      findings.length?button('request',()=>navigate('Findings'),'Review all findings ('+findings.length+')'):null,
      !requirements.length ? empty('No acceptance criteria recorded.') : null,
      !checks.length ? empty('No checks recorded.') : null,
      requirements.length && checks.length && !gaps.length && !issues.length && passing === checks.length ? empty('All listed checks and requirements are verified.') : null));
    if (decisions.length) left.append(panel('Recorded decisions', ...decisions.map(d => el('p','decision',d))));
    const right = el('div','stack', panel('Quality checks', ...checks.map(c => row(label(c.name), c.status,
      c.status === 'verified' && c.detail ? el('p','',c.detail) : null)), !checks.length ? empty('No checks recorded.') : null),
      panel('Source workflow', el('div','row', 'Source verdict', badge(data.verdict)),
        el('code','path', 'Snapshot · ' + (data.snapshot || 'Unavailable')),
        el('p','empty','Verification checks recorded commands and supplied test links. Confirm test coverage before approval.')));
    return el('div','columns', left, right);
  }
  function list(name, items, display, hint, key = 'status') {
    const input = el('input');
    input.type = 'search';
    input.placeholder = 'Search ' + name.toLowerCase() + '…';
    input.setAttribute('aria-label',input.placeholder);
    const filter = el('select');
    filter.setAttribute('aria-label','Filter ' + name.toLowerCase());
    filter.add(new Option('All ' + (key === 'kind' ? 'events' : name === 'Changes' ? 'files' : 'statuses'), ''));
    for (const value of new Set(items.map(i => i[key]))) filter.add(new Option(label(value), value));
    const results = el('section','panel');
    const count = el('small','');
    count.setAttribute('aria-live','polite');
    let limit;
    function update(reset = true) {
      if (reset) limit = 50;
      const term = input.value.toLowerCase().trim();
      const matches = items.filter(i => (!filter.value || filter.value === i[key]) && (!term || JSON.stringify(i).toLowerCase().includes(term)));
      count.textContent = matches.length + ' of ' + items.length;
      results.replaceChildren(...matches.slice(0,limit).map(display));
      if (!matches.length) results.append(empty(items.length ? 'No matches. Try another filter.' : 'No records available.'));
      if (matches.length > limit) results.append(button('more', () => { limit += 50; update(false); }, 'Show more'));
    }
    input.oninput = filter.onchange = () => update();
    update();
    return el('div','', el('div','tools', input, filter, count), el('p','hint',hint), results);
  }
  const views = {
    Overview: overview,
    Requirements: () => list('Requirements', requirements, reqRow, 'Select a requirement to inspect its evidence and linked tasks.'),
    Findings: () => list('Findings',findings,findingRow,'These are local observations. Inspect the evidence before treating one as a defect.','severity'),
    History: trends,
    Agents: () => list('Agents', tasks, taskRow, 'Select a task to see its operation, reported changes and event history.'),
    Changes: () => list('Changes', fileRows, fileRow, data.patch ? 'Select a path to inspect the supplied diff. Confirm that its baseline matches this run.' : 'Agent-reported paths only. Add --patch to compare a Git diff.'),
    Timeline: () => list('Timeline', events, eventRow, 'Workflow events in recorded order.', 'kind')
  };
  const tabs = new Map();
  function navigate(name) {
    for (const [key, tab] of tabs) tab.setAttribute('aria-current', key === name ? 'page' : 'false');
    $('#view').replaceChildren(views[name]());
    tabs.get(name).scrollIntoView?.({block:'nearest', inline:'nearest'});
  }
  for (const name of Object.keys(views)) {
    const tab = button('', () => navigate(name), name);
    tabs.set(name, tab);
    $('nav').append(tab);
  }
  navigate('Overview');
  $('main').hidden=false;
  $('#export').hidden=false;
  $('#fallback')?.remove();
}
const embedded=$('#review-data');
if(embedded){
  try {
    render(JSON.parse(embedded.textContent));
    embedded.remove();
  } catch {
    const note=el('p','notice','Interactive features are unavailable. The review summary is shown below.');
    $('#fallback')?.prepend(note);
  }
}
