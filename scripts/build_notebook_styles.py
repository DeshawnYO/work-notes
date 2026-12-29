"""Build the served CSS from maintained source styles."""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
base = root / 'static/base.css'
theme = root / 'static/notebook.css'
(root / 'static/style.css').write_text(
    '\n'.join((root / 'static' / name).read_text(encoding='utf-8') for name in (
        'base.css', 'notebook.css', 'dossier.css', 'experience.css', 'modern.css',
        'pearl-tokens.css', 'pearl.css', 'notes.css', 'liquid-glass.css', 'ink-paper.css', 'dog-assistant.css', 'puppy.css', 'workbench.css',
        'motion.css', 'layout.css', 'writing.css', 'git-workspace.css',
    )),
    encoding='utf-8',
)
print('Workbench V2 stylesheet rebuilt.')
