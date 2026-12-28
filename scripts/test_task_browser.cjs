const assert = require('node:assert/strict');
const {readFileSync, writeFileSync} = require('node:fs');
const {dirname, join, relative, resolve, sep} = require('node:path');

function port(value) {
  assert.match(value || '', /^\d{4,5}$/);
  assert.ok(Number(value) <= 65535);
  return Number(value);
}

(async () => {
  const origin = 'http://127.0.0.1:' + port(process.argv[2]);
  const debuggerOrigin = 'http://127.0.0.1:' + port(process.argv[3]);
  const health = await (await fetch(origin + '/api/health')).json();
  const root = resolve(__dirname, '..');
  const installation = process.argv[4] ? resolve(process.argv[4]) : root;
  assert.equal(relative(installation, health.installation), '');
  assert.deepEqual(relative(root, health.data_dir).split(sep).slice(0, 2), ['.local', 'dev-runs']);
  assert.equal(relative(root, health.data_dir).split(sep).length, 4);
  const target = await (await fetch(debuggerOrigin + '/json/new?about:blank', {method:'PUT'})).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map(), errors = [];
  let callId = 0;
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, {once:true});
    socket.addEventListener('error', reject, {once:true});
  });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const {resolve, reject} = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++callId;
    pending.set(id, {resolve, reject});
    socket.send(JSON.stringify({id, method, params}));
  });
  try {
    const js = async expression => {
      const result = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const until = async expression => {
      for (let attempt = 0; attempt < 40; attempt++) {
        if (await js(expression)) return;
        await new Promise(resolve => setTimeout(resolve, 110));
      }
      throw new Error('Timed out: ' + expression);
    };
    const size = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile});
    const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const rightClick = async selector => {
      const {x, y, hit, target} = await js(`(() => {
        const row=document.querySelector(${JSON.stringify(selector)});
        row.scrollIntoView({block:'center',behavior:'instant'});
        const rect=row.getBoundingClientRect();
        const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
        const pointed=document.elementFromPoint(x,y);
        return {x,y,hit:row.contains(pointed),target:pointed?.className};
      })()`);
      assert.ok(hit, `Right click on ${selector} hit ${target} at ${x},${y}`);
      await send('Input.dispatchMouseEvent', {type:'mousePressed',button:'right',buttons:2,clickCount:1,x,y});
      await send('Input.dispatchMouseEvent', {type:'mouseReleased',button:'right',clickCount:1,x,y});
      await until('!!document.querySelector("#workbench-action-menu button")');
    };
    const screenshot = async name => {
      const result = await send('Page.captureScreenshot', {format:'png', fromSurface:true});
      writeFileSync(join(dirname(health.data_dir), name + '.png'), Buffer.from(result.data, 'base64'));
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await size(1440, 900);
    await send('Page.navigate', {url:origin + '/'});
    await until('typeof state !== "undefined" && !!state.data?.tasks');
    const fixture = await js(`(async () => {
      const now = localDate(new Date());
      const earlier = addDays(now, -3);
      const run = Date.now().toString().slice(-5);
      const first = await api('/api/tasks', {method:'POST', body:{title:'整理项目验收材料 ' + run, planned_date:now, important:0, urgent:0}});
      const second = await api('/api/tasks', {method:'POST', body:{title:'确认本周工作安排 ' + run, planned_date:now}});
      const goal = await api('/api/goals', {method:'POST', body:{title:'验证保留目标', week_start:weekOf(now)}});
      const historic = await api('/api/tasks', {method:'POST', body:{title:'核对上周会议结论 ' + run, planned_date:earlier, goal_id:goal.id, followup_date:earlier, status:'等待反馈'}});
      await load();
      return {now, earlier, first:first.id, second:second.id, historic:historic.id, goal:goal.id};
    })()`);
    const {first, second, historic, now, earlier, goal} = fixture;
    const card = `[data-task-id="${first}"]`;
    const input = '#subtask-input-' + first;
    const secondInput = '#subtask-input-' + second;
    // Home quick-compose is always visible (permanent), never hidden on load, outside click, or submit.
    assert.equal(await js('!!document.querySelector("#quick-opener")'), false);
    assert.equal(await js('document.querySelector("#quick-entry").hidden'), false);
    assert.deepEqual(await js('Array.from(document.querySelectorAll(".quadrant .quad-label span:last-child")).map(el=>el.textContent.trim())'), ['必办推进','深度攻坚','等待跟进','顺手杂事']);
    await js('document.documentElement.dataset.theme="celadon"; document.querySelector("#quick-title").focus()');
    const focusStyle = await js('(() => { const s=getComputedStyle(document.querySelector("#quick-title")); return {outlineStyle:s.outlineStyle, boxShadow:s.boxShadow}; })()');
    assert.equal(focusStyle.outlineStyle, 'none', JSON.stringify(focusStyle));
    assert.ok(focusStyle.boxShadow && focusStyle.boxShadow !== 'none', JSON.stringify(focusStyle));
    await screenshot('home-celadon-focused');
    await js('document.documentElement.dataset.theme="tahoe"');
    await click('#page-title');
    assert.equal(await js('document.querySelector("#quick-entry").hidden'), false);
    await js('document.querySelector("#quick-title").focus()');
    await send('Input.insertText', {text:'保留已输入的主事项'});
    await click('#page-title');
    assert.equal(await js('document.querySelector("#quick-title").value'), '保留已输入的主事项');
    assert.equal(await js('document.querySelector("#quick-entry").hidden'), false);
    await click('#quick-form [type=submit]');
    await until('document.querySelector("#quick-title").value === "" && !document.querySelector("#quick-entry").hidden && state.data.tasks.some(item=>item.title==="保留已输入的主事项")');

    const quadrantOpener = '[data-action="quadrant-add"][data-q="10"]';
    await click(quadrantOpener);
    await until('!!document.querySelector("#quadrant-title-10")');
    await click('#page-title');
    assert.equal(await js('!!document.querySelector("#quadrant-title-10")'), false);
    await click(quadrantOpener);
    await until('document.activeElement.id==="quadrant-title-10"');
    await send('Input.insertText', {text:'用回车添加到当前象限'});
    await click('#page-title');
    assert.equal(await js('document.querySelector("#quadrant-title-10").value'), '用回车添加到当前象限');
    await js('document.querySelector("#quadrant-title-10").focus()');
    await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13});
    await send('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13});
    await until('!document.querySelector("#quadrant-title-10") && state.data.tasks.some(item=>item.title==="用回车添加到当前象限")');

    await click('#subtask-add-' + first);
    await until(`!!document.querySelector('${input}')`);
    await click('#page-title');
    assert.equal(await js(`!!document.querySelector('${input}')`),false);
    await click('#subtask-add-' + first);
    await until(`document.activeElement?.id === '${input.slice(1)}'`);
    assert.equal(await js('!!document.querySelector("dialog[open]")'), false);
    await send('Input.insertText', {text:'汇总核心交付记录'});
    await click('#page-title');
    assert.equal(await js(`document.querySelector('${input}').value`),'汇总核心交付记录');
    await js(`document.querySelector('${input}').focus()`);
    await js(`document.querySelector('${input}').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}))`);
    assert.equal(await js(`document.querySelector('${input}').value`), '汇总核心交付记录');
    assert.equal(await js('!window.dispatchEvent(new Event("beforeunload",{cancelable:true}))'), true);
    await js('window.requestLog=[]; window.originalFetch=window.fetch; window.fetch=(url,...args)=>{requestLog.push(String(url));return originalFetch(url,...args)}');
    await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13});
    await send('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13});
    await until(`!!document.querySelector('${card} .subtask-title') && !document.querySelector('${input}')`);
    assert.equal(await js('requestLog.filter(url=>url==="/api/bootstrap").length'), 0);
    assert.equal(await js('requestLog.filter(url=>url==="/api/subtasks").length'), 1);
    const progress = `[data-progress-for="${first}"]`;
    await click(progress);
    assert.equal(await js(`document.getElementById('subtask-list-${first}').hidden`), true);
    await click(progress);
    assert.equal(await js(`document.getElementById('subtask-list-${first}').hidden`), false);
    await click(`${card} .subtask-title`);
    await until('!!document.querySelector("dialog[open] #v2-subtask-form")');
    await js(`document.querySelector('#subtask-details').innerHTML='<p>在评审前补齐验收结论。</p>'`);
    await click('#v2-subtask-form [type=submit]');
    await until('!document.querySelector("dialog[open]")');
    await until(`state.data.subtasks.some(item=>item.task_id==='${first}'&&item.details_html.includes('评审前'))`);
    await click('#subtask-add-' + second);
    await until(`!!document.querySelector('${secondInput}')`);
    await send('Input.insertText', {text:'保留未提交草稿'});
    await js('render()');
    assert.equal(await js(`document.querySelector('${secondInput}').value`), '保留未提交草稿');
    await click(`.subtask-compose [data-id="${second}"]`);
    await until(`!document.querySelector('${secondInput}')`);
    await js(`selectHomeDate('${earlier}'); window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('pageshow'));`);
    assert.equal(await js('state.date'), earlier);
    await click(`[data-task-id="${historic}"] .task-title`);
    await until('!!document.querySelector("dialog[open] #task-deadline")');
    assert.deepEqual(await js('Array.from(document.querySelectorAll("#modal-form input[type=date]")).map(input=>input.name)'), ['due_date','followup_date']);
    assert.equal(await js('document.querySelectorAll("#modal-form [name=status], #modal-form [name=goal_id]").length'), 0);
    assert.equal(await js('document.querySelector("#task-deadline").value'), '');
    assert.equal(await js('document.querySelector("#task-followup").value'), earlier);
    // Test resizable rich-text editor borders (bottom edge + right edge widen modal)
    await new Promise(resolve => setTimeout(resolve, 220));
    const beforeResize = await js('(() => { const e=document.querySelector("#task-details").getBoundingClientRect(), m=document.querySelector("#modal").getBoundingClientRect(), se=document.querySelector("[data-rte-resize=se]").getBoundingClientRect(); return {eh:Math.round(e.height), mw:Math.round(m.width), x:se.left+se.width/2, y:se.top+se.height/2}; })()');
    await send('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', buttons:1, clickCount:1, x:beforeResize.x, y:beforeResize.y});
    await send('Input.dispatchMouseEvent', {type:'mouseMoved', buttons:1, x:beforeResize.x+90, y:beforeResize.y+110});
    await send('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1, x:beforeResize.x+90, y:beforeResize.y+110});
    const afterResize = await js('(() => { const e=document.querySelector("#task-details").getBoundingClientRect(), m=document.querySelector("#modal").getBoundingClientRect(); return {eh:Math.round(e.height), mw:Math.round(m.width)}; })()');
    assert.ok(afterResize.eh >= beforeResize.eh + 90, `Expected editor height increase: ${JSON.stringify({beforeResize, afterResize})}`);
    assert.ok(afterResize.mw >= beforeResize.mw + 120, `Expected modal width increase: ${JSON.stringify({beforeResize, afterResize})}`);
    await screenshot('task-modal-resized');
    await js(`document.querySelector('#task-deadline').value='${now}'; document.querySelector('#modal-form').requestSubmit()`);
    await until('!!document.querySelector(".deadline-alert") && !!document.querySelector(".followup-alert")');
    assert.deepEqual(await js(`(() => { const t=state.data.tasks.find(x=>x.id==='${historic}'); return [t.due_date,t.planned_date,t.followup_date,t.goal_id,t.status]; })()`), [now, earlier, earlier, goal, '等待反馈']);
    await click(`.deadline-alert [data-id="${historic}"]`);
    await until('!!document.querySelector("dialog[open] #task-deadline")');
    await screenshot('task-deadline-editor');
    await click('#modal [data-action=close-modal]');
    await until('!document.querySelector("dialog[open]")');
    await screenshot('task-deadline-reminder');
    await click('.deadline-alert [data-action=dismiss-deadlines]');
    await until('!document.querySelector(".deadline-alert")');
    assert.equal(await js(`api('/api/task-reminders/status',{method:'POST',body:{}}).then(result=>result.deadlines.tasks.some(item=>item.id==='${historic}'))`), false);
    await click('.followup-alert [data-action=dismiss-followups]');
    await until('!document.querySelector(".followup-alert")');
    assert.equal(await js(`api('/api/task-reminders/status',{method:'POST',body:{}}).then(result=>result.followups.tasks.some(item=>item.id==='${historic}'))`), false);
    await js(`selectHomeDate('${now}')`);
    await click('#subtask-add-' + first);
    await until(`!!document.querySelector('${input}')`);
    await send('Input.dispatchMouseEvent', {type:'mouseMoved',x:560,y:310});
    await until('!!document.querySelector(".cursor-halo.visible")');
    assert.equal(await js('getComputedStyle(document.querySelector(".cursor-halo")).pointerEvents'), 'none');
    await until('!document.querySelector(".cursor-halo.visible")');
    for (const [width,height,theme] of [[1440,900,'tahoe'],[1280,720,'prism'],[390,844,'celadon'],[320,600,'tahoe']]) {
      await size(width,height,width<500);
      await js(`document.documentElement.dataset.theme='${theme}'; document.querySelector('${input}').scrollIntoView({block:'center'})`);
      const fit = await js(`(() => {
        const form=document.querySelector('${input}').form;
        const tabs=[...document.querySelectorAll('.nav-list .menu-tile')];
        return { viewport: innerWidth, scroll: document.documentElement.scrollWidth,
          icons: tabs.map(tab=>Math.round(tab.getBoundingClientRect().width)),
          form: Math.round(form.scrollWidth-form.clientWidth) };
      })()`);
      assert.ok(fit.scroll <= fit.viewport + 1 && fit.form <= 1, JSON.stringify(fit));
      assert.ok(fit.icons.length === 5 && fit.icons.every(value => value >= 22), JSON.stringify(fit));
      await screenshot(`home-${width}-${theme}`);
    }

    await size(1440,900);
    const deletion = await js(`(async () => {
      const selected=state.data.subtasks.find(item=>item.task_id==='${first}');
      const addChild=(task_id,title)=>api('/api/subtasks',{method:'POST',body:{task_id,title}});
      const sibling=await addChild('${first}','应保留的同级子事项');
      const pending=await addChild('${second}','待判断子事项');
      const empty=await api('/api/tasks',{method:'POST',body:{title:'无子事项',planned_date:'${now}'}});
      await load();
      return {selected:selected.id,sibling:sibling.id,pending:pending.id,empty:empty.id};
    })()`);
    const selectedChild = `[data-subtask-id="${deletion.selected}"] .subtask-title`;
    const menuButton = '#workbench-action-menu button';
    const cancelDelete = '#modal [data-action=close-modal]';
    const confirmDelete = '#modal [type=submit]';
    await rightClick(selectedChild);
    assert.equal(await js(`document.querySelector('${menuButton}').dataset.id`), deletion.selected);
    assert.equal(await js(`document.querySelector('${menuButton}').textContent.trim()`), '删除子事项');
    await click(menuButton);
    await until('!!document.querySelector(".v2-question[open]")');
    await click('.v2-question [type=submit]');
    await until(`!document.querySelector('${selectedChild}')`);
    assert.equal(await js(`!!document.querySelector('${card} [data-subtask-id="${deletion.sibling}"]')`), true);
    const pendingChild = `[data-subtask-id="${deletion.pending}"] .subtask-title`;
    await rightClick(pendingChild);
    assert.equal(await js(`document.querySelector('${menuButton}').dataset.id`), deletion.pending);
    await click(menuButton);
    await until('!!document.querySelector(".v2-question[open]")');
    await click('.v2-question [data-question-cancel]');
    assert.equal(await js(`!!document.querySelector('${pendingChild}')`), true);

    await rightClick(`${card} .task-title`);
    await click(menuButton);
    await until('!!document.querySelector("#modal[open] .delete-warning")');
    assert.match(await js('document.querySelector("#modal p").textContent'), /1 条子事项/);
    await click(cancelDelete);
    await until('!document.querySelector("#modal[open]")');
    assert.equal(await js(`!!document.querySelector('${card} [data-subtask-id="${deletion.sibling}"]')`), true);

    await rightClick(`${card} .task-title`);
    await click(menuButton);
    await until('!!document.querySelector("#modal[open] .delete-warning")');
    const replacement = await js(`(async () => {
      await api('/api/subtasks/${deletion.sibling}',{method:'DELETE'});
      const item=await api('/api/subtasks',{method:'POST',body:{task_id:'${first}',title:'确认期间新增的子事项'}});
      return item.id;
    })()`);
    await click(confirmDelete);
    await until('document.querySelector("#modal[open] p")?.textContent.includes("子事项列表已变化")');
    let existing = await js(`api('/api/bootstrap').then(data=>data.subtasks.some(item=>item.id==='${replacement}'))`);
    assert.equal(existing,true);
    await click(confirmDelete);
    await until(`!document.querySelector('${card}')`);
    existing = await js(`api('/api/bootstrap').then(data=>data.subtasks.some(item=>item.id==='${replacement}'))`);
    assert.equal(existing,false);
    assert.equal(await js(`!!document.querySelector('${pendingChild}')`), true);

    const emptyCard = `[data-task-id="${deletion.empty}"]`;
    await rightClick(`${emptyCard} .task-title`);
    await click(menuButton);
    await until(`!document.querySelector('${emptyCard}')`);
    assert.equal(await js('!!document.querySelector("dialog[open]")'),false);

    await click('.nav-item[data-page="inbox"]');
    const logChild = `#app-main .daily-task ${pendingChild}`;
    await until(`!!document.querySelector('${logChild}')`);
    await rightClick(logChild);
    assert.equal(await js(`document.querySelector('${menuButton}').dataset.id`), deletion.pending);
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await until('!document.querySelector("#workbench-action-menu")');
    await click(`.daily-task[data-task-id="${second}"] [data-action=delete-task]`);
    await until('!!document.querySelector("#modal[open] .delete-warning")');
    assert.match(await js('document.querySelector("#modal p").textContent'), /1 条子事项/);
    await click(cancelDelete);
    await until('!document.querySelector("#modal[open]")');

    await click('.nav-item[data-page="projects"]');
    await until('!!document.querySelector("[data-action=open-organization]")');
    await click('[data-action=open-organization]');
    await until('!!document.querySelector("[data-action=close-organization]")');
    await click('.nav-item[data-page="projects"]');
    await until('!V25.organizationOpen && !!document.querySelector("[data-action=open-organization]")');
    await size(1440,900);
    const notes = await js(`(async () => {
      await notesCall('workspace',{view:{}});
      const suffix=Date.now().toString().slice(-8);
      const parent=await notesCall('mkdir',{root:'inbox',rel:'',name:'会议资料-'+suffix});
      const nested=await notesCall('mkdir',{...noteRef(parent),name:'周会纪要'});
      const file=await notesCall('new',{...noteRef(nested),name:'评审记录'});
      return {parent:parent.rel,nested:nested.rel,file:file.rel};
    })()`);
    await click('.nav-item[data-page="notes"]');
    await until('N.ready && !N.busy && !!document.querySelector("#notes-tree-scroll")');
    const tree = '#app-main #notes-tree-scroll';
    const inbox = `${tree} [data-action="notes-folder"][data-root="inbox"][data-rel=""]`;
    const parentFolder = `${tree} [data-action="notes-folder"][data-rel="${notes.parent}"]`;
    const nestedFolder = `${tree} [data-action="notes-folder"][data-rel="${notes.nested}"]`;
    const favorite = rel => `${tree} [data-action="notes-favorite"][data-rel="${rel}"]`;
    const bookmark = (action, rel) => `${tree} .notes-favorites [data-action="${action}"][data-rel="${rel}"]`;
    assert.equal(await js(`document.querySelector('${inbox}').getAttribute('aria-expanded')`), 'false');
    assert.equal(await js(`!!document.querySelector('${parentFolder}')`), false);
    await click(inbox);
    await until(`!!document.querySelector('${parentFolder}')`);
    await click(favorite(notes.parent));
    const favoriteFolder = bookmark('notes-folder', notes.parent);
    await until(`!!document.querySelector('${favoriteFolder}')`);
    assert.equal(await js(`document.querySelector('${favoriteFolder}').getAttribute('aria-expanded')`),'false');
    await click(favoriteFolder);
    await until(`!!document.querySelector('${bookmark('notes-folder',notes.nested)}')`);
    await click(bookmark('notes-folder',notes.nested));
    const nestedFile = bookmark('notes-open', notes.file);
    await until(`!!document.querySelector('${nestedFile}')`);
    await click(favorite(notes.file));
    const favoriteFile = `${bookmark('notes-open', notes.file)}[data-favorite-root]`;
    await until(`!!document.querySelector('${favoriteFile}')`);
    assert.deepEqual(await js(`Array.from(document.querySelector('${tree}').children).filter(el=>el.classList.contains('notes-fixed')||el.classList.contains('notes-favorites')||el.dataset.root?.startsWith('disk:')).map(el=>el.classList.contains('notes-favorites')?'favorites':el.dataset.root)`), ['inbox','favorites','disk:fixture']);
    await click(favoriteFile);
    await until(`N.open?.rel === '${notes.file}'`);
    await click('[data-action="notes-md"]');
    await until('!!document.querySelector("#notes-editor")');
    await js('document.querySelector("#notes-editor").focus()');
    await send('Input.insertText', {text:'# 自动保存验收'});
    await until('N.open.body.includes("自动保存验收") && !notesDirty() && !N.saving');
    assert.ok(await js('document.activeElement.id === "notes-editor"'));
    assert.ok(await js('notesCall("read",noteRef(N.open)).then(note=>note.body.includes("自动保存验收"))'));
    await send('Input.insertText', {text:'，切页前输入'});
    await click('.nav-item[data-page="home"]');
    await until('state.page === "home"');
    await click('.nav-item[data-page="notes"]');
    await until(`state.page === "notes" && !!document.querySelector('${nestedFile}') && N.open?.rel === '${notes.file}'`);
    assert.ok(await js('notesCall("read",noteRef(N.open)).then(note=>note.body.includes("切页前输入"))'));
    const search = '#notes-search';
    const results = '#notes-search-results';
    assert.equal(await js('!!document.querySelector(".notes-pane-head h2")'), false);
    await js(`document.querySelector('${search}').focus()`);
    await send('Input.insertText', {text:'评记.MD'});
    await until(`!!document.querySelector('${results} [data-rel="${notes.file}"]')`);
    assert.match(await js(`document.querySelector('${results} [data-rel="${notes.file}"] small').textContent`), /周会纪要/);
    await click(`${results} [data-rel="${notes.file}"]`);
    await until(`!N.busy && N.open?.rel === '${notes.file}'`);
    await js(`(() => {const field=document.querySelector('${search}');field.value='周纪';field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await until(`!!document.querySelector('${results} [data-rel="${notes.nested}"]')`);
    await click(`${results} [data-rel="${notes.nested}"]`);
    await until(`!noteSearch.query && !document.querySelector('${tree}').hidden && N.selected?.rel === '${notes.nested}'`);
    await js('noteViewWrite.then(()=>true)');
    await send('Page.reload', {ignoreCache:true});
    await until(`typeof N !== 'undefined' && !N.busy && N.open?.rel === '${notes.file}' && !!document.querySelector('${favoriteFile}')`);
    await until(`!!document.querySelector('${nestedFile}:not([data-favorite-root])')`);
    assert.equal(await js(`N.selected?.rel`),notes.nested);
    await js('document.documentElement.dataset.theme="celadon";window.dispatchEvent(new Event("resize"))');
    await until(`Math.abs(document.querySelector('.pearl-nav-thumb').getBoundingClientRect().top - document.querySelector('.nav-item.active').getBoundingClientRect().top) < 3`);
    const desktopRail = `(() => {
      const sidebar=document.querySelector('.sidebar'), nav=sidebar.querySelector('.nav-list');
      const bounds=sidebar.getBoundingClientRect(), shell=sidebar.parentElement.getBoundingClientRect();
      const items=[...nav.querySelectorAll('button')];
      const gear=sidebar.querySelector('[data-page=settings]');
      return {width:Math.round(bounds.width), height:Math.round(bounds.height),
        centered:Math.abs(bounds.top+bounds.bottom-shell.top-shell.bottom)<3,
        menuGaps:items.slice(1).map((item,index)=>item.offsetTop-items[index].offsetTop-items[index].offsetHeight),
        labels:items.map(item=>item.querySelector('.nav-text')).filter(label=>label.clientWidth&&label.scrollWidth<=label.clientWidth).length,
        gearGap:gear.parentElement.offsetTop-nav.offsetTop-nav.offsetHeight,
        gearOnly:!gear.querySelector('.nav-text').getClientRects().length&&gear.title==='设置'&&gear.ariaLabel==='设置',
        brandHidden:!sidebar.querySelector('.brand').getClientRects().length,
        fits:document.documentElement.scrollWidth<=innerWidth&&sidebar.scrollHeight<=sidebar.clientHeight};
    })()`;
    const expectRail = {width:76,height:394,centered:true,menuGaps:[14,14,14,14],labels:5,gearGap:14,gearOnly:true,brandHidden:true,fits:true};
    assert.deepEqual(await js(desktopRail),expectRail);
    await screenshot('notes-favorites');
    await js(`(() => {const field=document.querySelector('${search}');field.value='评记';field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await until(`!!document.querySelector('${results} [data-rel="${notes.file}"]')`);
    await screenshot('notes-search');
    await size(390,844,true);
    await click('[data-action="notes-mobile-tree"]');
    assert.ok(await js('document.querySelector("#notes-search").getBoundingClientRect().width > 80 && document.documentElement.scrollWidth <= innerWidth'));
    await screenshot('notes-search-mobile');
    await size(1440,900);
    await js(`queueNoteSearch('');document.querySelector('${search}').value=''`);
    await click('[data-action="notes-mobile-detail"]');
    const openedPath = await js('N.open.path');
    assert.equal(resolve(openedPath), resolve(health.data_dir, '随手记录', '收件箱', notes.file));
    writeFileSync(openedPath, '# 另一编辑器的修改', 'utf8');
    await js('document.querySelector("#notes-editor").focus()');
    await send('Input.insertText', {text:'需要恢复的内容'});
    await until('!!N.error && !N.saving');
    assert.equal(readFileSync(openedPath, 'utf8'), '# 另一编辑器的修改');
    assert.equal(await js('notesCall("recovery",{key:"notes.draft."+N.editorId}).then(x=>x.body===N.draft)'),true);
    await click('[data-action="notes-recovery"]');
    await until('!!document.querySelector("dialog [data-recover]:enabled")');
    await js(`(() => {const field=document.querySelector('dialog select');field.value='notes.draft.'+N.editorId;return field.onchange();})()`);
    await click('dialog [data-recover]');
    await until('!document.querySelector("dialog[open]") && !N.saving');
    assert.equal(readFileSync(openedPath, 'utf8'), '# 另一编辑器的修改');
    assert.ok(await js('notesCall("explorer",{root:"inbox",rel:""}).then(items=>items.some(v=>v.name.includes("恢复")))'));
    await js('setNote(null);paintNotes()');
    await size(820,620);
    assert.deepEqual(await js(desktopRail),expectRail);
    await click('.nav-item[data-page="settings"]');
    await until('state.page === "settings"');
    await until(`Math.abs(document.querySelector('.pearl-nav-thumb').getBoundingClientRect().top - document.querySelector('.nav-item.active').getBoundingClientRect().top) < 3`);
    await size(390,844,true);
    assert.equal(await js(`getComputedStyle(document.querySelector('.sidebar')).position === 'fixed' && document.querySelector('.sidebar').getBoundingClientRect().bottom > innerHeight - 20`),true);
    await size(1440,900);
    await click('.nav-item[data-page="notes"]');
    await until('state.page === "notes"');
    await click(`${tree} .notes-favorites [data-action="notes-favorite"][data-rel="${notes.file}"][aria-pressed="true"]`);
    await until(`!document.querySelector('${favoriteFile}')`);
    const reportId = await js(`(async()=>{const now=localDate(new Date());
      const r=await api('/api/reports/manual',{method:'POST',body:{kind:'周报',start:now,end:now,body:'# 验收报告',request_id:crypto.randomUUID()}});
      await load();return r.id;
    })()`);
    await click('.nav-item[data-page="reports"]');
    await click(`[data-action="open-report"][data-id="${reportId}"]`);
    await click('[data-action="download-report-docx"]');
    await until('!!document.querySelector("[data-action=open-exported-word]")');
    const wordPath = await js(`reportExports.get('${reportId}').path`);
    assert.equal(resolve(dirname(wordPath)),resolve(health.data_dir,'exports'));
    assert.equal(readFileSync(wordPath).subarray(0,4).toString('hex'),'504b0304');
    await click('.nav-item[data-page="home"]');
    await until('state.page === "home"');
    await send('Input.dispatchMouseEvent', {type:'mouseMoved',x:560,y:310});
    await until('!!document.querySelector(".cursor-halo")');
    await send('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await send('Input.dispatchMouseEvent', {type:'mouseMoved',x:570,y:330});
    assert.equal(await js('getComputedStyle(document.querySelector(".cursor-halo")).display'), 'none');
    await click('.nav-item[data-page="settings"]');
    await click('[data-action="v22-settings-tab"][data-tab="appearance"]');
    const ink = '[data-action="pearl-theme"][data-theme="ink-paper"]';
    const celadon = '[data-action="pearl-theme"][data-theme="celadon"]';
    assert.equal(await js(`document.querySelector('${ink}').ariaLabel`), '暖灰墨蓝');
    assert.equal(await js(`document.querySelector('${celadon}').ariaLabel`), '水墨琉璃');
    await click(ink);
    await until('document.documentElement?.dataset.theme==="ink-paper" && document.getElementById("pearl-preference-status")?.textContent.includes("已保存在本机")');
    await send('Page.navigate', {url:origin + '/?page=settings&tab=appearance'});
    await until(`new URLSearchParams(location.search).get('tab')==='appearance' &&
      document.documentElement?.dataset.theme==="ink-paper" &&
      document.querySelector('${ink}')?.getAttribute('aria-checked')==="true"`);
    await click('.nav-item[data-page="home"]');
    await until('state.page === "home"');
    assert.deepEqual(await js(desktopRail),expectRail);
    assert.equal(await js('getComputedStyle(document.querySelector(".liquid-ambient")).backgroundColor'),'rgb(235, 230, 221)');
    await screenshot('home-ink-paper');
    await send('Input.dispatchMouseEvent', {type:'mouseMoved',x:900,y:333});
    await until('!!document.querySelector(".cursor-halo.visible")');
    const glowPosition = await js('document.querySelector(".cursor-halo").style.transform');
    await new Promise(resolve=>setTimeout(resolve,2200));
    assert.equal(await js('document.querySelector(".cursor-halo.visible")?.style.transform'), glowPosition);
    assert.equal(await js('getComputedStyle(document.querySelector(".cursor-halo")).pointerEvents'),'none');
    await send('Input.dispatchMouseEvent', {type:'mouseMoved',x:-10,y:-10});
    await until('!document.querySelector(".cursor-halo.visible")');
    const themedChild = await js(`(async()=>{const day=localDate(new Date());
      const task=await api('/api/tasks',{method:'POST',body:{title:'暖灰墨蓝右键状态检查',planned_date:day,important:1,urgent:1}});
      const child=await api('/api/subtasks',{method:'POST',body:{title:'检查子事项选中',task_id:task.id}});
      await load(); return child.id;
    })()`);
    await rightClick(`[data-subtask-id="${themedChild}"] .subtask-title`);
    assert.deepEqual(await js(`(() => {const s=getComputedStyle(document.querySelector(".subtask-row.context-target"));return [s.backgroundColor,s.boxShadow,s.outlineStyle]})()`),['rgb(228, 233, 240)','none','none']);
    await js('closeActionMenu()');
    await click('.nav-item[data-page="reports"]');
    await click(`[data-action="open-report"][data-id="${reportId}"]`);
    assert.equal(await js('getComputedStyle(document.querySelector(".report-entry[aria-current=true]")).backgroundColor'),'rgb(228, 233, 240)');
    await click('.nav-item[data-page="notes"]');
    await until('state.page === "notes" && !N.busy');
    await click(`${tree} [data-action="notes-open"][data-rel="${notes.file}"]`);
    await until('!!document.querySelector(".notes-tree-row.is-selected")');
    assert.deepEqual(await js(`(() => {const s=getComputedStyle(document.querySelector(".notes-tree-row.is-selected"));return [s.backgroundColor,s.boxShadow,s.outlineStyle]})()`),['rgb(228, 233, 240)','none','none']);
    await screenshot('notes-ink-paper');
    await js('WorkNotesAppearance.update({theme:"celadon"})');
    assert.match(await js('getComputedStyle(document.querySelector(".notes-tree-row.is-selected")).boxShadow'), /inset/);
    assert.notEqual(await js('getComputedStyle(document.querySelector(".liquid-ambient")).backgroundImage'), 'none');
    assert.deepEqual(errors, []);
    console.log('Chromium checks passed: task and note workflows, layout, theme persistence, old-theme appearance, new selection styles, and persistent mouse glow.');
  } finally {
    socket.close();
    await fetch(debuggerOrigin + '/json/close/' + target.id);
  }
})().catch(error => {console.error(error); process.exitCode=1;});

