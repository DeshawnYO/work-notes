"""Session-protected, explicit local Git operations. No automatic network access."""
import base64
import binascii
import hashlib
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import threading
from urllib.parse import urlsplit
import uuid

import core
import notes
import office_preview

KEY = 'git.workspace.v1'
LOCK = threading.Lock()
TEXT_LIMIT = 2 * 1024 * 1024
TRANSFER_LIMIT = 16 * 1024 * 1024
OID = re.compile(r'(?:[0-9a-f]{40}|[0-9a-f]{64})\Z')
CONFLICTS = {'DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'}
IMAGES = {'.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif',
          '.bmp': 'bmp', '.webp': 'webp', '.avif': 'avif'}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def field(data, name, size=1024):
    value = data.get(name, '')
    require(isinstance(value, str) and len(value) <= size and not re.search(r'[\x00-\x1f]', value),
            '参数格式不正确，请检查输入')
    return value


def local_path(text):
    p = Path(text)
    require(p.is_absolute() and '..' not in p.parts and not text.startswith(('\\\\', '//'))
            and p.parent != p, '请选择本机的完整文件夹路径')
    p = notes.verify_path(p).resolve()
    isolated = os.getenv('PERSONAL_WORKBENCH_EXPLORER_ROOT')
    if isolated:
        require(p.is_relative_to(Path(isolated).resolve()), '仅允许本次测试目录')
    require(not any(part.casefold() == '.git' for part in p.parts), '仓库不能放在 Git 元数据目录中')
    require(not p.is_relative_to(core.DATA) and not core.DATA.is_relative_to(p),
            '仓库请放在工作台数据目录之外')
    return p


def file_path(root, rel):
    require(rel and not re.search(r'[\x00-\x1f]', rel), '文件路径无效')
    for part in rel.split('/'):
        require(part.casefold() != '.git' and not re.fullmatch(r'(?i)\.?git~\d+', part)
                and not re.search(r'[<>:"|?*\\]', part), '不能操作 Git 元数据或无效路径')
    p = notes.at(root, rel)
    require(p.resolve().is_relative_to(root) and '.git' not in
            [v.lower() for v in p.resolve().relative_to(root).parts], '路径超出仓库')
    for parent in p.parents:
        if parent == root:
            break
        require(not (parent / '.git').exists(), '请单独关联子仓库')
    return p


def remote_url(value):
    require(isinstance(value, str) and value and len(value) <= 2048 and
            not re.search(r'[\s\\?#\x00-\x1f]', value), '请粘贴 HTTPS 或 SSH 克隆地址')
    if re.fullmatch(r'[\w.-]+@[\w.-]+:[\w./~%+@-]+', value) and not value.startswith('-'):
        return value
    url = urlsplit(value)
    require(url.scheme in ('https', 'ssh') and url.hostname and not url.password
            and url.path.strip('/') and not url.hostname.startswith('-')
            and (url.username is None or (url.scheme == 'ssh' and re.fullmatch(r'[\w.]+', url.username)))
            and (url.port is None or url.port > 0), '仅支持 HTTPS、SSH，请移除地址中的账号密码或令牌')
    return value


def git_error(stderr):
    s = stderr.decode('utf-8', 'replace').lower()
    for words, msg in [
        (('authentication', 'password', 'username', 'permission denied', '403', '401'),
         '认证失败或权限不足。请通过本机 Git 凭据管理器登录，或检查 SSH 密钥和仓库权限'),
        (('certificate', 'ssl ', 'host key'), '服务器证书或 SSH 主机指纹未通过验证，请联系管理员核对'),
        (('could not resolve', 'connect', 'timed out', 'unreachable', 'proxy'),
         '无法连接仓库，请检查内网连接、零信任登录、DNS 和代理设置'),
        (('non-fast-forward', 'fetch first', 'rejected', 'protected branch'),
         '远程拒绝了推送，请先获取更新，检查分支保护和写入权限'),
        (('fast-forward', 'divergent'), '两个分支已有不同提交，请获取更新后在分支管理中合并'),
        (('identity unknown', 'auto-detect email'), '请在仓库设置填写提交人和邮箱'),
        (('conflict', 'unmerged'), '存在合并冲突，请打开变更列表处理后提交'),
        (('not a git repository', 'dubious ownership'), '请检查仓库根目录及所有者是否可信'),
        (('not found', 'does not exist'), '找不到目标，请检查地址、权限或文件版本'),
        (('already exists',), '同名分支或目录已存在'),
        (('index.lock', 'cannot lock'), '仓库正在被其他程序使用，请稍后刷新'),
        (('not fully merged',), '分支尚未合并，已阻止删除'),
        (('nothing to commit', 'no changes added'), '没有可提交的变更'),
    ]:
        if any(w in s for w in words):
            return msg
    return 'Git 无法完成操作，请检查分支、工作区状态及本机 Git 配置后刷新'


def git(root, *args, network=False, allow=(0,), limit=24*1024*1024, raw=False, config=()):
    exe = shutil.which('git')
    require(exe, '未检测到 Git，请安装 Git 2.30 或更高版本后重启工作台')
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith('GIT_')}
    env.update(GIT_TERMINAL_PROMPT='0', GIT_LITERAL_PATHSPECS='1', GIT_OPTIONAL_LOCKS='0',
               GIT_ALLOW_PROTOCOL='https:ssh', GIT_NO_LAZY_FETCH='1', LC_ALL='C',
               GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes')
    if not network:
        env.update(GIT_ALLOW_PROTOCOL='', GCM_INTERACTIVE='never')
    command = [exe, '--no-pager', '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false',
               '-c', 'core.hooksPath=' + os.devnull, '-c', 'submodule.recurse=false',
               '-c', 'color.ui=false']
    for option in config:
        command.extend(['-c', option])
    command.extend(args)
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        try:
            proc = subprocess.run(command, cwd=root, env=env, stdin=subprocess.DEVNULL,
                                  stdout=out, stderr=err, timeout=180 if network else 45,
                                  creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        except subprocess.TimeoutExpired:
            raise ValueError('Git 操作超时，请检查网络或登录窗口，刷新状态后重试') from None
        except OSError:
            raise ValueError('无法启动 Git，请检查安装路径或缩小本次选择范围') from None
        if proc.returncode not in allow:
            err.seek(0)
            raise ValueError(git_error(err.read(8192)))
        require(out.tell() <= limit, '结果过大，请缩小查询范围或在本机 Git 中查看')
        out.seek(0)
        result = out.read()
    return result if raw else result.decode('utf-8', 'replace').rstrip('\n')


def head(root):
    value = git(root, 'rev-parse', '--verify', '--quiet', 'HEAD', allow=(0, 1))
    return value if OID.fullmatch(value) else ''


def inspect(root):
    raw = git(root, 'status', '--porcelain=v1', '-z', '--branch', '--no-renames',
              '--untracked-files=all', '--ignore-submodules=all', raw=True)
    items = raw.decode('utf-8').split('\0')
    header = items.pop(0)[3:]
    changes = {s[3:]: s[:2] for s in items if s}
    branch = git(root, 'branch', '--show-current')
    upstream = header.split('...', 1)[1].split(' [')[0] if '...' in header else ''
    counts = dict(re.findall(r'(ahead|behind) (\d+)', header))
    commit = head(root)
    merging = (root / '.git' / 'MERGE_HEAD').is_file()
    stamp = notes.revision(raw + commit.encode() + str(merging).encode())
    return dict(branch=branch, upstream=upstream, ahead=int(counts.get('ahead', 0)),
                behind=int(counts.get('behind', 0)), changes=changes, head=commit,
                merging=merging, stamp=stamp)


def files(root):
    tracked = set(filter(None, git(root, 'ls-files', '-z', '--cached', raw=True).decode().split('\0')))
    extra = set(filter(None, git(root, 'ls-files', '-z', '--others', '--exclude-standard', raw=True).decode().split('\0')))
    return sorted(tracked | extra), len(tracked)


def snapshot(root, entry):
    current = inspect(root)
    paths, count = files(root)
    remote = git(root, 'config', '--get', 'remote.origin.url', allow=(0, 1))
    try:
        remote = remote_url(remote) if remote else ''
    except ValueError:
        remote = ''
    return dict(current, files=paths, count=count, remote=remote, entry=entry,
                version=git(root, 'log', '-1', '--format=%s', limit=65536) if current['head'] else '')


def check_root(root):
    notes.directory(root)
    require((root / '.git').is_dir(), '请选择含 .git 目录的普通本地仓库根目录')
    notes.verify_path(root / '.git')
    require(Path(git(root, 'rev-parse', '--show-toplevel')).resolve() == root, '请关联仓库根目录')


def identity(entry):
    return [key + '=' + entry[name] for key, name in
            [('user.name', 'author'), ('user.email', 'email')] if entry.get(name)]


def login_config(account):
    return ['credential.username=' + account] if account else []


def preferences(data):
    prefs = {k: field(data, k, 120).strip() for k in ('name', 'account', 'author', 'email')}
    require(not prefs['account'] or re.fullmatch(r'[\w.@+-]+', prefs['account']), '请输入账号名，勿填写密码或令牌')
    return prefs


def check_network(root, entry, expected, push=False):
    args = ['remote', 'get-url'] + (['--push'] if push else [])
    addresses = git(root, *args, '--all', 'origin').splitlines()
    require(len(addresses) == 1 and remote_url(addresses[0]) == expected,
            '远程地址已变化或推送地址不同，请核对 origin 后重试')
    return login_config(entry.get('account'))


def add(data, entries):
    dest = local_path(field(data, 'path').strip())
    prefs = preferences(data)
    require(all(Path(e['path']) != dest for e in entries), '该仓库已关联')
    if data['op'] == 'clone':
        url = remote_url(field(data, 'url', 2048).strip())
        notes.directory(dest.parent)
        require(not dest.exists(), '请输入尚不存在的新目录，避免覆盖文件')
        git(dest.parent, 'clone', '--no-recurse-submodules', '--', url, str(dest), network=True,
            config=login_config(prefs['account']))
    check_root(dest)
    entry = dict(prefs, name=prefs['name'] or dest.name, id=uuid.uuid4().hex, path=str(dest), marks={})
    result = snapshot(dest, entry)
    notes.save_note_preference(KEY, entries + [entry])
    return result


def text_body(raw):
    require(len(raw) <= TEXT_LIMIT and b'\0' not in raw, '仅支持 2 MB 以内的 UTF-8 文本')
    try:
        return raw.decode('utf-8-sig').replace('\r\n', '\n')
    except UnicodeError:
        raise ValueError('文件不是 UTF-8 文本，请使用外部编辑器') from None


def view_file(root, rel):
    p = file_path(root, rel)
    require(p.is_file(), '此文件已删除、已移动或为子仓库')
    size, ext = p.stat().st_size, p.suffix.lower()
    doc = dict(rel=rel, name=p.name, size=size, format='binary', revision='')
    if size <= notes.MAX_NOTE:
        raw = notes.read_bytes(p)
        doc['revision'] = notes.revision(raw)
        if ext in IMAGES and size <= notes.MAX_IMAGE:
            return dict(doc, format='image', body=base64.b64encode(raw).decode(), mime='image/'+IMAGES[ext])
        if ext == '.pdf' and size <= TRANSFER_LIMIT:
            return dict(doc, format='pdf', body=base64.b64encode(raw).decode())
        if ext in notes.DOCUMENT_TYPES and ext != '.pdf':
            doc.update(office_preview.preview_document(p))
            return doc
        try:
            return dict(doc, body=text_body(raw), format='markdown' if ext in ('.md', '.markdown') else 'text')
        except ValueError:
            pass
    return doc


def write_file(root, op, data, rel):
    p = file_path(root, rel)
    expected = field(data, 'revision')
    if op == 'mkdir':
        p.mkdir()
        return {}
    if op == 'restoreDeleted':
        oid = field(data, 'oid')
        require(OID.fullmatch(oid), '历史版本无效')
        content = git(root, 'show', oid+':'+rel, raw=True, limit=TEXT_LIMIT)
        text_body(content)
        notes.atomic_write(p, content)
        return {}
    if op in ('create', 'upload') and not expected:
        notes.atomic_write(p, base64.b64decode(data['content'], validate=True) if op == 'upload' else b'')
        return {}
    require(p.is_file() and expected, '请先刷新并确认文件版本')
    raw = notes.checked_bytes(p, expected)
    mode = stat.S_IMODE(p.stat().st_mode)
    if op == 'delete':
        p.unlink()
        return {}
    if op == 'move':
        target = file_path(root, field(data, 'target'))
        notes.move_file(p, target, expected)
        p = target
    else:
        if op == 'save':
            text_body(raw)
            body = data.get('body')
            require(isinstance(body, str) and '\0' not in body, '文本内容无效')
            if b'\r\n' in raw:
                body = body.replace('\r\n', '\n').replace('\n', '\r\n')
            content = (b'\xef\xbb\xbf' if raw.startswith(b'\xef\xbb\xbf') else b'') + body.encode()
            require(len(content) <= TEXT_LIMIT, '文本超过 2 MB')
        else:
            content = base64.b64decode(data['content'], validate=True)
        notes.atomic_write(p, content, expected=expected)
    if os.name != 'nt':
        p.chmod(mode)
    return {}

def history(root, rel):
    if not head(root):
        return []
    args = ['log', '-60', '--date=short', '--format=%H%x00%ad%x00%an%x00%s', '--']
    if rel:
        args.append(rel)
    return [line.split('\0', 3) for line in git(root, *args).split('\n') if line.count('\0') == 3]


def diff(root, data, rel):
    start, end = field(data, 'start'), field(data, 'end')
    for oid in (start, end):
        require(not oid or OID.fullmatch(oid), '版本号无效')
    options = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--unified=4']
    paths = ['--', rel] if rel else ['--']
    if end and not start:
        return git(root, 'show', '--format=', *options, end, *paths, limit=TEXT_LIMIT)
    if start or head(root):
        result = git(root, 'diff', *options, start or 'HEAD', *([end] if end else []),
                     *paths, limit=TEXT_LIMIT)
        if result or not rel or end:
            return result
    if rel and file_path(root, rel).is_file() and not git(root, 'ls-files', '--', rel):
        value = view_file(root, rel)
        return ('\n'.join('+' + ln for ln in value['body'].splitlines())
                if value['format'] in ('markdown', 'text') else '新增二进制文件')
    if not head(root) and rel:
        return git(root, 'diff', '--cached', *options, *paths, limit=TEXT_LIMIT)
    return ''


def selection(root, data, current):
    selected = data.get('files')
    require(isinstance(selected, list) and (selected or current['merging']) and len(selected) <= 500, '请选择 1 至 500 个变更文件')
    digest = hashlib.sha256(current['stamp'].encode())
    for rel in selected:
        require(isinstance(rel, str) and rel in current['changes'], '变更列表已更新，请刷新')
        p = file_path(root, rel)
        digest.update(rel.encode() + b'\0')
        if p.exists():
            require(p.is_file(), '不支持提交子仓库')
            with p.open('rb') as f:
                digest.update(hashlib.file_digest(f, 'sha256').digest())
        else:
            digest.update(b'deleted')
    return selected, digest.hexdigest()


def change(root, entry, op, data, rel):
    current = inspect(root)
    require(current['stamp'] == data.get('stamp'), '仓库状态有变化，请刷新后再操作')
    branch, changes = current['branch'], current['changes']
    conflicts = [k for k, v in changes.items() if v in CONFLICTS]
    meta = root / '.git'
    require(not any((meta / s).exists() for s in ('rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD',
                                                'REVERT_HEAD', 'BISECT_LOG', 'sequencer')),
            '请先在原 Git 客户端完成当前操作')
    if op == 'resolve':
        require(rel in conflicts and current['merging'], '请选择合并中冲突的文件')
        p = file_path(root, rel)
        if p.exists():
            raw = notes.checked_bytes(p, field(data, 'revision'))
            require(not re.search(rb'^(<{7}|>{7}|\={7})( |$|\r)', raw, re.M), '文件中仍有冲突标记')
        else:
            require(data.get('deleted') is True, '请先确认删除冲突')
        git(root, 'add', '-A', '--', rel)
        return {}
    require(not conflicts, '请先解决冲突，再继续其他操作')
    if op in ('review', 'commit'):
        require(branch, '请先切换至本地分支')
        paths, token = selection(root, data, current)
        if current['merging']:
            require(set(paths) == set(changes) and all(v[1] == ' ' for v in changes.values()),
                    '合并提交须包含全部已解决变更，请先处理其他修改')
        else:
            require(all(changes[k] == '??' or ' ' in changes[k] for k in paths),
                    '包含已暂存后又修改的文件，请先在原 Git 客户端核对暂存内容')
        if op == 'review':
            return {'token': token}
        require(data.get('token') == token, '文件已变化，请重新检查本次提交')
        message = data.get('message')
        require(isinstance(message, str) and 0 < len(message.strip()) <= 4000 and '\0' not in message,
                '请填写提交说明，最多 4000 字')
        # Only the selected paths participate. Leave unrelated staged changes intact.
        additions = [p for p in paths if changes[p] == '??']
        if additions:
            git(root, 'add', '--intent-to-add', '--', *additions)
        args = [] if current['merging'] else ['--only', '--', *paths]
        try:
            git(root, 'commit', '-m', message.strip(), *args, config=identity(entry))
        except ValueError:
            if additions and head(root) == current['head']:
                # Remove only intent entries still carrying an unstaged addition.
                status = inspect(root)['changes']
                intent = [p for p in additions if status.get(p) == ' A']
                if intent:
                    git(root, 'rm', '--cached', '--', *intent)
            raise
        return {}
    require(not current['merging'], '请先完成合并提交')
    if op == 'undo':
        require(rel in changes and changes[rel] != '??' and current['head'], '仅支持恢复已提交过的文件')
        p = file_path(root, rel)
        if p.exists():
            notes.checked_bytes(p, field(data, 'revision'))
        else:
            require(data.get('deleted') is True and not data.get('revision'), '文件状态发生变化')
        require(git(root, 'ls-tree', '--name-only', 'HEAD', '--', rel), '新增文件请使用删除操作')
        git(root, 'restore', '--source=HEAD', '--staged', '--worktree', '--', rel)
        return {}
    if op in ('fetch', 'pull', 'push'):
        conf = check_network(root, entry, field(data, 'remote', 2048), op == 'push')
        if op == 'fetch':
            git(root, 'fetch', '--no-recurse-submodules', 'origin', network=True, config=conf)
            return {}
        require(branch, '当前没有本地分支')
        if op == 'push':
            require(current['head'], '请先创建一次提交')
            git(root, 'push', '--set-upstream', 'origin', 'refs/heads/'+branch+':refs/heads/'+branch,
                network=True, config=conf)
            return {}
        require(not changes, '请先处理本地修改，再拉取更新')
        git(root, 'fetch', '--no-recurse-submodules', 'origin', 'refs/heads/'+branch, network=True, config=conf)
        git(root, 'merge', '--ff-only', 'FETCH_HEAD')
        return {}
    require(not changes, '请先处理工作区修改，再操作分支')
    name = field(data, 'branch', 240)
    require(name and not name.startswith('-') and '@{' not in name and name != 'HEAD', '请填写有效分支名称')
    git(root, 'check-ref-format', 'refs/heads/'+name)
    if op == 'newBranch':
        git(root, 'switch', '-c', name)
    elif op == 'track':
        require(name.startswith('origin/'), '仅支持跟踪 origin 远程分支')
        git(root, 'switch', '--track', name)
    elif op == 'switch':
        git(root, 'switch', '--no-guess', name)
    elif op == 'dropBranch':
        require(name != branch, '不能删除当前分支')
        git(root, 'merge-base', '--is-ancestor', 'refs/heads/'+name, 'HEAD')
        git(root, 'branch', '-d', '--', name)
    elif op == 'merge':
        require(branch, '请先切换至本地分支')
        ref = ('refs/remotes/' if data.get('remoteBranch') else 'refs/heads/') + name
        try:
            git(root, 'merge', '--no-edit', ref, config=identity(entry))
        except ValueError:
            if (meta / 'MERGE_HEAD').exists():
                raise ValueError('合并尚未完成，请在变更列表检查冲突并提交结果') from None
            raise
    else:
        raise ValueError('不支持此操作')
    return {}


def dispatch(data):
    require(isinstance(data, dict), '请求格式无效')
    require(LOCK.acquire(blocking=False), 'Git 正在处理上一项操作，请稍后重试')
    try:
        return handle(data)
    except (UnicodeError, KeyError, TypeError, binascii.Error):
        raise ValueError('文件名或内容编码不受支持，或请求参数有误') from None
    except FileExistsError:
        raise ValueError('目标已存在，请使用其他名称') from None
    except OSError:
        raise ValueError('本机文件无法访问，请检查路径、占用和读写权限') from None
    finally:
        LOCK.release()


def handle(data):
    op = field(data, 'op', 32)
    entries = notes.note_preference(KEY, [])
    if op == 'list':
        return {'entries': entries, 'installed': bool(shutil.which('git'))}
    if op == 'login':
        url = remote_url(field(data, 'url', 2048).strip())
        git(core.DATA, 'ls-remote', '--', url, 'HEAD', network=True, config=login_config(preferences(data)['account']))
        return {}
    if op in ('link', 'clone'):
        return add(data, entries)
    entry = next((e for e in entries if e['id'] == data.get('id')), None)
    require(entry, '仓库尚未关联或已移除')
    if op == 'remove':
        notes.save_note_preference(KEY, [e for e in entries if e != entry])
        return {}
    if op == 'settings':
        prefs = preferences(data)
        entry.update(prefs)
        entry['name'] = entry['name'] or Path(entry['path']).name
        notes.save_note_preference(KEY, entries)
        return {}
    root = local_path(entry['path'])
    check_root(root)
    rel = field(data, 'rel', 4096)
    if rel:
        file_path(root, rel)
    if op == 'status':
        return snapshot(root, entry)
    if op == 'mark':
        color = field(data, 'color', 10)
        require(color in ('', 'star', 'red', 'green', 'blue', 'orange') and rel, '收藏参数无效')
        marks = entry['marks']
        if color:
            marks[rel] = color
        else:
            marks.pop(rel, None)
        notes.save_note_preference(KEY, entries)
        return marks
    if op == 'branches':
        return {'local': git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').splitlines(),
                'remote': [s for s in git(root, 'for-each-ref', '--format=%(refname:short)',
                                          'refs/remotes/origin/').splitlines() if s != 'origin/HEAD']}
    if op == 'search':
        q = field(data, 'query', 160).strip()
        require(q, '请输入搜索关键词')
        hits = git(root, 'grep', '--no-textconv', '--untracked', '-I', '-i', '-l', '-z', '-F',
                   '-e', q, '--', allow=(0, 1), raw=True).decode().split('\0')
        return [v for v in hits if v][:200]
    if op == 'view':
        return view_file(root, rel)
    if op in ('create', 'save', 'delete', 'move', 'mkdir', 'upload', 'restoreDeleted'):
        if op == 'upload':
            require(isinstance(data.get('content'), str) and len(data['content']) <= TRANSFER_LIMIT*4//3+4,
                    '单次上传上限 16 MB')
        write_file(root, op, data, rel)
        if op in ('move', 'delete') and rel in entry['marks']:
            value = entry['marks'].pop(rel)
            if op == 'move':
                entry['marks'][data['target']] = value
            notes.save_note_preference(KEY, entries)
        return {}
    if op == 'download':
        p = file_path(root, rel)
        return {'content': base64.b64encode(notes.read_bytes(p, TRANSFER_LIMIT)).decode()}
    if op == 'history':
        return history(root, rel)
    if op == 'diff':
        version = ''
        if rel and not data.get('end'):
            path = file_path(root, rel)
            if path.is_file() and path.stat().st_size <= notes.MAX_NOTE:
                version = notes.revision(notes.read_bytes(path))
        return {'body': diff(root, data, rel), 'revision': version}
    if op == 'historical':
        oid = field(data, 'oid')
        require(OID.fullmatch(oid) and rel, '请指定历史版本和文件')
        return {'body': text_body(git(root, 'show', oid+':'+rel, raw=True, limit=TEXT_LIMIT))}
    return change(root, entry, op, data, rel)
