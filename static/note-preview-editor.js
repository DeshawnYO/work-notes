/* Edit rendered Markdown while keeping untouched source blocks byte-for-byte. */
const noteEditableBlock = new Set(['paragraph_open','heading_open','blockquote_open','bullet_list_open',
  'ordered_list_open','list_item_open','inline','fence','code_block']);
const noteEditableInline = new Set(['text','softbreak','hardbreak','code_inline','image','note_task_box',
  'em_open','em_close','strong_open','strong_close','s_open','s_close','link_open','link_close']);
const noteStyleLabels = {p:'正文',h1:'一级标题',h2:'二级标题',h3:'三级标题',h4:'四级标题',
  ol:'有序列表',ul:'无序列表',pre:'代码块',blockquote:'引用',task:'任务'};
const noteBlocks = new Set(['P','DIV','H1','H2','H3','H4','H5','H6','UL','OL','BLOCKQUOTE','PRE']);

function notePreviewMarkup(parser, value, env) {
  const source = value.replace(/\r\n?/g, '\n');
  const order = parser.parse(source, env), groups = [], tokens = [];
  const offsets = [0, ...Array.from(source.matchAll(/\n/g), match => match.index + 1)];
  const marker = crypto.randomUUID() + ':';
  let active;
  function closeGroup() {
    if (!active) return;
    tokens.push({type:'html_block', content:'</div>\n'});
    active = null;
  }
  for (let i = 0; i < order.length; i++) {
    const token = order[i];
    let last = i;
    if (token.nesting === 1 && token.level === 0) {
      while (last + 1 < order.length) {
        const item = order[++last];
        if (item.nesting === -1 && item.level === 0) break;
      }
    }
    const block = order.slice(i, last + 1);
    const safe = token.level === 0 && token.map && noteEditableBlock.has(token.type) && block.every(item =>
      (item.nesting === -1 || noteEditableBlock.has(item.type)) &&
      (item.type !== 'fence' || !['mermaid','math'].includes(noteFenceLanguage(item.info))) &&
      (item.type !== 'inline' || (!/^\[toc\]$/i.test(item.content.trim()) &&
        item.children.every(child => noteEditableInline.has(child.type)))));
    if (safe) {
      const start = offsets[token.map[0]], end = offsets[token.map[1]] ?? source.length;
      const stop = start + source.slice(start, end).replace(/(?:\n[ \t]*)+$/, '').length;
      if (!active || source.slice(active.end, start).trim() || start < active.end) {
        closeGroup();
        active = {start, end: stop, blocks: []};
        tokens.push({type:'html_block', content:`<div data-note-edit-group="${marker}${groups.length}">\n`});
        groups.push(active);
      }
      active.end = stop;
      active.blocks.push({start, end:stop, info:token.type === 'fence' ? token.info : null});
    } else closeGroup();
    for (const item of block) tokens.push(item);
    i = last;
  }
  closeGroup();
  if (!groups.length) {
    groups.push({start:source.length, end:source.length, blocks:[]});
    tokens.push({type:'html_block',content:`<div data-note-edit-group="${marker}0"><p><br></p></div>`});
  }
  return {source, groups, marker, originalValue:value, markup:parser.renderer.render(tokens, parser.options, env), originalLinks:[]};
}

function noteEscapeMarkdown(text) {
  return text.replace(/[\\`*_\[\]<>~&]/g, '\\$&');
}

function noteWrapInline(value, marker) {
  const text = value.trim();
  return text ? value.replace(text, () => marker + text + marker) : value;
}

function noteCodeFence(value, minimum) {
  let length = minimum;
  for (const match of value.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  return '`'.repeat(length);
}

function noteLinkSyntax(label, link) {
  if (!link?.destination) return label;
  const destination = link.destination.replace(/[\s<>]/g, char => encodeURIComponent(char));
  const title = link.title ? ' "' + link.title.replace(/[\\"]/g, '\\$&').replace(/\n/g, ' ') + '"' : '';
  return `[${label}](<${destination}>${title})`;
}

function noteInlineMarkdown(node, session) {
  if (node.nodeType === Node.TEXT_NODE) return noteEscapeMarkdown(node.data.replaceAll('\u00a0', ' '));
  const tag = node.tagName;
  if (!tag || tag === 'INPUT' || tag === 'BUTTON') return '';
  if (tag === 'IMG') return '!' + noteLinkSyntax(noteEscapeMarkdown(node.alt), session.originalLinks[Number(node.dataset.noteLinkIndex)]);
  if (tag === 'BR') return '\n';
  const contents = Array.from(node.childNodes, child => noteInlineMarkdown(child, session)).join('');
  if (tag === 'B' || tag === 'STRONG') return noteWrapInline(contents, '**');
  if (tag === 'I' || tag === 'EM') return noteWrapInline(contents, '*');
  if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') return noteWrapInline(contents, '~~');
  if (tag === 'A') return noteLinkSyntax(contents, session.originalLinks[Number(node.dataset.noteLinkIndex)]);
  if (tag === 'CODE') {
    const value = node.textContent.replace(/\n/g, ' ');
    const fence = noteCodeFence(value, 1), pad = /^`|`$/.test(value) ? ' ' : '';
    return value ? fence + pad + value + pad + fence : '';
  }
  return contents;
}

function noteMarkdownParts(nodes, session, keepOriginal = false) {
  const parts = [];
  let inline = '';
  function finishInline() {
    if (inline.trim()) parts.push({value:notePlainMarkdown(inline)});
    inline = '';
  }
  for (const node of nodes) {
    if (noteBlocks.has(node.tagName)) {
      finishInline();
      const original = session.blocks.get(node);
      const unchanged = keepOriginal && original?.html === node.outerHTML;
      const value = unchanged ? session.source.slice(original.start, original.end) : noteBlockMarkdown(node, session);
      if (value.trim()) parts.push({value, original:unchanged ? original : null});
    } else inline += noteInlineMarkdown(node, session);
  }
  finishInline();
  return parts;
}

function notePlainMarkdown(value) {
  return value.trim().replace(/^( {0,3})(?:(\d+)([.)])|([#]{1,6}|[+=\-:]))(?=\s|$)/gm,
    (_, space, number, punct, marker) => space + (number || '') + '\\' + (punct || marker));
}

function noteBlockMarkdown(node, session) {
  const tag = node.tagName;
  if (tag === 'PRE') {
    const value = node.innerText.replace(/\n$/, '');
    const info = session.blocks.get(node)?.info || node.querySelector('code')?.className.match(/\blanguage-([^\s]+)/)?.[1] || '';
    const fence = noteCodeFence(value, 3);
    return `${fence}${info}\n${value}\n${fence}`;
  }
  if (tag === 'OL' || tag === 'UL') {
    const numbered = tag === 'OL', first = node.start || 1;
    return Array.from(node.children, (item, index) => {
      const task = item.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
      const prefix = numbered ? `${first + index}. ` : '- ';
      const text = noteMarkdownParts(item.childNodes, session).map(part => part.value).join('\n\n');
      const [line, ...rest] = text.split('\n');
      const continuation = rest.map(line => line ? ' '.repeat(prefix.length) + line : '').join('\n');
      return prefix + (task ? `[${task.checked ? 'x' : ' '}] ` : '') + line + (rest.length ? '\n' + continuation : '');
    }).join('\n');
  }
  if (tag === 'BLOCKQUOTE' || tag === 'DIV') {
    const value = noteMarkdownParts(node.childNodes, session).map(part => part.value).join('\n\n');
    return tag === 'DIV' || !value ? value : value.split('\n').map(line => line ? '> ' + line : '>').join('\n');
  }
  // Chromium can keep the former paragraph around a newly formatted list.
  if (tag === 'P' && [...node.children].some(child => noteBlocks.has(child.tagName))) {
    return noteMarkdownParts(node.childNodes, session).map(part => part.value).join('\n\n');
  }
  const value = noteInlineMarkdown(node, session);
  if (/^H[1-6]$/.test(tag) && value.trim()) return '#'.repeat(Number(tag[1])) + ' ' + value.trim().replace(/\n+/g, ' ');
  return notePlainMarkdown(value);
}

function notePreviewSource(session) {
  let result = '', cursor = 0;
  for (const group of session.groups) {
    result += session.source.slice(cursor, group.start);
    result += group.value ?? session.source.slice(group.start, group.end);
    cursor = group.end;
  }
  result += session.source.slice(cursor);
  return result === session.source ? session.originalValue : result;
}

function noteSelectionStyle(range) {
  const start = range.startContainer;
  const parent = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement;
  const list = parent.closest('li');
  if (list) return list.querySelector(':scope > input, :scope > p > input') ? 'task' : list.parentElement.localName;
  return parent.closest('h1,h2,h3,h4,h5,h6,pre,blockquote')?.localName || 'p';
}

function renderNoteFormatToolbar(preview, changed) {
  const frame = preview.parentElement;
  const toolbar = document.createElement('div');
  toolbar.className = 'note-format-toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Markdown 格式');
  toolbar.hidden = true;
  toolbar.innerHTML = `<button type="button" class="note-style-toggle" aria-expanded="false" aria-label="段落样式">正文 ▾</button>
    <button type="button" data-note-format="bold" aria-label="粗体"><strong>B</strong></button>
    <button type="button" data-note-format="italic" aria-label="斜体"><em>I</em></button>
    <div class="note-style-menu" role="group" aria-label="段落样式选项" hidden>${Object.entries(noteStyleLabels).map(([style,label]) =>
      `<button type="button" data-note-format="${style}" aria-pressed="false">${label}</button>`).join('')}</div>`;
  frame.append(toolbar);
  const menu = toolbar.querySelector('.note-style-menu'), toggle = toolbar.querySelector('.note-style-toggle');
  let selection, group;
  function setMenu(open) { menu.hidden = !open; toggle.setAttribute('aria-expanded', String(open)); }
  function hide() { toolbar.hidden = true; setMenu(false); selection = group = null; }
  function position(range) {
    const rect = range.getBoundingClientRect(), area = frame.getBoundingClientRect();
    if (rect.bottom < area.top || rect.top > area.bottom) { hide(); return; }
    toolbar.hidden = false;
    toolbar.style.left = Math.max(4, Math.min(rect.left - area.left, frame.clientWidth - toolbar.offsetWidth - 4)) + 'px';
    const below = rect.bottom - area.top + 6;
    const top = below + toolbar.offsetHeight > frame.clientHeight ? Math.max(4, rect.top - area.top - toolbar.offsetHeight - 6) : below;
    toolbar.style.top = top + 'px';
    toolbar.classList.toggle('opens-up', top > frame.clientHeight / 2);
  }
  function update(force = false) {
    if (!preview.isConnected) return;
    const current = window.getSelection();
    if (!current.rangeCount || (current.isCollapsed && !force)) {
      if (!toolbar.contains(document.activeElement)) hide();
      return;
    }
    const range = current.getRangeAt(0);
    const start = range.startContainer;
    const surface = (start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement).closest('[data-note-edit-group]');
    if (!surface?.isContentEditable || !preview.contains(surface) || !surface.contains(range.endContainer)) {
      if (!toolbar.contains(document.activeElement)) hide();
      return;
    }
    selection = range.cloneRange(); group = surface;
    const style = noteSelectionStyle(selection);
    toggle.textContent = (noteStyleLabels[style] || '段落样式') + ' ▾';
    for (const button of toolbar.querySelectorAll('[data-note-format]')) {
      const format = button.dataset.noteFormat;
      const pressed = format === 'bold' || format === 'italic' ? document.queryCommandState(format) : format === style;
      button.setAttribute('aria-pressed', String(pressed));
    }
    position(selection);
  }
  toolbar.addEventListener('pointerdown', event => { if (event.target.closest('button')) event.preventDefault(); });
  toolbar.addEventListener('click', event => {
    if (event.target.closest('.note-style-toggle')) { setMenu(menu.hidden); return; }
    const command = event.target.closest('[data-note-format]')?.dataset.noteFormat;
    if (!command || !selection || !group?.isContentEditable) return;
    const target = group;
    target.focus({preventScroll:true});
    const current = window.getSelection();
    current.removeAllRanges(); current.addRange(selection);
    setMenu(false);
    applyNoteFormat(target, command);
    changed(target);
    update(true);
  });
  preview.addEventListener('scroll', () => { if (selection) position(selection); });
  frame.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !toolbar.hidden) { event.stopPropagation(); group?.focus(); hide(); }
    if (event.altKey && event.key === 'F10') { event.preventDefault(); update(true); if (!toolbar.hidden) toggle.focus(); }
  });
  return {update, hide};
}

function applyNoteFormat(group, command) {
  const selection = window.getSelection();
  const style = noteSelectionStyle(selection.getRangeAt(0));
  if (command === 'bold' || command === 'italic') { document.execCommand(command); return; }
  const listCommands = {ul:'insertUnorderedList',ol:'insertOrderedList',task:'insertUnorderedList'};
  const unformatList = () => document.execCommand(listCommands[style]);
  const selectedItems = () => [...group.querySelectorAll('li')].filter(item => selection.getRangeAt(0).intersectsNode(item));
  if (listCommands[command]) {
    if (command !== style && !(command === 'task' && style === 'ul') && !(command === 'ul' && style === 'task')) {
      document.execCommand(listCommands[command]);
    }
    for (const item of selectedItems()) {
      const box = item.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
      if (command === 'task' && !box) {
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
        checkbox.setAttribute('aria-label', '完成任务');
        item.prepend(checkbox, ' ');
        item.classList.add('note-task-item');
      } else if (command !== 'task' && box) { box.remove(); item.classList.remove('note-task-item'); }
    }
  } else {
    if (listCommands[style]) {
      for (const item of selectedItems()) item.querySelector(':scope > input, :scope > p > input')?.remove();
      unformatList();
    }
    document.execCommand('formatBlock', false, command);
  }
}

let notePreviewFormat;
document.addEventListener('selectionchange', () => notePreviewFormat?.update());

function bindNotePreviewEditor(preview, session) {
  session.blocks = new WeakMap();
  const entries = new Map();
  for (const surface of preview.querySelectorAll('[data-note-edit-group]')) {
    const key = surface.dataset.noteEditGroup;
    if (!key.startsWith(session.marker)) { surface.removeAttribute('data-note-edit-group'); continue; }
    const entry = session.groups[Number(key.slice(session.marker.length))];
    if (!entry) continue;
    surface.setAttribute('role', 'textbox');
    surface.setAttribute('aria-label', 'Markdown 正文编辑');
    surface.setAttribute('aria-multiline', 'true');
    surface.spellcheck = false;
    surface.contentEditable = String(!N.changingFile);
    for (const checkbox of surface.querySelectorAll('input[type=checkbox]')) {
      checkbox.disabled = false;
      checkbox.setAttribute('aria-label', '完成任务');
    }
    for (const link of surface.querySelectorAll('a')) link.draggable = false;
    for (const image of surface.querySelectorAll('img')) image.draggable = false;
    [...surface.children].forEach((node, index) => {
      if (entry.blocks[index]) session.blocks.set(node, {...entry.blocks[index], html:node.outerHTML});
    });
    entry.html = surface.innerHTML;
    entries.set(surface, entry);
  }
  function changed(surface) {
    const entry = entries.get(surface);
    if (!entry || N.changingFile || !preview.isConnected) return;
    if (surface.innerHTML === entry.html) entry.value = undefined;
    else {
      const parts = noteMarkdownParts(surface.childNodes, session, true);
      entry.value = parts.map((part, index) => {
        if (!index) return part.value;
        const previous = parts[index-1].original;
        const gap = previous && part.original ? session.source.slice(previous.end, part.original.start) : '';
        return (gap && !gap.trim() ? gap : '\n\n') + part.value;
      }).join('');
      const original = session.source.slice(entry.start, entry.end);
      if (entry.value && !original && session.source.trim()) entry.value = '\n\n' + entry.value;
    }
    const value = notePreviewSource(session);
    if (value.replace(/\r\n?/g, '\n') !== N.draft.replace(/\r\n?/g, '\n')) {
      N.draft = value;
      scheduleNoteSave();
      updateNoteStatus();
    }
  }
  notePreviewFormat = renderNoteFormatToolbar(preview, changed);
  for (const surface of entries.keys()) {
    surface.addEventListener('input', event => { if (!event.isComposing && !N.composing) changed(surface); });
    surface.addEventListener('compositionstart', () => { N.composing = true; clearTimeout(noteIdleTimer); clearTimeout(noteLimitTimer); noteLimitTimer = 0; });
    surface.addEventListener('compositionend', () => { N.composing = false; changed(surface); });
    surface.addEventListener('change', event => {
      const checkbox = event.target;
      if (!checkbox.matches('input[type=checkbox]')) return;
      checkbox.toggleAttribute('checked', checkbox.checked);
      changed(surface);
    });
    surface.addEventListener('paste', event => {
      event.preventDefault();
      document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') || '');
    });
    surface.addEventListener('drop', event => event.preventDefault());
    surface.addEventListener('click', event => {
      if (event.target.closest('a') && !event.target.closest('img')) event.preventDefault();
    });
  }
}
