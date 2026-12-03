"""Offline structured preview and WPS Office launcher for Word, Excel, PPT, and PDF files."""
from __future__ import annotations

import base64
import datetime as dt
import html
import os
import posixpath
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

WPS_KIND_BY_EXT = {
    '.docx': 'word',
    '.doc': 'word',
    '.wps': 'word',
    '.xlsx': 'excel',
    '.xls': 'excel',
    '.et': 'excel',
    '.pptx': 'ppt',
    '.ppt': 'ppt',
    '.dps': 'ppt',
    '.pdf': 'pdf',
}

WPS_DOCUMENT_TYPES = frozenset(WPS_KIND_BY_EXT)

MAX_OFFICE_BYTES = 24 * 1024 * 1024
MAX_PDF_BYTES = 48 * 1024 * 1024
MAX_UNZIPPED_BYTES = 96 * 1024 * 1024
MAX_EMBED_IMAGE_BYTES = 2 * 1024 * 1024
MAX_TOTAL_EMBED_BYTES = 8 * 1024 * 1024
SAFE_IMAGE_EXT = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
}

MAX_EXCEL_SHEETS = 20
MAX_EXCEL_ROWS = 250
MAX_EXCEL_COLS = 40
MAX_PPT_SLIDES = 80


def is_wps_supported(path_or_ext: Path | str) -> bool:
    ext = path_or_ext.suffix.lower() if isinstance(path_or_ext, Path) else str(path_or_ext).lower()
    return ext in WPS_KIND_BY_EXT


def _candidate_wps_binaries(kind: str) -> tuple[str, ...]:
    if kind == 'word':
        return ('wps.exe', 'ksolaunch.exe', 'wpsoffice.exe')
    if kind == 'excel':
        return ('et.exe', 'wps.exe', 'ksolaunch.exe', 'wpsoffice.exe')
    if kind == 'ppt':
        return ('wpp.exe', 'wps.exe', 'ksolaunch.exe', 'wpsoffice.exe')
    if kind == 'pdf':
        return ('wpspdf.exe', 'wps.exe', 'ksolaunch.exe', 'wpsoffice.exe')
    return ('wps.exe', 'ksolaunch.exe', 'wpsoffice.exe')


def _windows_office6_dirs() -> list[Path]:
    dirs: list[Path] = []
    seen: set[str] = set()

    def add_dir(candidate: Path):
        try:
            resolved = str(candidate)
        except OSError:
            return
        key = resolved.casefold()
        if key not in seen and candidate.is_dir():
            seen.add(key)
            dirs.append(candidate)

    try:
        import winreg
        reg_roots = [
            (winreg.HKEY_CURRENT_USER, r'Software\Kingsoft\Office\6.0\Common'),
            (winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\Kingsoft\Office\6.0\Common'),
            (winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\WOW6432Node\Kingsoft\Office\6.0\Common'),
        ]
        for hive, subkey in reg_roots:
            try:
                with winreg.OpenKey(hive, subkey) as key:
                    install_root, _ = winreg.QueryValueEx(key, 'InstallRoot')
                    if isinstance(install_root, str) and install_root.strip():
                        root_path = Path(install_root.strip())
                        add_dir(root_path / 'office6')
                        if root_path.parent.is_dir():
                            for sibling in sorted(root_path.parent.iterdir(), key=lambda p: p.name, reverse=True):
                                add_dir(sibling / 'office6')
            except OSError:
                continue
        for exe_name in ('wps.exe', 'et.exe', 'wpp.exe', 'wpspdf.exe'):
            for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
                try:
                    with winreg.OpenKey(hive, rf'Software\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}') as key:
                        exe_val, _ = winreg.QueryValueEx(key, '')
                        if isinstance(exe_val, str) and exe_val.strip():
                            exe_path = Path(exe_val.strip().strip('"'))
                            if exe_path.parent.is_dir():
                                add_dir(exe_path.parent)
                except OSError:
                    continue
    except ImportError:
        pass

    env_roots = [
        os.environ.get('LOCALAPPDATA'),
        os.environ.get('ProgramFiles'),
        os.environ.get('ProgramFiles(x86)'),
    ]
    for env_root in env_roots:
        if not env_root:
            continue
        wps_base = Path(env_root) / 'Kingsoft' / 'WPS Office'
        if wps_base.is_dir():
            add_dir(wps_base / 'office6')
            try:
                for sub in sorted(wps_base.iterdir(), key=lambda p: p.name, reverse=True):
                    add_dir(sub / 'office6')
            except OSError:
                continue
    return dirs


def find_wps_executable(ext: str) -> Path | None:
    override = os.environ.get('PERSONAL_WORKBENCH_WPS_EXE', '').strip()
    if override:
        override_path = Path(override)
        if override_path.is_file():
            return override_path
        return None
    if os.name != 'nt':
        return None
    kind = WPS_KIND_BY_EXT.get(ext.lower(), 'word')
    binaries = _candidate_wps_binaries(kind)
    office_dirs = _windows_office6_dirs()
    for binary in binaries:
        for folder in office_dirs:
            candidate = folder / binary
            if candidate.is_file():
                return candidate
    return None


def open_with_wps(path: Path) -> dict:
    ext = path.suffix.lower()
    if ext not in WPS_KIND_BY_EXT:
        raise ValueError('当前仅支持使用 WPS 打开 Word、Excel、PPT 或 PDF 文件')
    if not path.is_file():
        raise FileNotFoundError('文件已移动、删除或暂时不可访问')
    override = os.environ.get('PERSONAL_WORKBENCH_WPS_EXE', '').strip()
    if override == '__NONE__':
        raise ValueError('未检测到本机安装的 WPS Office，请确认已安装 WPS')
    if os.name == 'nt' or override:
        exe = find_wps_executable(ext)
        if not exe:
            raise ValueError('未检测到本机安装的 WPS Office，请确认已安装 WPS')
        subprocess.Popen([str(exe), str(path)], close_fds=True)
        return {'opened': True, 'app': exe.name, 'path': str(path)}
    if sys.platform == 'darwin':
        app = Path('/Applications/wpsoffice.app')
        if not app.exists():
            raise ValueError('未检测到本机安装的 WPS Office，请确认已安装 WPS')
        subprocess.Popen(['open', '-a', str(app), str(path)], close_fds=True)
        return {'opened': True, 'app': 'wpsoffice.app', 'path': str(path)}
    raise ValueError('当前系统暂不支持自动调用 WPS 打开')


def _check_zip_safety(path: Path) -> None:
    with zipfile.ZipFile(path) as archive:
        total = sum(item.file_size for item in archive.infolist())
        if total > MAX_UNZIPPED_BYTES:
            raise ValueError('文档展开后体积过大，请点击右上角「在WPS中打开」查看')


def _format_cell_value(value) -> tuple[str, bool]:
    if value is None or value == '':
        return '', False
    if isinstance(value, bool):
        return ('TRUE' if value else 'FALSE'), False
    if isinstance(value, int):
        return str(value), True
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value)), True
        return f'{value:.6g}', True
    if isinstance(value, dt.datetime):
        if value.time() == dt.time(0, 0):
            return value.strftime('%Y-%m-%d'), False
        return value.strftime('%Y-%m-%d %H:%M'), False
    if isinstance(value, dt.date):
        return value.isoformat(), False
    if isinstance(value, dt.time):
        return value.strftime('%H:%M:%S'), False
    return str(value).strip(), False


def _preview_docx(path: Path) -> dict:
    _check_zip_safety(path)
    ns_w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    ns_a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
    ns_r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    ns_rel = 'http://schemas.openxmlformats.org/package/2006/relationships'
    w_tag = lambda name: f'{{{ns_w}}}{name}'

    with zipfile.ZipFile(path) as zf:
        rels: dict[str, str] = {}
        if 'word/_rels/document.xml.rels' in zf.namelist():
            rel_root = ET.fromstring(zf.read('word/_rels/document.xml.rels'))
            for rel in rel_root.findall(f'{{{ns_rel}}}Relationship'):
                rid = rel.attrib.get('Id', '')
                target = rel.attrib.get('Target', '')
                if rid and target and not target.startswith(('http://', 'https://', 'mailto:')):
                    norm = posixpath.normpath(posixpath.join('word', target.lstrip('/')))
                    if not norm.startswith('..'):
                        rels[rid] = norm

        styles_heading: dict[str, int] = {}
        if 'word/styles.xml' in zf.namelist():
            try:
                st_root = ET.fromstring(zf.read('word/styles.xml'))
                for st in st_root.findall(w_tag('style')):
                    sid = st.attrib.get(w_tag('styleId'), '')
                    name_el = st.find(w_tag('name'))
                    sname = (name_el.attrib.get(w_tag('val'), '') if name_el is not None else '').lower()
                    m = re.match(r'(?:heading|标题)\s*([1-6])', sname)
                    if sid and m:
                        styles_heading[sid] = int(m.group(1))
                    else:
                        out_el = st.find(f"{w_tag('pPr')}/{w_tag('outlineLvl')}")
                        if sid and out_el is not None:
                            lvl = out_el.attrib.get(w_tag('val'), '')
                            if lvl.isdigit() and 0 <= int(lvl) <= 5:
                                styles_heading[sid] = int(lvl) + 1
            except ET.ParseError:
                pass

        doc_root = ET.fromstring(zf.read('word/document.xml'))
        body_el = doc_root.find(w_tag('body'))
        if body_el is None:
            return {'format': 'office-word', 'html': '', 'status': '文档没有可提取的正文'}

        embed_budget = [0]

        def read_embed_img(rid: str) -> str:
            media_path = rels.get(rid, '')
            if not media_path or media_path not in zf.namelist():
                return ''
            ext = Path(media_path).suffix.lower()
            mime = SAFE_IMAGE_EXT.get(ext)
            if not mime:
                return ''
            info = zf.getinfo(media_path)
            if info.file_size > MAX_EMBED_IMAGE_BYTES or embed_budget[0] + info.file_size > MAX_TOTAL_EMBED_BYTES:
                return ''
            raw = zf.read(media_path)
            embed_budget[0] += len(raw)
            b64 = base64.b64encode(raw).decode('ascii')
            return f'<figure class="office-doc-figure"><img src="data:{mime};base64,{b64}" alt="文档插图" loading="lazy"></figure>'

        def render_run(run_el: ET.Element) -> str:
            rpr = run_el.find(w_tag('rPr'))
            bold = rpr is not None and rpr.find(w_tag('b')) is not None and rpr.find(w_tag('b')).attrib.get(w_tag('val'), 'true') not in ('0', 'false')
            italic = rpr is not None and rpr.find(w_tag('i')) is not None and rpr.find(w_tag('i')).attrib.get(w_tag('val'), 'true') not in ('0', 'false')
            underline = rpr is not None and rpr.find(w_tag('u')) is not None and rpr.find(w_tag('u')).attrib.get(w_tag('val'), 'single') != 'none'
            strike = rpr is not None and rpr.find(w_tag('strike')) is not None and rpr.find(w_tag('strike')).attrib.get(w_tag('val'), 'true') not in ('0', 'false')

            pieces: list[str] = []
            for child in run_el:
                if child.tag == w_tag('t') and child.text:
                    pieces.append(html.escape(child.text))
                elif child.tag == w_tag('tab'):
                    pieces.append('&emsp;')
                elif child.tag in (w_tag('br'), w_tag('cr')):
                    pieces.append('<br>')
                elif child.tag == w_tag('drawing'):
                    for blip in child.findall(f'.//{{{ns_a}}}blip'):
                        rid = blip.attrib.get(f'{{{ns_r}}}embed', '')
                        img_tag = read_embed_img(rid)
                        if img_tag:
                            pieces.append(img_tag)
            text_html = ''.join(pieces)
            if not text_html:
                return ''
            if '<figure' in text_html:
                return text_html
            if bold:
                text_html = f'<strong>{text_html}</strong>'
            if italic:
                text_html = f'<em>{text_html}</em>'
            if underline:
                text_html = f'<u>{text_html}</u>'
            if strike:
                text_html = f'<del>{text_html}</del>'
            return text_html

        def render_paragraph(p_el: ET.Element, in_cell: bool = False) -> str:
            ppr = p_el.find(w_tag('pPr'))
            heading_level = 0
            align = ''
            is_list = False
            if ppr is not None:
                pstyle = ppr.find(w_tag('pStyle'))
                if pstyle is not None:
                    sid = pstyle.attrib.get(w_tag('val'), '')
                    heading_level = styles_heading.get(sid, 0)
                    if not heading_level:
                        m = re.match(r'(?:heading|标题)\s*([1-6])', sid, re.I)
                        if m:
                            heading_level = int(m.group(1))
                out_lvl = ppr.find(w_tag('outlineLvl'))
                if not heading_level and out_lvl is not None:
                    val = out_lvl.attrib.get(w_tag('val'), '')
                    if val.isdigit() and 0 <= int(val) <= 5:
                        heading_level = int(val) + 1
                jc = ppr.find(w_tag('jc'))
                if jc is not None:
                    jc_val = jc.attrib.get(w_tag('val'), '')
                    if jc_val in ('center', 'right'):
                        align = jc_val
                if ppr.find(w_tag('numPr')) is not None:
                    is_list = True

            inner_parts: list[str] = []
            for child in p_el:
                if child.tag == w_tag('r'):
                    inner_parts.append(render_run(child))
                elif child.tag == w_tag('hyperlink'):
                    for sub_r in child.findall(w_tag('r')):
                        inner_parts.append(render_run(sub_r))
            inner = ''.join(inner_parts).strip()
            if not inner:
                return ''
            style_attr = f' class="align-{align}"' if align else ''
            if not in_cell and 1 <= heading_level <= 6:
                return f'<h{heading_level}{style_attr}>{inner}</h{heading_level}>'
            if is_list and not in_cell:
                return f'<p class="office-list-item"{style_attr}><span class="office-bullet">•</span><span>{inner}</span></p>'
            return f'<p{style_attr}>{inner}</p>'

        def render_table(tbl_el: ET.Element) -> str:
            parsed_rows: list[list[dict]] = []
            for tr in tbl_el.findall(w_tag('tr')):
                row_cells: list[dict] = []
                for tc in tr.findall(w_tag('tc')):
                    tcpr = tc.find(w_tag('tcPr'))
                    colspan = 1
                    vmerge = None
                    if tcpr is not None:
                        gs = tcpr.find(w_tag('gridSpan'))
                        if gs is not None:
                            val = gs.attrib.get(w_tag('val'), '1')
                            if val.isdigit():
                                colspan = max(1, min(24, int(val)))
                        vm = tcpr.find(w_tag('vMerge'))
                        if vm is not None:
                            vmerge = vm.attrib.get(w_tag('val'), 'continue')
                    cell_html = ''.join(render_paragraph(p, in_cell=True) for p in tc.findall(w_tag('p')))
                    row_cells.append({'html': cell_html or '&nbsp;', 'colspan': colspan, 'rowspan': 1, 'vmerge': vmerge, 'skip': False})
                if row_cells:
                    parsed_rows.append(row_cells)

            for r_idx, row in enumerate(parsed_rows):
                col_pos = 0
                for cell in row:
                    if cell['vmerge'] == 'continue':
                        for prev_idx in range(r_idx - 1, -1, -1):
                            prev_col = 0
                            matched = None
                            for p_cell in parsed_rows[prev_idx]:
                                if prev_col == col_pos:
                                    matched = p_cell
                                    break
                                prev_col += p_cell['colspan']
                            if matched is not None:
                                if matched['vmerge'] != 'continue':
                                    matched['rowspan'] += 1
                                    cell['skip'] = True
                                    break
                            else:
                                break
                    col_pos += cell['colspan']

            if not parsed_rows:
                return ''
            out = ['<div class="office-table-wrap"><table class="office-doc-table"><tbody>']
            for r_idx, row in enumerate(parsed_rows):
                tag = 'th' if r_idx == 0 and len(parsed_rows) > 1 else 'td'
                out.append('<tr>')
                for cell in row:
                    if cell['skip']:
                        continue
                    attrs = ''
                    if cell['colspan'] > 1:
                        attrs += f' colspan="{cell["colspan"]}"'
                    if cell['rowspan'] > 1:
                        attrs += f' rowspan="{cell["rowspan"]}"'
                    out.append(f'<{tag}{attrs}>{cell["html"]}</{tag}>')
                out.append('</tr>')
            out.append('</tbody></table></div>')
            return ''.join(out)

        blocks: list[str] = []
        char_budget = 0
        truncated = False
        for child in body_el:
            if child.tag == w_tag('p'):
                chunk = render_paragraph(child)
            elif child.tag == w_tag('tbl'):
                chunk = render_table(child)
            else:
                continue
            if chunk:
                blocks.append(chunk)
                char_budget += len(chunk)
                if char_budget > 450_000:
                    truncated = True
                    break

        status = 'Word 文档预览（已展示前部内容，点击右上角「在WPS中打开」可查看完整文档）' if truncated else 'Word 文档预览 · 点击右上角「在WPS中打开」可进行编辑与批注查看'
        return {'format': 'office-word', 'html': '\n'.join(blocks), 'status': status}


def _preview_xlsx(path: Path) -> dict:
    _check_zip_safety(path)
    from openpyxl import load_workbook

    use_readonly = path.stat().st_size > 12 * 1024 * 1024
    wb = load_workbook(path, read_only=use_readonly, data_only=True)
    try:
        sheets_out = []
        for ws in wb.worksheets[:MAX_EXCEL_SHEETS]:
            max_r = ws.max_row or 0
            max_c = ws.max_column or 0
            limit_r = min(max_r, MAX_EXCEL_ROWS)
            limit_c = min(max_c, MAX_EXCEL_COLS)

            merged_map: dict[tuple[int, int], tuple[int, int]] = {}
            skipped_cells: set[tuple[int, int]] = set()
            if not use_readonly and getattr(ws, 'merged_cells', None):
                for rng in ws.merged_cells.ranges:
                    if rng.min_row > limit_r or rng.min_col > limit_c:
                        continue
                    rs = min(rng.max_row, limit_r) - rng.min_row + 1
                    cs = min(rng.max_col, limit_c) - rng.min_col + 1
                    merged_map[(rng.min_row, rng.min_col)] = (rs, cs)
                    for rr in range(rng.min_row, min(rng.max_row, limit_r) + 1):
                        for cc in range(rng.min_col, min(rng.max_col, limit_c) + 1):
                            if (rr, cc) != (rng.min_row, rng.min_col):
                                skipped_cells.add((rr, cc))

            raw_rows = list(ws.iter_rows(min_row=1, max_row=limit_r, min_col=1, max_col=limit_c, values_only=True)) if limit_r and limit_c else []
            last_nonempty_row = 0
            last_nonempty_col = 0
            for r_idx, row in enumerate(raw_rows, 1):
                for c_idx, val in enumerate(row, 1):
                    if val is not None and str(val).strip() != '' or (r_idx, c_idx) in merged_map:
                        last_nonempty_row = max(last_nonempty_row, r_idx)
                        last_nonempty_col = max(last_nonempty_col, c_idx)

            eff_r = last_nonempty_row
            eff_c = last_nonempty_col
            rows_data = []
            for r_idx in range(1, eff_r + 1):
                row_vals = raw_rows[r_idx - 1]
                cells = []
                for c_idx in range(1, eff_c + 1):
                    if (r_idx, c_idx) in skipped_cells:
                        cells.append({'skip': True})
                        continue
                    text, is_num = _format_cell_value(row_vals[c_idx - 1] if c_idx - 1 < len(row_vals) else None)
                    cell = {'v': text}
                    if is_num:
                        cell['num'] = 1
                    if (r_idx, c_idx) in merged_map:
                        rs, cs = merged_map[(r_idx, c_idx)]
                        if rs > 1:
                            cell['rs'] = rs
                        if cs > 1:
                            cell['cs'] = cs
                    cells.append(cell)
                rows_data.append(cells)

            sheets_out.append({
                'name': ws.title,
                'total_rows': max_r,
                'total_cols': max_c,
                'shown_rows': eff_r,
                'shown_cols': eff_c,
                'truncated': max_r > MAX_EXCEL_ROWS or max_c > MAX_EXCEL_COLS,
                'rows': rows_data,
            })
        status = f'Excel 表格预览 · 共 {len(wb.worksheets)} 个工作表'
        return {'format': 'office-excel', 'sheets': sheets_out, 'status': status}
    finally:
        wb.close()


def _preview_xls(path: Path) -> dict:
    import xlrd

    book = xlrd.open_workbook(str(path), on_demand=True)
    try:
        sheets_out = []
        for idx in range(min(book.nsheets, MAX_EXCEL_SHEETS)):
            sh = book.sheet_by_index(idx)
            limit_r = min(sh.nrows, MAX_EXCEL_ROWS)
            limit_c = min(sh.ncols, MAX_EXCEL_COLS)
            last_r = 0
            last_c = 0
            grid = []
            for r in range(limit_r):
                row_cells = []
                for c in range(limit_c):
                    ctype = sh.cell_type(r, c)
                    val = sh.cell_value(r, c)
                    if ctype == xlrd.XL_CELL_DATE:
                        try:
                            val = xlrd.xldate_as_datetime(val, book.datemode)
                        except Exception:
                            pass
                    elif ctype == xlrd.XL_CELL_BOOLEAN:
                        val = bool(val)
                    text, is_num = _format_cell_value(val if ctype != xlrd.XL_CELL_EMPTY else None)
                    if text:
                        last_r = max(last_r, r + 1)
                        last_c = max(last_c, c + 1)
                    cell = {'v': text}
                    if is_num:
                        cell['num'] = 1
                    row_cells.append(cell)
                grid.append(row_cells)
            trimmed = [row[:last_c] for row in grid[:last_r]]
            sheets_out.append({
                'name': sh.name,
                'total_rows': sh.nrows,
                'total_cols': sh.ncols,
                'shown_rows': last_r,
                'shown_cols': last_c,
                'truncated': sh.nrows > MAX_EXCEL_ROWS or sh.ncols > MAX_EXCEL_COLS,
                'rows': trimmed,
            })
        return {'format': 'office-excel', 'sheets': sheets_out, 'status': f'Excel 表格预览 · 共 {book.nsheets} 个工作表'}
    finally:
        book.release_resources()


def _preview_pptx(path: Path) -> dict:
    _check_zip_safety(path)
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    prs = Presentation(str(path))
    total = len(prs.slides)
    slides_out = []
    embed_budget = 0

    for idx, slide in enumerate(prs.slides):
        if idx >= MAX_PPT_SLIDES:
            break
        title_shape = slide.shapes.title
        title_text = title_shape.text.strip() if title_shape and title_shape.has_text_frame else ''
        blocks = []

        shapes = sorted(
            slide.shapes,
            key=lambda s: (getattr(s, 'top', 0) or 0, getattr(s, 'left', 0) or 0),
        )
        for shape in shapes:
            if title_shape is not None and shape == title_shape:
                continue
            if getattr(shape, 'has_table', False):
                tbl = shape.table
                rows = []
                for row in tbl.rows:
                    rows.append([cell.text.strip() for cell in row.cells])
                if any(any(c for c in r) for r in rows):
                    blocks.append({'kind': 'table', 'rows': rows})
            elif getattr(shape, 'shape_type', None) == MSO_SHAPE_TYPE.PICTURE:
                try:
                    img = shape.image
                    mime = img.content_type or ''
                    blob = img.blob
                    if mime in SAFE_IMAGE_EXT.values() and len(blob) <= MAX_EMBED_IMAGE_BYTES and embed_budget + len(blob) <= MAX_TOTAL_EMBED_BYTES:
                        embed_budget += len(blob)
                        blocks.append({
                            'kind': 'image',
                            'src': f'data:{mime};base64,{base64.b64encode(blob).decode("ascii")}',
                        })
                except Exception:
                    pass
            elif getattr(shape, 'has_text_frame', False):
                items = []
                for para in shape.text_frame.paragraphs:
                    txt = para.text.strip()
                    if txt:
                        items.append({'text': txt, 'level': min(4, max(0, para.level or 0))})
                if items:
                    if not title_text and len(items) == 1 and not blocks:
                        title_text = items[0]['text']
                    else:
                        blocks.append({'kind': 'list', 'items': items})

        notes_text = ''
        try:
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
                notes_text = slide.notes_slide.notes_text_frame.text.strip()
        except Exception:
            notes_text = ''

        slides_out.append({
            'number': idx + 1,
            'title': title_text,
            'blocks': blocks,
            'notes': notes_text,
        })

    status = f'PPT 演示预览 · 共 {total} 页幻灯片' + (f'（已展示前 {MAX_PPT_SLIDES} 页）' if total > MAX_PPT_SLIDES else '')
    return {'format': 'office-ppt', 'total_slides': total, 'slides': slides_out, 'status': status}


def _preview_pdf(path: Path) -> dict:
    size = path.stat().st_size
    if size > MAX_PDF_BYTES:
        return {
            'format': 'office-legacy',
            'kind_label': 'PDF 文档',
            'summary': 'PDF 文件超过 48 MB 在线预览上限，请点击右上角「在WPS中打开」直接阅读。',
            'status': '文件较大，建议使用 WPS 打开',
        }
    page_count = 0
    try:
        from pypdf import PdfReader
        reader = PdfReader(str(path))
        page_count = len(reader.pages)
    except Exception:
        page_count = 0
    status = f'PDF 文档 · 共 {page_count} 页' if page_count else 'PDF 文档预览'
    return {'format': 'office-pdf', 'page_count': page_count, 'status': status}


def _preview_legacy_binary(path: Path, kind: str) -> dict:
    labels = {'word': 'Word 文档（旧版格式）', 'excel': '表格文档', 'ppt': '演示文稿（旧版格式）'}
    label = labels.get(kind, '办公文档')
    return {
        'format': 'office-legacy',
        'kind_label': label,
        'summary': f'当前文件为 {path.suffix.lower()} 二进制办公文档格式，请点击右上角「在WPS中打开」查看完整排版与内容。',
        'status': f'{label} · 支持一键在 WPS 中打开',
    }


def preview_document(path: Path) -> dict:
    ext = path.suffix.lower()
    kind = WPS_KIND_BY_EXT.get(ext, 'file')
    base = {'can_open_wps': ext in WPS_KIND_BY_EXT, 'doc_kind': kind}
    size = path.stat().st_size

    if ext == '.pdf':
        return {**base, **_preview_pdf(path)}

    if size > MAX_OFFICE_BYTES:
        return {
            **base,
            'format': 'office-legacy',
            'kind_label': kind.upper() + ' 文档',
            'summary': '此文档体积较大（超过 24 MB），为保证流畅体验，请点击右上角「在WPS中打开」直接查看。',
            'status': '文档较大，建议使用 WPS 打开',
        }

    try:
        if ext == '.docx':
            return {**base, **_preview_docx(path)}
        if ext == '.xlsx':
            return {**base, **_preview_xlsx(path)}
        if ext == '.xls':
            return {**base, **_preview_xls(path)}
        if ext == '.pptx':
            return {**base, **_preview_pptx(path)}
        if ext in ('.doc', '.wps', '.ppt', '.dps', '.et'):
            return {**base, **_preview_legacy_binary(path, kind)}
    except Exception as exc:
        return {
            **base,
            'format': 'office-legacy',
            'kind_label': '办公文档',
            'summary': f'文档结构较特殊或受密码保护（{exc}），请点击右上角「在WPS中打开」查看原件。',
            'status': '可使用右上角「在WPS中打开」查看',
        }
    return {**base, 'format': 'file', 'status': '此格式可在本机应用中查看'}
