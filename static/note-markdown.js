/* Offline Markdown, diagrams, and the common document used by PDF and Word. */
const noteVendorScripts = new Map();
let noteMarkdownParser;
let noteMathReady;
let noteMermaidReady;
let noteRenderId = 0;

function noteVendor(name) {
  if (!noteVendorScripts.has(name)) {
    noteVendorScripts.set(name, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/note-vendor/' + name + '.js';
      script.onload = resolve;
      script.onerror = () => {
        noteVendorScripts.delete(name);
        script.remove();
        reject(new Error('无法加载本机 Markdown 组件 ' + name));
      };
      document.head.append(script);
    }));
  }
  return noteVendorScripts.get(name);
}

function noteMathToken(source, display) {
  return `<span class="note-math${display ? ' note-math-block' : ''}" data-note-math="${attr(source)}">${esc(source)}</span>`;
}
const noteFenceLanguage = info => info.trim().split(/\s/, 1)[0].toLowerCase().replace(/^\{\.|^\./, '').replace(/\}$/, '');

async function getNoteMarkdownParser() {
  if (noteMarkdownParser) return noteMarkdownParser;
  await Promise.all(['markdown-it', 'dompurify', 'footnote', 'deflist', 'dollarmath'].map(noteVendor));
  if (noteMarkdownParser) return noteMarkdownParser;
  const parser = window.markdownit({html: true, linkify: true, breaks: true});
  parser.use(window.markdownitFootnote).use(window.markdownitDeflist);
  parser.use(window.markdownitDollarmath.default||window.markdownitDollarmath.dollarmath_plugin, {
    allow_space: false, allow_digits: false, allow_labels: true,
    renderer: (source, {displayMode}) => noteMathToken(source, displayMode),
  });
  parser.inline.ruler.before('escape', 'note_bracket_math', (state, silent) => {
    if (!state.src.startsWith('\\(', state.pos)) return false;
    const end = state.src.indexOf('\\)', state.pos + 2);
    if (end < 0 || end >= state.posMax) return false;
    if (!silent) state.push('note_bracket_math', '', 0).content = state.src.slice(state.pos + 2, end);
    state.pos = end + 2;
    return true;
  });
  parser.renderer.rules.note_bracket_math = (tokens, i) => noteMathToken(tokens[i].content, false);
  parser.block.ruler.before('fence', 'note_display_math', (state, start, end, silent) => {
    const line = n => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
    const open = line(start);
    if (!open.startsWith('\\[')) return false;
    let last = start;
    let value = open.slice(2);
    while (!value.trimEnd().endsWith('\\]') && ++last < end) value += '\n' + line(last);
    if (last >= end) return false;
    if (!silent) state.push('note_display_math', '', 0).content = value.trimEnd().slice(0, -2).trim();
    state.line = last + 1;
    return true;
  });
  parser.renderer.rules.note_display_math = (tokens, i) => noteMathToken(tokens[i].content, true);
  const code = parser.renderer.rules.fence;
  parser.renderer.rules.fence = (tokens, i, options, env, renderer) => {
    const item = tokens[i];
    const language = noteFenceLanguage(item.info);
    if (language === 'mermaid') {
      const index = env.diagrams.push(item.content) - 1;
      return `<div class="note-diagram" data-note-mermaid="${index}">正在渲染图表…</div>`;
    }
    if (language === 'math') return noteMathToken(item.content, true);
    return code(tokens, i, options, env, renderer);
  };
  parser.core.ruler.after('inline', 'note_tasks', state => {
    for (let i = 2; i < state.tokens.length; i++) {
      const item = state.tokens[i], first = item.children?.[0];
      if (item.type !== 'inline' || first?.type !== 'text' ||
          state.tokens[i-1].type !== 'paragraph_open' || state.tokens[i-2].type !== 'list_item_open') continue;
      const check = first.content.match(/^\[([ xX])\][ \t]+/);
      if (!check) continue;
      first.content = first.content.slice(check[0].length);
      const box = new state.Token('note_task_box', '', 0);
      box.content = `<input type="checkbox" disabled${check[1] === ' ' ? '' : ' checked'}> `;
      state.tokens[i-2].attrJoin('class', 'note-task-item');
      item.children.unshift(box);
    }
  });
  parser.renderer.rules.note_task_box = (tokens, i) => tokens[i].content;
  noteMarkdownParser = parser;
  return parser;
}

const noteTags = ['p','div','span','br','hr','strong','b','em','i','s','strike','del','u','mark','small',
  'kbd','samp','code','pre','sub','sup','h1','h2','h3','h4','h5','h6','blockquote','a','img','input',
  'ul','ol','li','dl','dt','dd','section','details','summary','table','caption','thead','tbody','tfoot','tr','td','th'];
const noteAttrs = ['id','class','href','src','alt','title','width','height','start','value','align','colspan',
  'rowspan','type','checked','disabled','open','style','data-note-mermaid','data-note-math'];

function noteImageSource(file, source) {
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i.test(source)) return source;
  if (!source || /^[a-z][a-z0-9+.-]*:|^[\\/]/i.test(source)) return '';
  return '/api/notes/image?' + qs({...noteRef(file), src: source, token: TOKEN});
}
function noteSlug(text) {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s+/g, '-');
}
function noteAnchors(container, prefix) {
  const ids = new Map(), repeats = new Map();
  for (const node of container.querySelectorAll('[id],h1,h2,h3,h4,h5,h6')) {
    const slug = node.id || noteSlug(node.textContent) || 'section';
    const count = repeats.get(slug) || 0;
    repeats.set(slug, count + 1);
    const key = count ? slug + '-' + count : slug;
    node.id = prefix + key;
    ids.set(key, node.id);
  }
  for (const link of container.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href');
    if (href.startsWith('#')) {
      let key = href.slice(1);
      try { key = decodeURIComponent(key); } catch {}
      const id = ids.get(key) || ids.get(noteSlug(key));
      if (id) link.setAttribute('href', '#' + id);
      else link.removeAttribute('href');
    } else if (/^(https?:\/\/|mailto:)/i.test(href)) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    } else {
      link.removeAttribute('href');
    }
  }
  const headings = [...container.querySelectorAll('h1,h2,h3,h4,h5,h6')];
  if (!headings.length) return;
  const level = headings.reduce((min, node) => Math.min(min, Number(node.tagName[1])), 6);
  for (const marker of container.querySelectorAll('p')) {
    if (!/^\[toc\]$/i.test(marker.textContent.trim())) continue;
    const contents = document.createElement('ul');
    contents.className = 'note-toc';
    for (const heading of headings) {
      const entry = document.createElement('li'), link = document.createElement('a');
      entry.style.marginLeft = (Number(heading.tagName[1]) - level) * 14 + 'px';
      link.href = '#' + heading.id;
      link.textContent = heading.textContent;
      entry.append(link);
      contents.append(entry);
    }
    marker.replaceWith(contents);
  }
}
function noteRenderError(node, kind, message) {
  node.replaceChildren();
  node.classList.add('note-render-error');
  node.textContent = kind + '无法渲染，' + message;
}
function noteMathEngine() {
  if (!noteMathReady) {
    window.MathJax = {
      startup: {typeset: false},
      tex: {packages: {'[-]': ['require','autoload','html','color']}},
      svg: {fontCache: 'none'},
      options: {enableMenu: false},
    };
    noteMathReady = noteVendor('mathjax').then(() => window.MathJax.startup.promise).catch(error => {
      noteMathReady = null;
      throw error;
    });
  }
  return noteMathReady;
}
function noteMermaidEngine() {
  if (!noteMermaidReady) {
    noteMermaidReady = noteVendor('mermaid').then(() => {
      window.mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme: 'neutral',
        suppressErrorRendering: true, maxTextSize: 150000,
        fontFamily: 'Segoe UI, Microsoft YaHei, sans-serif',
        secure: ['secure','securityLevel','startOnLoad','suppressErrorRendering','maxTextSize','maxEdges','htmlLabels'],
      });
    }).catch(error => { noteMermaidReady = null; throw error; });
  }
  return noteMermaidReady;
}
function cleanNoteSvg(svg) {
  const markup = window.DOMPurify.sanitize(svg, {
    USE_PROFILES: {svg: true, svgFilters: true},
    ADD_TAGS: ['style'], FORBID_TAGS: ['foreignObject','a','image'],
  });
  const documentSvg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  if (documentSvg.localName !== 'svg') throw new Error('图表未生成可显示的 SVG');
  return document.importNode(documentSvg, true);
}
async function renderNoteDiagrams(container, diagrams) {
  for (const block of container.querySelectorAll('[data-note-mermaid]')) {
    try {
      await noteMermaidEngine();
      const source = diagrams[Number(block.dataset.noteMermaid)].replace(/^\s*---\r?\n[\s\S]*?\r?\n---\s*\r?\n/, '')
        .replace(/%%\{[\s\S]*?\}%%/g, '');
      const {svg} = await window.mermaid.render('note-mermaid-' + (++noteRenderId), source);
      block.replaceChildren(cleanNoteSvg(svg));
    } catch (error) {
      noteRenderError(block, 'Mermaid 图示', '请检查图表语法或本机组件');
    } finally {
      block.removeAttribute('data-note-mermaid');
    }
  }
}
async function renderNoteMath(container) {
  for (const item of container.querySelectorAll('[data-note-math]')) {
    try {
      await noteMathEngine();
      const display = item.classList.contains('note-math-block');
      const rendered = await window.MathJax.tex2svgPromise(item.dataset.noteMath, {display});
      if (rendered.querySelector('[data-mml-node="merror"]')) throw new Error('公式语法错误');
      const svg = rendered.querySelector('svg');
      if (!svg) throw new Error('没有生成公式');
      item.replaceChildren(svg);
    } catch {
      noteRenderError(item, '公式', '请检查 LaTeX 语法或本机组件');
    } finally {
      item.removeAttribute('data-note-math');
    }
  }
}
async function renderNoteDocument(container, file, value, editable = false) {
  const parser = await getNoteMarkdownParser();
  const diagrams = [];
  const session = editable ? notePreviewMarkup(parser, value, {diagrams}) : null;
  const fragment = window.DOMPurify.sanitize(session?.markup ?? parser.render(value, {diagrams}), {
    ALLOWED_TAGS: noteTags, ALLOWED_ATTR: session ? [...noteAttrs,'data-note-edit-group'] : noteAttrs,
    ALLOW_DATA_ATTR: false, RETURN_DOM_FRAGMENT: true,
    ADD_URI_SAFE_ATTR: ['data-note-mermaid','data-note-math'],
  });
  for (const node of fragment.querySelectorAll('[style], [align]')) {
    const align = node.style.textAlign || node.getAttribute('align');
    node.removeAttribute('style');
    node.removeAttribute('align');
    if (/^(left|center|right)$/i.test(align)) {
      node.setAttribute('align', align.toLowerCase());
      node.style.textAlign = align;
    }
  }
  if (session) {
    for (const node of fragment.querySelectorAll('a,img')) {
      node.dataset.noteLinkIndex = session.originalLinks.length;
      session.originalLinks.push({destination:node.getAttribute(node.tagName === 'IMG' ? 'src' : 'href'), title:node.title});
    }
  }
  noteAnchors(fragment, 'note-document-' + (++noteRenderId) + '-');
  for (const input of fragment.querySelectorAll('input')) {
    if (input.type === 'checkbox') input.disabled = true;
    else input.remove();
  }
  for (const img of fragment.querySelectorAll('img')) {
    const source = noteImageSource(file, img.getAttribute('src'));
    if (source) {
      img.src = source;
      if (!session) img.addEventListener('error', () => img.replaceWith(document.createTextNode(img.alt || '［图片无法读取］')), {once: true});
    } else if (session) img.removeAttribute('src');
    else img.replaceWith(document.createTextNode(img.alt || '［图片无法读取］'));
  }
  container.replaceChildren(fragment);
  if (session && container.isConnected) bindNotePreviewEditor(container, session);
  await Promise.all([renderNoteDiagrams(container, diagrams), renderNoteMath(container)]);
  return container.querySelectorAll('.note-render-error').length;
}

function paintNoteMarkdown(file, value) {
  const preview = document.getElementById('notes-preview');
  if (!preview) return;
  const top = preview.scrollTop || N.position.preview;
  const editable = N.previewEditing;
  void renderNoteDocument(preview, file, value, editable).then(() => {
    if (!preview.isConnected) return;
    if (editable) {
      preview.scrollTop = top;
      if (N.focusPreviewEditor) {
        N.focusPreviewEditor = false;
        const surfaces = [...preview.querySelectorAll('[contenteditable="true"]')];
        const closest = surfaces.find(node => node.getBoundingClientRect().bottom >= preview.getBoundingClientRect().top);
        (closest || surfaces[0])?.focus({preventScroll:true});
      }
      return;
    }
    for (const image of preview.querySelectorAll('img')) {
      const anchor = image.closest('a') || image;
      if (anchor.nextElementSibling?.hasAttribute('data-note-image-zoom')) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'notes-icon note-image-zoom';
      button.dataset.noteImageZoom = '';
      button.title = '放大图片';
      button.setAttribute('aria-label', image.alt ? '放大图片：' + image.alt : '放大图片');
      button.innerHTML = uiIcon('fullscreen');
      anchor.after(button);
      image.addEventListener('error', () => button.remove(), {once: true});
    }
    preview.scrollTop = top;
  }).catch(error => {
    preview.textContent = error.message;
    preview.setAttribute('role', 'alert');
  });
}

let exportingNote = false;
function releaseNoteExport(sheet) {
  sheet.remove();
  exportingNote = false;
}
async function noteSvgImage(svg) {
  const box = svg.getBoundingClientRect();
  const viewBox = svg.viewBox.baseVal;
  const width = Math.max(1, box.width || viewBox.width);
  const height = Math.max(1, box.height || viewBox.height);
  const scale = Math.min(2.25, 2600 / width, 3200 / height);
  const copy = svg.cloneNode(true);
  copy.setAttribute('width', Math.ceil(width));
  copy.setAttribute('height', Math.ceil(height));
  copy.style.cssText = 'color:#202a36';
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
  const out = await rasterNoteImage(image, width, height, scale);
  out.alt = svg.closest('.note-diagram') ? 'Mermaid 图示' : '数学公式';
  return out;
}
async function rasterNoteImage(image, width, height, scale) {
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const out = document.createElement('img');
  out.src = canvas.toDataURL('image/png');
  out.width = Math.round(width);
  return out;
}
function noteBlobUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
async function noteWordDownload(sheet, file) {
  for (const image of sheet.querySelectorAll('img')) {
    if (!image.getAttribute('src').startsWith('data:')) {
      const response = await fetch(image.getAttribute('src'));
      if (!response.ok) {
        image.replaceWith(document.createTextNode(image.alt || '［图片无法读取］'));
        continue;
      }
      image.src = await noteBlobUrl(await response.blob());
    }
    if (/^data:image\/(?:bmp|svg\+xml);/i.test(image.src)) {
      const box = image.getBoundingClientRect();
      const width = Math.max(1, box.width);
      const height = Math.max(1, box.height);
      const converted = await rasterNoteImage(image, width, height, Math.min(2, 2600 / width, 3200 / height));
      converted.alt = image.alt;
      image.replaceWith(converted);
    }
  }
  for (const svg of sheet.querySelectorAll('svg')) svg.replaceWith(await noteSvgImage(svg));
  const response = await fetch('/api/notes/export-word', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Workbench-Token': TOKEN},
    body: JSON.stringify({title: file.name, body: sheet.innerHTML}),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || '导出 Word 失败');
  }
  const path = URL.createObjectURL(await response.blob());
  const a = document.createElement('a');
  a.href = path;
  a.download = noteExportName(file.name) + '.docx';
  a.click();
  setTimeout(() => URL.revokeObjectURL(path), 30000);
}
function noteExportName(name) {
  return (String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '').slice(0,110)
    || '随手记录') + '-文档';
}
async function exportNoteDocument(format, file, body) {
  if (exportingNote) { toast('正在导出，请稍候'); return; }
  exportingNote = true;
  const sheet = document.createElement('article');
  sheet.id = 'notes-print-sheet';
  sheet.className = 'document-body note-export-sheet';
  sheet.setAttribute('aria-hidden', 'true');
  document.body.append(sheet);
  let pendingPrint = false;
  try {
    const errors = await renderNoteDocument(sheet, file, body);
    sheet.querySelectorAll('details').forEach(item => { item.open = true; });
    await Promise.all([...sheet.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
    if (errors) toast('有 ' + errors + ' 处图示或公式无法渲染，已在导出文档中标明', true);
    if (format === 'word') {
      await noteWordDownload(sheet, file);
      if (!errors) toast('Word 已导出');
    } else if (window.WorkNotesDesktop && window.chrome?.webview) {
      const bridge = window.chrome.webview;
      const receive = event => {
        if (event.data?.type !== 'notes-pdf-result') return;
        bridge.removeEventListener('message', receive);
        releaseNoteExport(sheet);
        toast(event.data.message, !event.data.ok);
      };
      bridge.addEventListener('message', receive);
      bridge.postMessage('notes-pdf:' + noteExportName(file.name));
      pendingPrint = true;
    } else {
      const previous = document.title;
      document.title = noteExportName(file.name);
      window.addEventListener('afterprint', () => {
        document.title = previous;
        releaseNoteExport(sheet);
      }, {once: true});
      window.print();
      pendingPrint = true;
    }
  } finally {
    if (!pendingPrint) releaseNoteExport(sheet);
  }
}
