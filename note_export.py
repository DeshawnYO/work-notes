"""Build an editable Word document from the rendered local Markdown document."""
from __future__ import annotations

from io import BytesIO
from pathlib import Path
import re
from urllib.parse import urlsplit

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.shared import Cm, Inches, Pt, RGBColor
from PIL import Image

import richtext

ALIGNMENT = {'left': WD_ALIGN_PARAGRAPH.LEFT, 'center': WD_ALIGN_PARAGRAPH.CENTER,
             'right': WD_ALIGN_PARAGRAPH.RIGHT}


class RenderedTree(richtext.Tree):
    def handle_starttag(self, tag, attrs):
        if tag == 'input':
            self.stack[-1].children.append(richtext.Node(tag, dict(attrs)))
        else:
            super().handle_starttag(tag, attrs)


def elements(node, *tags):
    return [child for child in node.children if not isinstance(child, str) and child.tag in tags]


def raw_text(node):
    return node if isinstance(node, str) else ''.join(map(raw_text, node.children))


def xml(tag, **attrs):
    element = OxmlElement('w:' + tag)
    for key, value in attrs.items():
        element.set(qn('w:' + key), str(value))
    return element


class WordNote:
    def __init__(self):
        self.doc = Document()
        self.bookmarks = {}
        for section in self.doc.sections:
            section.page_width = Cm(21)
            section.page_height = Cm(29.7)
            section.left_margin = section.right_margin = Cm(2)
            section.top_margin = section.bottom_margin = Cm(2)
        for name in ('Normal', 'Title', *(f'Heading {level}' for level in range(1, 7))):
            style = self.doc.styles[name]
            style.font.name = 'Segoe UI'
            style._element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'), 'Microsoft YaHei')
        self.doc.styles['Normal'].font.size = Pt(11)

    def bookmark(self, paragraph, key):
        if not key:
            return
        if key not in self.bookmarks:
            self.bookmarks[key] = len(self.bookmarks) + 1
        number = self.bookmarks[key]
        paragraph._p.append(xml('bookmarkStart', id=number, name=f'Note_{number}'))
        paragraph._p.append(xml('bookmarkEnd', id=number))

    def picture(self, paragraph, node, width):
        try:
            data = richtext.image_bytes(node.attrs.get('src'))
            with Image.open(BytesIO(data)) as image:
                w, h = image.size
                output = BytesIO()
                image.convert('RGBA' if image.has_transparency_data else 'RGB').save(output, format='PNG')
        except (ValueError, OSError):
            paragraph.add_run(node.attrs.get('alt') or '［图片无法读取］')
            return
        pixels = node.attrs.get('width', '')
        desired = int(pixels) / 96 if pixels.isdecimal() else w / 96
        output.seek(0)
        paragraph.add_run().add_picture(output, width=Inches(min(width, desired, 8.8 * w / h)))

    def inline(self, paragraph, node, formatting=None, width=6.65, target=None):
        formatting = formatting or {}
        if isinstance(node, str):
            text = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', node)
            if not text:
                return
            run = paragraph.add_run(text)
            for attr, value in formatting.items():
                if attr == 'code':
                    run.font.name, run.font.size = 'Consolas', Pt(9)
                else:
                    setattr(run.font, attr, value)
            if target is not None:
                run.font.color.rgb = RGBColor.from_string('235D9F')
                run.underline = True
                target.append(run._r)
            return
        if node.tag in ('script','style','iframe','object','svg','math'):
            return
        self.bookmark(paragraph, node.attrs.get('id'))
        if node.tag == 'img':
            self.picture(paragraph, node, width)
            return
        if node.tag == 'br':
            paragraph.add_run().add_break()
            return
        if node.tag == 'input':
            if node.attrs.get('type') == 'checkbox':
                paragraph.add_run('☑ ' if 'checked' in node.attrs else '☐ ')
            return
        styles = {'strong':'bold','b':'bold','em':'italic','i':'italic','s':'strike','del':'strike',
                  'strike':'strike','u':'underline','code':'code','sup':'superscript','sub':'subscript'}
        if node.tag in styles:
            formatting = {**formatting, styles[node.tag]: True}
        href = node.attrs.get('href','') if node.tag == 'a' else ''
        if href.startswith('#') and href[1:] in self.bookmarks:
            target = xml('hyperlink', anchor=f'Note_{self.bookmarks[href[1:]]}')
            paragraph._p.append(target)
        elif href and urlsplit(href).scheme.lower() in ('http','https','mailto'):
            target = xml('hyperlink')
            target.set(qn('r:id'), paragraph.part.relate_to(href, RT.HYPERLINK, is_external=True))
            paragraph._p.append(target)
        for child in node.children:
            self.inline(paragraph, child, formatting, width, target)

    def paragraph(self, container, node, style=None, *, indent=0, width=6.65):
        paragraph = container.add_paragraph(style=style)
        if indent:
            paragraph.paragraph_format.left_indent = Cm(indent)
        alignment = ALIGNMENT.get(node.attrs.get('align'))
        if alignment is not None:
            paragraph.alignment = alignment
        self.inline(paragraph, node, width=width)
        return paragraph

    def listing(self, container, node, depth, width):
        start = node.attrs.get('start', '1')
        number = int(start) if start.lstrip('-').isdecimal() and len(start) < 9 else 1
        for offset, item in enumerate(elements(node, 'li')):
            p = container.add_paragraph()
            p.paragraph_format.left_indent = Cm(.55 * (depth + 1))
            self.bookmark(p, item.attrs.get('id'))
            is_task = 'note-task-item' in item.attrs.get('class', '').split()
            if not is_task:
                p.add_run(f'{number + offset}. ' if node.tag == 'ol' else '• ')
            for child in item.children:
                if isinstance(child, str) or child.tag not in ('ul','ol','table','pre','blockquote'):
                    self.inline(p, child, width=width)
                else:
                    self.block(container, child, depth + 1, width)

    def table(self, container, node, width):
        for caption in elements(node, 'caption'):
            self.paragraph(container, caption, 'Caption', width=width)
        rows = []
        for part in elements(node, 'tr', 'thead', 'tbody', 'tfoot'):
            rows.extend([part] if part.tag == 'tr' else elements(part, 'tr'))
        if not rows:
            return
        occupied, cells = set(), []
        for row, entry in enumerate(rows):
            col = 0
            for cell in elements(entry, 'td','th'):
                while (row, col) in occupied:
                    col += 1
                def span(key):
                    value = cell.attrs.get(key, '')
                    return max(1, min(30, int(value))) if value.isdecimal() and len(value)<3 else 1
                h, w = min(span('rowspan'), len(rows)-row), span('colspan')
                if any((r,c) in occupied for r in range(row,row+h) for c in range(col,col+w)):
                    h, w = 1, 1
                cells.append((row,col,h,w,cell))
                occupied.update((r,c) for r in range(row,row+h) for c in range(col,col+w))
                col += w
        cols = max((col + 1 for _, col in occupied), default=0)
        if not cols:
            return
        if cols > 63:
            raise ValueError('Word 单个表格最多支持 63 列，请拆分宽表后重试')
        table = container.add_table(rows=len(rows), cols=cols)
        table.style = 'Table Grid'
        for row, col, h, w, source in cells:
            cell = table.cell(row, col)
            if h > 1 or w > 1:
                cell = cell.merge(table.cell(row+h-1, col+w-1))
            p = cell.paragraphs[0]
            if source.attrs.get('align') in ALIGNMENT:
                p.alignment = ALIGNMENT[source.attrs['align']]
            self.inline(p, source, {'bold': True} if source.tag == 'th' else None, width*w/cols)
            if source.tag == 'th':
                cell._tc.get_or_add_tcPr().append(xml('shd', fill='EDF2F7'))
        for index, row in enumerate(rows):
            if elements(row, 'th') and not elements(row, 'td'):
                table.rows[index]._tr.get_or_add_trPr().append(xml('tblHeader'))

    def block(self, container, node, depth=0, width=6.65):
        if isinstance(node, str):
            if node.strip():
                container.add_paragraph(node.strip())
            return
        tag = node.tag
        if tag in ('script','style','iframe','object','svg','math'):
            return
        if re.fullmatch(r'h[1-6]', tag):
            self.paragraph(container, node, 'Heading ' + tag[1], width=width)
        elif tag in ('ul','ol'):
            self.listing(container, node, depth, width)
        elif tag == 'table':
            self.table(container, node, width)
        elif tag == 'pre':
            paragraph = container.add_paragraph()
            run = paragraph.add_run(raw_text(node).rstrip('\n'))
            run.font.name, run.font.size = 'Consolas', Pt(9)
            paragraph._p.get_or_add_pPr().append(xml('shd', fill='F3F5F7'))
        elif tag == 'hr':
            p = container.add_paragraph()
            border = xml('pBdr')
            border.append(xml('bottom', val='single', sz=4, space=8, color='CDD4DF'))
            p._p.get_or_add_pPr().append(border)
        elif tag in ('blockquote','details','section','dl','') or (
            tag == 'div' and elements(node, 'p','table','ul','ol','div','pre','h1','h2','blockquote','dl')):
            for child in node.children:
                if tag == 'blockquote' and not isinstance(child, str) and child.tag == 'p':
                    self.paragraph(container, child, 'Quote', indent=.6, width=width)
                else:
                    self.block(container, child, depth, width)
        else:
            self.paragraph(container, node, indent=.5 if tag == 'dd' else 0, width=width)

    def build(self, body):
        tree = RenderedTree(body).root
        def collect(node):
            if isinstance(node, str):
                return
            key = node.attrs.get('id')
            if key and key not in self.bookmarks:
                self.bookmarks[key] = len(self.bookmarks) + 1
            for child in node.children:
                collect(child)
        collect(tree)
        self.block(self.doc, tree)
        output = BytesIO()
        self.doc.save(output)
        return output.getvalue()


def word_export(data):
    body = data.get('body')
    if not isinstance(body, str) or len(body.encode('utf-8')) > 23 * 1024 * 1024:
        raise ValueError('Word 渲染内容超过导出大小限制')
    name = Path(str(data.get('title') or '随手记录')).stem
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name).strip('. ')[:120] or '随手记录'
    return WordNote().build(body), name + '.docx'
