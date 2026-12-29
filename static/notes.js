/* Local file tree, Markdown editor, and home capture. */
const N = {
  tree: [], children: new Map(), expanded: new Set(), favorites: new Map(), favoriteExpanded: new Set(),
  errors: new Map(), pending: new Map(),
  selected: null, open: null, draft: '', mode: 'md', excelSheet: 0, ready: false, busy: false, saving: false,
  showHidden: false, treeRatio: .25, mobileView: 'tree', focus: false, error: '',
  position: {start: 0, end: 0, source: 0, preview: 0, tree: 0}, drag: null,
  homeOpen: false, homeDraft: '', captureId: null, captureBusy: false, scratchEdit: null,
};
const notesWidthKey = 'work-notes-file-tree-ratio';
try {
  const saved = Number(localStorage.getItem(notesWidthKey));
  if (saved >= .15 && saved <= .72) N.treeRatio = saved;
} catch {}
const notesCall = (action, body = {}) => api('/api/notes/' + action, {method: 'POST', body});
const noteKey = value => value ? value.root + ':' + value.rel : '';
const sameNote = (a, b) => noteKey(a) === noteKey(b);
const noteRef = value => ({root: value.root, rel: value.rel});
const noteArgs = value => `data-root="${attr(value.root)}" data-rel="${attr(value.rel)}"`;
const parentNote = file => ({root: file.root, rel: file.rel.split('/').slice(0, -1).join('/')});
const refFromKey = key => ({root: key.slice(0, key.lastIndexOf(':')), rel: key.slice(key.lastIndexOf(':') + 1)});
const notesDirty = () => Boolean(N.open?.editable && N.draft !== N.open.body);
const scratchEditDirty = () => Boolean(N.scratchEdit && N.scratchEdit.draft !== N.scratchEdit.body);
const scratchDirty = () => Boolean(richPlain(N.homeDraft).trim() || N.captureBusy || scratchEditDirty());
function paintTree(){
  const tree=document.getElementById('notes-tree-scroll');
  if(!tree)return;
  const y=tree.scrollTop;
  tree.innerHTML=notesTreeContent();
  tree.scrollTop=y;
}
const paintNotes = () => { if (state.page === 'notes') render(); };
const isFolder = item => item?.kind === 'folder';

function noteNode(value) {
  const key = noteKey(value);
  const searchItem = noteSearch.items.find(item => noteKey(item) === key);
  if (searchItem) return searchItem;
  const top = N.tree.find(item => noteKey(item) === key);
  if (top) return top;
  for (const branch of N.children.values()) {
    const item = branch.find(node => noteKey(node) === key);
    if (item) return item;
  }
  return N.favorites.get(key) || null;
}
let noteViewWrite = Promise.resolve(), lastNoteView = '';
function rememberNotesWorkspace() {
  if (!N.preferencesLoaded) return;
  const view = {expanded: [...N.expanded].map(refFromKey), favorite_expanded: [...N.favoriteExpanded].map(refFromKey),
    selected: N.selected && noteRef(N.selected), open: N.open && noteRef(N.open), mode: N.mode,
    mobile_view: N.mobileView, show_hidden: N.showHidden, tree_scroll: N.position.tree};
  const signature = JSON.stringify(view);
  if (signature === lastNoteView) return;
  lastNoteView = signature;
  noteViewWrite = noteViewWrite.then(() => notesCall('workspace', {view})).catch(error => {
    if (signature === lastNoteView) lastNoteView = '';
    toast('文件树状态未保存：' + error.message, true);
  });
}
function captureNotesPosition() {
  window.GitDesk?.capture();
  if (N.restoring) return;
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
  if (state.page !== 'notes') { notePreviewFormat = null; rememberNotesWorkspace(); }
}
function restoreNotesPosition() {
  window.GitDesk?.restore();
  const editor = document.querySelector('#notes-editor');
  if (editor) {
    editor.setSelectionRange(N.position.start, N.position.end);
    editor.scrollTop = N.position.source;
  }
  const preview = document.querySelector('#notes-preview');
  notePreviewFormat = null;
  if (preview) paintNoteMarkdown(N.open, N.draft);
  const tree = document.querySelector('#notes-tree-scroll');
  if (tree) tree.scrollTop = N.position.tree;
  const split = document.querySelector('.notes-split');
  if (split) updateNoteSplit(split);
}

function noteSplitBounds(columns) {
  const width = columns.clientWidth;
  const min = Math.round(Math.min(230, width * .4));
  return {width, min, max: Math.round(Math.max(min, Math.min(width * .72, width - 260)))};
}
function updateNoteSplit(split, value) {
  const columns = split.closest('.notes-columns');
  const {width, min, max} = noteSplitBounds(columns);
  if (!width || split.getClientRects().length === 0) return;
  const current = Math.round(Math.min(max, Math.max(min, value ?? width * N.treeRatio)));
  if (value !== undefined) N.treeRatio = current / width;
  columns.style.setProperty('--notes-width', current + 'px');
  split.setAttribute('aria-valuemin', min);
  split.setAttribute('aria-valuemax', max);
  split.setAttribute('aria-valuenow', current);
}
function saveNoteSplit() {
  try { localStorage.setItem(notesWidthKey, String(N.treeRatio)); } catch {}
}
window.addEventListener('resize', () => {
  const split = document.querySelector('.notes-split');
  if (split) updateNoteSplit(split);
});
document.addEventListener('pointerdown', event => {
  const split = event.target.closest('.notes-split');
  if (!split || event.button !== 0) return;
  const columns = split.closest('.notes-columns');
  const offset = event.clientX - columns.getBoundingClientRect().left - Number(split.getAttribute('aria-valuenow'));
  event.preventDefault();
  split.focus({preventScroll: true});
  split.setPointerCapture(event.pointerId);
  columns.classList.add('is-resizing');
  const move = e => updateNoteSplit(split, e.clientX - columns.getBoundingClientRect().left - offset);
  const stop = () => {
    columns.classList.remove('is-resizing');
    split.removeEventListener('pointermove', move);
    saveNoteSplit();
  };
  split.addEventListener('pointermove', move);
  split.addEventListener('lostpointercapture', stop, {once: true});
});
document.addEventListener('keydown', event => {
  const split = event.target.closest('.notes-split');
  if (!split || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const {min, max} = noteSplitBounds(split.closest('.notes-columns'));
  const current = Number(split.getAttribute('aria-valuenow'));
  updateNoteSplit(split, event.key === 'Home' ? min : event.key === 'End' ? max
    : current + (event.key === 'ArrowLeft' ? -20 : 20));
  saveNoteSplit();
});
document.addEventListener('dblclick', event => {
  const split = event.target.closest('.notes-split');
  if (!split) return;
  N.treeRatio = .25;
  updateNoteSplit(split);
  saveNoteSplit();
});
function setNote(note) {
  clearTimeout(noteIdleTimer);
  clearTimeout(noteLimitTimer);
  clearTimeout(noteCheckpointTimer);
  noteLimitTimer = noteCheckpointTimer = 0;
  N.editorId = crypto.randomUUID().replaceAll('-', '');
  N.checkpointBody = null;
  N.composing = false;
  N.open = note;
  N.draft = note?.body || '';
  N.previewEditing = false;
  N.focusPreviewEditor = false;
  N.excelSheet = 0;
  N.error = '';
  N.position = {...N.position, start: 0, end: 0, source: 0, preview: 0};
}
async function loadNoteBranch(folder, force=false) {
  const key = noteKey(folder), showHidden = N.showHidden;
  const current = N.pending.get(key);
  if (!force && current?.showHidden === showHidden) return current.done;
  const request = {showHidden};
  request.done = (async () => {
    if(!force) await current?.done;
    try {
      const children = await notesCall('explorer', {...noteRef(folder), show_hidden: showHidden});
      if (N.pending.get(key)===request && showHidden === N.showHidden) { N.children.set(key, children); N.errors.delete(key); }
    } catch (error) {
      if (N.pending.get(key)===request && showHidden === N.showHidden) { N.children.delete(key); N.errors.set(key, error.message); }
    } finally {
      if (N.pending.get(key) === request) N.pending.delete(key);
    }
  })();
  N.pending.set(key, request);
  return request.done;
}
function setFavorites(items) { N.favorites = new Map(items.map(item => [noteKey(item), item])); }
function visibleFavorites() { return [...N.favorites.values()].filter(item => N.showHidden || !item.system_hidden); }
async function reloadNotes(updateFavorites = true) {
  const [tree, favorites] = await Promise.all([notesCall('explorer'), updateFavorites ? notesCall('favorites') : null]);
  N.tree = tree;
  if (favorites) setFavorites(favorites);
  N.ready = true;
}
async function refreshNoteBranches(folder = null, expanded = N.expanded) {
  const loaded = new Map();
  async function visit(nodes, expanded) {
    await Promise.all(nodes.map(async item => {
      const key = noteKey(item);
      if (!isFolder(item) || item.hidden || item.unavailable || !expanded.has(key)) return;
      if (!loaded.has(key)) loaded.set(key, loadNoteBranch(item));
      await loaded.get(key);
      await visit(N.children.get(key) || [], N.expanded);
    }));
  }
  if (folder) await visit([folder], expanded);
  else await Promise.all([visit(N.tree, N.expanded), visit(visibleFavorites(), N.favoriteExpanded)]);
}
async function restoreNotesWorkspace() {
  const [saved] = await Promise.all([notesCall('workspace'), reloadNotes(false),loadColors()]);
  const {view, selected, favorites} = saved;
  setFavorites(favorites);
  N.expanded = new Set((view.expanded || []).map(noteKey));
  N.favoriteExpanded = new Set((view.favorite_expanded || []).map(noteKey));
  N.selected = selected?.system_hidden && !view.show_hidden ? null : selected;
  N.mode = view.mode || 'md';
  N.showHidden = Boolean(view.show_hidden);
  N.position.tree = Number(view.tree_scroll) || 0;
  await refreshNoteBranches();
  if (view.open) {
    try {
      setNote(await notesCall('view', view.open));
      N.mobileView = view.mobile_view || 'detail';
    } catch { N.mobileView = 'tree'; }
  }
  N.preferencesLoaded = true;
  const records = await notesCall('recovery');
  if (records.some(record => record.key.startsWith('notes.draft.')))
    toast('有本机草稿可恢复，请点击文件树上方的时钟。');
}
let loadingNotesWorkspace;
function onNotesPage() {
  if (loadingNotesWorkspace || N.busy || (N.ready && N.preferencesLoaded)) return loadingNotesWorkspace;
  N.busy = true; N.restoring = true;
  loadingNotesWorkspace = restoreNotesWorkspace().catch(error => { N.ready = true; N.error = error.message; }).finally(() => {
    loadingNotesWorkspace = null; N.busy = false; paintNotes(); N.restoring = false;
  });
  return loadingNotesWorkspace;
}
async function refreshHomeNotes() {
  try {
    state.data.scratch_notes = await notesCall('home');
    if (state.page === 'home' && !N.homeOpen) render();
  } catch (error) { toast(error.message, true); }
}
async function confirmDraft() {
  do {
    if (!await saveNote()) return false;
  } while (notesDirty());
  return true;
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
  const next = await notesCall('view', noteRef(file));
  if (!await confirmDraft()) return false;
  if (sameNote(N.open, next)) { N.open = next; N.draft = next.body; N.error = ''; }
  else { setNote(next); N.mode = 'md'; }
  N.selected = noteNode(parentNote(file)) || N.selected;
  N.mobileView = 'detail';
  return true;
}

async function expandNotePath({root, rel}) {
  const parts = rel ? rel.split('/') : [];
  for (let depth = 0; depth <= parts.length; depth++) {
    const ref = {root, rel: parts.slice(0, depth).join('/')};
    N.expanded.add(noteKey(ref));
    await loadNoteBranch(ref);
  }
}

function setNoteReadOnly(readOnly) {
  const source = document.getElementById('notes-editor');
  if (source) source.readOnly = readOnly;
  for (const surface of document.querySelectorAll('#notes-preview [data-note-edit-group][role="textbox"]')) {
    surface.contentEditable = String(!readOnly);
  }
}

async function openDesktopMarkdown(path) {
  if (window.GitDesk?.active && !await GitDesk.leave()) return;
  await onNotesPage();
  if (N.busy || dossierDirty() || reportDirty() || document.querySelector('dialog[open]')) {
    throw new Error('请先完成当前编辑或关闭对话框，再打开 Markdown 文件');
  }
  N.busy = N.changingFile = true;
  setNoteReadOnly(true);
  try {
    const ref = await notesCall('locate-markdown', {path});
    if (!await openNote(ref)) return;
    if (ref.show_hidden) N.showHidden = true;
    queueNoteSearch('');
    N.focus = false;
    await reloadNotes(false);
    await expandNotePath(parentNote(ref));
    N.selected = noteNode(parentNote(ref));
    if (state.page !== 'notes') page('notes');
    else paintNotes();
    document.querySelector(`#notes-tree-scroll [data-action="notes-open"][data-root="${CSS.escape(ref.root)}"][data-rel="${CSS.escape(ref.rel)}"]`)
      ?.scrollIntoView({block: 'nearest'});
    captureNotesPosition();
    rememberNotesWorkspace();
  } finally {
    N.busy = N.changingFile = false;
    setNoteReadOnly(false);
  }
}

if (window.WorkNotesDesktop && window.chrome?.webview) {
  let desktopOpen = Promise.resolve();
  window.chrome.webview.addEventListener('message', event => {
    if (event.data?.type !== 'open-markdown' || typeof event.data.path !== 'string') return;
    desktopOpen = desktopOpen.then(() => openDesktopMarkdown(event.data.path)).catch(error => toast(error.message, true));
  });
  document.addEventListener('work-notes-ready', () => window.chrome.webview.postMessage('markdown-ready'), {once: true});
}

function notesIconButton(action, icon, label, extra = '') {
  return `<button type="button" class="notes-icon" data-action="${action}" title="${attr(label)}" aria-label="${attr(label)}" ${extra}>${uiIcon(icon)}</button>`;
}
function treeRows(nodes, depth = 0, shortcut = '', favoriteRoot = false) {
  return nodes.map(item => {
    const key = noteKey(item), view = favoriteRoot ? key : shortcut;
    const args = `${noteArgs(item)} data-view="${attr(view)}"`, directory = isFolder(item);
    const available = !item.hidden && !item.unavailable, favorite = N.favorites.has(key);
    const expanded = available && (favoriteRoot ? N.favoriteExpanded : N.expanded).has(key);
    const active = directory ? sameNote(N.selected, item) : sameNote(N.open, item);
    const arrow = directory && available ? uiIcon(expanded ? 'chevron-down' : 'chevron-right') : '';
    const icon = directory ? 'projects' : item.editable ? 'notes' : 'reports';
    const row = `<div class="notes-tree-row ${active ? (directory ? 'is-folder-selected' : 'is-selected') : ''}${item.system_hidden ? ' is-hidden-on-disk' : ''}${item.fixed && !favoriteRoot ? ' notes-fixed' : ''}" style="--depth:${depth}" ${args}
      ${directory && available && !item.fixed ? 'data-drop-folder' : ''} ${item.editable ? 'draggable="true" data-note-file' : ''} data-tree-item>
      ${(noteColors.get(key)||[]).map(i=>'<button type="button" data-action="notes-color" data-color="'+i+'" aria-label="筛选'+tagNames[i]+'色" class="note-tag" style="--dot:'+tagPalette[i]+'"></button>').join('')}<button class="notes-item" type="button" data-action="${directory ? 'notes-folder' : 'notes-open'}" ${args}
        aria-current="${active}" ${directory && available ? `aria-expanded="${expanded}"` : ''} ${favoriteRoot ? 'data-favorite-root' : ''} ${item.unavailable ? 'disabled' : ''} title="${attr(item.path || item.name)}">
        <span class="notes-tree-arrow">${arrow}</span>${uiIcon(icon)}<span class="notes-node-name">${!directory && item.name.length > 14 ? `<span>${esc(item.name.slice(0,-7))}</span><span>${esc(item.name.slice(-7))}</span>` : esc(item.name)}</span>
        ${item.unavailable ? '<small>暂不可访问</small>' : item.hidden ? '<small>已隐藏</small>' : ''}
      </button>${item.hidden ? notesIconButton('notes-unhide-folder', 'eye', '恢复文件夹显示', args) : ''}
      ${available || favorite ? notesIconButton('notes-favorite', 'q10', `${favorite ? '取消收藏' : '收藏'} ${item.name}`, `${args} aria-pressed="${favorite}"`) : ''}
      ${item.fixed || item.unavailable ? '' : notesIconButton('notes-menu', 'more', directory ? '文件夹操作' : '文件操作', args)}</div>`;
    if (!directory || !expanded) return row;
    const children = N.children.get(key);
    const hint = N.errors.get(key) || (children ? (children.length ? '' : '此文件夹为空') : '正在读取…');
    return row + (hint ? `<p class="notes-tree-hint" style="--depth:${depth+1}">${esc(hint)}</p>` : treeRows(children, depth + 1, view));
  }).join('');
}
function notesTreeContent() {
  const [inbox, ...disks] = N.tree, favorites = visibleFavorites();
  if (!inbox) return (window.GitDesk?.entry() || '') + `<p class="notes-tree-hint" style="--depth:0">${N.ready ? '暂无可访问的文件' : '正在读取本机文件…'}</p>`;
  return treeRows([inbox]) + (favorites.length ? `<section class="notes-favorites" aria-label="收藏">
    <h3>收藏</h3>${treeRows(favorites, 0, '', true)}</section>` : '') + (window.GitDesk?.entry() || '') + treeRows(disks);
}
const tagPalette=['#cf6262','#dc8a45','#d6ae39','#589671','#598ac2','#9472bd','#91989e'];
const tagNames=['红','橙','黄','绿','蓝','紫','灰'];
let noteColors=new Map(), tagFilter=-1,tagResults=[],colorVersion=0;
function colorButtons(){
  return tagPalette.map((color,i)=>
    '<button type="button" data-action="notes-color" data-color="'+i+'" title="'+tagNames[i]+'色，再次点击取消筛选" aria-label="筛选'+tagNames[i]+'色" aria-pressed="'+(tagFilter===i)+'" style="--dot:'+color+'">'+(tagFilter===i?'✓':'')+'</button>').join('');
}
async function loadColors(){
  const version=++colorVersion;
  const [items,results]=await Promise.all([notesCall('colors'),tagFilter<0?[]:notesCall('colors',{filter:tagFilter,show_hidden:N.showHidden})]);
  if(version!==colorVersion)return;
  noteColors=new Map(items.map(x=>[noteKey(x),x.colors]));
  tagResults=results;
  if(tagFilter>=0)queueNoteSearch(noteSearch.query);
}
function noteColorRow(item){
  if(!item.rel)return null;
  const row=document.createElement('div');
  row.className='note-color-row';
  row.setAttribute('role','group');
  row.setAttribute('aria-label','颜色标签');
  const active=noteColors.get(noteKey(item))||[];
  tagPalette.forEach((color,i)=>{
    const button=document.createElement('button');
    button.type='button';
    button.style.setProperty('--tag-color',color);
    button.title=(active.includes(i)?'取消':'添加')+tagNames[i]+'色标签';
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-pressed',String(active.includes(i)));
    button.onclick=()=>{
      closeActionMenu({restoreFocus:true});
      tagWrites=tagWrites.then(async()=>{
        const selected=new Set(noteColors.get(noteKey(item))||[]);
        if(!selected.delete(i))selected.add(i);
        await notesCall('colors',{...noteRef(item),colors:[...selected].sort()});
        await loadColors();
        paintTree();
      }).catch(e=>toast(e.message,true));
    };
    row.append(button);
  });
  return row;
}
let tagWrites=Promise.resolve();
const noteSearch = {query: '', items: [], info: '', controller: null, timer: 0};
function searchResultLocation(item) {
  const root = N.tree.find(node => node.root === item.root)?.name || item.root;
  const parts = item.rel.split('/').slice(0, -1);
  return [root, ...(parts.length > 2 ? ['…', ...parts.slice(-2)] : parts)].join(' › ');
}
function noteSearchContent() {
  return `<p class="notes-search-status" role="status">${esc(noteSearch.info)}</p>${noteSearch.items.map(item =>
    `<div class="tag-result"><button type="button" class="notes-search-result" ${noteArgs(item)} title="${attr(item.path)}"
      data-action="${isFolder(item) ? 'notes-locate' : 'notes-open'}"
      ${!isFolder(item) && sameNote(item, N.open) ? 'aria-current="true"' : ''}>
      ${uiIcon(isFolder(item) ? 'projects' : 'notes')}<span><strong>${esc(item.name)}</strong><small>${esc(searchResultLocation(item))}</small></span></button>${notesIconButton('notes-menu','more','文件操作',noteArgs(item))}</div>`
  ).join('')}`;
}
function updateNoteSearch() {
  const results = document.getElementById('notes-search-results');
  const tree = document.getElementById('notes-tree-scroll');
  if (!results || !tree) return;
  results.hidden = tagFilter<0 && !noteSearch.query.trim();
  tree.hidden = !results.hidden;
  const focused = results.contains(document.activeElement) ? document.activeElement.dataset : null;
  results.innerHTML = results.hidden ? '' : noteSearchContent();
  if (focused) [...results.querySelectorAll('button')].find(button =>
    button.dataset.root === focused.root && button.dataset.rel === focused.rel)?.focus({preventScroll: true});
}
function queueNoteSearch(query) {
  clearTimeout(noteSearch.timer);
  noteSearch.controller?.abort();
  noteSearch.controller = null;
  noteSearch.query = query;
  noteSearch.items = [];
  if(tagFilter>=0){
    noteSearch.items=tagResults.filter(x=>x.name.toLowerCase().includes(query.trim().toLowerCase()));
    noteSearch.info=tagNames[tagFilter]+'色标签 · '+noteSearch.items.length+' 项';
    updateNoteSearch();return;
  }
  noteSearch.info = '正在搜索本机文件…';
  updateNoteSearch();
  if (query.trim()) noteSearch.timer = setTimeout(searchLocalNotes, 250);
}
async function searchLocalNotes() {
  const controller = new AbortController();
  noteSearch.controller = controller;
  try {
    const response = await fetch('/api/notes/search', {
      method: 'POST', signal: controller.signal,
      headers: {'Content-Type': 'application/json', 'X-Workbench-Token': TOKEN},
      body: JSON.stringify({query: noteSearch.query, show_hidden: N.showHidden}),
    });
    if (!response.ok) throw new Error((await response.json()).error || '搜索失败');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '', finished = false;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done || controller.signal.aborted) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        let changed = false;
        for (const line of lines) {
          const data = JSON.parse(line);
          noteSearch.items.push(...data.items);
          if (!data.done && !data.items.length) continue;
          changed = true;
          finished = Boolean(data.done);
          const count = noteSearch.items.length;
          const label = count ? `${count} 条结果` : '没有匹配的文件或文件夹';
          noteSearch.info = finished ? label + (data.limited ? ' · 可输入更多关键词缩小范围' : '') +
            (data.skipped ? ' · 部分目录无法读取' : '') : `正在搜索 · ${count} 条结果`;
        }
        if (changed) updateNoteSearch();
      }
      if (!finished && !controller.signal.aborted) throw new Error('搜索中断，请重新搜索');
    } finally { reader.releaseLock(); }
  } catch (error) {
    if (controller.signal.aborted) return;
    noteSearch.info = error.message;
    updateNoteSearch();
  } finally {
    if (noteSearch.controller === controller) noteSearch.controller = null;
  }
}
function excelColLabel(index) {
  let col = '', n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}
function renderExcelPreview(doc) {
  const sheets = doc.sheets || [];
  if (!sheets.length) return '<div class="notes-no-file"><p>此表格没有可预览的工作表</p></div>';
  const idx = Math.min(Math.max(0, N.excelSheet || 0), sheets.length - 1);
  const sheet = sheets[idx];
  const cols = Math.max(sheet.shown_cols || 0, 1);
  const tabs = `<div class="office-sheet-tabs" role="tablist" aria-label="工作表切换">${sheets.map((s, i) =>
    `<button type="button" role="tab" aria-selected="${i === idx}" class="office-sheet-tab ${i === idx ? 'active' : ''}" data-action="notes-excel-sheet" data-sheet="${i}"><span>${esc(s.name)}</span><small>${s.total_rows || 0}行</small></button>`
  ).join('')}</div>`;
  const body = !sheet.rows?.length ? '<div class="notes-no-file"><p>此工作表为空</p></div>' :
    `<div class="office-excel-scroll"><table class="office-excel-grid"><thead><tr><th class="excel-corner">#</th>${
      Array.from({length: cols}, (_, c) => `<th scope="col">${excelColLabel(c)}</th>`).join('')
    }</tr></thead><tbody>${sheet.rows.map((row, r) => `<tr><th scope="row" class="excel-rownum">${r + 1}</th>${
      row.map(cell => {
        if (cell.skip) return '';
        const span = (cell.cs > 1 ? ` colspan="${cell.cs}"` : '') + (cell.rs > 1 ? ` rowspan="${cell.rs}"` : '');
        return `<td${span}${cell.num ? ' class="is-num"' : ''}>${esc(cell.v)}</td>`;
      }).join('')
    }</tr>`).join('')}</tbody></table></div>`;
  const trunc = sheet.truncated ? `<div class="office-trunc-hint">当前预览前 ${sheet.shown_rows} 行 × ${sheet.shown_cols} 列（共 ${sheet.total_rows} 行 × ${sheet.total_cols} 列），点击右上角「在WPS中打开」可查看全表。</div>` : '';
  return `<div class="office-excel-view">${tabs}${body}${trunc}</div>`;
}
function renderPptPreview(doc) {
  const slides = doc.slides || [];
  if (!slides.length) return '<div class="notes-no-file"><p>此演示文稿暂无可预览的幻灯片</p></div>';
  return `<div class="office-ppt-view">${slides.map(slide => `<article class="office-slide-card" id="office-slide-${slide.number}">
    <header class="office-slide-head"><span class="office-slide-badge">第 ${slide.number} 页</span>${slide.title ? `<h3>${esc(slide.title)}</h3>` : '<span class="muted">无标题页</span>'}</header>
    <div class="office-slide-body">${slide.blocks?.length ? slide.blocks.map(block => {
      if (block.kind === 'image') return `<figure class="office-slide-figure"><img src="${attr(block.src)}" alt="第 ${slide.number} 页插图" loading="lazy"></figure>`;
      if (block.kind === 'table') return `<div class="office-table-wrap"><table class="office-doc-table"><tbody>${block.rows.map((r, ri) => `<tr>${r.map(c => ri === 0 && block.rows.length > 1 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      return `<ul class="office-slide-list">${block.items.map(it => `<li style="--lvl:${it.level || 0}">${esc(it.text)}</li>`).join('')}</ul>`;
    }).join('') : (slide.title ? '' : '<p class="muted">本页无文字要素，可点击右上角「在WPS中打开」查看完整画布</p>')}</div>
    ${slide.notes ? `<footer class="office-slide-notes"><strong>备注：</strong><span>${esc(slide.notes)}</span></footer>` : ''}
  </article>`).join('')}</div>`;
}
function fileContent() {
  if (N.open.format === 'image') return `<div class="notes-image"><img src="data:${attr(N.open.mime)};base64,${attr(N.open.body)}" alt="${attr(N.open.name)}"></div>`;
  if (N.open.format === 'office-pdf') return `<div class="office-pdf-view"><iframe class="notes-pdf-frame" src="/api/notes/pdf?${qs({...noteRef(N.open), token: TOKEN})}#view=FitH" title="${attr(N.open.name)}"></iframe></div>`;
  if (N.open.format === 'office-word') return `<article class="office-word-view document-body">${N.open.html || '<p class="muted">此文档暂无可提取的正文内容，可点击右上角「在WPS中打开」查看。</p>'}</article>`;
  if (N.open.format === 'office-excel') return renderExcelPreview(N.open);
  if (N.open.format === 'office-ppt') return renderPptPreview(N.open);
  if (N.open.format === 'office-legacy') return `<div class="notes-no-file office-legacy-card"><div class="office-legacy-inner"><strong>${esc(N.open.kind_label || N.open.name)}</strong><p>${esc(N.open.summary || N.open.status || '点击下方按钮在 WPS 中查看完整排版')}</p>${N.open.can_open_wps ? `<button type="button" class="primary-btn notes-wps-button" data-action="notes-open-wps">${uiIcon('wps')}<span>在WPS中打开</span></button>` : ''}</div></div>`;
  if (N.open.format === 'text' && N.open.body) return `<pre class="notes-text">${esc(N.open.body)}</pre>`;
  return `<div class="notes-no-file"><p>${esc(N.open.status || '文件没有可预览的文字')}</p></div>`;
}
const zoomableNoteFormats = new Set(['image', 'office-pdf', 'office-word', 'office-excel', 'office-ppt', 'text']);

function noteEditor(open) {
  return `<textarea id="notes-editor" data-note-key="${attr(noteKey(open))}" aria-label="Markdown 源码" placeholder="开始写笔记…" spellcheck="false" ${N.changingFile ? 'readonly' : ''}>
${esc(N.draft)}</textarea>`;
}

function showNoteZoom(source, format) {
  if (!source) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'note-zoom-dialog';
  dialog.setAttribute('aria-label', '放大预览');
  const pdf = format === 'office-pdf', image = source instanceof HTMLImageElement;
  dialog.innerHTML = `<div class="note-zoom-head"><strong>${esc(image && source.alt ? source.alt : N.open.name)}</strong>
    <form method="dialog"><button class="notes-icon" title="关闭放大预览" aria-label="关闭放大预览" autofocus>${uiIcon('close')}</button></form></div>
    ${pdf ? '' : `<div class="note-zoom-controls" aria-label="缩放预览"><button type="button" class="text-btn" data-scale="-1" aria-label="缩小">−</button><button type="button" class="text-btn" data-scale="0" aria-label="恢复默认大小">100%</button><button type="button" class="text-btn" data-scale="1" aria-label="放大">＋</button></div>`}
    <div class="note-zoom-scroll"></div>`;
  const viewport = dialog.querySelector('.note-zoom-scroll');
  const content = source.cloneNode(true);
  content.removeAttribute('id');
  content.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
  content.querySelectorAll('[data-note-edit-group]').forEach(node => {
    for (const name of ['contenteditable','role','aria-label','aria-multiline']) node.removeAttribute(name);
  });
  content.querySelectorAll('input[type=checkbox]').forEach(node => { node.disabled = true; });
  content.querySelectorAll('[data-note-image-zoom],.office-sheet-tabs').forEach(node => node.remove());
  if (image) content.removeAttribute('loading');
  viewport.append(content);
  if (pdf) viewport.classList.add('is-pdf');
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  document.body.append(dialog);
  dialog.showModal();
  if (pdf) return;
  const reset = dialog.querySelector('[data-scale="0"]');
  let scale = 1;
  if (image) content.style.width = Math.min(source.naturalWidth || source.width, viewport.clientWidth - 32) + 'px';
  dialog.querySelector('.note-zoom-controls').addEventListener('click', event => {
    const control = event.target.closest('[data-scale]');
    if (!control) return;
    const step = Number(control.dataset.scale);
    scale = step ? Math.min(4, Math.max(.5, scale + step * .25)) : 1;
    content.style.zoom = scale;
    reset.textContent = Math.round(scale * 100) + '%';
  });
}

function notesDetail() {
  const open = N.open;
  const editor = open?.editable;
  const title = open?.name || N.selected?.name || '本机文件';
  const path = open?.path || N.selected?.path || '';
  return `<div class="notes-detail-head">
    ${N.focus ? '' : notesIconButton('notes-mobile-tree', 'chevron-left', '返回文件树', 'data-mobile-back')}
    <div class="notes-title"><h2>${esc(title)}</h2>${path ? noteBreadcrumb(open || N.selected) : ''}</div>
    <div class="notes-detail-actions">
      ${editor ? `<div class="notes-modes" role="group" aria-label="正文显示模式">
        <button type="button" data-action="notes-md" aria-pressed="${N.mode === 'md'}">MD</button>
        <button type="button" data-action="notes-preview" aria-pressed="${N.mode === 'preview'}">预览</button>
        ${N.mode === 'preview' ? `<button type="button" data-action="notes-preview-edit" aria-pressed="${Boolean(N.previewEditing)}">${N.previewEditing ? '结束编辑' : '编辑'}</button>` : ''}</div>
        <button class="text-btn note-save-indicator" data-action="notes-save" id="notes-save-state" aria-live="polite" title="立即保存（Ctrl+S）" ${!notesDirty() || N.saving ? 'disabled' : ''}>${esc(noteSaveLabel())}</button>
        ${open.root==='inbox'?notesIconButton('notes-append-writing','writing','加入写作文章'):''}
        <button type="button" class="text-btn notes-export-button" data-action="notes-export" aria-haspopup="true"
          aria-label="导出笔记" title="导出 PDF 或 Word">${uiIcon('download')}<span>导出</span></button>` : ''}
      ${(editor ? N.mode === 'preview' : zoomableNoteFormats.has(open?.format) && (open.format !== 'text' || open.body)) ? `<button type="button" class="text-btn" data-action="notes-zoom" aria-haspopup="dialog">放大</button>` : ''}
      ${open?.can_open_wps ? `<button type="button" class="primary-btn notes-wps-button" data-action="notes-open-wps" title="使用 WPS Office 打开当前文件">${uiIcon('wps')}<span>在WPS中打开</span></button>` : ''}
      ${open && !editor ? notesIconButton('notes-native', 'projects', '在文件夹中显示') : ''}
      ${notesIconButton('notes-focus', N.focus ? 'exit-fullscreen' : 'fullscreen', N.focus ? '退出全屏' : '全屏',
        `aria-pressed="${N.focus}"`)}
    </div></div>
    ${!open ? `<div class="notes-no-file"><p>${esc(N.error || '从文件树打开一个文件')}</p></div>` :
      `<div class="notes-editor-frame">${!editor ? fileContent() : N.mode === 'md' ? noteEditor(open) :
        `<article id="notes-preview" data-note-key="${attr(noteKey(open))}" class="document-body${N.previewEditing ? ' is-editing' : ''}" aria-label="Markdown 预览"><p class="hint">正在渲染预览…</p></article>`}
      </div>`}
    ${editor ? `<div class="notes-status" id="notes-save-error" role="status" ${N.error ? '' : 'hidden'}><span class="danger-text">${esc(N.error)}</span><button class="text-btn" data-action="notes-compare">查看磁盘版本</button><button class="text-btn" data-action="notes-keep-draft">保留草稿并关闭</button></div>` : open?.status ? `<div class="notes-status">${esc(open.status)}</div>` : ''}`;
}
function noteBreadcrumb(item) {
  const root = N.tree.find(node => node.root === item.root)?.name || '本机文件';
  const dirs = item.rel.split('/').filter(Boolean);
  if (!isFolder(item)) dirs.pop();
  return `<div class="note-breadcrumb" title="${attr(item.path)}">${[root, ...dirs].map((label, i) =>
    `<button type="button" data-action="notes-locate" data-root="${attr(item.root)}" data-rel="${attr(dirs.slice(0,i).join('/'))}">${esc(label)}</button>`).join('<span>›</span>')}</div>`;
}
function notesPending() {
  const count = state.data.scratch_pending || 0;
  return count ? `<div class="notes-pending" role="status"><span>${count} 条记录等待写入本机，原内容已保留。</span>
    <button type="button" class="text-btn" data-action="notes-retry-import">重试写入</button></div>` : '';
}
function notesView() {
  if (window.GitDesk?.active) return GitDesk.view();
  if (!N.ready && !N.busy) void onNotesPage();
  return `<section class="notes-workspace panel ${N.focus ? 'notes-focus' : ''}" data-mobile="${N.mobileView}" aria-label="文件管理">
    ${notesPending()}<div class="notes-columns">
    <aside class="notes-pane notes-tree" aria-label="本机文件树">
      <div class="notes-pane-head"><input id="notes-search" type="search" aria-label="搜索本机文件和文件夹"
        placeholder="搜索文件和文件夹" maxlength="200" autocomplete="off" value="${attr(noteSearch.query)}"><div class="notes-pane-actions">
        ${notesIconButton('notes-create', 'create-file', '新建文件夹或笔记', 'aria-haspopup="true"')}
        ${notesIconButton('notes-recovery', 'clock', '恢复草稿或上次保存前的内容')}
        ${notesIconButton('notes-refresh', 'refresh', '刷新')}
        ${notesIconButton('notes-hidden', N.showHidden ? 'eye' : 'eye-off', N.showHidden ? '隐藏隐藏文件和文件夹' : '显示隐藏文件和文件夹', `aria-pressed="${N.showHidden}"`)}</div></div>
      <div class="note-colors">${colorButtons()}</div>
      <div class="notes-pane-scroll" id="notes-tree-scroll" ${tagFilter>=0 || noteSearch.query.trim() ? 'hidden' : ''}>${notesTreeContent()}</div>
      <div class="notes-pane-scroll" id="notes-search-results" ${tagFilter>=0 || noteSearch.query.trim() ? '' : 'hidden'}>${tagFilter>=0 || noteSearch.query.trim() ? noteSearchContent() : ''}</div>
      <button class="text-btn notes-mobile-back" data-action="notes-mobile-detail">返回正文</button>
    </aside>
    ${N.focus ? '' : `<div class="notes-split" tabindex="0" role="separator" aria-orientation="vertical"
      aria-label="调整文件树宽度" aria-controls="notes-tree-scroll" title="拖动调整宽度，双击恢复默认"></div>`}
    <section class="notes-pane notes-detail" aria-label="文件内容">${notesDetail()}</section>
    </div></section>`;
}
function scratchPreview(file){
  const stamp=(file.created_at||file.updated_at||'').slice(0,16).replace('T',' ');
  const time=stamp.replace(/^\d{4}-(\d\d)-(\d\d)/,'$1月$2日');
  return `<div class="scratch-note-content" ${noteArgs(file)} title="双击原位编辑"><p class="scratch-body">${esc(file.summary||'')}</p></div>
    <button type="button" class="text-btn scratch-more" data-action="notes-home-expand" ${noteArgs(file)} aria-expanded="false" hidden>展开</button>
    <time title="${attr(stamp)}">${esc(time)}</time>`;
}
const scratchSizer=new ResizeObserver(entries=>{
  for(const {target} of entries){
    const button=target.closest('.scratch-note')?.querySelector('.scratch-more');
    if(button&&!target.classList.contains('open'))button.hidden=target.scrollHeight<=target.clientHeight+1;
  }
});
function sizeScratchNotes(){
  scratchSizer.disconnect();
  document.querySelectorAll('#app-main .scratch-body').forEach(el=>scratchSizer.observe(el));
}

function scratchView() {
  const recent = state.data.scratch_notes || [];
  const files = N.scratchEdit && !recent.some(file => sameNote(file, N.scratchEdit)) ? [...recent, N.scratchEdit] : recent;
  return `<aside class="home-side">${dogReminderView()}<section class="panel scratch-panel"><div class="label-row">
    <h2 class="section-title">${uiIcon("edit")}随手记录</h2><div class="row">
    <button class="text-btn" data-action="notes-home-new" aria-expanded="${N.homeOpen}">记一条</button></div></div>
    ${notesPending()}${N.homeOpen ? `<div class="scratch-compose">${rte('scratch-editor', N.homeDraft, '想到什么，先记下来…', true)}
      <div class="row scratch-actions"><button class="text-btn" data-action="notes-home-cancel">取消</button><button class="primary-btn" data-action="notes-home-save">保存</button></div></div>` : ''}
    <div class="scratch-list">${files.map(file => `<article class="scratch-note">
      ${sameNote(file, N.scratchEdit) ? `<div class="scratch-inline-edit">
        <textarea id="scratch-inline-editor" aria-label="修改随手记录" spellcheck="false" ${N.captureBusy ? 'readonly' : ''}>\n${esc(N.scratchEdit.draft)}</textarea>
        <div class="row scratch-actions"><button class="text-btn" data-action="notes-home-edit-cancel">取消</button>
          <button class="primary-btn" data-action="notes-home-edit-save" ${N.captureBusy ? 'disabled' : ''}>保存</button></div></div>` :
        scratchPreview(file)}
      ${sameNote(file, N.scratchEdit) ? '' : `<div class="row row-wrap">
        <button class="text-btn" data-action="notes-home-edit" ${noteArgs(file)} title="编辑" aria-label="编辑">${uiIcon("edit")}</button>
        <button class="text-btn" data-action="notes-home-copy" ${noteArgs(file)} title="复制" aria-label="复制">${uiIcon("copy")}</button>
        <button class="text-btn" data-action="notes-home-writing" ${noteArgs(file)} title="加入写作文章" aria-label="加入写作文章">${uiIcon("writing")}</button>
        <button class="text-btn" data-action="notes-home-task" ${noteArgs(file)} ${file.task_id ? 'disabled' : ''} title="${file.task_id ? '已加入待办' : '加入待办'}" aria-label="${file.task_id ? '已加入待办' : '加入待办'}">${uiIcon("notes")}</button>
        <button class="text-btn danger-text" data-action="notes-home-delete" ${noteArgs(file)} title="删除" aria-label="删除">${uiIcon("trash")}</button>
      </div>`}</article>`).join('') || '<div class="empty-sm">点击「记一条」，记录此刻的想法。</div>'}</div></section></aside>`;
}

async function startScratchEdit(ref) {
  if (N.busy || N.captureBusy) return;
  if (sameNote(ref, N.scratchEdit)) { document.getElementById('scratch-inline-editor')?.focus(); return; }
  if (scratchEditDirty()) { toast('请先保存或取消正在编辑的随手记录'); return; }
  N.busy = true;
  try {
    const file = await notesCall('read', noteRef(ref));
    N.scratchEdit = {...file, draft: file.body, editor: crypto.randomUUID().replaceAll('-', '')};
    if (state.page === 'home') {
      render();
      document.getElementById('scratch-inline-editor')?.focus({preventScroll: true});
    }
  } finally { N.busy = false; }
}

async function saveScratchEdit(button) {
  const file = N.scratchEdit;
  if (!file || N.captureBusy) return;
  if (!file.draft.trim()) throw new Error('请输入记录内容');
  if (!scratchEditDirty()) { N.scratchEdit = null; render(); return; }
  N.captureBusy = true;
  setButtonBusy(button, true);
  const input = document.getElementById('scratch-inline-editor');
  if (input) input.readOnly = true;
  try {
    const data = {...noteRef(file), body: file.draft, editor: file.editor, revision: file.revision};
    await notesCall('checkpoint', data);
    const saved = await notesCall('save', data);
    if (sameNote(N.open, file) && !notesDirty()) {
      N.open = {...N.open, ...saved};
      N.draft = saved.body;
    }
    N.scratchEdit = null;
    await refreshHomeNotes();
    if (state.page === 'home' && N.homeOpen) render();
    toast('随手记录已保存');
  } finally {
    N.captureBusy = false;
    setButtonBusy(button, false);
    const current = document.getElementById('scratch-inline-editor');
    if (current) current.readOnly = false;
  }
}

function openNotesMenu(item, opener, x, y) {
  if (!item || item.fixed || item.unavailable) return;
  const directory = isFolder(item);
  const data = noteRef(item);
  const protectedFolder = directory && (!item.rel || item.hidden);
  const items = [
    ...(!directory && item.can_open_wps ? [{action:'notes-open-wps',label:'在WPS中打开',icon:'wps',data}] : []),
    ...(!directory && /\.md$/i.test(item.name) && dog.config?.enabled ? [{action:'puppy-note',label:'让Puppy看看',icon:'spark',data}] : []),
    {action:'notes-native',label:'在文件夹中显示',icon:'projects',data},
    {action:'notes-copy-path',label:'复制文件路径',icon:'copy',data},
    {action:directory ? 'notes-rename-folder' : 'notes-rename',label:'重命名',icon:'edit',disabled:protectedFolder,data},
    {action:directory ? 'notes-hide-folder' : 'notes-delete',label:'删除',icon:'trash',danger:true,disabled:protectedFolder,data},
  ];
  showActionMenu(directory ? '文件夹操作' : '文件操作', items, opener, x, y, noteColorRow(item));
}
async function refreshParents(...items) {
  const refs = new Map(items.filter(Boolean).map(item => [noteKey(item), item]));
  for (const folder of refs.values()) if (N.expanded.has(noteKey(folder)) || N.favoriteExpanded.has(noteKey(folder))) await loadNoteBranch(folder,true);
  paintTree();
  await Promise.all([reloadNotes(), loadColors()]);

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
let noteIdleTimer, noteLimitTimer, noteCheckpointTimer, noteWriteQueue = Promise.resolve();
function noteSaveLabel() {
  if (N.saving) return '正在保存…';
  if (N.error) return '保存失败 · 重试';
  return notesDirty() ? '待保存 · 立即保存' : '✓ 已保存';
}
function updateNoteStatus() {
  const button = document.getElementById('notes-save-state');
  if (!button) return;
  const label = noteSaveLabel();
  if (button.textContent !== label) button.textContent = label;
  button.disabled = N.saving || !notesDirty();
  const error = document.getElementById('notes-save-error');
  error.hidden = !N.error;
  error.querySelector('span').textContent = N.error;
}
async function closeNoteWithDraft() {
  if (!await v2Confirm('关闭当前笔记？尚未写入文件的内容会保留在「笔记恢复」。')) return;
  await enqueueNoteWrite(() => checkpointNote(N.open, N.draft, N.editorId));
  setNote(null);
  paintNotes();
  rememberNotesWorkspace();
}
function enqueueNoteWrite(work) {
  const result = noteWriteQueue.then(work);
  noteWriteQueue = result.catch(() => {});
  return result;
}
async function checkpointNote(open, body, editor) {
  if (body === N.checkpointBody) return;
  if (body === open.body) {
    if (N.checkpointBody !== null)
      await notesCall('recovery', {key: 'notes.draft.' + editor, body: N.checkpointBody, remove: true});
    N.checkpointBody = null;
  } else {
    await notesCall('checkpoint', {...noteRef(open), editor, body});
    N.checkpointBody = body;
  }
}
function scheduleNoteSave() {
  const open = N.open;
  if (!noteCheckpointTimer) {
    noteCheckpointTimer = setTimeout(() => {
      enqueueNoteWrite(async () => {
        if (N.open === open) await checkpointNote(open, N.draft, N.editorId);
      }).catch(() => { /* The file save retries the checkpoint and displays any error. */ })
        .finally(() => { if (N.open === open) noteCheckpointTimer = 0; });
    }, 300);
  }
  clearTimeout(noteIdleTimer);
  if (N.error || N.composing) return;
  noteIdleTimer = setTimeout(saveNote, 1200);
  if (!noteLimitTimer) noteLimitTimer = setTimeout(saveNote, 8000);
}
function saveNote() {
  clearTimeout(noteIdleTimer);
  clearTimeout(noteLimitTimer);
  noteLimitTimer = 0;
  const open = N.open, editor = N.editorId;
  return enqueueNoteWrite(async () => {
    if (!open?.editable || N.open !== open) return true;
    const body = N.draft;
    N.saving = true;
    updateNoteStatus();
    try {
      await checkpointNote(open, body, editor);
      if (body !== open.body) {
        const saved = await notesCall('save', {...noteRef(open), body, editor, revision: open.revision});
        Object.assign(open, saved);
        if (N.draft === body) N.draft = saved.body;
        N.checkpointBody = null;
      }
      N.error = '';
      return true;
    } catch (error) {
      N.error = error.message;
      clearTimeout(noteIdleTimer);
      clearTimeout(noteLimitTimer);
      noteLimitTimer = 0;
      return false;
    } finally {
      N.saving = false;
      updateNoteStatus();
      if (!N.error && !N.composing && notesDirty()) scheduleNoteSave();
    }
  });
}
async function showNoteRecovery() {
  const records = await notesCall('recovery');
  const dialog = document.createElement('dialog');
  dialog.className = 'notes-dialog';
  dialog.setAttribute('aria-label', '笔记恢复');
  dialog.innerHTML = `<div class="modal-inner"><h2>笔记恢复</h2>${records.length ?
    `<label class="field">恢复记录<select>${records.map(r => `<option value="${attr(r.key)}">${esc(r.time)} · ${r.key.startsWith('notes.draft.') ? '草稿' : '保存前'} · ${esc(r.rel)}</option>`).join('')}</select></label>
    <textarea readonly rows="10" aria-label="待恢复内容"></textarea><div class="form-actions"><button class="primary-btn" data-recover disabled>另存到收件箱</button></div>` :
    '<p>暂无可恢复的笔记。</p>'}<button class="text-btn" data-close>关闭</button></div>`;
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.showModal();
  const select = dialog.querySelector('select');
  if (!select) return;
  const text = dialog.querySelector('textarea'), save = dialog.querySelector('[data-recover]');
  let selected;
  select.onchange = async () => {
    const key = select.value;
    save.disabled = true;
    text.value = '';
    try {
      const item = await notesCall('recovery', {key});
      if (select.value !== key) return;
      selected = item; text.value = item.body; save.disabled = false;
    } catch (error) { toast(error.message, true); }
  };
  save.onclick = async () => {
    save.disabled = select.disabled = true;
    try {
      const copy = await notesCall('recover-copy', {key: select.value, body: selected.body});
      dialog.close();
      if (await openNote(copy)) { N.mode = 'md'; paintNotes(); rememberNotesWorkspace(); }
      toast('已另存到收件箱：' + copy.name);
    } catch (error) { toast(error.message, true); }
    finally { save.disabled = select.disabled = false; }
  };
  await select.onchange();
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
    if (notesDirty() && !await v2Confirm('改为查看磁盘版本？当前输入可在笔记恢复中找回。')) return;
    try {
      await enqueueNoteWrite(() => checkpointNote(N.open, N.draft, N.editorId));
      dialog.close(); setNote(disk); paintNotes();
    } catch (error) { toast(error.message, true); }
  };
  dialog.showModal();
}
async function moveNote(file, destination) {
  const active = sameNote(file, N.open);
  if (active && !await confirmDraft()) return;
  const current = active ? N.open : await notesCall('read', noteRef(file));
  const moved = await notesCall('move', {...noteRef(current), revision: current.revision,
    to_root: destination.root, to_rel: destination.rel});
  if (active) { setNote({...moved, editable: true, format: 'markdown'}); N.selected = destination; }
  N.expanded.add(noteKey(destination));
  await refreshParents(parentNote(file), destination);
  toast('笔记已移动');
}
async function deleteNote(file) {
  const active = sameNote(file, N.open);
  if (active && !await confirmDraft()) return;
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
async function changeLocalFile(action, file) {
  const active = sameNote(file, N.open);
  if (active && !await confirmDraft()) return;
  const current = await notesCall('file-version', noteRef(file));
  const data = {...noteRef(file), snapshot: current.snapshot, revision: active ? N.open.revision : undefined};
  if (action === 'notes-delete') {
    const message = '永久删除这个文件？\n' + current.path +
      (active && notesDirty() ? '\n未保存的修改也会丢失。' : '');
    if (!await v2Confirm(message)) return;
    await notesCall('delete-file', data);
    if (active) setNote(null);
    await refreshParents(parentNote(file));
    toast('文件已删除');
  } else {
    const ext=current.name.match(/^.+(\.[^.]+)$/)?.[1] || '';
    let name = await v2Prompt('重命名文件', ext?'保留扩展名 '+ext:current.path, ext?current.name.slice(0,-ext.length):current.name);
    if (name === null || (active && !await confirmDraft())) return;
    name=name.trim();
    if(!name)throw new Error('请输入文件名');
    if(ext && !name.toLowerCase().endsWith(ext.toLowerCase())){
      if(ext.toLowerCase()==='.md' && /\.(txt|docx?|html?|pdf|xlsx?|pptx?)$/i.test(name)) throw new Error('不能转换 Markdown 格式');
      name+=ext;
    }
    if(name===current.name)return;
    const result = await notesCall('rename-file', {...data, name});
    noteSearch.items=[];
    if(noteSearch.query.trim()) queueNoteSearch(noteSearch.query);
    const updated={...file,...result,name,path:current.path?.slice(0,-current.name.length)+name};
    const branch=N.children.get(noteKey(parentNote(file)));
    if(branch) N.children.set(noteKey(parentNote(file)),branch.map(x=>sameNote(x,file)?updated:x));
    if(N.favorites.delete(noteKey(file)))N.favorites.set(noteKey(updated),updated);
    if(sameNote(N.selected,file))N.selected=updated;
    if(active) Object.assign(N.open,{...result,name,path:updated.path});
    paintTree();
    await refreshParents(parentNote(file));
    if(active){
      try{setNote(await notesCall('view',noteRef(result)))}
      catch{toast('文件已改名，预览暂时打不开，请重新打开文件',true);return}
    }
    toast('文件已重命名');
  }
}
async function folderAction(action, folder) {
  const contains = value => value?.root === folder.root && (value.rel === folder.rel || value.rel.startsWith(folder.rel + '/'));
  if (action === 'notes-rename-folder') {
    const name = await v2Prompt('重命名文件夹', folder.path, folder.name);
    if (name === null || (contains(N.open) && !await confirmDraft())) return;
    const result = await notesCall('rename-folder', {...noteRef(folder), name});
    N.pending.delete(noteKey(parentNote(folder)));
    if (contains(N.open)) setNote(await notesCall('view', {root: N.open.root, rel: result.rel + N.open.rel.slice(folder.rel.length)}));
    const selected = contains(N.selected) ? {...result, rel: result.rel + N.selected.rel.slice(folder.rel.length)} : null;
    for (const expanded of [N.expanded, N.favoriteExpanded]) {
      for (const key of [...expanded]) {
        const ref = refFromKey(key);
        if (!contains(ref)) continue;
        expanded.delete(key);
        expanded.add(noteKey({...result, rel: result.rel + ref.rel.slice(folder.rel.length)}));
        N.children.delete(key);
      }
    }
    await refreshParents(parentNote(folder));
    noteSearch.items=[];
    if(noteSearch.query.trim())queueNoteSearch(noteSearch.query);
    await refreshNoteBranches();
    if (selected) N.selected = noteNode(selected) || null;
    toast('文件夹已重命名');
  } else {
    const hide = action === 'notes-hide-folder';
    const closeOpened = hide && contains(N.open);
    if (closeOpened && !await confirmDraft()) return;
    const warning = closeOpened ? (notesDirty() ? '\n当前文件会关闭，未保存的修改会丢失。' : '\n当前文件会关闭。') : '';
    if (hide && !await v2Confirm('从文件树删除这个文件夹？磁盘上的文件夹及内容会保留。\n' + folder.path + warning)) return;
    await notesCall('hide-folder', {...noteRef(folder), hide});
    if (hide) {
      if (closeOpened) setNote(null);
      N.expanded.delete(noteKey(folder)); N.children.delete(noteKey(folder));
      N.favoriteExpanded.delete(noteKey(folder));
      if (contains(N.selected)) N.selected = null;
    }
    await refreshParents(parentNote(folder));
    toast(hide ? '文件夹已从文件树移除' : '文件夹已恢复显示');
  }
}
async function handleNotes(action, el) {
  if (!action.startsWith('notes-')) return false;
  if(action==='notes-append-writing'&&N.open?.root==='inbox'){
    await Writing.fromNote(N.draft);
    return true;
  }
  if(action==='notes-home-writing'){
    const file=await notesCall('read',noteRef(el.dataset));
    await Writing.fromNote(file.body);
    return true;
  }
  if(action==='notes-home-expand'){
    const body=el.closest('.scratch-note').querySelector('.scratch-body');
    const open=el.getAttribute('aria-expanded')!=='true';
    if(open){const note=await notesCall('read',noteRef(el.dataset));body.textContent=note.body}
    body.classList.toggle('open',open);el.textContent=open?'收起':'展开';
    el.setAttribute('aria-expanded',String(open));return true;
  }
  if (action === 'notes-home-edit') { await startScratchEdit(el.dataset); return true; }
  if (action === 'notes-home-edit-save') { await saveScratchEdit(el); return true; }
  if (action === 'notes-home-edit-cancel') {
    if (!N.captureBusy && (!scratchEditDirty() || await v2Confirm('放弃这条记录未保存的修改？'))) {
      N.scratchEdit = null; render();
    }
    return true;
  }
  if (action === 'notes-preview-edit') {
    if (N.changingFile) return true;
    N.previewEditing = !N.previewEditing;
    N.focusPreviewEditor = N.previewEditing;
    paintNotes();
    return true;
  }
  if (action === 'notes-zoom') {
    const source = document.querySelector(N.open.format === 'image' ? '.notes-image img' :
      N.open.format === 'office-pdf' ? '.notes-pdf-frame' : N.open.editable ? '#notes-preview' : '.notes-editor-frame > :first-child');
    showNoteZoom(source, N.open.format);
    return true;
  }
  if (action === 'notes-save') { await saveNote(); return true; }
  if (action === 'notes-keep-draft') { await closeNoteWithDraft(); return true; }
  if (action === 'notes-recovery') { await showNoteRecovery(); return true; }
  if(action==='notes-color'){
    const i=Number(el.dataset.color);
    tagFilter=tagFilter===i?-1:i;
    document.querySelector('.note-colors').innerHTML=colorButtons();
    await loadColors();queueNoteSearch(noteSearch.query);return true;
  }
  if (action === 'notes-locate') {
    tagFilter=-1;
    const {root, rel} = el.dataset;
    queueNoteSearch('');
    await expandNotePath({root, rel});
    N.selected = noteNode({root, rel}); N.focus = false; N.mobileView = 'tree';
    paintNotes(); rememberNotesWorkspace();
    document.querySelector(`.notes-tree-row:not(.notes-favorites *) [data-action="notes-folder"][data-root="${CSS.escape(root)}"][data-rel="${CSS.escape(rel)}"]`)?.focus();
    return true;
  }
  if (action === 'notes-export') {
    showActionMenu('导出笔记', [
      {action:'notes-export-pdf',label:'导出为 PDF',icon:'download'},
      {action:'notes-export-word',label:'导出为 Word',icon:'download'},
    ], el);
    return true;
  }
  if (action === 'notes-export-pdf' || action === 'notes-export-word') {
    if (N.open?.editable) await exportNoteDocument(action.endsWith('word') ? 'word' : 'pdf', N.open, N.draft);
    return true;
  }
  if (action === 'notes-excel-sheet') {
    N.excelSheet = Number(el.dataset.sheet) || 0;
    paintNotes();
    return true;
  }
  if (action === 'notes-open-wps') {
    const ref = el.dataset.root ? noteRef(el.dataset) : N.open && noteRef(N.open);
    if (!ref) return true;
    setButtonBusy(el, true);
    try {
      await notesCall('open-wps', ref);
      toast('正在使用 WPS 打开文件…');
    } finally {
      setButtonBusy(el, false);
    }
    return true;
  }
  const target = el.dataset.root ? noteNode(el.dataset) : null;
  if (action === 'notes-mobile-tree') N.mobileView = 'tree';
  else if (action === 'notes-mobile-detail') N.mobileView = 'detail';
  else if (action === 'notes-focus') { N.focus = !N.focus; if (N.focus) N.mobileView = 'detail'; }
  else if (action === 'notes-md' || action === 'notes-preview') {
    const mode = action === 'notes-md' ? 'md' : 'preview';
    if (N.mode === mode) return true;
    N.mode = mode;
    N.previewEditing = N.focusPreviewEditor = false;
  }
  else if (action === 'notes-menu') {
    openNotesMenu(target, el);
    return true;
  } else if (action === 'notes-create') {
    const folder = N.selected;
    const disabled = !isFolder(folder) || folder.hidden;
    showActionMenu(disabled ? '先选择保存位置' : '新建', [
      {action:'notes-mkdir',label:'新建文件夹',icon:'projects',disabled},
      {action:'notes-new',label:'新建笔记',icon:'notes',disabled},
    ], el);
    return true;
  } else if (action === 'notes-home-new') {
    N.homeOpen = true; render(); document.querySelector('#scratch-editor')?.focus(); return true;
  } else if (action === 'notes-home-cancel') {
    if (N.captureBusy || (richPlain(N.homeDraft).trim() && !await v2Confirm('放弃这条未保存的新记录？'))) return true;
    N.homeOpen = false; N.homeDraft = ''; N.captureId = null; render(); return true;
  } else if (action === 'notes-folder') {
    const folder = target, key = noteKey(folder);
    if (!folder || folder.hidden || folder.unavailable) return true;
    const expanded = el.hasAttribute('data-favorite-root') ? N.favoriteExpanded : N.expanded;
    N.selected = folder;
    if (expanded.has(key)) expanded.delete(key);
    else {
      expanded.add(key); N.errors.delete(key);
      const cached=N.children.get(key);
      paintTree();
      await loadNoteBranch(folder);
      if(expanded.has(key) && (!cached || JSON.stringify(cached)!==JSON.stringify(N.children.get(key)))) paintTree();
      rememberNotesWorkspace();return true;
    }
    paintTree();rememberNotesWorkspace();return true;
  } else {
    if (N.busy || N.captureBusy) return true;
    N.busy = true;
    N.changingFile = ['notes-open','notes-new','notes-rename','notes-delete','notes-rename-folder','notes-hide-folder'].includes(action);
    if (N.changingFile) setNoteReadOnly(true);
    try {
      if (action === 'notes-favorite') {
        if (!target) throw new Error('文件或文件夹已变化，请刷新文件树');
        const key = noteKey(target), favorite = !N.favorites.has(key);
        setFavorites(await notesCall('favorites', {...noteRef(target), favorite}));
        if (!favorite) N.favoriteExpanded.delete(key);
      } else if (action === 'notes-refresh' || action === 'notes-hidden') {
        if (action === 'notes-hidden') N.showHidden = !N.showHidden;
        await Promise.all([reloadNotes(),loadColors()]);
        await refreshNoteBranches();
        if (noteSearch.query.trim()) queueNoteSearch(noteSearch.query);
        if (!N.showHidden && N.selected?.system_hidden) N.selected = null;
      } else if (action === 'notes-retry-import') {
        const {pending} = await notesCall('retry-import');
        await load(); await reloadNotes();
        toast(pending ? '部分记录仍无法写入，请检查磁盘空间、权限或同名文件' : '待写入的随手记录已保存', Boolean(pending));
      } else if (action === 'notes-open') await openNote(el.dataset);
      else if (action === 'notes-mkdir' || action === 'notes-new') await createNoteItem(target || N.selected, action === 'notes-mkdir');
      else if (action === 'notes-native') await notesCall('show-in-folder', noteRef(target || N.open));
      else if (action === 'notes-copy-path') {
        await navigator.clipboard.writeText(target.path);
        toast('文件路径已复制');
      } else if (action === 'notes-rename' || action === 'notes-delete') await changeLocalFile(action, target);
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
        if (action === 'notes-home-delete') await deleteNote(file);
        else if (action === 'notes-home-copy') {
          await navigator.clipboard.writeText((await notesCall('read', noteRef(file))).body); toast('笔记已复制');
        } else if (action === 'notes-home-task') {
          await notesCall('task', {...noteRef(file), planned_date: state.date}); await load(); toast('已加入所选日期的待办');
        }
      }
    } finally {
      N.busy = N.changingFile = false;
      setNoteReadOnly(false);
    }
  }
  paintNotes();
  rememberNotesWorkspace();
  if (action === 'notes-new' || action === 'notes-md') document.querySelector('#notes-editor')?.focus({preventScroll: true});
  return true;
}

document.addEventListener('input', event => {
  if (event.target.id === 'notes-search') {
    if (!event.isComposing) queueNoteSearch(event.target.value);
  } else if (event.target.id === 'notes-editor') {
    N.draft = event.target.value;
    scheduleNoteSave();
    updateNoteStatus();
  } else if (event.target.id === 'scratch-editor') N.homeDraft = safeRich(event.target.innerHTML);
  else if (event.target.id === 'scratch-inline-editor' && N.scratchEdit) N.scratchEdit.draft = event.target.value;
});
document.addEventListener('compositionstart', event => {
  if (event.target.id !== 'notes-editor') return;
  N.composing = true;
  clearTimeout(noteIdleTimer); clearTimeout(noteLimitTimer); noteLimitTimer = 0;
});
document.addEventListener('compositionend', event => {
  if (event.target.id === 'notes-search') queueNoteSearch(event.target.value);
  if (event.target.id !== 'notes-editor') return;
  N.composing = false; scheduleNoteSave();
});
document.addEventListener('dblclick', event => {
  const item = event.target.closest('.scratch-note-content');
  if (item) void startScratchEdit(item.dataset).catch(error => toast(error.message, true));
});
document.addEventListener('click', event => {
  let image = event.target.closest('.notes-editor-frame img');
  const button = event.target.closest('[data-note-image-zoom]');
  if (button) image = button.previousElementSibling?.querySelector('img') || button.previousElementSibling;
  if (!(image instanceof HTMLImageElement)) return;
  event.preventDefault();
  showNoteZoom(image, 'image');
});
document.addEventListener('contextmenu', event => {
  const row = event.target.closest('[data-tree-item]');
  if (!row) return;
  event.preventDefault();
  openNotesMenu(noteNode(row.dataset), row.querySelector('.notes-item'), event.clientX, event.clientY);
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
  finally { N.busy = false; paintNotes(); rememberNotesWorkspace(); }
});
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || state.page !== 'notes' || document.querySelector('dialog[open]') || event.isComposing) return;
  if (window.GitDesk?.active) return;
  if (event.key === 'Escape' && event.target.id === 'notes-search' && event.target.value) {
    event.preventDefault(); event.target.value = ''; queueNoteSearch('');
  } else if (event.key === 'Enter' && event.target.id === 'notes-search') {
    event.preventDefault();
    document.querySelector('.notes-search-result')?.click();
  } else if (event.key === 'Escape' && N.focus) { N.focus = false; paintNotes(); rememberNotesWorkspace(); }
  else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void saveNote(); }
});
window.addEventListener('beforeunload', event => {
  if (scratchDirty() || notesDirty() || N.saving || N.busy || window.GitDesk?.dirty()) { event.preventDefault(); event.returnValue = ''; }
});
