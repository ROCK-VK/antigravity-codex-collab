"""Official Antigravity ACP adapter. Never performs sign-in or edits credentials."""

import asyncio
import json
import os
import subprocess
from contextlib import asynccontextmanager
from datetime import datetime
import time

from . import __version__
from .codex_adapter import sanitize_output
from .platforms import windows_proxy_defaults


WORKSPACE_UNVERIFIED = 'Antigravity ACP 的工作区写入边界未通过本机验证。请选择只读、完全访问，或改派 Codex。'
_NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0) if os.name == 'nt' else 0
_MAX_ANSWER_CHARS = 16_000
_MAX_THOUGHT_CHARS = 8_000


class ACPError(RuntimeError):
    pass


class ACPDisconnected(ACPError):
    pass


def subscription_environment():
    env = {k: v for k, v in os.environ.items() if k.upper() not in {
        'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI',
        'GOOGLE_OAUTH_ACCESS_TOKEN', 'CLOUDSDK_AUTH_ACCESS_TOKEN', 'GOOGLE_GENAI_USE_GENAI_PLATFORM',
        'AGY_ADC_AUTH', 'GOOGLE_GEMINI_BASE_URL', 'GOOGLE_CLOUD_QUOTA_PROJECT',
        'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION',
    }}
    env.update(windows_proxy_defaults(env))
    return env


def quota_from_usage(envelope, model):
    family = (model or '').casefold()
    group = 'gemini-' if family.startswith('gemini-') else '3p-' if family.startswith(('claude-', 'gpt-')) else None
    windows = []
    groups_summary = []
    if envelope.get('status') == 'SUCCESS':
        data = envelope.get('command', {}).get('data', {}) or {}
        for section in data.get('groups', []):
            parsed_buckets = []
            for bucket in section.get('buckets', []):
                fraction = bucket.get('remaining_fraction')
                bucket_id = str(bucket.get('id', ''))
                if type(fraction) not in (int, float) or not 0 <= fraction <= 1:
                    continue
                try:
                    reset = datetime.fromisoformat(bucket.get('reset_time', ''))
                    timestamp = reset.timestamp() if reset.tzinfo else None
                    if timestamp is not None and timestamp <= 0:
                        timestamp = None
                except (TypeError, ValueError, OverflowError):
                    timestamp = None
                raw_window = str(bucket.get('window') or '').casefold()
                if raw_window == '5h' or bucket_id.endswith('-5h'):
                    window_kind = '5h'
                elif raw_window == 'weekly' or bucket_id.endswith('-weekly'):
                    window_kind = 'weekly'
                elif raw_window in {'daily', '1d', '24h'} or bucket_id.endswith('-daily'):
                    window_kind = 'daily'
                elif raw_window in {'monthly', '30d'} or bucket_id.endswith('-monthly'):
                    window_kind = 'monthly'
                elif raw_window in {'1h', 'hourly'} or bucket_id.endswith('-1h'):
                    window_kind = '1h'
                else:
                    window_kind = raw_window or bucket_id
                remaining = round(fraction * 100, 2)
                entry = {
                    'id': bucket_id,
                    'window': window_kind,
                    'name': str(bucket.get('name') or ''),
                    'remaining': remaining,
                    'used_percent': round(max(0.0, 100.0 - remaining), 2),
                    'resets_at': timestamp,
                }
                parsed_buckets.append(entry)
                if group and bucket_id.startswith(group):
                    windows.append(entry)
            if parsed_buckets:
                groups_summary.append({'name': section.get('name') or '', 'buckets': parsed_buckets})
        # Fallback for tiers (e.g. Google AI Ultra / Enterprise / Free) whose bucket IDs use different prefixes.
        if not windows and groups_summary:
            windows = list(groups_summary[0]['buckets'])
    return {
        'connected': True if envelope.get('status') == 'SUCCESS' else None,
        'plan_label': 'Google Antigravity',
        'remaining': min((window['remaining'] for window in windows), default=None),
        'windows': windows,
        'groups': groups_summary,
    }


class ACPConnection:
    def __init__(self, process, on_progress, transcript=None):
        self.process = process
        self.on_progress = on_progress
        self.transcript = transcript if transcript is not None else []
        self.pending = {}
        self.sequence = 0
        self.answer = []
        self.answer_size = 0
        self.answer_truncated = False
        self.thoughts = []
        self.thought_size = 0
        self.session = None
        self.reader = asyncio.create_task(self.read())

    async def send(self, **message):
        self.process.stdin.write(json.dumps({'jsonrpc': '2.0', **message}).encode('utf-8') + b'\n')
        await self.process.stdin.drain()

    async def call(self, method, params, timeout=20):
        self.sequence += 1
        request_id = self.sequence
        response = asyncio.get_running_loop().create_future()
        self.pending[request_id] = response
        try:
            await self.send(id=request_id, method=method, params=params)
            return await asyncio.wait_for(response, timeout)
        finally:
            self.pending.pop(request_id, None)

    async def read(self):
        try:
            while True:
                try:
                    line = await self.process.stdout.readline()
                except ValueError:
                    # Single JSON line exceeded stream buffer; keep draining gracefully.
                    continue
                if not line:
                    break
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    message = json.loads(stripped)
                except ValueError:
                    # Ignore non-JSON diagnostic lines emitted on stdout.
                    continue
                if not isinstance(message, dict):
                    continue
                method = message.get('method')
                request_id = message.get('id')
                if method == 'session/update':
                    self.update(message.get('params', {}))
                elif method == 'session/request_permission':
                    await self.send(id=request_id, result={'outcome': {'outcome': 'cancelled'}})
                elif method and request_id is not None:
                    await self.send(id=request_id, error={'code': -32601, 'message': 'Client method unsupported'})
                elif request_id in self.pending and not self.pending[request_id].done():
                    future = self.pending[request_id]
                    if 'error' in message:
                        error = message['error']
                        reason = str(error.get('message', '')).casefold()
                        label = ('需要在本机登录官方 Antigravity 账号。'
                                 if 'authenticat' in reason or error.get('code') == -32000 and 'login' in reason
                                 else 'Google 官方端拒绝请求或额度不足。')
                        future.set_exception(ACPError(label))
                    else:
                        future.set_result(message.get('result') or {})
        finally:
            for pending in self.pending.values():
                if not pending.done():
                    pending.set_exception(ACPDisconnected('Antigravity ACP 连接已关闭。'))

    def update(self, params):
        if params.get('sessionId') != self.session:
            return
        update = params.get('update', {})
        event = update.get('sessionUpdate')
        content = update.get('content', {})
        if event == 'agent_message_chunk' and content.get('type') == 'text':
            text = content.get('text', '')
            remaining = _MAX_ANSWER_CHARS - self.answer_size
            if remaining > 0:
                chunk = text[:remaining]
                self.answer.append(chunk)
                self.answer_size += len(chunk)
                if len(text) > remaining:
                    self.answer_truncated = True
            elif text:
                self.answer_truncated = True
            self.on_progress('phase', {'phase': 'responding'})
        elif event == 'agent_thought_chunk' and content.get('type') == 'text':
            text = content.get('text', '')
            remaining = _MAX_THOUGHT_CHARS - self.thought_size
            if remaining > 0 and text:
                chunk = text[:remaining]
                self.thoughts.append(chunk)
                self.thought_size += len(chunk)
            self.on_progress('phase', {'phase': 'thinking'})
        elif event in {'tool_call', 'tool_call_update'}:
            if event == 'tool_call' and len(self.transcript) < 80:
                title = str(update.get('title') or update.get('toolName') or update.get('name') or 'tool_call')
                self.transcript.append({
                    'role': 'command',
                    'command': sanitize_output(title)[:300],
                    'exit_code': None,
                    'output': '',
                    'time': time.time(),
                })
            self.on_progress('phase', {'phase': 'executing_tool'})

    def finalize_answer(self) -> str:
        raw = ''.join(self.answer)
        if not raw:
            return ''
        text = sanitize_output(raw)
        if self.answer_truncated and not text.endswith('[结果已截断]'):
            text += '\n[结果已截断]'
        return text

    def flush_transcript(self) -> list[dict]:
        now = time.time()
        thought_text = sanitize_output(''.join(self.thoughts).strip()) if self.thoughts else ''
        if thought_text:
            self.transcript.append({'role': 'reasoning', 'text': thought_text, 'time': now})
            self.thoughts.clear()
        answer = self.finalize_answer()
        if answer:
            self.transcript.append({'role': 'assistant', 'phase': 'final_answer', 'text': answer, 'time': now})
        return self.transcript


class AntigravityAdapter:
    def __init__(self, workspace, executable, access='read-only', model=None):
        if access == 'workspace':
            raise ValueError(WORKSPACE_UNVERIFIED)
        self.workspace = str(workspace.resolve(strict=True))
        self.executable = str(executable.resolve(strict=True))
        self.access = access
        self.model = model

    @asynccontextmanager
    async def connection(self, on_progress, transcript=None):
        flags = ['--include-default-customizations=false', '--disable-telemetry']
        flags.append('--dangerously-skip-permissions' if self.access == 'full' else '--sandbox')
        kwargs = {'creationflags': _NO_WINDOW} if _NO_WINDOW else {}
        process = await asyncio.create_subprocess_exec(
            self.executable, 'acp', '--stdio', *flags, cwd=self.workspace, env=subscription_environment(),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            limit=4 * 1024 * 1024, **kwargs,
        )
        client = ACPConnection(process, on_progress, transcript=transcript)
        try:
            await client.call('initialize', {'protocolVersion': 1, 'clientCapabilities': {},
                                             'clientInfo': {'name': 'codex-collab', 'version': __version__}})
            yield client
        finally:
            if process.returncode is None:
                process.kill()
            try:
                await asyncio.wait_for(process.wait(), timeout=3)
            except TimeoutError:
                pass
            if not client.reader.done():
                client.reader.cancel()
            try:
                await asyncio.wait_for(asyncio.gather(client.reader, return_exceptions=True), timeout=2)
            except TimeoutError:
                pass

    async def models(self):
        try:
            async with self.connection(lambda *_: None) as client:
                config = await client.call('session/new', {'cwd': self.workspace, 'mcpServers': []})
                entries = {item['id']: item for item in config.get('configOptions', [])}
                model = entries.get('model', {})
                thought = entries.get('thought_level', {})
                efforts = [opt['value'] for opt in thought.get('options', []) if opt.get('value')]
                default_effort = thought.get('currentValue')
                return {
                    'connected': True,
                    'efforts': efforts,
                    'default_effort': default_effort,
                    'models': [{
                        'id': m['value'],
                        'name': m.get('name') or m['value'],
                        'default': m['value'] == model.get('currentValue'),
                        'efforts': list(efforts),
                        'default_effort': default_effort,
                    } for m in model.get('options', []) if m.get('value')],
                }
        except (ACPError, TimeoutError, OSError) as exc:
            detail = str(exc) if isinstance(exc, ACPError) else '无法连接官方 Antigravity ACP。'
            return {'connected': False, 'error': detail, 'models': [], 'efforts': []}

    async def quota(self, model=None):
        process = None
        try:
            kwargs = {'creationflags': _NO_WINDOW} if _NO_WINDOW else {}
            process = await asyncio.create_subprocess_exec(
                self.executable, 'usage', '--json', cwd=self.workspace,
                env=subscription_environment(), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
                **kwargs,
            )
            stdout, _ = await asyncio.wait_for(process.communicate(), 18)
            if process.returncode == 0:
                return quota_from_usage(json.loads(stdout), model or self.model or 'gemini-4-hydrogen')
        except (OSError, ValueError, TypeError, TimeoutError):
            pass
        finally:
            if process and process.returncode is None:
                process.kill()
                await process.wait()
        return {'connected': None, 'remaining': None, 'windows': [], 'groups': []}

    async def probe(self, model=None):
        target_model = model or self.model or 'gemini-4-hydrogen'
        models_info, quota_info = await asyncio.gather(self.models(), self.quota(target_model))
        merged = dict(models_info)
        merged['acp_connected'] = bool(models_info.get('connected'))
        merged['quota_connected'] = quota_info.get('connected')
        if merged.get('connected') is None and quota_info.get('connected') is not None:
            merged['connected'] = quota_info['connected']
        merged['remaining'] = quota_info.get('remaining')
        merged['plan_label'] = quota_info.get('plan_label') or 'Google Antigravity'
        merged['windows'] = quota_info.get('windows', [])
        merged['groups'] = quota_info.get('groups', [])
        return merged

    async def execute(self, prompt, model, effort, cancel, on_progress, *,
                      resume_thread_id=None, timeout=900, transcript=None):
        started = False
        entries = transcript if transcript is not None else []
        client = None
        try:
            async with self.connection(on_progress, transcript=entries) as client:
                settings = {'cwd': self.workspace, 'mcpServers': []}
                if resume_thread_id:
                    settings['sessionId'] = resume_thread_id
                created = await client.call('session/resume' if resume_thread_id else 'session/new', settings)
                client.session = resume_thread_id or created['sessionId']
                on_progress('thread', {'thread_id': client.session})
                for name, value in [('model', model), ('thought_level', effort),
                                    ('mode', 'plan' if self.access == 'read-only' else None)]:
                    if value:
                        await client.call('session/set_config_option', {
                            'sessionId': client.session, 'configId': name, 'value': value,
                        })
                if cancel.is_set():
                    return {'state': 'cancelled', 'transcript': entries}
                started = True
                turn = asyncio.create_task(client.call('session/prompt', {
                    'sessionId': client.session, 'prompt': [{'type': 'text', 'text': prompt}],
                }, timeout=max(15, int(timeout or 900))))
                waiter = asyncio.create_task(cancel.wait())
                try:
                    await asyncio.wait({turn, waiter}, return_when=asyncio.FIRST_COMPLETED)
                    if not turn.done():
                        on_progress('phase', {'phase': 'cancelling'})
                        await client.send(method='session/cancel', params={'sessionId': client.session})
                    result = await asyncio.wait_for(turn, 8)
                finally:
                    waiter.cancel()
                    turn.cancel()
                    await asyncio.gather(waiter, turn, return_exceptions=True)
                reason = result.get('stopReason')
                answer = client.finalize_answer()
                client.flush_transcript()
                if reason == 'cancelled':
                    return {'state': 'cancelled' if cancel.is_set() else 'interrupted', 'result': answer, 'transcript': entries}
                if reason != 'end_turn' or not answer:
                    return {'state': 'failed', 'error': 'Antigravity 未返回完整回复。', 'result': answer, 'transcript': entries}
                return {'state': 'completed', 'result': answer, 'transcript': entries}
        except ACPDisconnected as exc:
            if client is not None:
                client.flush_transcript()
            return {'state': 'interrupted' if started else 'failed', 'error': str(exc), 'transcript': entries}
        except ACPError as exc:
            if client is not None:
                client.flush_transcript()
            return {'state': 'failed', 'error': str(exc), 'transcript': entries}
        except (TimeoutError, OSError, ValueError, KeyError):
            if client is not None:
                client.flush_transcript()
            return {'state': 'interrupted' if started else 'failed', 'error': 'Antigravity ACP 执行连接未确认完成。', 'transcript': entries}
