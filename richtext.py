"""Local rich text, embedded images and conversion to Markdown."""
from __future__ import annotations
import base64
import html
import io
import re
from html.parser import HTMLParser
from urllib.parse import quote, urlsplit

TAGS = {'p','div','br','h1','h2','h3','h4','h5','h6','strong','b','em','i','u','s','del',
        'ul','ol','li','blockquote','a','table','thead','tbody','tr','td','th','img','span','pre','code','hr'}
VOID = {'br','img','hr'}
MAX_HTML = 20 * 1024 * 1024


def image_bytes(src):
    match = re.fullmatch(r'data:image/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]+)', str(src))
    if not match:
        raise ValueError('图片必须上传或粘贴到本机，不能使用临时地址或远程图片链接')
    try:
        data = base64.b64decode(match[2], validate=False)
        if len(data) > 8 * 1024 * 1024:
            raise ValueError('单张图片不能超过 8 MB')
        from PIL import Image
        with Image.open(io.BytesIO(data)) as img:
            if img.width * img.height > 40_000_000:
                raise ValueError('图片像素过大，请缩小后插入')
            img.verify()
        return data
    except (OSError, base64.binascii.Error) as exc:
        raise ValueError('图片内容损坏，请重新插入') from exc


class Cleaner(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []; self.stack = []; self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script','style','iframe','object','svg','math'):
            self.skip += 1; return
        if self.skip or tag not in TAGS:
            return
        values = dict(attrs); safe = {}
        if tag == 'a':
            href = values.get('href','')
            if urlsplit(href).scheme.lower() in ('http','https','mailto') or href.startswith('#'):
                safe['href'] = href; safe['rel'] = 'noopener noreferrer'
        if tag == 'img':
            src = values.get('src',''); image_bytes(src)
            safe['src'] = src; safe['alt'] = values.get('alt','图片')
            for key in ('width','height'):
                raw = values.get(key,'')
                if str(raw).isdigit(): safe[key] = str(max(16,min(2400,int(raw))))
        if tag in ('td','th'):
            for key in ('colspan','rowspan'):
                raw = values.get(key,'')
                if str(raw).isdigit(): safe[key] = str(max(1,min(30,int(raw))))
        # Browser commands use inline spans. Keep only basic, portable formatting.
        style = values.get('style','')
        kept = []
        for name,value in re.findall(r'([\w-]+)\s*:\s*([^;]+)',style):
            name=name.lower(); value=value.strip().lower()
            if (name=='font-weight' and value in ('bold','700','600')) or (name=='font-style' and value=='italic') or (name=='text-decoration' and value in ('underline','line-through')) or (name=='text-align' and value in ('left','center','right')):
                kept.append(name+':'+value)
        if kept: safe['style'] = ';'.join(kept)
        self.out.append('<'+tag+''.join(' '+k+'="'+html.escape(v,quote=True)+'"' for k,v in safe.items())+'>')
        if tag not in VOID: self.stack.append(tag)

    def handle_endtag(self,tag):
        if tag in ('script','style','iframe','object','svg','math'):
            self.skip = max(0,self.skip-1); return
        if not self.skip and tag in self.stack:
            while self.stack:
                item=self.stack.pop(); self.out.append('</'+item+'>')
                if item==tag: break

    def handle_data(self,data):
        if not self.skip: self.out.append(html.escape(data))


def clean(value):
    value=str(value or '')
    if len(value.encode('utf-8')) > MAX_HTML: raise ValueError('图文内容超过 20 MB，请减少图片大小')
    p=Cleaner(); p.feed(value); p.close()
    return ''.join(p.out)+''.join('</'+tag+'>' for tag in reversed(p.stack))


class Node:
    def __init__(self,tag='',attrs=None): self.tag=tag; self.attrs=attrs or {}; self.children=[]


class Tree(HTMLParser):
    def __init__(self,value):
        super().__init__(convert_charrefs=True); self.root=Node(); self.stack=[self.root]; self.feed(value)
    def handle_starttag(self,tag,attrs):
        n=Node(tag,dict(attrs)); self.stack[-1].children.append(n)
        if tag not in VOID: self.stack.append(n)
    def handle_endtag(self,tag):
        for i in range(len(self.stack)-1,0,-1):
            if self.stack[i].tag==tag: self.stack=self.stack[:i]; break
    def handle_data(self,data): self.stack[-1].children.append(data)


def plain(value):
    def walk(n):
        if isinstance(n,str): return n
        if n.tag=='img': return '[图片]'
        return ''.join(walk(c) for c in n.children)+ ('\n' if n.tag in ('p','div','br','li','tr','h1','h2','h3','blockquote') else '')
    return walk(Tree(value).root).strip()


def to_markdown(value):
    """Convert captured rich text without fetching images or changing the legacy source."""
    def raw(node):
        return node if isinstance(node, str) else ''.join(map(raw, node.children))

    def render(node, depth=0):
        if isinstance(node, str):
            return re.sub(r'([\\`*_\[\]<>])', r'\\\1', node)
        tag = node.tag
        if tag == 'img':
            src = re.sub(r'\s+', '', node.attrs.get('src', ''))
            if re.fullmatch(r'data:image/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+', src):
                alt = node.attrs.get('alt', '图片').replace(']', '').replace('\n', ' ')
                return f'![{alt}]({src})'
            return '[图片]'
        if tag == 'pre':
            text = raw(node).strip('\n')
            fence = '`' * max(3, 1 + max((len(run) for run in re.findall(r'`+', text)), default=0))
            return f'\n\n{fence}\n{text}\n{fence}\n\n'
        if tag in ('ol', 'ul'):
            lines = []
            for index, item in enumerate((c for c in node.children if getattr(c, 'tag', '') == 'li'), 1):
                label = f'{index}. ' if tag == 'ol' else '- '
                text = ''.join(render(c, depth + 1) for c in item.children if getattr(c, 'tag', '') not in ('ul', 'ol')).strip()
                lines.append('  ' * depth + label + text.replace('\n', '\n' + '  ' * (depth + 1)))
                lines.extend(render(c, depth + 1).strip('\n') for c in item.children if getattr(c, 'tag', '') in ('ul', 'ol'))
            return '\n\n' + '\n'.join(lines) + '\n\n'
        if tag == 'table':
            rows = []
            def collect(value):
                if not isinstance(value, Node):
                    return
                if value.tag == 'tr':
                    rows.append([''.join(render(c) for c in cell.children).strip().replace('\n', ' ').replace('|', '\\|')
                                 for cell in value.children if getattr(cell, 'tag', '') in ('td', 'th')])
                else:
                    for child in value.children:
                        collect(child)
            collect(node)
            width = max(map(len, rows), default=0)
            if not width:
                return ''
            rows.insert(1, ['---'] * width)
            return '\n\n' + '\n'.join('| ' + ' | '.join(row + [''] * (width - len(row))) + ' |' for row in rows) + '\n\n'
        body = ''.join(render(child, depth) for child in node.children)
        if tag in ('p', 'div'):
            return body + '\n\n'
        if tag == 'br':
            return '\n'
        if tag == 'hr':
            return '\n\n---\n\n'
        if re.fullmatch(r'h[1-6]', tag):
            return '\n\n' + '#' * int(tag[1]) + ' ' + body.strip() + '\n\n'
        if tag == 'blockquote':
            return '\n\n' + '\n'.join('> ' + line for line in body.strip().splitlines()) + '\n\n'
        if tag == 'a':
            href = node.attrs.get('href', '')
            if re.match(r'^(https?://|mailto:|#)', href, re.I):
                return f'[{body}]({quote(href, safe=":/?&=%#+@")})'
        if tag == 'code':
            code = raw(node).replace('\n', ' ')
            fence = '`' * (1 + max((len(run) for run in re.findall(r'`+', code)), default=0))
            return fence + (' ' if '`' in code else '') + code + (' ' if '`' in code else '') + fence
        style = node.attrs.get('style', '')
        for applies, marker in ((tag in ('strong', 'b') or 'font-weight:' in style, '**'),
                                (tag in ('em', 'i') or 'font-style:' in style, '*'),
                                (tag in ('del', 's') or 'line-through' in style, '~~')):
            if applies and body.strip():
                body = marker + body.strip() + marker
        return body

    return re.sub(r'\n{3,}', '\n\n', render(Tree(value).root)).strip() + '\n'
