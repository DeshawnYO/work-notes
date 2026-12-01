/* Local file tree, Markdown editor, and home capture. */
const N = {
  tree: [], children: new Map(), expanded: new Set(), errors: new Map(), pending: new Map(),
  selected: null, open: null, draft: '', mode: 'md', ready: false, busy: false, saving: false,
  showHidden: false, treeHidden: false, mobileView: 'tree', focus: false, error: '',
  position: {start: 0, end: 0, source: 0, preview: 0, tree: 0}, context: null, drag: null,
  homeOpen: false, homeDraft: '', captureId: null, captureBusy: false,
};
const notesCall = (action, body = {}) => api('/api/notes/' + action, {method: 'POST', body});
const noteKey = value => value ? value.root + ':' + value.rel : '';
const sameNote = (a, b) => noteKey(a) === noteKey(b);
const noteRef = value => ({root: value.root, rel: value.rel});
const noteArgs = value => `data-root="${attr(value.root)}" data-rel="${attr(value.rel)}"`;
const parentNote = file => ({root: file.root, rel: file.rel.split('/').slice(0, -1).join('/')});
const notesDirty = () => Boolean(N.open?.editable && N.draft !== N.open.body);
const scratchDirty = () => Boolean(richPlain(N.homeDraft).trim() || N.captureBusy);
const paintNotes = () => { if (state.page === 'notes') render(); };
const isFolder = item => item?.kind === 'folder';

function noteNode(value) {
  const key = noteKey(value);
  const top = N.tree.find(item => noteKey(item) === key);
  if (top) return top;
  for (const branch of N.children.values()) {
    const item = branch.find(node => noteKey(node) === key);
    if (item) return item;
  }
  return null;
}
function captureNotesPosition() {
  const editor = document.querySelector('#notes-editor');
  if (editor?.dataset.noteKey === noteKey(N.open)) {
    N.position.start = editor.selectionStart;
    N.position.end = editor.selectionEnd;
    N.position.source = editor.scrollTop;
  }
  const preview = document.querySelector('#notes-preview');
  if (preview?.dataset.noteKey === noteKey(N.open)) N.position.preview = preview.scrollTop;
  const tree = document.querySelector('#notes-tree-scroll');
  if (tree) N.position.tree = tree.scrollTop;
}
function restoreNotesPosition() {
  const editor = document.querySelector('#notes-editor');
  if (editor) {
    editor.setSelectionRange(N.position.start, N.position.end);
    editor.scrollTop = N.position.source;
  }
  const preview = document.querySelector('#notes-preview');
  if (preview) preview.scrollTop = N.position.preview;
  const tree = document.querySelector('#notes-tree-scroll');
  if (tree) tree.scrollTop = N.position.tree;
}
function setNote(note) {
  N.open = note;
  N.draft = note?.body || '';
  N.error = '';
  N.position = {...N.position, start: 0, end: 0, source: 0, preview: 0};
}
async function loadNoteBranch(folder) {
  const key = noteKey(folder), showHidden = N.showHidden;
  const current = N.pending.get(key);
  if (current) return;
  const request = notesCall('explorer', {...noteRef(folder), show_hidden: showHidden});
  N.pending.set(key, request);
  try {
    const children = await request;
    if (showHidden === N.showHidden) { N.children.set(key, children); N.errors.delete(key); }
  } catch (error) {
    if (showHidden === N.showHidden) { N.children.delete(key); N.errors.set(key, error.message); }
  } finally { N.pending.delete(key); paintNotes(); }
}
async function reloadNotes() {
  N.tree = await notesCall('explorer');
  N.ready = true;
}
async function onNotesPage() {
  if (N.busy) return;
  N.busy = true;
  try { await reloadNotes(); }
  catch (error) { N.ready = true; N.error = error.message; }
  finally { N.busy = false; paintNotes(); }
}
async function refreshHomeNotes() {
  try {
    state.data.scratch_notes = await notesCall('home');
    if (state.page === 'home' && !N.homeOpen) render();
  } catch (error) { toast(error.message, true); }
}
async function confirmDraft() {
  if (N.saving) throw new Error('正在保存，请稍候');
  return !notesDirty() || await v2Confirm('当前笔记有未保存的修改。确认放弃这些修改？');
}
async function leaveNotes(nextPage) {
  try {
    if (!await confirmDraft()) return;
    N.draft = N.open?.body || '';
    N.error = '';
    page(nextPage, true);
  } catch (error) { toast(error.message, true); }
}
async function openNote(file) {
  if (sameNote(N.open, file) && notesDirty()) {
    N.mobileView = 'detail';
    return true;
  }
  if (!await confirmDraft()) return false;
  const next = await notesCall('view', noteRef(file));
  if (sameNote(N.open, next)) { N.open = next; N.draft = next.body; N.error = ''; }
  else setNote(next);
  if (file.root !== 'inbox') N.selected = noteNode(parentNote(file));
  N.mobileView = 'detail';
  return true;
}

function iconButton(action, icon, label, extra = '') {
  return `<button type="button" class="notes-icon" data-action="${action}" title="${attr(label)}" aria-label="${attr(label)}" ${extra}>${uiIcon(icon)}</button>`;
}
function treeRows(nodes, depth = 0) {
  return nodes.map(item => {
    const key = noteKey(item), args = noteArgs(item), directory = isFolder(item);
    const expanded = N.expanded.has(key), active = directory ? sameNote(N.selected, item) : sameNote(N.open, item);
    const arrow = directory && !item.hidden ? uiIcon(expanded ? 'chevron-down' : 'chevron-right') : '';
    const icon = directory ? 'projects' : item.editable ? 'notes' : 'reports';
    const row = `<div class="notes-tree-row ${active ? 'is-selected' : ''}" style="--depth:${depth}" ${args}
      ${directory && !item.hidden ? 'data-drop-folder' : ''} ${item.editable ? 'draggable="true" data-note-file' : ''} data-tree-item>
      <button class="notes-item" type="button" data-action="${directory ? 'notes-folder' : 'notes-open'}" ${args}
        aria-current="${active}" ${directory && !item.hidden ? `aria-expanded="${expanded}"` : ''} title="${attr(item.path)}">
        <span class="notes-tree-arrow">${arrow}</span>${uiIcon(icon)}<span class="notes-node-name">${esc(item.name)}</span>
        ${item.hidden ? '<small>已隐藏</small>' : ''}
      </button>${iconButton('notes-menu', 'more', directory ? '文件夹操作' : '文件操作', args)}</div>`;
    if (!directory || !expanded) return row;
    const children = N.children.get(key);
    const hint = N.errors.get(key) || (children ? (children.length ? '' : '此文件夹为空') : '正在读取…');
    return row + (hint ? `<p class="notes-tree-hint" style="--depth:${depth+1}">${esc(hint)}</p>` : treeRows(children, depth + 1));
  }).join('');
}
function previewImage(url, label) {
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+$/i.test(url)) {
    return `<img src="${attr(url)}" alt="${attr(label)}" loading="lazy">`;
  }
  if (!url || /^[a-z][a-z0-9+.-]*:|^[\\/\\\\]/i.test(url)) return esc(label || '[图片]');
  const query = qs({...noteRef(N.open), src: url, token: TOKEN});
  return `<img src="/api/notes/image?${attr(query)}" alt="${attr(label)}" loading="lazy">`;
}
function fileContent() {
  if (N.open.format === 'image') return `<div class="notes-image"><img src="data:${attr(N.open.mime)};base64,${attr(N.open.body)}" alt="${attr(N.open.name)}"></div>`;
  if (N.open.format === 'text' && N.open.body) return `<pre class="notes-text">${esc(N.open.body)}</pre>`;
  return `<div class="notes-no-file"><p>${esc(N.open.status || '文件没有可预览的文字')}</p></div>`;
}
function notesDetail() {
  const open = N.open;
  const editor = open?.editable;
  const title = open?.name || N.selected?.name || '本机文件';
  const path = open?.path || N.selected?.path || '';
  return `<div class="notes-detail-head">
    <div class="notes-title"><h2>${esc(title)}</h2>${path ? `<p title="${attr(path)}">${esc(path)}</p>` : ''}</div>
    <div class="notes-detail-actions">
      ${editor ? `<div class="notes-modes" role="group" aria-label="正文显示模式">
        <button type="button" data-action="notes-md" aria-pressed="${N.mode === 'md'}">MD</button>
        <button type="button" data-action="notes-preview" aria-pressed="${N.mode === 'preview'}">预览</button></div>
        <button class="primary-btn" data-action="notes-save" ${!notesDirty() || N.saving ? 'disabled' : ''}>${N.saving ? '保存中…' : '保存'}</button>` : ''}
      ${open && !editor ? iconButton('notes-native', 'projects', '在文件夹中显示') : ''}
      ${N.focus ? '' : `<button class="text-btn notes-tree-toggle" data-action="notes-toggle-tree" aria-pressed="${!N.treeHidden}">文件树</button>`}
      <button class="outline-btn" data-action="notes-focus" aria-pressed="${N.focus}">${N.focus ? '退出全屏' : '全屏'}</button>
    </div></div>
    ${!open ? `<div class="notes-no-file"><p>${esc(N.error || '从文件树打开一个文件')}</p></div>` :
      `<div class="notes-editor-frame">${!editor ? fileContent() : N.mode === 'md' ?
        `<textarea id="notes-editor" data-note-key="${attr(noteKey(open))}" aria-label="Markdown 源码" placeholder="开始写笔记…" spellcheck="false">
${esc(N.draft)}</textarea>` :
        `<article id="notes-preview" data-note-key="${attr(noteKey(open))}" class="document-body" aria-label="Markdown 预览">${renderMarkdown(N.draft, previewImage)}</article>`}
      </div>`}
    ${open && (editor || open.status) ? `<div class="notes-status" aria-live="polite">
      <span id="notes-save-state" class="${N.error ? 'danger-text' : ''}">${esc(N.error || (editor ? (notesDirty() ? '有未保存修改' : '已保存到本机') : open.status))}</span>
      ${N.error && editor ? '<button class="text-btn" data-action="notes-compare">查看磁盘版本</button>' : ''}</div>` : ''}`;
}
function notesPending() {
  const count = state.data.scratch_pending || 0;
  return count ? `<div class="notes-pending" role="status"><span>${count} 条记录等待写入本机，原内容已保留。</span>
    <button type="button" class="text-btn" data-action="notes-retry-import">重试写入</button></div>` : '';
}
function notesView() {
  if (!N.ready && !N.busy) void onNotesPage();
  const hasFolder = isFolder(N.selected) && !N.selected.hidden;
  return `<section class="notes-workspace panel ${N.focus ? 'notes-focus' : ''}" data-hide-tree="${N.treeHidden}" data-mobile="${N.mobileView}" aria-label="随手记录">
    ${notesPending()}<div class="notes-columns">
    <aside class="notes-pane notes-tree" aria-label="本机文件树">
      <div class="notes-pane-head"><h2>本机文件</h2><div class="notes-pane-actions">
        ${iconButton('notes-refresh', 'refresh', '刷新')}
        ${iconButton('notes-hidden', 'more', N.showHidden ? '不显示已隐藏文件夹' : '显示已隐藏文件夹', `aria-pressed="${N.showHidden}"`)}
        <button class="text-btn" data-action="notes-mkdir" ${hasFolder ? '' : 'disabled'}>新建文件夹</button>
        <button class="text-btn" data-action="notes-new" ${hasFolder ? '' : 'disabled'}>新建笔记</button></div></div>
      <div class="notes-pane-scroll" id="notes-tree-scroll">${treeRows(N.tree) || `<p class="notes-tree-hint" style="--depth:0">${N.ready ? '暂无可访问的文件' : '正在读取本机文件…'}</p>`}</div>
      <button class="text-btn notes-mobile-back" data-action="notes-mobile-detail">返回正文</button>
    </aside>
    <section class="notes-pane notes-detail" aria-label="文件内容">${notesDetail()}</section>
    </div></section>`;
}
function scratchView() {
  const files = state.data.scratch_notes || [];
  return `<aside class="home-side"><section class="panel scratch-panel"><div class="label-row">
    <h2 class="section-title">随手记录</h2><div class="row">
    <button class="text-btn" data-page="notes">查看全部</button>
    <button class="text-btn" data-action="notes-home-new" aria-expanded="${N.homeOpen}">记一条</button></div></div>
    ${notesPending()}${N.homeOpen ? `<div class="scratch-compose">${rte('scratch-editor', N.homeDraft, '想到什么，先记下来…', true)}
      <div class="row scratch-actions"><button class="text-btn" data-action="notes-home-cancel">取消</button><button class="primary-btn" data-action="notes-home-save">保存</button></div></div>` : ''}
    <div class="scratch-list">${files.map(file => `<article class="scratch-note">
      <button type="button" class="notes-capture-title" data-action="notes-home-open" ${noteArgs(file)}>${esc(file.name)}</button>
      <p class="notes-capture-summary">${esc(file.summary)}</p>
      <small>${esc((file.created_at || file.updated_at).slice(0, 16).replace('T', ' '))}</small>
      <div class="row row-wrap">
        <button class="text-btn" data-action="notes-home-task" ${noteArgs(file)} ${file.task_id ? 'disabled' : ''}>${file.task_id ? '已加入待办' : '加入待办'}</button>
        <button class="text-btn" data-action="notes-home-copy" ${noteArgs(file)}>复制</button>
        <button class="text-btn danger-text" data-action="notes-home-delete" ${noteArgs(file)}>删除</button>
      </div></article>`).join('') || '<div class="empty-sm">点击「记一条」，记录此刻的想法。</div>'}</div></section></aside>`;
}

function closeNotesMenu() { document.getElementById('notes-menu')?.remove(); N.context = null; }
function openNotesMenu(item, x, y) {
  closeNotesMenu();
  if (!item) return;
  N.context = item;
  const menu = document.createElement('div');
  menu.id = 'notes-menu'; menu.className = 'notes-menu';
  menu.setAttribute('role', 'group'); menu.setAttribute('aria-label', '文件操作');
  let items;
  if (isFolder(item)) {
    items = item.hidden ? [['notes-unhide-folder', '恢复显示']] : [['notes-mkdir', '新建文件夹'], ['notes-new', '新建笔记']];
    if (item.rel && !item.hidden) items.push(['notes-rename-folder', '重命名'], ['notes-hide-folder', '从文件树隐藏']);
  } else {
    items = [['notes-native', '在文件夹中显示']];
    if (item.editable) items.push(['notes-rename', '重命名'], ['notes-move', '移动到…'], ['notes-delete', '删除笔记']);
  }
  menu.innerHTML = items.map(([action, label]) =>
    `<button type="button" class="${action==='notes-delete' ? 'danger-text' : ''}" data-action="${action}">${label}</button>`).join('');
  document.body.append(menu);
  menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + 'px';
  menu.querySelector('button').focus();
}
function selectMoveFolder(file) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'notes-dialog';
    dialog.setAttribute('aria-label', '选择笔记目标文件夹');
    dialog.innerHTML = '<div class="modal-inner"><h2>移动笔记</h2><div class="notes-picker" aria-live="polite"></div><div class="form-actions"><button class="outline-btn" data-pick="cancel">取消</button><button class="primary-btn" data-pick="choose" disabled>移动到这里</button></div></div>';
    document.body.append(dialog);
    dialog.showModal();
    const panel = dialog.querySelector('.notes-picker'), choose = dialog.querySelector('[data-pick="choose"]');
    let selected = null, paths = [];
    const finish = result => { dialog.close(); dialog.remove(); resolve(result); };
    async function show(folder) {
      choose.disabled = true;
      try {
        const listing = await notesCall('explorer', folder ? noteRef(folder) : {});
        selected = folder;
        paths = listing.filter(isFolder);
        panel.innerHTML = `<p class="path-line">${esc(folder?.path || '本机磁盘')}</p>
          ${folder ? '<button class="folder-entry" data-pick="up">↑ 上一级</button>' : ''}
          <div class="notes-picker-list">${paths.map((item, index) => `<button class="folder-entry" data-pick="browse" data-index="${index}">${esc(item.name)}</button>`).join('') || '<p>没有子文件夹</p>'}</div>`;
        choose.disabled = !folder || sameNote(folder, parentNote(file));
      } catch (error) { panel.innerHTML = `<p class="danger-text">${esc(error.message)}</p><button class="text-btn" data-pick="root">返回本机磁盘</button>`; }
    }
    dialog.addEventListener('click', event => {
      const button = event.target.closest('[data-pick]');
      if (!button) return;
      if (button.dataset.pick === 'cancel') finish(null);
      if (button.dataset.pick === 'choose') finish(selected);
      if (button.dataset.pick === 'root') void show(null);
      if (button.dataset.pick === 'browse') void show(paths[Number(button.dataset.index)]);
      if (button.dataset.pick === 'up' && selected) {
        const parent = selected.rel ? {...parentNote(selected), path: selected.path.replace(/[\\/][^\\/]+$/, '') || selected.path} : null;
        void show(parent);
      }
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
    void show(null);
  });
}
async function refreshParents(...items) {
  await reloadNotes();
  const refs = new Map(items.filter(item => item?.root.startsWith('disk:')).map(item => [noteKey(item), item]));
  for (const folder of refs.values()) if (N.expanded.has(noteKey(folder))) await loadNoteBranch(folder);
}
async function createNoteItem(folder, directory) {
  if (!isFolder(folder) || folder.hidden) throw new Error('先在文件树选择保存位置');
  const label = directory ? '新建文件夹' : '新建 Markdown 笔记';
  const name = await v2Prompt(label, '保存到 ' + folder.path, directory ? '新建文件夹' : '未命名笔记');
  if (name === null) return;
  if (!directory && !await confirmDraft()) return;
  const result = await notesCall(directory ? 'mkdir' : 'new', {...noteRef(folder), name});
  N.expanded.add(noteKey(folder));
  N.selected = folder;
  await loadNoteBranch(folder);
  if (!directory) { setNote({...result, editable: true, format: 'markdown'}); N.mode = 'md'; N.mobileView = 'detail'; }
  toast(directory ? '文件夹已创建' : '笔记已创建');
}
async function saveNote() {
  if (!notesDirty() || N.saving) return;
  const previous = N.open, body = N.draft;
  N.saving = true; N.error = ''; paintNotes();
  try {
    const saved = await notesCall('save', {...noteRef(previous), body, revision: previous.revision});
    if (N.open === previous) N.open = {...previous, ...saved};
    toast('笔记已保存');
  } catch (error) { N.error = error.message; }
  finally { N.saving = false; paintNotes(); }
}
async function compareNote() {
  const disk = await notesCall('view', noteRef(N.open));
  const dialog = document.createElement('dialog');
  dialog.className = 'notes-dialog';
  dialog.setAttribute('aria-label', '磁盘版本');
  dialog.innerHTML = `<div class="modal-inner"><h2>磁盘版本</h2><p>当前输入会保留，可复制此处内容进行合并。</p>
    <textarea readonly aria-label="磁盘 Markdown 内容" rows="12">${esc(disk.body)}</textarea>
    <div class="form-actions"><button class="outline-btn" data-back-draft>返回编辑</button><button class="text-btn" data-use-disk>重新读取磁盘版本</button></div></div>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.querySelector('[data-back-draft]').onclick = () => dialog.close();
  dialog.querySelector('[data-use-disk]').onclick = async () => {
    if (!await confirmDraft()) return;
    dialog.close(); setNote(disk); paintNotes();
  };
  dialog.showModal();
}
async function moveNote(file, destination, name) {
  const active = sameNote(file, N.open);
  if (active && !await confirmDraft()) return;
  const current = active ? N.open : await notesCall('read', noteRef(file));
  const moved = await notesCall('move', {...noteRef(current), revision: current.revision,
    to_root: destination.root, to_rel: destination.rel, ...(name === undefined ? {} : {name})});
  if (active) setNote({...moved, editable: true, format: 'markdown'});
  N.expanded.add(noteKey(destination));
  await refreshParents(parentNote(file), destination);
  toast(name === undefined ? '笔记已移动' : '笔记已重命名');
}
async function deleteNote(file) {
  const active = sameNote(file, N.open);
  if (active && N.saving) throw new Error('正在保存，请稍候');
  const current = active ? N.open : file.revision ? file : await notesCall('read', noteRef(file));
  const message = '永久删除这篇笔记？\n' + current.path +
    (active && notesDirty() ? '\n未保存的修改也会丢失。' : '');
  if (!await v2Confirm(message)) return;
  await notesCall('delete', {...noteRef(current), revision: current.revision});
  if (active) setNote(null);
  await refreshParents(parentNote(file));
  if (state.page === 'home') await load();
  toast('笔记已删除');
}
async function folderAction(action, folder) {
  const contains = value => value?.root === folder.root && (value.rel === folder.rel || value.rel.startsWith(folder.rel + '/'));
  if (action === 'notes-rename-folder') {
    const name = await v2Prompt('重命名文件夹', folder.path, folder.name);
    if (name === null || (contains(N.open) && !await confirmDraft())) return;
    const result = await notesCall('rename-folder', {...noteRef(folder), name});
    if (contains(N.open)) setNote(await notesCall('view', {root: N.open.root, rel: result.rel + N.open.rel.slice(folder.rel.length)}));
    if (contains(N.selected)) N.selected = null;
    N.expanded.delete(noteKey(folder)); N.children.delete(noteKey(folder));
    await refreshParents(parentNote(folder));
    toast('文件夹已重命名');
  } else {
    const hide = action === 'notes-hide-folder';
    if (hide && !await v2Confirm('从文件树隐藏这个文件夹？本机文件全部保留。\n' + folder.path)) return;
    await notesCall('hide-folder', {...noteRef(folder), hide});
    if (hide) {
      N.expanded.delete(noteKey(folder)); N.children.delete(noteKey(folder));
      if (contains(N.selected)) N.selected = null;
    }
    await refreshParents(parentNote(folder));
    toast(hide ? '文件夹已隐藏' : '文件夹已恢复显示');
  }
}
async function handleNotes(action, el) {
  if (!action.startsWith('notes-')) return false;
  if (action === 'notes-save') { await saveNote(); return true; }
  const target = N.context;
  closeNotesMenu();
  if (action === 'notes-toggle-tree') {
    if (matchMedia('(max-width: 720px)').matches) N.mobileView = N.mobileView === 'tree' ? 'detail' : 'tree';
    else N.treeHidden = !N.treeHidden;
  } else if (action === 'notes-mobile-detail') N.mobileView = 'detail';
  else if (action === 'notes-focus') { N.focus = !N.focus; if (N.focus) N.mobileView = 'detail'; }
  else if (action === 'notes-md' || action === 'notes-preview') N.mode = action === 'notes-md' ? 'md' : 'preview';
  else if (action === 'notes-menu') {
    const rect = el.getBoundingClientRect();
    openNotesMenu(noteNode(el.dataset), rect.left, rect.bottom);
    return true;
  } else if (action === 'notes-home-new') {
    N.homeOpen = true; render(); document.querySelector('#scratch-editor')?.focus(); return true;
  } else if (action === 'notes-home-cancel') {
    if (scratchDirty() && !await v2Confirm('放弃这条未保存的新记录？')) return true;
    N.homeOpen = false; N.homeDraft = ''; N.captureId = null; render(); return true;
  } else if (action === 'notes-folder') {
    const folder = noteNode(el.dataset), key = noteKey(folder);
    if (!folder || folder.hidden) return true;
    N.selected = folder;
    if (N.expanded.has(key)) { N.expanded.delete(key); }
    else { N.expanded.add(key); N.errors.delete(key); paintNotes(); await loadNoteBranch(folder); }
  } else {
    if (N.busy || N.captureBusy) return true;
    N.busy = true;
    try {
      if (action === 'notes-refresh' || action === 'notes-hidden') {
        if (action === 'notes-hidden') N.showHidden = !N.showHidden;
        await reloadNotes();
        if (action === 'notes-hidden') { N.expanded.clear(); N.children.clear(); N.selected = null; }
        else {
          const branches = [...N.tree, ...Array.from(N.children.values()).flat()]
            .filter(item => isFolder(item) && N.expanded.has(noteKey(item)));
          await Promise.all(branches.map(loadNoteBranch));
        }
      } else if (action === 'notes-retry-import') {
        const {pending} = await notesCall('retry-import');
        await load(); await reloadNotes();
        toast(pending ? '部分记录仍无法写入，请检查磁盘空间、权限或同名文件' : '待写入的随手记录已保存', Boolean(pending));
      } else if (action === 'notes-open') await openNote(el.dataset);
      else if (action === 'notes-mkdir' || action === 'notes-new') await createNoteItem(target || N.selected, action === 'notes-mkdir');
      else if (action === 'notes-native') await notesCall('show-in-folder', noteRef(target || N.open));
      else if (action === 'notes-rename') {
        const name = await v2Prompt('重命名笔记', '文件名可省略 .md', target.name.replace(/\.md$/i, ''));
        if (name !== null) await moveNote(target, parentNote(target), name);
      } else if (action === 'notes-move') {
        const folder = await selectMoveFolder(target);
        if (folder) await moveNote(target, folder);
      } else if (action === 'notes-delete') await deleteNote(target);
      else if (action.endsWith('-folder')) await folderAction(action, target);
      else if (action === 'notes-compare') await compareNote();
      else if (action === 'notes-home-save') {
        const editor = document.getElementById('scratch-editor');
        const request = N.captureId ||= crypto.randomUUID().replaceAll('-', '');
        N.captureBusy = true; setButtonBusy(el, true); editor?.setAttribute('contenteditable', 'false');
        try {
          await notesCall('capture', {id: request, body_html: safeRich(editor?.innerHTML)});
          N.homeDraft = ''; N.homeOpen = false; N.captureId = null;
          await load(); toast('随手记录已保存');
        } finally {
          N.captureBusy = false; setButtonBusy(el, false); editor?.setAttribute('contenteditable', 'true');
        }
      } else if (action.startsWith('notes-home-')) {
        const file = state.data.scratch_notes.find(item => sameNote(item, el.dataset));
        if (!file) throw new Error('记录可能已经移动或删除');
        if (action === 'notes-home-open') { if (await openNote(file)) { await reloadNotes(); page('notes'); } }
        else if (action === 'notes-home-delete') await deleteNote(file);
        else if (action === 'notes-home-copy') {
          await navigator.clipboard.writeText((await notesCall('read', noteRef(file))).body); toast('笔记已复制');
        } else if (action === 'notes-home-task') {
          await notesCall('task', {...noteRef(file), planned_date: state.date}); await load(); toast('已加入所选日期的待办');
        }
      }
    } finally { N.busy = false; }
  }
  paintNotes();
  if (action === 'notes-new' || action === 'notes-md') document.querySelector('#notes-editor')?.focus({preventScroll: true});
  return true;
}

document.addEventListener('input', event => {
  if (event.target.id === 'notes-editor') {
    N.draft = event.target.value;
    const save = document.querySelector('[data-action="notes-save"]');
    if (save) save.disabled = N.saving || !notesDirty();
    const status = document.getElementById('notes-save-state');
    if (status && !N.error) status.textContent = notesDirty() ? '有未保存修改' : '已保存到本机';
  } else if (event.target.id === 'scratch-editor') N.homeDraft = safeRich(event.target.innerHTML);
});
document.addEventListener('contextmenu', event => {
  const row = event.target.closest('[data-tree-item]');
  if (!row) return;
  event.preventDefault();
  openNotesMenu(noteNode(row.dataset), event.clientX, event.clientY);
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#notes-menu')) closeNotesMenu();
});
function clearNotesDrop() { document.querySelectorAll('.notes-drop-target').forEach(row => row.classList.remove('notes-drop-target')); }
document.addEventListener('dragstart', event => {
  const row = event.target.closest('[data-note-file]');
  if (!row || !event.dataTransfer) return;
  N.drag = noteNode(row.dataset);
  if (N.drag) { event.dataTransfer.setData('text/plain', N.drag.name); event.dataTransfer.effectAllowed = 'move'; }
});
document.addEventListener('dragover', event => {
  const row = event.target.closest('[data-drop-folder]');
  if (!N.drag || !row || sameNote(row.dataset, parentNote(N.drag))) return;
  event.preventDefault(); event.dataTransfer.dropEffect = 'move';
  clearNotesDrop(); row.classList.add('notes-drop-target');
});
document.addEventListener('dragleave', event => {
  const row = event.target.closest('[data-drop-folder]');
  if (row && (!(event.relatedTarget instanceof Node) || !row.contains(event.relatedTarget))) row.classList.remove('notes-drop-target');
});
document.addEventListener('dragend', () => { N.drag = null; clearNotesDrop(); });
document.addEventListener('drop', async event => {
  const row = event.target.closest('[data-drop-folder]'), folder = row && noteNode(row.dataset);
  if (!N.drag || !folder) return;
  event.preventDefault();
  const file = N.drag;
  N.drag = null; clearNotesDrop();
  if (N.busy || sameNote(folder, parentNote(file))) return;
  N.busy = true;
  try { await moveNote(file, folder); }
  catch (error) { toast(error.message, true); }
  finally { N.busy = false; paintNotes(); }
});
document.addEventListener('keydown', event => {
  if (state.page !== 'notes' || document.querySelector('dialog[open]') || event.isComposing) return;
  if (event.key === 'Escape' && N.context) closeNotesMenu();
  else if (event.key === 'Escape' && N.focus) { N.focus = false; paintNotes(); }
  else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void saveNote(); }
});
window.addEventListener('beforeunload', event => {
  if (scratchDirty() || notesDirty() || N.saving || N.busy) { event.preventDefault(); event.returnValue = ''; }
});
