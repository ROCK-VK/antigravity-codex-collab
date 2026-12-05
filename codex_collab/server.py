"""MCP Server and MCP App runtime for the codex-collab Antigravity plugin."""

from __future__ import annotations

import argparse
import asyncio
import inspect
import json
import os
from pathlib import Path
import subprocess
import time
from typing import Any
from uuid import uuid4

from mcp.server.mcpserver import MCPServer
from mcp.types import CallToolResult, TextContent, ToolAnnotations

from . import __version__
from .antigravity_adapter import AntigravityAdapter
from .codex_adapter import CodexAdapter, sanitize_output
from .config import (
    FALLBACK_CATALOG,
    TASK_TYPES,
    CollabConfig,
    atomic_write,
    default_data_dir,
    format_validation_error,
    load_config,
    save_config,
)
from .platforms import diagnose, find_agy, find_codex
from .store import TERMINAL_STATES, CollabStore
from .workspace import workspace_diff


PANEL_URI = 'ui://codex-collab/panel.html'
_MAX_UI_DIFF = 8000
_MAX_UI_RESULT = 8000


def _read_panel_html() -> str:
    override = os.environ.get('CODEX_COLLAB_HTML')
    if override and Path(override).is_file():
        return Path(override).read_text(encoding='utf-8')
    bundled = Path(__file__).resolve().parent / 'ui_dist' / 'panel.html'
    if bundled.is_file():
        return bundled.read_text(encoding='utf-8')
    return (
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
        '<body style="font-family:sans-serif;background:#fff;color:#0f172a;padding:20px">'
        '<h3>Codex 协作面板尚未构建</h3>'
        '<p>请在项目根目录运行 <code>node ui/build.mjs</code> 生成前端资源。</p>'
        '</body></html>'
    )


def _tool_reply(summary_text: str, payload: dict[str, Any], is_error: bool = False) -> CallToolResult:
    return CallToolResult(
        content=[TextContent(type='text', text=summary_text)],
        structuredContent=payload,
        isError=is_error,
    )


def _default_codex_factory(workspace: Path, access: str) -> CodexAdapter:
    exe = find_codex()
    if not exe:
        raise ValueError('未检测到本机 Codex CLI，请先安装或登录官方 Codex。')
    return CodexAdapter(workspace, Path(exe), access)


def _default_agy_factory(workspace: Path, access: str, model: str | None = None) -> AntigravityAdapter:
    exe = find_agy()
    if not exe:
        raise ValueError('未检测到本机 Antigravity CLI（agy.exe）。')
    return AntigravityAdapter(workspace, Path(exe), access, model=model)


class CollabRuntime:
    def __init__(self, data_dir: Path, codex_factory=None, agy_factory=None) -> None:
        self.data_dir = Path(data_dir).resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.store = CollabStore(self.data_dir)
        self.store.recover_abandoned()
        self.codex_factory = codex_factory or _default_codex_factory
        self.agy_factory = agy_factory or _default_agy_factory
        self.running: dict[str, tuple[asyncio.Task, asyncio.Event, dict[str, Any]]] = {}
        self._probe_lock = asyncio.Lock()

    def close(self) -> None:
        self.store.close()

    def get_config(self) -> CollabConfig:
        return load_config(self.data_dir)

    def update_config(self, updates: dict[str, Any]) -> CollabConfig:
        current = self.get_config().model_dump()
        for key, value in updates.items():
            if value is not None and key in current:
                current[key] = value
        try:
            cfg = CollabConfig.model_validate(current)
        except ValueError as exc:
            raise ValueError(format_validation_error(exc)) from exc
        return save_config(self.data_dir, cfg)

    async def probe_official(self) -> dict[str, Any]:
        async with self._probe_lock:
            cfg = self.get_config()
            probe_dir = self.data_dir

            async def probe_codex():
                try:
                    adapter = self.codex_factory(probe_dir, 'read-only')
                    return await asyncio.wait_for(adapter.probe(), 35)
                except TimeoutError:
                    return {
                        'connected': False,
                        'error': 'Codex 探测超时，请检查本机 Codex 客户端状态后重试。',
                        'models': [], 'efforts': [], 'remaining': None, 'windows': [],
                    }
                except Exception as exc:
                    return {
                        'connected': False,
                        'error': str(exc) if isinstance(exc, ValueError) else '无法连接 Codex。',
                        'models': [], 'efforts': [], 'remaining': None, 'windows': [],
                    }

            async def probe_google():
                try:
                    adapter = self.agy_factory(probe_dir, 'read-only', cfg.simple_model)
                    return await asyncio.wait_for(adapter.probe(cfg.simple_model), 35)
                except TimeoutError:
                    return {
                        'connected': False,
                        'error': 'Antigravity CLI 探测超时，请稍后重试。',
                        'models': [], 'efforts': [], 'remaining': None, 'windows': [],
                    }
                except Exception as exc:
                    return {
                        'connected': False,
                        'error': str(exc) if isinstance(exc, ValueError) else '无法连接本机 Antigravity CLI。',
                        'models': [], 'efforts': [], 'remaining': None, 'windows': [],
                    }

            codex_info, google_info, _ = await asyncio.gather(
                probe_codex(), probe_google(), asyncio.to_thread(diagnose, True)
            )
            payload = {
                'checked_at': time.time(),
                'codex': codex_info,
                'google': google_info,
            }
            self.store.set_meta('official', payload)
            return payload

    def _effective_official(self) -> dict[str, Any]:
        cached = self.store.get_meta('official') or {}
        codex_cached = dict(cached.get('codex') or {})
        google_cached = dict(cached.get('google') or {})
        if not codex_cached.get('models'):
            codex_cached.setdefault('connected', None)
            codex_cached['models'] = list(FALLBACK_CATALOG['codex']['models'])
            codex_cached['efforts'] = list(FALLBACK_CATALOG['codex']['efforts'])
        if not google_cached.get('models'):
            google_cached.setdefault('connected', None)
            google_cached['models'] = list(FALLBACK_CATALOG['antigravity']['models'])
            google_cached['efforts'] = list(FALLBACK_CATALOG['antigravity']['efforts'])
        return {
            'checked_at': cached.get('checked_at'),
            'codex': codex_cached,
            'google': google_cached,
        }

    def _summarize_task_for_ui(self, task: dict[str, Any]) -> dict[str, Any]:
        """Lightweight task summary for list views; avoids exceeding MCP App 1 MiB trajectory cap."""
        return {
            'id': task['id'],
            'prompt': str(task.get('prompt') or '')[:320],
            'workspace': task.get('workspace', ''),
            'task_type': task.get('task_type', ''),
            'executor': task.get('executor', ''),
            'model': task.get('model'),
            'effort': task.get('effort'),
            'access': task.get('access'),
            'state': task.get('state', ''),
            'phase': task.get('phase'),
            'created': task.get('created'),
            'started': task.get('started'),
            'updated': task.get('updated'),
            'elapsed': task.get('elapsed'),
            'has_diff': bool(task.get('diff') or task.get('files')),
            'ephemeral': task.get('ephemeral'),
            'has_transcript': bool(task.get('has_transcript')),
            'error': str(task.get('error') or '')[:240] if task.get('error') else None,
        }

    def task_detail_for_ui(self, task_id: str) -> dict[str, Any]:
        task = self.store.get_task(task_id)
        hidden = {'workspace_identity', 'cwd_identity', 'resume_ref'}
        trimmed = {k: v for k, v in task.items() if k not in hidden}
        if isinstance(trimmed.get('diff'), str) and len(trimmed['diff']) > _MAX_UI_DIFF:
            trimmed['diff'] = trimmed['diff'][:_MAX_UI_DIFF] + '\n[Diff 过长，UI 中已截断]'
        if isinstance(trimmed.get('result'), str) and len(trimmed['result']) > _MAX_UI_RESULT:
            trimmed['result'] = trimmed['result'][:_MAX_UI_RESULT] + '\n[结果过长，UI 中已截断]'
        trimmed['events'] = self.store.list_events(task['id'], limit=50)
        return trimmed

    def dashboard_state(self, selected_task_id: str | None = None) -> dict[str, Any]:
        cfg = self.get_config()
        official = self._effective_official()
        raw_tasks = self.store.list_tasks(50)
        summaries = [self._summarize_task_for_ui(t) for t in raw_tasks]
        selected_detail = None
        if raw_tasks:
            target_id = selected_task_id if any(t['id'] == selected_task_id for t in raw_tasks) else raw_tasks[0]['id']
            selected_detail = self.task_detail_for_ui(target_id)
        return {
            'version': __version__,
            'config': cfg.model_dump(),
            'official': official,
            'task_types': TASK_TYPES,
            'diagnostics': diagnose(force=False),
            'tasks': summaries,
            'selected_task': selected_detail,
        }

    def public_task(self, task: dict[str, Any]) -> dict[str, Any]:
        events = self.store.list_events(task['id'], limit=60)
        hidden = {'workspace_identity', 'cwd_identity', 'resume_ref'}
        out = {k: v for k, v in task.items() if k not in hidden}
        out['events'] = events
        return out

    async def submit_task(
        self,
        prompt: str,
        workspace: str,
        task_type: str = 'complex',
        executor: str | None = None,
        model: str | None = None,
        effort: str | None = None,
        access: str | None = None,
        host_model: str | None = None,
        source: str = 'mcp',
        resume_from: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 12_000:
            raise ValueError('任务说明必须为 1 至 12000 个字符。')
        ws_raw = (workspace or '').strip()
        if not ws_raw:
            raise ValueError('请提供项目的本地绝对路径（workspace）。')
        ws_path = Path(ws_raw)
        if not ws_path.is_absolute() or not ws_path.is_dir():
            raise ValueError(f'项目目录无效或不存在：{ws_raw}')
        ws_resolved = ws_path.resolve(strict=True)

        cfg = self.get_config()
        if not cfg.enabled and source == 'mcp' and not executor and resume_from is None:
            return {
                'state': 'disabled',
                'enabled': False,
                'message': '自动协作已在「Codex 协作」面板中关闭，请直接由当前 Antigravity 模型自行处理。',
            }

        adaptive_profile = cfg.adaptive_profile(host_model)
        if resume_from is not None:
            chosen_executor = resume_from['executor']
            chosen_model = model or resume_from.get('model')
            chosen_effort = effort or resume_from.get('effort')
        else:
            chosen_executor, chosen_model, chosen_effort = cfg.resolve_route(
                task_type, executor=executor, model=model, effort=effort, host_model=host_model
            )

        if chosen_executor == 'native':
            return {
                'state': 'delegated_to_native',
                'mode': 'auto',
                'adaptive_profile': adaptive_profile,
                'task_type': task_type,
                'message': '当前为自适应模式（Orchestrator），简单任务请直接由 Antigravity 原生处理，无需经本地桥接起子进程。',
            }

        if access:
            eff_access = access
        else:
            eff_access = cfg.codex_access if chosen_executor == 'codex' else cfg.simple_access
        if chosen_executor == 'antigravity' and eff_access == 'workspace':
            raise ValueError('Antigravity ACP 不支持工作区限定写入，请选择只读或完全访问。')

        now = time.time()
        task_id = str(uuid4())
        session_key = resume_from.get('session_key', resume_from['id']) if resume_from else task_id
        ws_norm = os.path.normcase(str(ws_resolved))
        for _, _, active in self.running.values():
            if active.get('session_key') == session_key:
                raise ValueError('该会话已有任务正在运行，请等待完成或先取消后再继续。')
            if os.path.normcase(active.get('workspace', '')) == ws_norm:
                if eff_access != 'read-only' or active.get('access') != 'read-only':
                    raise ValueError('当前项目工作区已有正在执行的任务，为避免并发修改冲突，请等待其完成或取消后再派发。')

        is_ephemeral = chosen_executor == 'codex' and not cfg.sync_codex_history
        if resume_from is not None and 'ephemeral' in resume_from:
            is_ephemeral = bool(resume_from['ephemeral'])
        task: dict[str, Any] = {
            'id': task_id,
            'owner_pid': os.getpid(),
            'prompt': sanitize_output(prompt.strip()),
            'workspace': str(ws_resolved),
            'cwd': str(ws_resolved),
            'task_type': task_type,
            'executor': chosen_executor,
            'model': chosen_model,
            'effort': chosen_effort,
            'access': eff_access,
            'ephemeral': is_ephemeral,
            'host_model': host_model,
            'adaptive_profile': adaptive_profile,
            'source': source,
            'state': 'running',
            'phase': 'preparing',
            'created': now,
            'started': now,
            'updated': now,
            'elapsed': None,
            'timeout': cfg.timeout,
            'parent': resume_from['id'] if resume_from else None,
            'session_key': session_key,
        }

        if resume_from is not None:
            if resume_from.get('id') in self.running or resume_from.get('state') not in {'completed', 'cancelled'}:
                raise ValueError('仅已完成或已确认取消的任务支持继续会话。')
            if resume_from.get('termination_confirmed') is False:
                raise ValueError('原任务终止状态未确认，无法续接原会话，请新建任务。')
            if not is_ephemeral and not resume_from.get('resume_ref'):
                raise ValueError('原任务缺少可续接的官方会话引用。')
            task.update(
                resume_ref=None if is_ephemeral else resume_from.get('resume_ref'),
                codex_link=None if is_ephemeral else resume_from.get('codex_link'),
            )

        if not cfg.default_workspace:
            try:
                self.update_config({'default_workspace': str(ws_resolved)})
            except (OSError, ValueError):
                pass

        self.store.save_task(task)
        self.store.add_event(task_id, 'preparing')

        cancel = asyncio.Event()
        runner = asyncio.create_task(self._execute_task(task, cancel))
        self.running[task_id] = (runner, cancel, task)
        return self.public_task(task)

    def _transition(self, task: dict[str, Any], state: str, phase: str | None = None) -> None:
        task['state'] = state
        task['phase'] = phase or state
        task['updated'] = time.time()
        self.store.save_task(task)
        self.store.add_event(task['id'], task['phase'])

    async def _execute_task(self, task: dict[str, Any], cancel: asyncio.Event) -> None:
        task_id = task['id']
        exec_coro = None
        live_transcript: list[dict[str, Any]] = []
        try:
            cwd = Path(task['workspace']).resolve(strict=True)
            if task['executor'] == 'codex':
                adapter = self.codex_factory(cwd, task['access'])
            else:
                adapter = self.agy_factory(cwd, task['access'], task['model'])

            history_prefix = ''
            if task.get('parent') and task.get('ephemeral'):
                history_prefix = self._parent_context_prefix(task['parent'])

            prompt = (
                history_prefix
                + task['prompt']
                + '\nOperate strictly in the assigned working directory. Do not alter credentials, '
                  'system settings, unrelated files, Git history, or remote repositories. '
                  'Report executed commands, test results, and modified files concisely.'
            )

            def on_progress(event: str, fields: dict[str, Any]) -> None:
                if event == 'phase':
                    if not cancel.is_set() and task['state'] == 'running' and task['phase'] != fields['phase']:
                        self._transition(task, 'running', fields['phase'])
                elif event == 'thread':
                    if not task.get('ephemeral'):
                        task['resume_ref'] = fields['thread_id']
                        if task['executor'] == 'codex':
                            task['codex_link'] = f"codex://threads/{fields['thread_id']}"
                        self.store.save_task(task)

            exec_kwargs: dict[str, Any] = {'resume_thread_id': task.get('resume_ref')}
            sig = inspect.signature(adapter.execute)
            has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
            if task['executor'] == 'codex' and ('ephemeral' in sig.parameters or has_var_kw):
                exec_kwargs['ephemeral'] = bool(task.get('ephemeral', True))
            if 'transcript' in sig.parameters or has_var_kw:
                exec_kwargs['transcript'] = live_transcript
            if 'timeout' in sig.parameters or has_var_kw:
                exec_kwargs['timeout'] = task['timeout']

            exec_coro = asyncio.create_task(
                adapter.execute(
                    prompt,
                    task['model'],
                    task['effort'],
                    cancel,
                    on_progress,
                    **exec_kwargs,
                )
            )
            try:
                result = await asyncio.wait_for(asyncio.shield(exec_coro), task['timeout'])
            except TimeoutError:
                cancel.set()
                self._transition(task, 'cancelling', 'deadline_reached')
                done, unfinished = await asyncio.wait({exec_coro}, timeout=12)
                if unfinished:
                    exec_coro.cancel()
                    await asyncio.gather(exec_coro, return_exceptions=True)
                confirmed = bool(
                    done and not exec_coro.cancelled() and exec_coro.exception() is None
                    and exec_coro.result().get('state') in {'completed', 'cancelled', 'failed'}
                )
                partial_entries = (
                    exec_coro.result().get('transcript')
                    if done and not exec_coro.cancelled() and exec_coro.exception() is None
                    else None
                ) or live_transcript
                result = {
                    'state': 'failed',
                    'error': f"任务执行超过 {task['timeout']} 秒超时。",
                    'termination_confirmed': confirmed,
                    'transcript': partial_entries,
                }

            status = result.get('state', 'failed')
            task['termination_confirmed'] = result.get('termination_confirmed', status != 'interrupted')

            evidence = await asyncio.to_thread(workspace_diff, cwd) if task['termination_confirmed'] else {}
            task['files'] = evidence.get('status', '')
            if evidence.get('diff'):
                task['diff'] = evidence['diff']
            if evidence.get('error'):
                task['diff_error'] = evidence['error']
            task['elapsed'] = round(time.time() - task['started'], 2)
            if result.get('result'):
                task['result'] = sanitize_output(result['result'])
            if result.get('error'):
                task['error'] = sanitize_output(result['error'])
            entries = result.get('transcript') or live_transcript
            if not entries and task.get('result'):
                entries = [{'role': 'assistant', 'phase': 'final_answer', 'text': task['result'], 'time': time.time()}]
            self._save_transcript(task, entries or [])
            self._transition(task, status if status in TERMINAL_STATES else 'failed')
        except asyncio.CancelledError:
            task['termination_confirmed'] = False
            task['elapsed'] = round(time.time() - task['started'], 2)
            self._save_transcript(task, live_transcript)
            self._transition(task, 'interrupted', 'server_stopped')
            raise
        except Exception as exc:
            task['error'] = sanitize_output(str(exc)) if isinstance(exc, ValueError) else '任务准备或执行失败。'
            task['elapsed'] = round(time.time() - task['started'], 2)
            self._save_transcript(task, live_transcript)
            self._transition(task, 'interrupted' if exec_coro else 'failed', 'runtime_error')
        finally:
            self.running.pop(task_id, None)
            if exec_coro and not exec_coro.done():
                exec_coro.cancel()
                await asyncio.gather(exec_coro, return_exceptions=True)

    def _transcript_path(self, task_id: str) -> Path:
        return self.data_dir / 'transcripts' / f'{task_id}.json'

    def _parent_context_prefix(self, parent_id: str) -> str:
        doc = self.read_transcript(parent_id)
        turns = doc.get('turns') or []
        if not turns:
            return ''
        snippets = []
        for t in turns[-4:]:
            snippets.append(f"Turn {t.get('turn')}: User asked: {str(t.get('prompt') or '')[:800]}")
            if t.get('result'):
                snippets.append(f"Assistant replied: {str(t.get('result') or '')[:1200]}")
        joined = '\n'.join(snippets)[-3500:]
        return f"Previous conversation context in this workspace (for continuity):\n{joined}\n\nFollow-up instruction:\n"

    def _save_transcript(self, task: dict[str, Any], entries: list[dict[str, Any]]) -> None:
        turns: list[dict[str, Any]] = []
        parent_id = task.get('parent')
        if parent_id:
            parent_file = self._transcript_path(parent_id)
            if parent_file.is_file():
                try:
                    turns = list(json.loads(parent_file.read_text(encoding='utf-8')).get('turns', []))
                except (OSError, ValueError):
                    turns = []
        turns.append({
            'turn': len(turns) + 1,
            'task_id': task['id'],
            'time': task.get('updated') or time.time(),
            'executor': task.get('executor'),
            'model': task.get('model'),
            'effort': task.get('effort'),
            'ephemeral': bool(task.get('ephemeral', False)),
            'prompt': task.get('prompt', ''),
            'entries': entries,
            'result': task.get('result'),
            'error': task.get('error'),
        })
        path = self._transcript_path(task['id'])
        payload = {
            'task_id': task['id'],
            'session_key': task.get('session_key', task['id']),
            'workspace': task.get('workspace', ''),
            'turns': turns,
        }
        atomic_write(path, (json.dumps(payload, ensure_ascii=False, indent=2) + '\n').encode('utf-8'))
        task['has_transcript'] = True
        task['transcript_file'] = str(path)

    def read_transcript(self, task_id: str) -> dict[str, Any]:
        task = self.store.get_task(task_id)
        path = self._transcript_path(task_id)
        if path.is_file():
            data = json.loads(path.read_text(encoding='utf-8'))
            data['file'] = str(path)
            return data
        return {
            'task_id': task_id,
            'session_key': task.get('session_key', task_id),
            'workspace': task.get('workspace', ''),
            'file': str(path),
            'turns': [{
                'turn': 1,
                'task_id': task_id,
                'time': task.get('updated') or task.get('created'),
                'executor': task.get('executor'),
                'model': task.get('model'),
                'effort': task.get('effort'),
                'ephemeral': bool(task.get('ephemeral', False)),
                'prompt': task.get('prompt', ''),
                'entries': ([{'role': 'assistant', 'phase': 'final_answer', 'text': task['result'], 'time': task.get('updated')}]
                            if task.get('result') else []),
                'result': task.get('result'),
                'error': task.get('error'),
            }],
        }

    async def wait_task(self, task_id: str, wait_seconds: float) -> dict[str, Any]:
        deadline = time.monotonic() + max(0.0, min(15.0, float(wait_seconds)))
        while True:
            task = self.store.get_task(task_id)
            if task['state'] in TERMINAL_STATES or time.monotonic() >= deadline:
                return self.public_task(task)
            await asyncio.sleep(0.35)

    def cancel_task(self, task_id: str) -> dict[str, Any]:
        if task_id in self.running:
            _, cancel, running_task = self.running[task_id]
            cancel.set()
            if running_task['state'] == 'running':
                self._transition(running_task, 'cancelling')
            return self.public_task(running_task)
        task = self.store.get_task(task_id)
        if task['state'] in TERMINAL_STATES:
            return self.public_task(task)
        self._transition(task, 'cancelled')
        return self.public_task(task)

    async def task_action(self, task_id: str, action: str, prompt: str | None = None) -> dict[str, Any]:
        if action == 'cancel':
            return self.cancel_task(task_id)
        task = self.store.get_task(task_id)
        if action == 'retry':
            if task['state'] not in TERMINAL_STATES:
                raise ValueError('仅终态任务可重试。')
            return await self.submit_task(
                prompt=task['prompt'],
                workspace=task['workspace'],
                task_type=task['task_type'],
                executor=task['executor'],
                model=task.get('model'),
                effort=task.get('effort'),
                access=task.get('access'),
                source='retry',
            )
        if action == 'follow_up':
            if task['state'] not in {'completed', 'cancelled'}:
                raise ValueError('仅已完成或已确认取消的任务支持继续会话。')
            if not prompt or not prompt.strip():
                raise ValueError('请输入要追加给执行者的指令。')
            return await self.submit_task(
                prompt=prompt,
                workspace=task['workspace'],
                task_type=task['task_type'],
                executor=task['executor'],
                model=task.get('model'),
                effort=task.get('effort'),
                access=task.get('access'),
                source='follow_up',
                resume_from=task,
            )
        raise ValueError(f'未知操作：{action}')

    def open_local_path(self, raw_path: str) -> dict[str, Any]:
        """Reveal a local file in its parent folder or open a local directory safely (never executes files)."""
        cleaned = (raw_path or '').strip()
        if not cleaned:
            raise ValueError('路径不能为空。')
        # Normalize /D:/... or file:///D:/... style paths from Markdown links
        if cleaned.lower().startswith('file:///'):
            from urllib.parse import unquote
            cleaned = unquote(cleaned[8:])
        elif len(cleaned) >= 3 and cleaned[0] == '/' and cleaned[2] == ':':
            cleaned = cleaned[1:]
        # Strip trailing :line or :line:col or #L123 suffixes if present
        import re as _re
        cleaned = _re.sub(r'#L\d+(?:-L?\d+)?$', '', cleaned)
        cleaned = _re.sub(r':\d+(?::\d+)?$', '', cleaned)
        target = Path(cleaned)
        if not target.is_absolute():
            raise ValueError('仅支持打开本机绝对路径。')
        try:
            resolved = target.resolve(strict=True)
        except OSError as exc:
            raise ValueError(f'目标文件或文件夹不存在：{cleaned}') from exc

        # Restrict to known workspaces (default_workspace or any recorded task workspace) for safety.
        allowed_roots: list[Path] = []
        cfg = self.get_config()
        if cfg.default_workspace:
            try:
                allowed_roots.append(Path(cfg.default_workspace).resolve())
            except OSError:
                pass
        for t in self.store.list_tasks(80):
            ws = t.get('workspace')
            if ws:
                try:
                    allowed_roots.append(Path(ws).resolve())
                except OSError:
                    pass
        if not allowed_roots:
            raise ValueError('尚未登记任何协作项目目录，无法打开本地路径。')
        in_allowed = any(
            resolved == root or root in resolved.parents
            for root in allowed_roots
        )
        if not in_allowed:
            raise ValueError('仅允许打开当前已协作项目目录内的文件或文件夹。')

        if os.name == 'nt':
            if resolved.is_file():
                subprocess.Popen(['explorer.exe', f'/select,{resolved}'])
            else:
                subprocess.Popen(['explorer.exe', str(resolved)])
        else:
            opener = 'open' if os.uname().sysname == 'Darwin' else 'xdg-open'
            subprocess.Popen([opener, str(resolved.parent if resolved.is_file() else resolved)])
        return {'opened': str(resolved), 'is_file': resolved.is_file()}

    async def shutdown(self) -> None:
        for _, (_, cancel, _) in list(self.running.items()):
            cancel.set()
        tasks = [runner for runner, _, _ in self.running.values()]
        if tasks:
            _, unfinished = await asyncio.wait(tasks, timeout=8)
            for t in unfinished:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        self.close()


def create_server(runtime: CollabRuntime) -> MCPServer:
    server = MCPServer(
        'codex-collab',
        version=__version__,
        instructions=(
            'Single-account Antigravity + Codex adaptive direct-workspace collaboration server (no Git worktree cloning). '
            'First call codex_config to inspect enabled and configured models/efforts. '
            'If enabled is false, handle tasks directly unless the user explicitly asks for Codex. '
            'When enabled is true, strictly enforce adaptive 3-tier routing: '
            '(1) Handle Q&A, planning, tiny edits (<= ~20 lines in 1-2 files), minor UI tweaks, and final review yourself; '
            '(2) For well-defined routine work (docs/comments/simple unit tests/boilerplate), handle natively when using an Orchestrator model, '
            'or delegate via codex_run(task_type=..., host_model=...) to local agy acp (Hydrogen) when using any standalone model; '
            '(3) For bug investigation/fixing, multi-file complex development/refactoring, core algorithms/concurrency, independent code review, '
            'or anything unresolved after 1-2 attempts, you MUST delegate to Codex via codex_run in the current workspace instead of doing it yourself. '
            'Always inspect returned result, test evidence, files, and diff via codex_status before reporting.'
        ),
        log_level='WARNING',
    )

    read_only = ToolAnnotations(readOnlyHint=True, openWorldHint=False)
    read_open = ToolAnnotations(readOnlyHint=True, openWorldHint=True)
    panel_meta = {
        'ui': {'resourceUri': PANEL_URI},
        'com.google.antigravity/ui': {
            'entrypoints': [
                {'type': 'aux_pane', 'title': 'Codex 协作'},
                {'type': 'global', 'title': 'Codex 协作'},
            ]
        },
    }
    app_only_meta = {'ui': {'visibility': ['app']}}

    @server.resource(
        PANEL_URI,
        name='Codex 协作控制台',
        mime_type='text/html;profile=mcp-app',
        meta={'ui': {'prefersBorder': False}},
    )
    def panel_html() -> str:
        return _read_panel_html()

    @server.tool(
        title='Codex 协作面板',
        annotations=read_only,
        meta=panel_meta,
    )
    async def codex_panel() -> CallToolResult:
        """Open or refresh the Codex collaboration control panel (adaptive mode, toggle, model, effort, quotas, and tasks)."""
        state = runtime.dashboard_state()
        cfg = state['config']
        status_label = '已开启' if cfg.get('enabled', True) else '已关闭'
        return _tool_reply(
            f"自动协作：{status_label}（自适应模式）｜"
            f"Codex 默认：{cfg['codex_model']}（{cfg['codex_effort']}）｜"
            f"简单任务默认：{cfg['simple_model']}（{cfg['simple_effort']}）",
            state,
        )

    @server.tool(annotations=read_only)
    async def codex_config() -> CallToolResult:
        """Read enabled flag, adaptive routing settings, configured models, and thinking efforts."""
        cfg = runtime.get_config().model_dump()
        official = runtime._effective_official()
        return _tool_reply(
            json.dumps(cfg, ensure_ascii=False),
            {
                'config': cfg,
                'task_types': TASK_TYPES,
                'official_checked_at': official.get('checked_at'),
            },
        )

    @server.tool(annotations=read_open)
    async def codex_quota() -> CallToolResult:
        """Probe official subscription plans, dynamic quota windows, credits, reset times, and available models/efforts for Google Antigravity & OpenAI Codex."""
        official = await runtime.probe_official()
        return _tool_reply(
            json.dumps(official, ensure_ascii=False),
            official,
        )

    @server.tool(annotations=ToolAnnotations(destructiveHint=True, openWorldHint=True))
    async def codex_run(
        prompt: str,
        workspace: str,
        task_type: str = 'complex',
        executor: str | None = None,
        model: str | None = None,
        effort: str | None = None,
        access: str | None = None,
        host_model: str | None = None,
        wait_seconds: int = 0,
    ) -> CallToolResult:
        """Dispatch a task directly in the project workspace to Codex or local agy acp according to config/host_model."""
        try:
            task = await runtime.submit_task(
                prompt=prompt,
                workspace=workspace,
                task_type=task_type,
                executor=executor,
                model=model,
                effort=effort,
                access=access,
                host_model=host_model,
                source='mcp',
            )
            if task.get('state') in {'delegated_to_native', 'disabled'}:
                return _tool_reply(task['message'], task)
            if wait_seconds and int(wait_seconds) > 0:
                task = await runtime.wait_task(task['id'], int(wait_seconds))
            return _tool_reply(json.dumps(task, ensure_ascii=False), task)
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=read_only)
    async def codex_status(task_id: str, wait_seconds: int = 10) -> CallToolResult:
        """Query task state, live events, result, workspace Git diff, and official Codex deep link."""
        try:
            task = await runtime.wait_task(task_id, wait_seconds)
            return _tool_reply(json.dumps(task, ensure_ascii=False), task)
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=ToolAnnotations(destructiveHint=True, openWorldHint=True))
    async def codex_follow_up(
        task_id: str,
        prompt: str,
        model: str | None = None,
        effort: str | None = None,
        wait_seconds: int = 0,
    ) -> CallToolResult:
        """Continue an existing completed/cancelled task thread with follow-up instructions in the same workspace."""
        try:
            prev = runtime.store.get_task(task_id)
            task = await runtime.submit_task(
                prompt=prompt,
                workspace=prev['workspace'],
                task_type=prev['task_type'],
                executor=prev['executor'],
                model=model or prev.get('model'),
                effort=effort or prev.get('effort'),
                access=prev.get('access'),
                source='mcp_follow_up',
                resume_from=prev,
            )
            if wait_seconds and int(wait_seconds) > 0:
                task = await runtime.wait_task(task['id'], int(wait_seconds))
            return _tool_reply(json.dumps(task, ensure_ascii=False), task)
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=ToolAnnotations(destructiveHint=False, idempotentHint=True, openWorldHint=False))
    async def codex_cancel(task_id: str) -> CallToolResult:
        """Request cancellation of a running task."""
        try:
            task = runtime.cancel_task(task_id)
            return _tool_reply(json.dumps(task, ensure_ascii=False), task)
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=read_only, meta=app_only_meta)
    async def ui_get_state(selected_task_id: str | None = None) -> CallToolResult:
        """App-only: fetch dashboard state with lightweight task summaries and optional selected task detail."""
        state = runtime.dashboard_state(selected_task_id=selected_task_id)
        return _tool_reply('ok', state)

    @server.tool(annotations=read_only, meta=app_only_meta)
    async def ui_get_task(task_id: str) -> CallToolResult:
        """App-only: fetch full detail (result, diff, files, events) for a single task."""
        try:
            return _tool_reply('ok', runtime.task_detail_for_ui(task_id))
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=read_open, meta=app_only_meta)
    async def ui_refresh_official(selected_task_id: str | None = None) -> CallToolResult:
        """App-only: probe official quotas and model catalogs."""
        await runtime.probe_official()
        state = runtime.dashboard_state(selected_task_id=selected_task_id)
        return _tool_reply('ok', state)

    @server.tool(annotations=ToolAnnotations(destructiveHint=False, openWorldHint=False), meta=app_only_meta)
    async def ui_save_config(
        enabled: bool | None = None,
        language: str | None = None,
        codex_model: str | None = None,
        codex_effort: str | None = None,
        codex_access: str | None = None,
        simple_model: str | None = None,
        simple_effort: str | None = None,
        simple_access: str | None = None,
        sync_codex_history: bool | None = None,
        timeout: int | None = None,
        default_workspace: str | None = None,
        selected_task_id: str | None = None,
    ) -> CallToolResult:
        """App-only: persist panel settings."""
        try:
            runtime.update_config({
                'enabled': enabled,
                'language': language,
                'codex_model': codex_model,
                'codex_effort': codex_effort,
                'codex_access': codex_access,
                'simple_model': simple_model,
                'simple_effort': simple_effort,
                'simple_access': simple_access,
                'sync_codex_history': sync_codex_history,
                'timeout': timeout,
                'default_workspace': default_workspace,
            })
            return _tool_reply('saved', runtime.dashboard_state(selected_task_id=selected_task_id))
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=read_only, meta=app_only_meta)
    async def ui_get_transcript(task_id: str) -> CallToolResult:
        """App-only: read locally archived conversation transcript for a task."""
        try:
            return _tool_reply('ok', runtime.read_transcript(task_id))
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=ToolAnnotations(destructiveHint=False, openWorldHint=False), meta=app_only_meta)
    async def ui_open_path(path: str) -> CallToolResult:
        """App-only: reveal a local project file in Explorer/Finder or open its directory."""
        try:
            info = runtime.open_local_path(path)
            return _tool_reply('opened', info)
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=ToolAnnotations(destructiveHint=True, openWorldHint=True), meta=app_only_meta)
    async def ui_submit_task(
        prompt: str,
        workspace: str,
        task_type: str = 'complex',
        executor: str = 'auto',
        model: str = '',
        effort: str = '',
    ) -> CallToolResult:
        """App-only: submit a task from the panel directly in the workspace."""
        try:
            task = await runtime.submit_task(
                prompt=prompt,
                workspace=workspace,
                task_type=task_type,
                executor=None if executor in {'', 'auto'} else executor,
                model=model or None,
                effort=effort or None,
                source='panel',
            )
            focus_id = task.get('id') if isinstance(task, dict) else None
            state = runtime.dashboard_state(selected_task_id=focus_id)
            state['last_action_result'] = task
            return _tool_reply('submitted', state)
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    @server.tool(annotations=ToolAnnotations(destructiveHint=True, openWorldHint=True), meta=app_only_meta)
    async def ui_task_action(task_id: str, action: str, prompt: str | None = None) -> CallToolResult:
        """App-only: cancel, retry, or follow_up."""
        try:
            result = await runtime.task_action(task_id, action, prompt=prompt)
            focus_id = result.get('id') if isinstance(result, dict) and result.get('id') else task_id
            state = runtime.dashboard_state(selected_task_id=focus_id)
            state['last_action_result'] = result
            return _tool_reply('done', state)
        except ValueError as exc:
            return _tool_reply(str(exc), {'error': str(exc)}, is_error=True)

    return server


async def _serve(data_dir: Path) -> None:
    runtime = CollabRuntime(data_dir)
    try:
        server = create_server(runtime)
        await server.run_stdio_async()
    finally:
        await runtime.shutdown()


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description='Antigravity + Codex collaboration MCP server')
    parser.add_argument('--data-dir', type=Path, default=default_data_dir())
    parser.add_argument('--probe-test', action='store_true', help='Run one official probe and print JSON.')
    args = parser.parse_args(argv)
    if args.probe_test:
        runtime = CollabRuntime(args.data_dir.resolve())
        try:
            result = asyncio.run(runtime.probe_official())
            print(json.dumps(result, ensure_ascii=False, indent=2))
        finally:
            runtime.close()
        return 0
    asyncio.run(_serve(args.data_dir.resolve()))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
