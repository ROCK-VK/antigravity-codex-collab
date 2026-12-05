"""Codex adapter using the official Python app-server client."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
import os
from pathlib import Path
import re
from typing import Any

from openai_codex import CodexConfig
from openai_codex.client import CodexClient
from openai_codex.errors import CodexRpcError
from openai_codex.generated.v2_all import (
    AgentMessageThreadItem,
    AskForApprovalValue,
    CommandExecutionThreadItem,
    DangerFullAccessSandboxPolicy,
    FileChangeThreadItem,
    GetAccountRateLimitsResponse,
    ItemCompletedNotification,
    ItemStartedNotification,
    MessagePhase,
    ReadOnlySandboxPolicy,
    ReasoningThreadItem,
    TurnCompletedNotification,
    TurnStatus,
    WorkspaceWriteSandboxPolicy,
)
from pydantic import BaseModel, Field
import time

from .platforms import windows_proxy_defaults


_RPC_TIMEOUT = 20
_INTERRUPT_TIMEOUT = 8
_MAX_RESULT_CHARS = 16_000
_IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
_SERVER_IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{1,100}")
_SENSITIVE_TEXT = re.compile(
    r"(?i)\b(?:sk-[\w-]{16,}|ya29\.[\w-]{12,}|gh[pousr]_[\w]{16,}|"
    r"AIza[\w-]{25,}|xox[baprs]-[\w-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|"
    r"github_pat_[\w_]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|"
    r"(?:authorization|access[_ -]?token|refresh[_ -]?token|id[_ -]?token|api[_ -]?key|cookie)"
    r"[\"']?\s*[:=]\s*[^\r\n]+|bearer\s+[A-Za-z0-9._~+/=-]{12,})"
)
_AUTH_ENV = frozenset({
    "OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_ACCESS_TOKEN", "CODEX_ACCESS_TOKEN",
    "CODEX_AUTH_TOKEN", "CODEX_REFRESH_TOKEN", "CODEX_ID_TOKEN", "CHATGPT_ACCESS_TOKEN",
    "OPENAI_API_BASE", "OPENAI_BASE_URL", "CODEX_CHATGPT_BASE_URL", "CHATGPT_BASE_URL",
})
_OVERRIDES = (
    'forced_login_method="chatgpt"',
    'model_provider="openai"',
    'approval_policy="never"',
    'allow_login_shell=false',
    'shell_environment_policy.inherit="core"',
    'shell_environment_policy.ignore_default_excludes=false',
    'web_search="disabled"',
    'features.hooks=false',
    'features.plugins=false',
    'features.apps=false',
    'features.skill_mcp_dependency_install=false',
    'features.multi_agent_v2=false',
    'analytics.enabled=false',
)
_PROGRESS_PHASES = {
    "item/commandExecution/outputDelta": "executing_command",
    "item/agentMessage/delta": "responding",
}


class _ServerSetting(BaseModel):
    enabled: bool = True


class _EffectiveSettings(BaseModel):
    mcp_servers: dict[str, _ServerSetting] = Field(default_factory=dict)
    openai_base_url: str | None = None
    chatgpt_base_url: str | None = None


class _ConfigReadResponse(BaseModel):
    config: _EffectiveSettings


class _BridgeError(RuntimeError):
    """Bounded error message suitable for callers and task logs."""


def _deny_server_request(method: str, _parameters: dict | None) -> dict:
    if method in {"item/commandExecution/requestApproval", "item/fileChange/requestApproval"}:
        return {"decision": "decline"}
    raise _BridgeError("Codex 发起了未授权的交互请求。")


def sanitize_output(text: str) -> str:
    text = _SENSITIVE_TEXT.sub("[已脱敏]", text)
    return text if len(text) <= _MAX_RESULT_CHARS else text[:_MAX_RESULT_CHARS] + "\n[结果已截断]"


class CodexAdapter:
    def __init__(self, workspace: Path, codex_bin: Path, access: str = 'full') -> None:
        self._workspace = str(workspace.resolve(strict=True))
        self._binary = str(codex_bin.resolve(strict=True))
        self._access = access
        self._mode = {'read-only': 'read-only', 'workspace': 'workspace-write', 'full': 'danger-full-access'}[access]

    def sandbox_policy(self):
        if self._access == 'full':
            return {'type': 'dangerFullAccess'}
        if self._access == 'workspace':
            return {
                'type': 'workspaceWrite',
                'writableRoots': [self._workspace],
                'networkAccess': False,
                'excludeTmpdirEnvVar': True,
                'excludeSlashTmp': True,
            }
        return {'type': 'readOnly', 'networkAccess': False}

    @asynccontextmanager
    async def _client(self, overrides: tuple[str, ...]) -> AsyncIterator[CodexClient]:
        env = {key: "" for key in os.environ if key.upper() in _AUTH_ENV}
        env.update(windows_proxy_defaults(os.environ))
        client = CodexClient(
            CodexConfig(
                codex_bin=self._binary,
                cwd=self._workspace,
                config_overrides=overrides,
                env=env,
                client_name="codex_collab",
                client_title="Codex Collab",
            ),
            approval_handler=_deny_server_request,
        )
        start = asyncio.create_task(asyncio.to_thread(client.start))
        try:
            await asyncio.shield(start)
            await asyncio.wait_for(asyncio.to_thread(client.initialize), _RPC_TIMEOUT)
            yield client
        finally:
            if not start.done():
                await asyncio.wait({start}, timeout=5)
            await asyncio.to_thread(client.close)

    async def _enabled_servers(self, client: CodexClient) -> list[str]:
        reply = await asyncio.wait_for(
            asyncio.to_thread(
                client.request,
                "config/read",
                {"cwd": self._workspace, "includeLayers": False},
                response_model=_ConfigReadResponse,
            ),
            _RPC_TIMEOUT,
        )
        if reply.config.openai_base_url or reply.config.chatgpt_base_url not in {
            None, "https://chatgpt.com/backend-api", "https://chatgpt.com/backend-api/",
        }:
            raise _BridgeError("Codex 配置含自定义模型或登录端点，任务已停止。")
        return [name for name, entry in reply.config.mcp_servers.items() if entry.enabled]

    @asynccontextmanager
    async def _isolated_client(self) -> AsyncIterator[CodexClient]:
        overrides = _OVERRIDES + (f'sandbox_mode="{self._mode}"',)
        async with self._client(overrides) as client:
            servers = await self._enabled_servers(client)
            if not servers:
                yield client
                return

        if any(not _SERVER_IDENTIFIER.fullmatch(name) for name in servers):
            raise _BridgeError("Codex 配置含无法安全禁用的 MCP 服务名。")
        disabled = tuple(f"mcp_servers.{name}.enabled=false" for name in servers)
        async with self._client(overrides + disabled) as client:
            if await self._enabled_servers(client):
                raise _BridgeError("Codex 仍启用了额外的 MCP 服务，任务已停止。")
            yield client

    @staticmethod
    def _format_plan_label(plan: str) -> str:
        labels = {
            'free': 'ChatGPT Free',
            'go': 'ChatGPT Go',
            'plus': 'ChatGPT Plus',
            'pro': 'ChatGPT Pro',
            'prolite': 'ChatGPT Pro Lite',
            'promax': 'ChatGPT Pro Max',
            'team': 'ChatGPT Team',
            'business': 'ChatGPT Business',
            'enterprise': 'ChatGPT Enterprise',
            'edu': 'ChatGPT Edu',
            'edu_plus': 'ChatGPT Edu Plus',
            'edu_pro': 'ChatGPT Edu Pro',
            'sci': 'ChatGPT Science',
            'sci_plus': 'ChatGPT Science Plus',
        }
        key = (plan or '').strip().lower()
        if key in labels:
            return labels[key]
        if 'enterprise' in key or key == 'ent26':
            return 'ChatGPT Enterprise'
        if 'business' in key:
            return 'ChatGPT Business'
        return f'ChatGPT ({plan})' if plan and key != 'unknown' else 'OpenAI Codex'

    @staticmethod
    def _classify_window(duration: int | None, fallback_kind: str) -> str:
        if isinstance(duration, int) and duration > 0:
            if duration == 60:
                return '1h'
            if 240 <= duration <= 360:
                return '5h'
            if duration == 1440:
                return 'daily'
            if 9000 <= duration <= 11520:
                return 'weekly'
            if duration >= 40000:
                return 'monthly'
            if duration % 1440 == 0:
                return f'{duration // 1440}d'
            if duration % 60 == 0:
                return f'{duration // 60}h'
            return f'{duration}m'
        return fallback_kind

    @staticmethod
    async def _account(client: CodexClient) -> str:
        response = await asyncio.wait_for(
            asyncio.to_thread(client.account_read, {"refreshToken": False}), _RPC_TIMEOUT
        )
        account = response.account.root if response.account is not None else None
        if account is None or account.type != "chatgpt":
            raise _BridgeError("需要在官方 Codex 客户端登录 ChatGPT 账号。")
        return getattr(account.plan_type, "value", str(account.plan_type))

    async def probe(self) -> dict[str, Any]:
        """Single-session probe returning models, efforts, plan, and 5h/weekly quota windows."""
        try:
            async with self._isolated_client() as client:
                plan = await self._account(client)
                model_resp = await asyncio.wait_for(asyncio.to_thread(client.model_list), _RPC_TIMEOUT)
                models = [
                    {
                        "id": m.model,
                        "name": getattr(m, "display_name", None) or m.model,
                        "default": m.is_default,
                        "efforts": [entry.reasoning_effort.value for entry in m.supported_reasoning_efforts],
                        "default_effort": m.default_reasoning_effort.value,
                    }
                    for m in model_resp.data
                    if not m.hidden and _IDENTIFIER.fullmatch(m.model)
                ]
                efforts = []
                for m in models:
                    for eff in m["efforts"]:
                        if eff not in efforts:
                            efforts.append(eff)
                windows = []
                remaining = None
                credits_info = None
                try:
                    reply = await asyncio.wait_for(
                        asyncio.to_thread(
                            client.request, 'account/rateLimits/read', {}, response_model=GetAccountRateLimitsResponse
                        ),
                        _RPC_TIMEOUT,
                    )
                    rl = reply.rate_limits
                    if rl is not None:
                        if getattr(rl, 'plan_type', None) and (not plan or plan == 'unknown'):
                            plan = getattr(rl.plan_type, 'value', str(rl.plan_type))
                        credits = getattr(rl, 'credits', None)
                        if credits is not None:
                            credits_info = {
                                'has_credits': bool(getattr(credits, 'has_credits', False)),
                                'unlimited': bool(getattr(credits, 'unlimited', False)),
                                'balance': getattr(credits, 'balance', None),
                            }
                        slots = [('primary', rl.primary), ('secondary', rl.secondary)]
                        for fallback_kind, window in slots:
                            if not window:
                                continue
                            duration = getattr(window, 'window_duration_mins', None)
                            window_kind = self._classify_window(duration, fallback_kind)
                            resets_at = window.resets_at if (window.resets_at and window.resets_at > 0) else None
                            windows.append({
                                'window': window_kind,
                                'duration_mins': duration,
                                'remaining': round(max(0.0, 100 - window.used_percent), 2),
                                'used_percent': window.used_percent,
                                'resets_at': resets_at,
                            })
                        remaining = min((w['remaining'] for w in windows), default=None)
                except Exception:
                    pass
                return {
                    'connected': True,
                    'plan': plan,
                    'plan_label': self._format_plan_label(plan),
                    'credits': credits_info,
                    'models': models,
                    'efforts': efforts,
                    'remaining': remaining,
                    'windows': windows,
                }
        except _BridgeError as error:
            return {'connected': False, 'error': str(error), 'models': [], 'efforts': [], 'remaining': None, 'windows': []}
        except Exception:
            return {'connected': False, 'error': '无法连接本机 Codex 官方客户端。', 'models': [], 'efforts': [], 'remaining': None, 'windows': []}

    async def execute(
        self,
        prompt: str,
        model: str | None,
        effort: str | None,
        cancel: asyncio.Event,
        on_progress: Callable[[str, dict], None],
        *,
        resume_thread_id: str | None = None,
        ephemeral: bool = True,
        transcript: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        if cancel.is_set():
            return {"state": "cancelled"}
        turn_requested = False
        if transcript is None:
            transcript = []
        try:
            async with self._isolated_client() as client:
                await self._account(client)
                if cancel.is_set():
                    return {"state": "cancelled"}
                policy = {
                    "cwd": self._workspace, "sandbox": self._mode,
                    "approvalPolicy": "never", "modelProvider": "openai", "model": model,
                }
                if resume_thread_id is None:
                    load = asyncio.to_thread(client.thread_start, {**policy, "ephemeral": bool(ephemeral)})
                else:
                    load = asyncio.to_thread(client.thread_resume, resume_thread_id, {**policy, "excludeTurns": True})
                thread = await asyncio.wait_for(load, _RPC_TIMEOUT)
                sandbox = thread.sandbox.root
                expected = {'read-only': ReadOnlySandboxPolicy, 'workspace': WorkspaceWriteSandboxPolicy,
                            'full': DangerFullAccessSandboxPolicy}[self._access]
                if (
                    not isinstance(sandbox, expected)
                    or thread.approval_policy.root != AskForApprovalValue.never
                    or not os.path.samefile(thread.cwd.root, self._workspace)
                    or thread.model_provider != "openai"
                    or (resume_thread_id is not None and thread.thread.id != resume_thread_id)
                ):
                    raise _BridgeError("Codex 未确认所需的工作目录、权限和官方模型提供方。")
                thread_id = thread.thread.id
                on_progress("thread", {"thread_id": thread_id})
                if cancel.is_set():
                    return {"state": "cancelled"}
                on_progress("phase", {"phase": "starting_turn"})
                turn_requested = True
                started = await asyncio.wait_for(
                    asyncio.to_thread(
                        client.turn_start,
                        thread_id,
                        prompt,
                        {
                            "cwd": self._workspace,
                            "sandboxPolicy": self.sandbox_policy(),
                            "approvalPolicy": "never",
                            "model": model,
                            "effort": effort,
                        },
                    ),
                    _RPC_TIMEOUT,
                )
                turn_id = started.turn.id
                on_progress("turn", {"turn_id": turn_id})
                status, result, cancel_confirmed = await self._wait_for_turn(
                    client, thread_id, turn_id, cancel, on_progress, transcript
                )
        except _BridgeError as error:
            return {"state": "failed", "error": str(error), "transcript": transcript}
        except CodexRpcError as error:
            detail = sanitize_output(str(error))[:240]
            msg = f"官方 Codex 接口拒绝了任务：{detail}" if detail else "官方 Codex 接口拒绝了任务，请检查会话状态、模型与权限。"
            return {"state": "failed", "error": msg, "transcript": transcript}
        except Exception:
            if turn_requested:
                return {"state": "interrupted", "error": "Codex 连接结束，未收到终态。", "transcript": transcript}
            return {"state": "failed", "error": "Codex 未能确认任务启动。请检查登录、模型与本地客户端状态。", "transcript": transcript}

        if status == TurnStatus.completed:
            return {
                "state": "completed",
                "result": sanitize_output(result or "Codex 完成任务，未返回最终文本。"),
                "transcript": transcript,
            }
        if status == TurnStatus.interrupted:
            return {"state": "cancelled" if cancel_confirmed else "interrupted", "transcript": transcript}
        return {"state": "failed", "error": "Codex 返回任务失败。", "transcript": transcript}

    async def _wait_for_turn(
        self,
        client: CodexClient,
        thread_id: str,
        turn_id: str,
        cancel: asyncio.Event,
        on_progress: Callable[[str, dict], None],
        transcript: list[dict[str, Any]],
    ) -> tuple[TurnStatus, str | None, bool]:
        stream = asyncio.create_task(self._collect_turn(client, turn_id, on_progress, transcript))
        cancelled = asyncio.create_task(cancel.wait())
        try:
            await asyncio.wait({stream, cancelled}, return_when=asyncio.FIRST_COMPLETED)
            if stream.done():
                return (*stream.result(), False)
            on_progress("phase", {"phase": "cancelling"})
            interrupt = asyncio.create_task(asyncio.to_thread(client.turn_interrupt, thread_id, turn_id))
            try:
                status, result = await asyncio.wait_for(stream, _INTERRUPT_TIMEOUT)
                return status, result, True
            finally:
                interrupt.cancel()
                await asyncio.gather(interrupt, return_exceptions=True)
        finally:
            cancelled.cancel()
            if not stream.done():
                # Unblock any thread waiting inside MessageRouter._turn_condition.wait()
                # before awaiting stream cleanup, preventing deadlock prior to client.close().
                try:
                    client.unregister_turn_notifications(turn_id)
                except Exception:
                    pass
                stream.cancel()
            await asyncio.gather(cancelled, stream, return_exceptions=True)

    @staticmethod
    async def _collect_turn(
        client: CodexClient,
        turn_id: str,
        on_progress: Callable[[str, dict], None],
        transcript: list[dict[str, Any]],
    ) -> tuple[TurnStatus, str | None]:
        final = fallback = last_phase = None
        try:
            while True:
                event = await asyncio.to_thread(client.next_turn_notification, turn_id)
                phase = _PROGRESS_PHASES.get(event.method)
                item = event.payload
                if isinstance(item, ItemStartedNotification) and item.turn_id == turn_id:
                    if item.item.root.type == "commandExecution":
                        phase = "executing_command"
                if phase and phase != last_phase:
                    on_progress("phase", {"phase": phase})
                    last_phase = phase
                if isinstance(item, ItemCompletedNotification) and item.turn_id == turn_id:
                    entry = item.item.root
                    now = time.time()
                    if isinstance(entry, ReasoningThreadItem) and entry.summary:
                        if len(transcript) < 200:
                            transcript.append({
                                "role": "reasoning",
                                "text": sanitize_output("\n".join(entry.summary)),
                                "time": now,
                            })
                    elif isinstance(entry, CommandExecutionThreadItem):
                        if len(transcript) < 200:
                            transcript.append({
                                "role": "command",
                                "command": sanitize_output(entry.command),
                                "exit_code": entry.exit_code,
                                "output": sanitize_output((entry.aggregated_output or "")[:4000]),
                                "duration_ms": entry.duration_ms,
                                "time": now,
                            })
                    elif isinstance(entry, FileChangeThreadItem):
                        if len(transcript) < 200:
                            files = [str(getattr(c, "path", c)) for c in (entry.changes or [])[:50]]
                            transcript.append({"role": "file_change", "files": files, "time": now})
                    elif isinstance(entry, AgentMessageThreadItem):
                        phase_name = entry.phase.value if entry.phase else "message"
                        if entry.text and len(transcript) < 200:
                            transcript.append({
                                "role": "assistant",
                                "phase": phase_name,
                                "text": sanitize_output(entry.text),
                                "time": now,
                            })
                        if entry.phase == MessagePhase.final_answer:
                            final = entry.text
                        elif entry.phase is None:
                            fallback = entry.text
                if isinstance(item, TurnCompletedNotification) and item.turn.id == turn_id:
                    return item.turn.status, final or fallback
        finally:
            client.unregister_turn_notifications(turn_id)
