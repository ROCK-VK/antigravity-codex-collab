"""Direct workspace Git status and diff inspection (no worktree cloning)."""

import os
import shutil
import subprocess
from pathlib import Path

from .codex_adapter import sanitize_output


_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0) if os.name == 'nt' else 0


def git_bytes(workspace, *args, timeout=20):
    git = shutil.which('git')
    if git is None:
        raise FileNotFoundError('找不到 Git。')
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith('GIT_')}
    env['GIT_OPTIONAL_LOCKS'] = '0'
    kwargs = {'creationflags': _NO_WINDOW} if _NO_WINDOW else {}
    return subprocess.run(
        [git, '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=' + os.devnull,
         '-c', 'core.quotepath=false', *args],
        cwd=workspace, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        timeout=timeout, check=True, **kwargs,
    ).stdout


def git_output(workspace, *args, **kwargs):
    return git_bytes(workspace, *args, **kwargs).decode('utf-8', errors='replace')


def workspace_diff(workspace: Path) -> dict:
    """Capture current workspace git status and diff against HEAD for review."""
    try:
        baseline = git_output(workspace, 'rev-parse', '--verify', 'HEAD').strip()
        status = git_output(workspace, 'status', '--porcelain=v1', '--untracked-files=all', '--', '.')
        diff = git_output(workspace, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', baseline, '--', '.')
    except FileNotFoundError:
        return {'error': '未检测到 Git，跳过差异采集。'}
    except subprocess.CalledProcessError:
        return {'error': '当前目录不是有效 Git 仓库或尚无提交基线。'}
    except (OSError, subprocess.TimeoutExpired):
        return {'error': 'Git 工作区读取失败或超时。'}
    return {
        'baseline': baseline,
        'scope': 'direct_workspace',
        'status': sanitize_output(status),
        'diff': sanitize_output(diff),
    }
