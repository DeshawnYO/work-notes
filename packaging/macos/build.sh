#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")/../.."

if [[ "$(uname -s)" != Darwin ]]; then
    echo '请在 Mac 上运行此脚本。' >&2
    exit 1
fi

python_bin="${WORK_NOTES_MACOS_PYTHON:-python3.13}"
"$python_bin" -c 'import sys; assert sys.version_info[:2] == (3, 13) and not sys.abiflags, "需要标准版 Python 3.13"'
env_dir=".local/macos-build-venv-$(uname -m)"
"$python_bin" -m venv "$env_dir"
"$env_dir/bin/python" -m pip install --require-virtualenv -r packaging/macos/requirements.txt
"$env_dir/bin/python" -B packaging/macos/build.py
