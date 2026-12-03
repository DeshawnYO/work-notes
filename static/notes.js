/* Local file tree, Markdown editor, and home capture. */
const N = {
  tree: [], children: new Map(), expanded: new Set(['inbox:']), errors: new Map(), pending: new Map(),
  selected: null, open: null, draft: '', mode: 'md', excelSheet: 0, ready: false, busy: false, saving: false,
  showHidden: false, treeRatio: .25, mobileView: 'tree', focus: false, error: '',
  position: {start: 0, end: 0, source: 0, preview: 0, tree: 0}, drag: null,
  homeOpen: false, homeDraft: '', captureId: null, captureBusy: false,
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
  N.open = note;
  N.draft = note?.body || '';
  N.excelSheet = 0;
  N.error = '';
  N.position = {...N.position, start: 0, end: 0, source: 0, preview: 0};
}
async function loadNoteBranch(folder) {
  const key = noteKey(folder), showHidden = N.showHidden;
  const current = N.pending.get(key);
  if (current?.showHidden === showHidden) return current.done;
  const request = {showHidden};
  request.done = (async () => {
    await current?.done;
    try {
      const children = await notesCall('explorer', {...noteRef(folder), show_hidden: showHidden});
      if (showHidden === N.showHidden) { N.children.set(key, children); N.errors.delete(key); }
    } catch (error) {
      if (showHidden === N.showHidden) { N.children.delete(key); N.errors.set(key, error.message); }
    } finally {
      if (N.pending.get(key) === request) N.pending.delete(key);
      paintNotes();
    }
  })();
  N.pending.set(key, request);
  return request.done;
}
async function reloadNotes() {
  N.tree = await notesCall('explorer');
  N.ready = true;
}
async function onNotesPage() {
  if (N.busy) return;
  N.busy = true;
  try {
    await reloadNotes();
    const first = N.tree[0];
    if (first?.fixed && N.expanded.has(noteKey(first))) await loadNoteBranch(first);
  }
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
  N.selected = noteNode(parentNote(file));
  N.mobileView = 'detail';
  return true;
}

function notesIconButton(action, icon, label, extra = '') {
  return `<button type="button" class="notes-icon" data-action="${action}" title="${attr(label)}" aria-label="${attr(label)}" ${extra}>${uiIcon(icon)}</button>`;
}
function treeRows(nodes, depth = 0) {
  return nodes.map(item => {
    const key = noteKey(item), args = noteArgs(item), directory = isFolder(item);
    const expanded = N.expanded.has(key), active = directory ? sameNote(N.selected, item) : sameNote(N.open, item);
    const arrow = directory && !item.hidden ? uiIcon(expanded ? 'chevron-down' : 'chevron-right') : '';
    const icon = directory ? 'projects' : item.editable ? 'notes' : 'reports';
    const row = `<div class="notes-tree-row ${active ? 'is-selected' : ''}${item.system_hidden ? ' is-hidden-on-disk' : ''}${item.fixed ? ' notes-fixed' : ''}" style="--depth:${depth}" ${args}
      ${directory && !item.hidden && !item.fixed ? 'data-drop-folder' : ''} ${item.editable ? 'draggable="true" data-note-file' : ''} data-tree-item>
      <button class="notes-item" type="button" data-action="${directory ? 'notes-folder' : 'notes-open'}" ${args}
        aria-current="${active}" ${directory && !item.hidden ? `aria-expanded="${expanded}"` : ''} title="${attr(item.path)}">
        <span class="notes-tree-arrow">${arrow}</span>${uiIcon(icon)}<span class="notes-node-name">${esc(item.name)}</span>
        ${item.hidden ? '<small>已隐藏</small>' : ''}
      </button>${item.hidden ? notesIconButton('notes-unhide-folder', 'eye', '恢复文件夹显示', args) : ''}
      ${item.fixed ? '' : notesIconButton('notes-menu', 'more', directory ? '文件夹操作' : '文件操作', args)}</div>`;
    if (!directory || !expanded) return row;
    const children = N.children.get(key);
    const hint = N.errors.get(key) || (children ? (children.length ? '' : '此文件夹为空') : '正在读取…');
    return row + (hint ? `<p class="notes-tree-hint" style="--depth:${depth+1}">${esc(hint)}</p>` : treeRows(children, depth + 1));
  }).join('');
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
function notesDetail() {
  const open = N.open;
  const editor = open?.editable;
  const title = open?.name || N.selected?.name || '本机文件';
  const path = open?.path || N.selected?.path || '';
  return `<div class="notes-detail-head">
    ${N.focus ? '' : notesIconButton('notes-mobile-tree', 'chevron-left', '返回文件树', 'data-mobile-back')}
    <div class="notes-title"><h2>${esc(title)}</h2>${path ? `<p title="${attr(path)}">${esc(path)}</p>` : ''}</div>
    <div class="notes-detail-actions">
      ${editor ? `<div class="notes-modes" role="group" aria-label="正文显示模式">
        <button type="button" data-action="notes-md" aria-pressed="${N.mode === 'md'}">MD</button>
        <button type="button" data-action="notes-preview" aria-pressed="${N.mode === 'preview'}">预览</button></div>
        <button class="primary-btn" data-action="notes-save" ${!notesDirty() || N.saving ? 'disabled' : ''}>${N.saving ? '保存中…' : '保存'}</button>
        <button type="button" class="text-btn notes-export-button" data-action="notes-export" aria-haspopup="true"
          aria-label="导出笔记" title="导出 PDF 或 Word">${uiIcon('download')}<span>导出</span></button>` : ''}
      ${open?.can_open_wps ? `<button type="button" class="primary-btn notes-wps-button" data-action="notes-open-wps" title="使用 WPS Office 打开当前文件">${uiIcon('wps')}<span>在WPS中打开</span></button>` : ''}
      ${open && !editor ? notesIconButton('notes-native', 'projects', '在文件夹中显示') : ''}
      ${notesIconButton('notes-focus', N.focus ? 'exit-fullscreen' : 'fullscreen', N.focus ? '退出全屏' : '全屏',
        `aria-pressed="${N.focus}"`)}
    </div></div>
    ${!open ? `<div class="notes-no-file"><p>${esc(N.error || '从文件树打开一个文件')}</p></div>` :
      `<div class="notes-editor-frame">${!editor ? fileContent() : N.mode === 'md' ?
        `<textarea id="notes-editor" data-note-key="${attr(noteKey(open))}" aria-label="Markdown 源码" placeholder="开始写笔记…" spellcheck="false">
${esc(N.draft)}</textarea>` :
        `<article id="notes-preview" data-note-key="${attr(noteKey(open))}" class="document-body" aria-label="Markdown 预览"><p class="hint">正在渲染预览…</p></article>`}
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
  return `<section class="notes-workspace panel ${N.focus ? 'notes-focus' : ''}" data-mobile="${N.mobileView}" aria-label="随手记录">
    ${notesPending()}<div class="notes-columns">
    <aside class="notes-pane notes-tree" aria-label="本机文件树">
      <div class="notes-pane-head"><h2>本机文件</h2><div class="notes-pane-actions">
        ${notesIconButton('notes-create', 'create-file', '新建文件夹或笔记', 'aria-haspopup="true"')}
        ${notesIconButton('notes-refresh', 'refresh', '刷新')}
        ${notesIconButton('notes-hidden', N.showHidden ? 'eye' : 'eye-off', N.showHidden ? '隐藏隐藏文件和文件夹' : '显示隐藏文件和文件夹', `aria-pressed="${N.showHidden}"`)}</div></div>
      <div class="notes-pane-scroll" id="notes-tree-scroll">${treeRows(N.tree) || `<p class="notes-tree-hint" style="--depth:0">${N.ready ? '暂无可访问的文件' : '正在读取本机文件…'}</p>`}</div>
      <button class="text-btn notes-mobile-back" data-action="notes-mobile-detail">返回正文</button>
    </aside>
    ${N.focus ? '' : `<div class="notes-split" tabindex="0" role="separator" aria-orientation="vertical"
      aria-label="调整文件树宽度" aria-controls="notes-tree-scroll" title="拖动调整宽度，双击恢复默认"></div>`}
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

function openNotesMenu(item, opener, x, y) {
  if (!item || item.fixed) return;
  const directory = isFolder(item);
  const data = noteRef(item);
  const protectedFolder = directory && (!item.rel || item.hidden);
  const items = [
    ...(!directory && item.can_open_wps ? [{action:'notes-open-wps',label:'在WPS中打开',icon:'wps',data}] : []),
    {action:'notes-native',label:'在文件夹中显示',icon:'projects',data},
    {action:'notes-copy-path',label:'复制文件路径',icon:'copy',data},
    {action:directory ? 'notes-rename-folder' : 'notes-rename',label:'重命名',icon:'edit',disabled:protectedFolder,data},
    {action:directory ? 'notes-hide-folder' : 'notes-delete',label:'删除',icon:'trash',danger:true,disabled:protectedFolder,data},
  ];
  showActionMenu(directory ? '文件夹操作' : '文件操作', items, opener, x, y);
}
async function refreshParents(...items) {
  await reloadNotes();
  const refs = new Map(items.filter(Boolean).map(item => [noteKey(item), item]));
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
async function moveNote(file, destination) {
  const active = sameNote(file, N.open);
  if (active && !await confirmDraft()) return;
  const current = active ? N.open : await notesCall('read', noteRef(file));
  const moved = await notesCall('move', {...noteRef(current), revision: current.revision,
    to_root: destination.root, to_rel: destination.rel});
  if (active) setNote({...moved, editable: true, format: 'markdown'});
  N.expanded.add(noteKey(destination));
  await refreshParents(parentNote(file), destination);
  toast('笔记已移动');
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
async function changeLocalFile(action, file) {
  const active = sameNote(file, N.open);
  if (active && N.saving) throw new Error('正在保存，请稍候');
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
    const name = await v2Prompt('重命名文件', current.path, current.name);
    if (name === null || (active && !await confirmDraft())) return;
    const result = await notesCall('rename-file', {...data, name});
    if (active) setNote(await notesCall('view', noteRef(result)));
    await refreshParents(parentNote(file));
    toast('文件已重命名');
  }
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
    const closeOpened = hide && contains(N.open);
    if (closeOpened && N.saving) throw new Error('正在保存，请稍候');
    const warning = closeOpened ? (notesDirty() ? '\n当前文件会关闭，未保存的修改会丢失。' : '\n当前文件会关闭。') : '';
    if (hide && !await v2Confirm('从文件树删除这个文件夹？磁盘上的文件夹及内容会保留。\n' + folder.path + warning)) return;
    await notesCall('hide-folder', {...noteRef(folder), hide});
    if (hide) {
      if (closeOpened) setNote(null);
      N.expanded.delete(noteKey(folder)); N.children.delete(noteKey(folder));
      if (contains(N.selected)) N.selected = null;
    }
    await refreshParents(parentNote(folder));
    toast(hide ? '文件夹已从文件树移除' : '文件夹已恢复显示');
  }
}
async function handleNotes(action, el) {
  if (!action.startsWith('notes-')) return false;
  if (action === 'notes-save') { await saveNote(); return true; }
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
  else if (action === 'notes-md' || action === 'notes-preview') N.mode = action === 'notes-md' ? 'md' : 'preview';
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
        const refresh = async nodes => {
          const branches = nodes.filter(item => isFolder(item) && !item.hidden && N.expanded.has(noteKey(item)));
          await Promise.all(branches.map(async item => {
            await loadNoteBranch(item);
            await refresh(N.children.get(noteKey(item)) || []);
          }));
        };
        await refresh(N.tree);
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
        if (action === 'notes-home-open') {
          if (await openNote(file)) {
            await reloadNotes();
            N.expanded.add('inbox:');
            N.selected = N.tree[0];
            await loadNoteBranch(N.selected);
            page('notes');
          }
        }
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
  finally { N.busy = false; paintNotes(); }
});
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || state.page !== 'notes' || document.querySelector('dialog[open]') || event.isComposing) return;
  if (event.key === 'Escape' && N.focus) { N.focus = false; paintNotes(); }
  else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void saveNote(); }
});
window.addEventListener('beforeunload', event => {
  if (scratchDirty() || notesDirty() || N.saving || N.busy) { event.preventDefault(); event.returnValue = ''; }
});
