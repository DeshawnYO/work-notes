"""Verify local file tree preferences with synthetic folders and files."""
import os
import sys
import unittest
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


class NotesWorkspaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        run = ROOT / '.local' / 'dev-runs' / f'notes-workspace-{uuid4().hex[:12]}'
        data = run / 'data'
        cls.files = run / 'projects'
        data.mkdir(parents=True)
        cls.files.mkdir()
        os.environ.update(PERSONAL_WORKBENCH_DATA_DIR=str(data),
                          PERSONAL_WORKBENCH_EXPLORER_ROOT=str(cls.files),
                          PERSONAL_WORKBENCH_DISABLE_SCHEDULER='1')
        global core, notes
        import core
        import notes
        core.init_db()

    def test_file_and_folder_favorites_survive_workspace_position_updates(self):
        root = 'disk:fixture'
        for depth in range(1, 5):
            rel = '/'.join([f'folder-{depth}'] * depth)
            directory = self.files / rel
            directory.mkdir(parents=True)
            (directory / 'note.md').write_text('# Example', encoding='utf-8')
            folder = {'root': root, 'rel': rel}
            file = {'root': root, 'rel': rel + '/note.md'}
            for item in [folder, file, folder]:
                entries = notes.dispatch('favorites', {**item, 'favorite': True})
            self.assertEqual([item['rel'] for item in entries], [folder['rel'], file['rel']])
            expected = {'open': file, 'selected': folder, 'expanded': [folder], 'favorite_expanded': [folder],
                        'mode': 'preview', 'mobile_view': 'detail', 'show_hidden': False, 'tree_scroll': 120}
            notes.dispatch('workspace', {'view': expected})
            core.init_db()
            restored = notes.dispatch('workspace', {})
            self.assertEqual(restored['view'], expected)
            self.assertEqual(restored['selected']['rel'], folder['rel'])
            self.assertEqual(len(restored['favorites']), 2)
            notes.dispatch('favorites', {**folder, 'favorite': False})
            self.assertEqual(notes.dispatch('workspace', {})['view'], expected)
            notes.dispatch('favorites', {**file, 'favorite': False})

    def test_favorites_follow_in_app_rename_move_and_delete(self):
        root = 'disk:fixture'
        folder = {'root': root, 'rel': 'rename-source'}
        source = self.files / folder['rel']
        source.mkdir()
        (source / 'original.md').write_text('# Example', encoding='utf-8')
        original = {'root': root, 'rel': folder['rel'] + '/original.md'}
        for item in (folder, original):
            notes.dispatch('favorites', {**item, 'favorite': True})
            notes.dispatch('colors', {**item, 'colors':[0,4]})
        renamed = notes.dispatch('rename-folder', {**folder, 'name': 'renamed'})
        self.assertEqual([i['rel'] for i in notes.dispatch('colors', {'filter':4})], ['renamed','renamed/original.md'])
        entries = notes.dispatch('favorites', {})
        self.assertEqual([item['rel'] for item in entries], ['renamed', 'renamed/original.md'])
        item = notes.dispatch('read', {'root': root, 'rel': 'renamed/original.md'})
        moved = notes.dispatch('move', {'root': root, 'rel': item['rel'], 'to_root': root, 'to_rel': '',
                                        'revision': item['revision']})
        self.assertEqual([item['rel'] for item in notes.dispatch('favorites', {})], ['renamed', 'original.md'])
        notes.dispatch('delete', {'root': root, 'rel': moved['rel'], 'revision': moved['revision']})
        self.assertEqual([item['rel'] for item in notes.dispatch('favorites', {})], ['renamed'])
        self.assertEqual([i['rel'] for i in notes.dispatch('colors', {'filter':0})], ['renamed'])
        notes.dispatch('colors', {**renamed,'colors':[]})
        notes.dispatch('favorites', {**renamed, 'favorite': False})

    def test_multicolor_rename(self):
        ref = {'root':'disk:fixture','rel':'test-tag.md'}
        (self.files/ref['rel']).write_text('demo',encoding='utf8')
        notes.dispatch('colors',{**ref,'colors':[0,4]})
        current = notes.dispatch('file-version',ref)
        new = notes.dispatch('rename-file',{**ref,'snapshot':current['snapshot'],'name':'new-tag.md'})
        core.init_db()
        for color in (0,4):
            self.assertEqual([x['name'] for x in notes.dispatch('colors',{'filter':color})],['new-tag.md'])
        notes.dispatch('colors',{**new,'colors':[]})
        self.assertEqual(notes.dispatch('colors',{'filter':0}),[])

    def test_missing_bookmark_can_be_removed_and_traversal_is_rejected(self):
        root = 'disk:fixture'
        file = self.files / 'removed-outside.txt'
        file.write_text('Example', encoding='utf-8')
        ref = {'root': root, 'rel': file.name}
        notes.dispatch('favorites', {**ref, 'favorite': True})
        file.rename(file.with_name('external-rename.txt'))
        missing = notes.dispatch('favorites', {})
        self.assertTrue(next(entry for entry in missing if entry['rel'] == ref['rel'])['unavailable'])
        self.assertFalse(any(item['rel'] == ref['rel'] for item in notes.dispatch('favorites', {**ref, 'favorite': False})))
        with self.assertRaises(ValueError):
            notes.dispatch('favorites', {'root': root, 'rel': '../outside.md', 'favorite': True})

    def test_checkpoints_and_conflicts_never_replace_another_version(self):
        notes.inbox().mkdir(parents=True, exist_ok=True)
        for initial, edited in [('', '新增'), ('一\n二', ''), ('# A', '中文🙂\n下一行')]:
            path = self.files / (uuid4().hex + '.md')
            path.write_bytes(initial.encode('utf-8-sig'))
            ref = {'root': 'disk:fixture', 'rel': path.name}
            opened = notes.dispatch('view', ref)
            editor = uuid4().hex
            change = {**ref, 'body': edited, 'editor': editor, 'revision': opened['revision']}
            notes.dispatch('checkpoint', change)
            self.assertEqual(path.read_bytes(), initial.encode('utf-8-sig'))
            notes.dispatch('save', change)
            self.assertEqual(path.read_bytes(), edited.encode('utf-8-sig'))
            records = notes.dispatch('recovery', {})
            self.assertFalse(any(r['key'].endswith(editor) for r in records))
            key = next(r['key'] for r in records if r['rel'] == path.name)
            recovered = notes.dispatch('recover-copy', {'key': key, 'body': initial})
            self.assertEqual(recovered['body'], initial)
            path.write_text('外部版本', encoding='utf-8')
            notes.dispatch('checkpoint', change)
            with self.assertRaises(ValueError):
                notes.dispatch('save', change)
            key = 'notes.draft.' + editor
            self.assertEqual(notes.dispatch('recovery', {'key': key})['body'], edited)
            self.assertEqual(path.read_text(encoding='utf-8'), '外部版本')
            with self.assertRaises(ValueError):
                notes.dispatch('recover-copy', {'key': key, 'body': '已过时'})

    def test_search_finds_local_folders_and_filenames_beneath_collapsed_branches(self):
        folder = self.files / '客户验收资料'
        folder.mkdir()
        (folder / '评审记录.MD').write_text('unique-body-phrase', encoding='utf-8')
        (folder / '评审记录.xlsx').write_bytes(b'')
        def names(query):
            batches = list(notes.search_files(notes.search_words({'query': query})))
            self.assertTrue(batches[-1]['done'])
            return {item['name'] for batch in batches for item in batch['items']}
        self.assertEqual(names('客户验'), {folder.name})
        self.assertEqual(names('评记 .md'), {'评审记录.MD'})
        self.assertEqual(names('unique-body-phrase'), set())


if __name__ == '__main__':
    unittest.main()
