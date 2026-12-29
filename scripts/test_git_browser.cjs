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
  let js, screenshot;
  try {
    js = async expression => {
      const result = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const until = async expression => {
      for (let attempt = 0; attempt < 110; attempt++) {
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
    screenshot = async name => {
      const result = await send('Page.captureScreenshot', {format:'png', fromSurface:true});
      writeFileSync(join(dirname(health.data_dir), name + '.png'), Buffer.from(result.data, 'base64'));
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await size(1440, 900);
    const git = (op) => click('[data-git="'+op+'"]');
    const has = (selector) => until('!!document.querySelector('+JSON.stringify(selector)+')');
    const ready = () => until('!document.querySelector(".notes-workspace[aria-busy=true]")');
    const type = (selector,text) => js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(text)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const denied=await fetch(origin+'/api/git',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"op":"list"}'});
    assert.equal(denied.status,403);
    const repo = join(dirname(health.data_dir),'projects','sample');
    await send('Page.navigate',{url:origin+'/?page=notes'});
    await until('typeof N!=="undefined" && N.ready && !N.busy && state.page==="notes"');
    await has('[data-git=enter]');
    await git('enter');
    await has('[data-git=link]');
    await git('link');
    await has('.gw-dialog input[name=path]');
    await type('.gw-dialog input[name=path]',repo);
    await type('.gw-dialog input[name=name]','产品设计');
    await click('.gw-dialog [data-ok]');
    await has('#gw-tree [data-git=open]');
    await screenshot('overview');
    await click('[data-git=open][data-val="README.md"]');
    await has('#gw-md h1');
    await screenshot('desktop');
    await git('edit');await has('#gw-edit');
    await type('#gw-edit','# 评审记录\n\n第一版');
    await js('page("home")');
    await has('[data-question-cancel]');await click('[data-question-cancel]');
    assert.equal(await js('document.querySelector("#gw-edit").value'),'# 评审记录\n\n第一版');
    await git('save');await has('#gw-md h1');await ready();
    await git('changes');await has('[data-gcheck]');
    await click('[data-gcheck]');await git('change');await has('.gw-code .add');
    await size(1280,720);await screenshot('diff');
    await git('split');await has('.gw-pair .gw-new');await screenshot('split');
    await git('commit');await has('.gw-dialog textarea');
    await type('.gw-dialog textarea','更新评审记录');
    await click('[data-commit]');
    await until('!document.querySelector("dialog[open]") && document.querySelector(".gw-metrics") && !document.querySelector("[data-gcheck]")');
    await git('log');await has('[data-git=revision]');await has('.gw-pair');await git('split');await has('.gw-code');
    await git('branches');await has('[data-git=newBranch]');
    await git('files');await has('#gw-find');
    await type('#gw-find','评审');await git('search');await ready();await has('#gw-tree [data-git=open]');
    await type('#gw-find','');await click('[data-git=folder][data-val="docs"]');
    await click('[data-git=open][data-val="docs/demo.py"]');await has('.gw-code .key');
    for(const [width,height] of [[1440,900],[1280,720],[390,844],[320,600]]){
      await size(width,height,width<720);
      await until('document.querySelector(".gw .notes-detail").clientWidth>0');
      await screenshot('code-'+width);
      assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'),true);
      if(width<720){
        await git('tree');await until('document.querySelector(".gw .notes-tree").clientWidth>0');
        await screenshot('tree-'+width);await git('detail');
      }
    }
    await size(1440,900);
    await git('exit');await has('.gw-entry');
    const start=await js('performance.timeOrigin');
    await send('Page.reload');await until('performance.timeOrigin!=='+start+' && typeof N!=="undefined"&&N.ready&&!N.busy && !!document.querySelector(".gw-entry")');
    await git('enter');await has('[data-git=repo]');
    await git('repo');await has('[data-git=branches]');
    await git('repos');await has('[data-git=remove]');await git('remove');
    await has('.v2-question [type=submit]');await click('.v2-question [type=submit]');await ready();
    assert.equal(await js('!!document.querySelector("[data-git=repo]")'),false);
    assert.deepEqual(errors,[]);
    console.log('Git UI passed, captures:',dirname(health.data_dir));

  } catch(error) {
    console.error(errors,await js('document.querySelector(".gw-error")?.innerText || document.body.innerText.slice(-550)').catch(()=>null));
    await screenshot('failed').catch(()=>{});
    throw error;
  } finally {
    await send('Browser.close').catch(()=>{});
    socket.close();
    await fetch(debuggerOrigin+'/json/close/'+target.id).catch(()=>{});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
