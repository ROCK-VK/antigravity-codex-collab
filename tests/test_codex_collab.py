import asyncio
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import unittest

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from codex_collab.antigravity_adapter import ACPConnection, AntigravityAdapter, quota_from_usage
from codex_collab.codex_adapter import CodexAdapter
from codex_collab.config import CollabConfig, load_config, save_config
from codex_collab.server import CollabRuntime, PANEL_URI
from codex_collab.workspace import git_output, workspace_diff


def make_repo(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'main.txt').write_text('base\n', encoding='utf-8')
    git_output(folder, 'init', '-q')
    git_output(folder, 'add', '--', 'main.txt')
    git_output(
        folder,
        '-c', 'user.name=Agent Test',
        '-c', 'user.email=test@example.invalid',
        '-c', 'core.hooksPath=/dev/null',
        'commit', '-qm', 'baseline',
    )


class ConfigAndQuotaTests(unittest.TestCase):
    def test_adaptive_routing(self):
        cfg = CollabConfig()
        self.assertTrue(cfg.enabled)
        self.assertEqual(cfg.mode, 'auto')
        # Adaptive mode only: Orchestrator -> native simple, any standalone model -> local agy acp simple
        self.assertEqual(cfg.adaptive_profile('Orchestrator (Neon)'), 'orchestrator')
        self.assertEqual(cfg.adaptive_profile('Gemini 4 Neon (High)'), 'standalone')
        self.assertEqual(cfg.adaptive_profile('Claude Opus 5.5'), 'standalone')
        self.assertEqual(cfg.resolve_route('bug', host_model='Orchestrator (Neon)'), ('codex', 'gpt-6.2-sol', 'high'))
        self.assertEqual(cfg.resolve_route('simple', host_model='Orchestrator (Neon)'), ('native', None, None))
        self.assertEqual(cfg.resolve_route('simple', host_model='Gemini 4 Neon'), ('antigravity', 'gemini-4-hydrogen', 'high'))
        self.assertEqual(cfg.resolve_route('docs', host_model='Claude Sonnet 5.5'), ('antigravity', 'gemini-4-hydrogen', 'high'))
        self.assertEqual(
            cfg.resolve_route('simple', executor='antigravity', model='gemini-4-carbon', effort='xhigh'),
            ('antigravity', 'gemini-4-carbon', 'xhigh'),
        )
        self.assertEqual(
            cfg.resolve_route('complex', model='gpt-6.2-astra', effort='ultra'),
            ('codex', 'gpt-6.2-astra', 'ultra'),
        )

    def test_config_roundtrip_and_legacy_fields_normalized(self):
        with tempfile.TemporaryDirectory() as raw:
            data_dir = Path(raw)
            cfg = CollabConfig(codex_model='gpt-6.1-sol', codex_effort='xhigh',
                               simple_model='gemini-4-neon', simple_effort='medium')
            save_config(data_dir, cfg)
            loaded = load_config(data_dir)
            self.assertEqual(loaded.mode, 'auto')
            self.assertEqual(loaded.codex_model, 'gpt-6.1-sol')
            self.assertEqual(loaded.codex_effort, 'xhigh')
            self.assertEqual(loaded.simple_model, 'gemini-4-neon')
            self.assertEqual(loaded.simple_effort, 'medium')

            # Legacy config containing removed isolate_git or mode='plan_b'/'plan_a' should normalize cleanly.
            raw_json = json.loads((data_dir / 'config.json').read_text(encoding='utf-8'))
            raw_json['isolate_git'] = True
            raw_json['mode'] = 'plan_b'
            raw_json['language'] = 'en-US'
            (data_dir / 'config.json').write_text(json.dumps(raw_json), encoding='utf-8')
            reloaded = load_config(data_dir)
            self.assertEqual(reloaded.mode, 'auto')
            self.assertEqual(reloaded.language, 'en')
            self.assertEqual(CollabConfig(language='zh').language, 'zh-CN')
            self.assertEqual(CollabConfig(language='unknown').language, 'zh-CN')

    def test_corrupt_config_recovers_and_invalid_executor_rejected(self):
        with tempfile.TemporaryDirectory() as raw:
            data_dir = Path(raw)
            (data_dir / 'config.json').write_text('{corrupt-json', encoding='utf-8')
            loaded = load_config(data_dir)
            self.assertTrue(loaded.enabled)
            self.assertEqual(loaded.mode, 'auto')
            self.assertTrue((data_dir / 'config.corrupt.json').is_file())

            with self.assertRaisesRegex(ValueError, '不支持的执行通道'):
                loaded.resolve_route('bug', executor='nonexistent_exec')

            with self.assertRaises(ValueError):
                CollabConfig(default_workspace='relative/path')

            # Transient read OSError/PermissionError must NOT silently reset config to default full access.
            save_config(data_dir, CollabConfig(codex_access='read-only'))
            from unittest.mock import patch as mock_patch
            with mock_patch.object(Path, 'read_bytes', side_effect=PermissionError('locked')):
                with self.assertRaises(PermissionError):
                    load_config(data_dir)
            self.assertEqual(load_config(data_dir).codex_access, 'read-only')

    def test_quota_from_usage_parses_windows_and_filters_epoch_zero(self):
        payload = {
            'status': 'SUCCESS',
            'command': {
                'data': {
                    'groups': [
                        {
                            'name': 'Gemini Models',
                            'buckets': [
                                {'id': 'gemini-weekly', 'window': 'weekly', 'remaining_fraction': 0.85, 'reset_time': '2026-12-11T08:45:16Z'},
                                {'id': 'gemini-5h', 'window': '5h', 'remaining_fraction': 0.84, 'reset_time': '2026-12-05T07:30:25Z'},
                            ],
                        },
                        {
                            'name': 'Claude and GPT models',
                            'buckets': [
                                {'id': '3p-5h', 'window': '5h', 'remaining_fraction': 1.0, 'reset_time': '1970-01-01T00:00:00Z'},
                            ],
                        },
                    ]
                }
            },
        }
        gemini = quota_from_usage(payload, 'gemini-4-hydrogen')
        self.assertTrue(gemini['connected'])
        self.assertEqual(gemini['remaining'], 84.0)
        self.assertEqual({w['window'] for w in gemini['windows']}, {'5h', 'weekly'})
        self.assertTrue(all(w['resets_at'] and w['resets_at'] > 0 for w in gemini['windows']))

        third = quota_from_usage(payload, 'claude-opus-5-5')
        self.assertEqual(third['windows'][0]['window'], '5h')
        self.assertIsNone(third['windows'][0]['resets_at'])
        self.assertEqual(third['plan_label'], 'Google Antigravity')

        # Fallback for Ultra / Free / Enterprise tiers with custom bucket prefixes & daily/monthly windows.
        ultra_payload = {
            'status': 'SUCCESS',
            'command': {
                'data': {
                    'groups': [
                        {
                            'name': 'Ultra Tier Pool',
                            'buckets': [
                                {'id': 'ultra-daily', 'window': 'daily', 'remaining_fraction': 0.92, 'reset_time': '2026-12-06T00:00:00Z'},
                                {'id': 'ultra-monthly', 'window': 'monthly', 'remaining_fraction': 0.76, 'reset_time': '2027-01-01T00:00:00Z'},
                            ],
                        }
                    ]
                }
            },
        }
        ultra = quota_from_usage(ultra_payload, 'gemini-4-hydrogen')
        self.assertTrue(ultra['connected'])
        self.assertEqual(ultra['remaining'], 76.0)
        self.assertEqual([w['window'] for w in ultra['windows']], ['daily', 'monthly'])

    def test_codex_all_subscription_plans_and_dynamic_windows(self):
        self.assertEqual(CodexAdapter._format_plan_label('free'), 'ChatGPT Free')
        self.assertEqual(CodexAdapter._format_plan_label('go'), 'ChatGPT Go')
        self.assertEqual(CodexAdapter._format_plan_label('plus'), 'ChatGPT Plus')
        self.assertEqual(CodexAdapter._format_plan_label('pro'), 'ChatGPT Pro')
        self.assertEqual(CodexAdapter._format_plan_label('promax'), 'ChatGPT Pro Max')
        self.assertEqual(CodexAdapter._format_plan_label('team'), 'ChatGPT Team')
        self.assertEqual(CodexAdapter._format_plan_label('self_serve_business_usage_based'), 'ChatGPT Business')
        self.assertEqual(CodexAdapter._format_plan_label('ent26'), 'ChatGPT Enterprise')
        self.assertEqual(CodexAdapter._format_plan_label('edu_pro'), 'ChatGPT Edu Pro')
        self.assertEqual(CodexAdapter._format_plan_label('unknown'), 'OpenAI Codex')

        self.assertEqual(CodexAdapter._classify_window(60, 'primary'), '1h')
        self.assertEqual(CodexAdapter._classify_window(300, 'primary'), '5h')
        self.assertEqual(CodexAdapter._classify_window(1440, 'primary'), 'daily')
        self.assertEqual(CodexAdapter._classify_window(10080, 'secondary'), 'weekly')
        self.assertEqual(CodexAdapter._classify_window(43200, 'secondary'), 'monthly')
        self.assertEqual(CodexAdapter._classify_window(720, 'primary'), '12h')
        self.assertEqual(CodexAdapter._classify_window(4320, 'secondary'), '3d')
        self.assertEqual(CodexAdapter._classify_window(45, 'primary'), '45m')
        self.assertEqual(CodexAdapter._classify_window(None, 'primary'), 'primary')

    def test_antigravity_rejects_unverified_workspace_scope(self):
        with tempfile.TemporaryDirectory() as raw:
            ws = Path(raw)
            with self.assertRaisesRegex(ValueError, '写入边界'):
                AntigravityAdapter(ws, Path('fixture.exe'), access='workspace')

    def test_direct_workspace_diff_capture(self):
        with tempfile.TemporaryDirectory() as raw:
            repo = Path(raw).resolve() / 'repo'
            make_repo(repo)
            (repo / 'main.txt').write_text('updated\n', encoding='utf-8')
            (repo / 'untracked.txt').write_text('new file\n', encoding='utf-8')
            ev = workspace_diff(repo)
            self.assertEqual(ev['scope'], 'direct_workspace')
            self.assertIn('main.txt', ev['status'])
            self.assertIn('untracked.txt', ev['status'])
            self.assertIn('+updated', ev['diff'])


class RuntimeAndMcpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.repo = self.base / 'repo'
        make_repo(self.repo)
        self.data_dir = self.base / 'data'
        self.calls = []

        def fake_codex(cwd, access):
            outer = self
            class FakeCodex:
                async def probe(self):
                    return {
                        'connected': True, 'plan': 'plus', 'remaining': 44,
                        'windows': [{'window': '5h', 'remaining': 44, 'resets_at': 1800000000}],
                        'models': [{'id': 'gpt-6.2-sol', 'name': 'GPT-6.2-Sol', 'efforts': ['low', 'high', 'ultra']}],
                        'efforts': ['low', 'high', 'ultra'],
                    }
                async def execute(self, prompt, model, effort, cancel, on_progress, *,
                                  resume_thread_id=None, ephemeral=True, transcript=None, timeout=300):
                    outer.calls.append(('codex', cwd, model, effort, resume_thread_id, ephemeral, prompt))
                    on_progress('thread', {'thread_id': '00000000-0000-0000-0000-000000000001'})
                    (cwd / 'main.txt').write_text(f'codex:{model}:{effort}\n', encoding='utf-8')
                    return {
                        'state': 'completed',
                        'result': 'Codex fixed bug',
                        'transcript': [
                            {'role': 'reasoning', 'text': 'Inspecting bug'},
                            {'role': 'command', 'command': 'pytest -q', 'exit_code': 0, 'output': '1 passed'},
                            {'role': 'assistant', 'phase': 'final_answer', 'text': 'Codex fixed bug'},
                        ],
                    }
            return FakeCodex()

        def fake_agy(cwd, access, model=None):
            outer = self
            class FakeAgy:
                async def probe(self, target_model=None):
                    return {
                        'connected': True, 'remaining': 85,
                        'windows': [{'window': '5h', 'remaining': 85, 'resets_at': 1800000000}],
                        'models': [{'id': 'gemini-4-hydrogen', 'efforts': ['low', 'medium', 'high', 'xhigh']}],
                        'efforts': ['low', 'medium', 'high', 'xhigh'],
                    }
                async def execute(self, prompt, chosen_model, effort, cancel, on_progress, *,
                                  resume_thread_id=None, transcript=None, timeout=300):
                    outer.calls.append(('antigravity', cwd, chosen_model, effort, resume_thread_id))
                    on_progress('thread', {'thread_id': 'acp-session-1'})
                    (cwd / 'main.txt').write_text(f'agy:{chosen_model}:{effort}\n', encoding='utf-8')
                    return {'state': 'completed', 'result': 'Hydrogen finished simple task'}
            return FakeAgy()

        self.runtime = CollabRuntime(self.data_dir, codex_factory=fake_codex, agy_factory=fake_agy)

    async def asyncTearDown(self):
        await self.runtime.shutdown()

    async def test_direct_workspace_execution_follow_up_and_diff(self):
        # Auto mode: Orchestrator -> plan_a (native); standalone model -> plan_b (agy acp).
        delegated = await self.runtime.submit_task('add comment', str(self.repo), task_type='simple', host_model='Orchestrator (Neon)')
        self.assertEqual(delegated['state'], 'delegated_to_native')

        auto_b = await self.runtime.submit_task('add docstring', str(self.repo), task_type='docs', host_model='Gemini 4 Neon (High)')
        auto_b_done = await self.runtime.wait_task(auto_b['id'], 5)
        self.assertEqual(auto_b_done['state'], 'completed')
        self.assertEqual(auto_b_done['executor'], 'antigravity')
        self.assertEqual(auto_b_done['adaptive_profile'], 'standalone')
        self.assertEqual(Path(auto_b_done['cwd']), self.repo)
        self.assertIn('agy:gemini-4-hydrogen:high', (self.repo / 'main.txt').read_text(encoding='utf-8'))

        # Disabling auto-collab stops automatic MCP delegation unless explicitly forced.
        self.runtime.update_config({'enabled': False})
        paused = await self.runtime.submit_task('fix bug', str(self.repo), task_type='bug', source='mcp')
        self.assertEqual(paused['state'], 'disabled')
        forced = await self.runtime.submit_task('forced codex', str(self.repo), task_type='bug', executor='codex', source='mcp')
        forced_done = await self.runtime.wait_task(forced['id'], 5)
        self.assertEqual(forced_done['state'], 'completed')
        self.runtime.update_config({'enabled': True})

        # Direct workspace execution updates repo in-place and captures git diff automatically.
        job = await self.runtime.submit_task('fix bug', str(self.repo), task_type='bug')
        done = await self.runtime.wait_task(job['id'], 5)
        self.assertEqual(done['state'], 'completed')
        self.assertEqual(done['executor'], 'codex')
        self.assertEqual(Path(done['cwd']), self.repo)
        self.assertIn('codex:gpt-6.2-sol:high', (self.repo / 'main.txt').read_text(encoding='utf-8'))
        self.assertIn('+codex:gpt-6.2-sol:high', done.get('diff', ''))
        self.assertTrue(done.get('ephemeral'))
        self.assertTrue(done.get('has_transcript'))
        self.assertNotIn('codex_link', done)
        self.assertTrue(self.calls[-1][5])
        self.assertFalse((self.data_dir / 'worktrees').exists())
        transcript_1 = self.runtime.read_transcript(job['id'])
        self.assertEqual(len(transcript_1['turns']), 1)
        self.assertEqual(transcript_1['turns'][0]['entries'][1]['command'], 'pytest -q')

        # Lightweight dashboard list excludes bulky diff/result; selected_task provides detail.
        dash = self.runtime.dashboard_state(selected_task_id=job['id'])
        summary_row = next(t for t in dash['tasks'] if t['id'] == job['id'])
        self.assertNotIn('diff', summary_row)
        self.assertNotIn('result', summary_row)
        self.assertTrue(summary_row['has_diff'])
        self.assertEqual(dash['selected_task']['id'], job['id'])
        self.assertIn('+codex:gpt-6.2-sol:high', dash['selected_task']['diff'])

        # Ephemeral follow-up injects prior context in the same workspace without polluting Codex App.
        follow = await self.runtime.task_action(job['id'], 'follow_up', prompt='recheck edge case')
        follow_done = await self.runtime.wait_task(follow['id'], 5)
        self.assertEqual(follow_done['state'], 'completed')
        self.assertIsNone(self.calls[-1][4])
        self.assertTrue(self.calls[-1][5])
        self.assertIn('fix bug', self.calls[-1][6])
        transcript_2 = self.runtime.read_transcript(follow['id'])
        self.assertEqual(len(transcript_2['turns']), 2)

        # When sync_codex_history=True, Codex uses persistent thread + resume_thread_id + codex_link.
        self.runtime.update_config({'sync_codex_history': True})
        synced = await self.runtime.submit_task('synced fix', str(self.repo), task_type='bug')
        synced_done = await self.runtime.wait_task(synced['id'], 5)
        self.assertFalse(synced_done.get('ephemeral'))
        self.assertIn('codex://threads/', synced_done.get('codex_link', ''))
        self.assertFalse(self.calls[-1][5])
        synced_follow = await self.runtime.task_action(synced['id'], 'follow_up', prompt='follow synced')
        await self.runtime.wait_task(synced_follow['id'], 5)
        self.assertEqual(self.calls[-1][4], '00000000-0000-0000-0000-000000000001')

        # open_local_path accepts Codex /D:/...:144 format inside allowed workspace and blocks outside paths.
        from unittest.mock import patch as mock_patch
        target_file = self.repo / 'main.txt'
        codex_style_path = '/' + str(target_file).replace('\\', '/') + ':144'
        with mock_patch('codex_collab.server.subprocess.Popen') as popen_mock:
            opened = self.runtime.open_local_path(codex_style_path)
            self.assertEqual(Path(opened['opened']), target_file)
            self.assertTrue(opened['is_file'])
            popen_mock.assert_called_once()
        outside = self.base / 'outside.txt'
        outside.write_text('secret', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '项目目录内'):
            self.runtime.open_local_path(str(outside))

    async def test_cancel_state_not_overwritten_and_follow_up_guard(self):
        started_ev = asyncio.Event()
        release_ev = asyncio.Event()

        def slow_codex(cwd, access):
            class SlowCodex:
                async def execute(self, prompt, model, effort, cancel, on_progress, *,
                                  resume_thread_id=None, ephemeral=True, transcript=None, timeout=300):
                    if transcript is not None:
                        transcript.append({'role': 'reasoning', 'text': 'Halfway thought'})
                        transcript.append({'role': 'command', 'command': 'pytest', 'exit_code': 0, 'output': 'running'})
                    started_ev.set()
                    await cancel.wait()
                    on_progress('phase', {'phase': 'responding'})
                    await release_ev.wait()
                    return {'state': 'cancelled', 'transcript': transcript}
            return SlowCodex()

        rt = CollabRuntime(self.base / 'data_cancel', codex_factory=slow_codex, agy_factory=self.runtime.agy_factory)
        try:
            job = await rt.submit_task('long running task', str(self.repo), task_type='bug')
            await asyncio.wait_for(started_ev.wait(), 5)
            rt.cancel_task(job['id'])
            await asyncio.sleep(0.05)
            mid = rt.store.get_task(job['id'])
            self.assertEqual(mid['state'], 'cancelling')
            with self.assertRaisesRegex(ValueError, '已有任务正在运行'):
                await rt.submit_task('too early', str(self.repo), resume_from=mid)
            # Concurrent write to the same workspace must be rejected
            with self.assertRaisesRegex(ValueError, '已有正在执行的任务'):
                await rt.submit_task('concurrent write', str(self.repo), task_type='bug')
            # Another process opening the same store should NOT mark an alive owner_pid task as interrupted
            from unittest.mock import patch as mock_patch
            from codex_collab.store import CollabStore
            with mock_patch('codex_collab.store.os.getpid', return_value=os.getpid() + 1), \
                 mock_patch('codex_collab.store._pid_alive', return_value=True):
                with CollabStore(self.base / 'data_cancel') as other_store:
                    self.assertEqual(other_store.recover_abandoned(), 0)
            self.assertEqual(rt.store.get_task(job['id'])['state'], 'cancelling')
            release_ev.set()
            done = await rt.wait_task(job['id'], 5)
            self.assertEqual(done['state'], 'cancelled')
            doc = rt.read_transcript(job['id'])
            self.assertEqual(len(doc['turns'][0]['entries']), 2)
        finally:
            await rt.shutdown()

    async def test_acp_noise_tolerance_and_probe_error_preservation(self):
        class FakeStdin:
            def __init__(self):
                self.written = []
            def write(self, data):
                self.written.append(data)
            async def drain(self):
                pass

        class FakeStdout:
            def __init__(self, lines):
                self._lines = list(lines)
            async def readline(self):
                await asyncio.sleep(0)
                return self._lines.pop(0) if self._lines else b''

        class FakeProcess:
            def __init__(self, lines):
                self.stdin = FakeStdin()
                self.stdout = FakeStdout(lines)

        lines = [
            b'\n',
            b'[info] non-json diagnostic banner\n',
            json.dumps({'jsonrpc': '2.0', 'method': 'session/update', 'params': {
                'sessionId': 's1', 'update': {'sessionUpdate': 'agent_thought_chunk', 'content': {'type': 'text', 'text': 'thinking...'}}
            }}).encode() + b'\n',
            json.dumps({'jsonrpc': '2.0', 'method': 'session/update', 'params': {
                'sessionId': 's1', 'update': {'sessionUpdate': 'tool_call', 'title': 'read_file'}
            }}).encode() + b'\n',
            json.dumps({'jsonrpc': '2.0', 'method': 'session/update', 'params': {
                'sessionId': 's1', 'update': {'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'hello'}}
            }}).encode() + b'\n',
            json.dumps({'jsonrpc': '2.0', 'id': 1, 'result': {'stopReason': 'end_turn'}}).encode() + b'\n',
        ]
        transcript = []
        conn = ACPConnection(FakeProcess(lines), lambda *_: None, transcript=transcript)
        conn.session = 's1'
        res = await conn.call('session/prompt', {})
        await conn.reader
        self.assertEqual(res['stopReason'], 'end_turn')
        self.assertEqual(conn.finalize_answer(), 'hello')
        flushed = conn.flush_transcript()
        self.assertEqual([e['role'] for e in flushed], ['command', 'reasoning', 'assistant'])

        fake_exe = self.base / 'fake_agy.exe'
        fake_exe.write_bytes(b'')
        adapter = AntigravityAdapter(self.repo, fake_exe, access='read-only')

        async def fail_models():
            return {'connected': False, 'error': 'ACP down', 'models': [], 'efforts': []}

        async def ok_quota(model=None):
            return {'connected': True, 'remaining': 90, 'windows': [{'window': '5h', 'remaining': 90}], 'groups': []}

        adapter.models = fail_models
        adapter.quota = ok_quota
        probed = await adapter.probe()
        self.assertFalse(probed['connected'])
        self.assertFalse(probed['acp_connected'])
        self.assertTrue(probed['quota_connected'])
        self.assertEqual(probed['error'], 'ACP down')

    async def test_codex_wait_for_turn_unregisters_on_cancel_timeout(self):
        fake_bin = self.base / 'fake_codex.exe'
        fake_bin.write_bytes(b'')
        adapter = CodexAdapter(self.repo, fake_bin, access='full')

        unregistered = threading.Event()

        class BlockingClient:
            def next_turn_notification(self, turn_id):
                unregistered.wait(timeout=5)
                raise RuntimeError('Turn subscription closed')
            def turn_interrupt(self, thread_id, turn_id):
                pass
            def unregister_turn_notifications(self, turn_id):
                unregistered.set()

        cancel = asyncio.Event()
        cancel.set()
        orig_timeout = sys.modules['codex_collab.codex_adapter']._INTERRUPT_TIMEOUT
        sys.modules['codex_collab.codex_adapter']._INTERRUPT_TIMEOUT = 0.05
        try:
            with self.assertRaises(TimeoutError):
                await asyncio.wait_for(
                    adapter._wait_for_turn(BlockingClient(), 'th-1', 'turn-1', cancel, lambda *_: None, []),
                    timeout=2.0,
                )
            self.assertTrue(unregistered.is_set())
        finally:
            sys.modules['codex_collab.codex_adapter']._INTERRUPT_TIMEOUT = orig_timeout

    async def test_mcp_stdio_handshake_tools_meta_and_singlefile_ui(self):
        repo_root = Path(__file__).resolve().parents[1]
        panel_file = repo_root / 'codex_collab' / 'ui_dist' / 'panel.html'
        self.assertTrue(panel_file.is_file())
        self.assertLess(panel_file.stat().st_size, 1024 * 1024)

        params = StdioServerParameters(
            command=sys.executable,
            args=['-m', 'codex_collab.server', '--data-dir', str(self.data_dir)],
            env={**os.environ, 'PYTHONPATH': str(repo_root), 'PYTHONUTF8': '1'},
        )
        async with stdio_client(params) as (read, write), ClientSession(read, write) as session:
            await session.initialize()
            tools_res = await session.list_tools()
            by_name = {t.name: t for t in tools_res.tools}
            for expected in (
                'codex_panel', 'codex_config', 'codex_quota', 'codex_run',
                'codex_status', 'codex_follow_up', 'codex_cancel',
                'ui_get_state', 'ui_get_task', 'ui_refresh_official', 'ui_save_config', 'ui_submit_task', 'ui_task_action', 'ui_get_transcript', 'ui_open_path',
            ):
                self.assertIn(expected, by_name)
            self.assertNotIn('isolate_git', by_name['codex_run'].input_schema.get('properties', {}))
            self.assertNotIn('mode', by_name['ui_save_config'].input_schema.get('properties', {}))
            self.assertIn('language', by_name['ui_save_config'].input_schema.get('properties', {}))
            self.assertEqual(by_name['ui_get_transcript'].meta['ui']['visibility'], ['app'])
            self.assertEqual(by_name['ui_get_task'].meta['ui']['visibility'], ['app'])
            self.assertEqual(by_name['ui_open_path'].meta['ui']['visibility'], ['app'])

            panel_tool = by_name['codex_panel']
            self.assertEqual(panel_tool.meta['ui']['resourceUri'], PANEL_URI)
            entrypoints = panel_tool.meta['com.google.antigravity/ui']['entrypoints']
            self.assertEqual({e['type'] for e in entrypoints}, {'aux_pane', 'global'})
            self.assertEqual(by_name['ui_get_state'].meta['ui']['visibility'], ['app'])

            resources = await session.list_resources()
            res_map = {str(r.uri): r for r in resources.resources}
            self.assertIn(PANEL_URI, res_map)
            self.assertEqual(res_map[PANEL_URI].mime_type, 'text/html;profile=mcp-app')

            read_res = await session.read_resource(PANEL_URI)
            html = read_res.contents[0].text
            self.assertIn('Codex 协作', html)
            self.assertIn('btn-toggle-lang', html)
            self.assertIn('Auto-Collab: On', html)
            self.assertIn('Models & Settings', html)
            self.assertIn('quota-info-note', html)
            self.assertIn('id="modal-root"', html)
            self.assertIn('[data-theme="dark"]', html)
            self.assertIn('md-file-link', html)
            self.assertIn('md-body', html)
            self.assertNotIn('应用补丁到工作区', html)
            self.assertNotIn('撤回补丁', html)
            self.assertNotIn('Git Diff', html)
            self.assertNotIn('清理工作树', html)
            self.assertNotIn('固定方案 A', html)
            self.assertNotIn('固定方案 B', html)
            self.assertNotIn('终端命令 / 工具', html)
            self.assertNotIn('<script src=', html)
            self.assertFalse(re.search(r'[\U0001F300-\U0001FAFF]', html))

            panel_call = await session.call_tool('codex_panel', {})
            self.assertFalse(panel_call.is_error)
            self.assertIn('config', panel_call.structured_content)
            self.assertIn('official', panel_call.structured_content)

            lang_call = await session.call_tool('ui_save_config', {'language': 'en'})
            self.assertFalse(lang_call.is_error)
            self.assertEqual(lang_call.structured_content['config']['language'], 'en')

    def test_self_contained_export_has_no_hardcoded_paths(self):
        import importlib.util
        repo_root = Path(__file__).resolve().parents[1]
        spec = importlib.util.spec_from_file_location('install_plugin', repo_root / 'scripts' / 'install_plugin.py')
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        export_dir = self.base / 'exported_repo'
        mod.export_github_repo(export_dir)

        for required in (
            'plugin.json', 'mcp_config.json', 'README.md', 'LICENSE',
            'requirements.txt', 'pyproject.toml', 'install.ps1', 'install.sh',
            'bin/launch.mjs', 'rules/AGENTS.md', 'skills/codex-delegate/SKILL.md',
            'codex_collab/server.py', 'codex_collab/ui_dist/panel.html',
        ):
            self.assertTrue((export_dir / required).is_file(), f'missing exported file: {required}')

        mcp_text = (export_dir / 'mcp_config.json').read_text(encoding='utf-8')
        self.assertIn('${PLUGIN_ROOT}/bin/launch.mjs', mcp_text)
        self.assertIn('${PLUGIN_DATA}', mcp_text)
        self.assertNotRegex(mcp_text, r'[A-Za-z]:\\')
        self.assertNotIn('/Users/', mcp_text)
        self.assertFalse((export_dir / 'archive').exists())
        self.assertFalse((export_dir / '日志').exists())


if __name__ == '__main__':
    unittest.main()
