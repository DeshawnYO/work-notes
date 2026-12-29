"""Offline Git tests. All repositories and configuration are disposable fixtures."""
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, os.environ.get('WORKBENCH_QA_BACKEND', str(ROOT)))
RUN = ROOT / '.local' / 'dev-runs' / ('git-' + uuid.uuid4().hex[:10])
FILES = RUN / 'projects'
FILES.mkdir(parents=True)
os.environ.update(PERSONAL_WORKBENCH_DATA_DIR=str(RUN / 'data'),
                  PERSONAL_WORKBENCH_PORT='19827', PERSONAL_WORKBENCH_DISABLE_SCHEDULER='1',
                  PERSONAL_WORKBENCH_EXPLORER_ROOT=str(FILES),
                  GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
                  HOME=str(RUN), USERPROFILE=str(RUN))
import core
import git_workspace as gw


def run(p, *args):
    result = subprocess.run(['git', *args], cwd=p, capture_output=True)
    if result.returncode:
        raise AssertionError(result.stderr.decode(errors='replace'))
    return result.stdout.decode().strip()


class Workspace(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        core.init_db()

    def setUp(self):
        self.root = FILES / uuid.uuid4().hex[:8]
        self.root.mkdir()
        run(self.root, 'init', '-b', 'main')
        run(self.root, 'config', 'user.name', 'Fixture')
        run(self.root, 'config', 'user.email', 'test@example.invalid')
        run(self.root, 'config', 'core.autocrlf', 'false')
        (self.root / '说明.md').write_text('# 项目\nHello', encoding='utf8')
        run(self.root, 'add', '.')
        run(self.root, 'commit', '-m', 'initial')
        self.id = gw.dispatch(dict(op='link', path=str(self.root)))['entry']['id']

    def call(self, op, **data):
        return gw.dispatch(dict(id=self.id, op=op, **data))

    def commit(self, *paths):
        d = dict(files=list(paths), stamp=self.call('status')['stamp'])
        self.call('commit', **d, **self.call('review', **d), message='更新')

    def test_files(self):
        rel = '说明.md'
        self.assertEqual(self.call('status')['count'], 1)
        self.assertIn(rel, self.call('search', query='hello'))
        self.assertEqual(self.call('view', rel=rel)['format'], 'markdown')
        v = self.call('view', rel=rel)['revision']
        self.call('save', rel=rel, revision=v, body='New')
        with self.assertRaises(ValueError):
            self.call('save', rel=rel, revision=v, body='stale')
        self.assertIn('+New', self.call('diff', rel=rel)['body'])
        self.call('create', rel='a.py')
        self.call('save', rel='a.py', revision=self.call('view', rel='a.py')['revision'], body='print(123)')
        run(self.root, 'add', rel)
        self.commit('a.py')
        self.assertEqual(run(self.root, 'diff', '--cached', '--name-only', '-z'), rel+'\0')
        self.commit(rel)
        hist = self.call('history', rel=rel)
        self.assertIn('Hello', self.call('historical', rel=rel, oid=hist[-1][0])['body'])
        self.assertIn('+New', self.call('diff', rel=rel, start=hist[-1][0], end=hist[0][0])['body'])
        self.call('mark', rel=rel, color='blue')
        self.call('move', rel=rel, target='new.md', revision=self.call('view', rel=rel)['revision'])
        self.assertEqual(self.call('status')['entry']['marks'], {'new.md': 'blue'})
        self.call('delete', rel='new.md', revision=self.call('view', rel='new.md')['revision'])
        self.call('undo', rel=rel, deleted=True, stamp=self.call('status')['stamp'])
        self.assertEqual(self.call('view', rel=rel)['body'], 'New')
        self.call('upload', rel='x.png', content='AAEC')
        self.assertEqual(self.call('download', rel='x.png')['content'], 'AAEC')
        old_id = self.call('status')['head']
        self.call('delete', rel=rel, revision=self.call('view', rel=rel)['revision'])
        self.call('restoreDeleted', rel=rel, oid=old_id)
        with self.assertRaises(ValueError):
            self.call('restoreDeleted', rel=rel, oid=old_id)
        self.call('remove')
        self.assertTrue((self.root / rel).exists())
        with self.assertRaises(ValueError):
            self.call('status')

    def test_branch(self):
        for op, branch in [('newBranch', 'feature/中文'), ('switch','main'),
                           ('merge', 'feature/中文'), ('dropBranch','feature/中文')]:
            self.call(op, branch=branch, stamp=self.call('status')['stamp'])
            if op == 'newBranch':
                self.call('create', rel='example')
                self.commit('example')
        self.assertEqual(self.call('branches')['local'], ['main'])
        self.assertTrue((self.root / 'example').is_file())

    def test_guards(self):
        for rel in ('../x', '.git/config', '.GIT/HEAD', 'test/.git/objects', 'git~1/config', '/file', 'D:/a'):
            with self.assertRaises(ValueError):
                self.call('view', rel=rel)
        for bad in ('file:///D:/test', 'https://joe:pw@host/a', '-a', 'ext::x', 'http://host/a', 'ssh://-a/opt'):
            with self.assertRaises(ValueError):
                gw.remote_url(bad)
        for good in ('https://example.org/a/b/c.git', 'ssh://git@example.org:2222/group/repo.git', 'git@example.org:org/a.git'):
            self.assertEqual(gw.remote_url(good), good)
        self.call('create', rel='new.txt')
        d = dict(files=['new.txt'], stamp=self.call('status')['stamp'])
        token = self.call('review', **d)
        (self.root / 'new.txt').write_bytes(b'new external data')
        with self.assertRaises(ValueError):
            self.call('commit', **d, **token, message='no')
        with self.assertRaises(ValueError):
            self.call('newBranch', branch='bad', stamp=d['stamp'])
        self.assertEqual(run(self.root, 'branch', '--show-current'), 'main')

    def test_conflict_and_merge_commit(self):
        rel = '说明.md'
        path = self.root / rel
        self.call('newBranch', branch='docs', stamp=self.call('status')['stamp'])
        path.write_bytes(b'other')
        self.commit(rel)
        self.call('switch', branch='main', stamp=self.call('status')['stamp'])
        path.write_bytes(b'current')
        self.commit(rel)
        with self.assertRaisesRegex(ValueError, '合并尚未完成'):
            self.call('merge', branch='docs', stamp=self.call('status')['stamp'])
        status = self.call('status')
        self.assertTrue(status['merging'])
        with self.assertRaisesRegex(ValueError, '冲突标记'):
            self.call('resolve', rel=rel, stamp=status['stamp'], revision=self.call('view', rel=rel)['revision'])
        self.call('save', rel=rel, revision=self.call('view', rel=rel)['revision'], body='current')
        self.call('resolve', rel=rel, stamp=status['stamp'], revision=self.call('view', rel=rel)['revision'])
        self.assertEqual(self.call('status')['changes'], {})
        self.commit()
        self.assertFalse(self.call('status')['merging'])
        self.assertEqual(len(run(self.root, 'rev-list', '--parents', '-1', 'HEAD').split()), 3)

    def test_network_with_bare_fixture(self):
        remote = FILES / ('remote-' + uuid.uuid4().hex[:6])
        run(FILES, 'clone', '--bare', str(self.root), str(remote))
        url = 'https://offline.invalid/team/test.git'
        real_run = subprocess.run

        def fixture(cmd, **kw):
            if kw.get('env', {}).get('GIT_ALLOW_PROTOCOL') == 'https:ssh':
                kw['env']['GIT_ALLOW_PROTOCOL'] = 'file'
                cmd = [cmd[0], '-c', 'url.' + remote.as_posix() + '.insteadOf=' + url] + cmd[1:]
            return real_run(cmd, **kw)

        with patch.object(subprocess, 'run', fixture):
            self.call('login', url=url)
            cloned = self.call('clone', path=str(FILES / 'clone'), url=url, author='Offline', email='a@example.org')
            self.id = cloned['entry']['id']
            self.call('create', rel='unit.txt')
            self.commit('unit.txt')
            self.call('push', stamp=self.call('status')['stamp'], remote=url)
            self.assertIn('unit.txt', run(remote, 'ls-tree', '--name-only', 'HEAD'))
            run(self.root, 'pull', '--ff-only', str(remote), 'main')
            run(self.root, 'commit', '--allow-empty', '-m', 'another')
            run(self.root, 'push', str(remote), 'main')
            self.call('fetch', stamp=self.call('status')['stamp'], remote=url)
            self.assertEqual(self.call('status')['behind'], 1)
            self.call('pull', stamp=self.call('status')['stamp'], remote=url)
            self.assertEqual(self.call('status')['head'], run(remote, 'rev-parse', 'HEAD'))


if __name__ == '__main__':
    unittest.main(verbosity=2)
