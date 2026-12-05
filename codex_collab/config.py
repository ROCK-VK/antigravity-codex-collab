"""Persistent plugin configuration for Plan A / Plan B single-account collaboration."""

import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Literal

from pydantic import BaseModel, Field, ValidationError, field_validator


Mode = Literal['auto']
Language = Literal['zh-CN', 'en']
CodexAccess = Literal['read-only', 'workspace', 'full']
SimpleAccess = Literal['read-only', 'full']
_CODEX_EXECUTORS = frozenset({'codex', 'sol'})
_AGY_EXECUTORS = frozenset({'antigravity', 'agy', 'hydrogen'})
_NATIVE_EXECUTORS = frozenset({'native', 'main', 'neon'})
_VALID_EXECUTORS = _CODEX_EXECUTORS | _AGY_EXECUTORS | _NATIVE_EXECUTORS | {'auto'}

TASK_TYPES = [
    {'id': 'bug', 'label': '缺陷排查与修复', 'group': 'complex'},
    {'id': 'complex', 'label': '复杂开发与重构', 'group': 'complex'},
    {'id': 'architecture', 'label': '架构设计与方案', 'group': 'complex'},
    {'id': 'review', 'label': '代码审查与核查', 'group': 'complex'},
    {'id': 'refactor', 'label': '跨文件深度重构', 'group': 'complex'},
    {'id': 'simple', 'label': '简单改动与小修', 'group': 'simple'},
    {'id': 'docs', 'label': '文档与注释编写', 'group': 'simple'},
    {'id': 'test', 'label': '常规单元测试', 'group': 'simple'},
]

FALLBACK_CATALOG = {
    'codex': {
        'models': [
            {'id': 'gpt-6.2-sol', 'name': 'GPT-6.2 Sol', 'efforts': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], 'default_effort': 'high'},
            {'id': 'gpt-6.2-astra', 'name': 'GPT-6.2 Astra', 'efforts': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], 'default_effort': 'high'},
            {'id': 'gpt-6.1-sol', 'name': 'GPT-6.1 Sol', 'efforts': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], 'default_effort': 'high'},
            {'id': 'gpt-6.1-terra', 'name': 'GPT-6.1 Terra', 'efforts': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], 'default_effort': 'high'},
            {'id': 'gpt-6-sol', 'name': 'GPT-6 Sol', 'efforts': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], 'default_effort': 'medium'},
            {'id': 'gpt-6-luna', 'name': 'GPT-6 Luna', 'efforts': ['low', 'medium', 'high', 'xhigh', 'max'], 'default_effort': 'medium'},
        ],
        'efforts': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    },
    'antigravity': {
        'models': [
            {'id': 'gemini-4-hydrogen', 'name': 'Gemini 4 Hydrogen', 'efforts': ['low', 'medium', 'high', 'xhigh'], 'default_effort': 'high'},
            {'id': 'gemini-4-neon', 'name': 'Gemini 4 Neon', 'efforts': ['low', 'medium', 'high', 'xhigh'], 'default_effort': 'high'},
            {'id': 'gemini-4-carbon', 'name': 'Gemini 4 Carbon', 'efforts': ['low', 'medium', 'high', 'xhigh'], 'default_effort': 'high'},
            {'id': 'gemini-pro-orchestrator-neon', 'name': 'Orchestrator (Neon)', 'efforts': ['low', 'medium', 'high', 'xhigh'], 'default_effort': 'high'},
            {'id': 'claude-opus-5-5', 'name': 'Claude Opus 5.5', 'efforts': ['low', 'medium', 'high', 'xhigh'], 'default_effort': 'high'},
            {'id': 'claude-sonnet-5-5', 'name': 'Claude Sonnet 5.5', 'efforts': ['low', 'medium', 'high', 'xhigh'], 'default_effort': 'high'},
        ],
        'efforts': ['low', 'medium', 'high', 'xhigh'],
    },
}


class CollabConfig(BaseModel):
    enabled: bool = True
    mode: Mode = 'auto'
    language: Language = 'zh-CN'
    codex_model: str = Field(default='gpt-6.2-sol', min_length=1, max_length=100)
    codex_effort: str = Field(default='high', min_length=1, max_length=40)
    codex_access: CodexAccess = 'full'
    simple_model: str = Field(default='gemini-4-hydrogen', min_length=1, max_length=100)
    simple_effort: str = Field(default='high', min_length=1, max_length=40)
    simple_access: SimpleAccess = 'full'
    sync_codex_history: bool = False
    timeout: int = Field(default=300, ge=15, le=900)
    default_workspace: str = ''
    complex_types: list[str] = Field(default_factory=lambda: ['bug', 'complex', 'architecture', 'review', 'refactor'])
    simple_types: list[str] = Field(default_factory=lambda: ['simple', 'docs', 'test'])

    @field_validator('language', mode='before')
    @classmethod
    def _normalize_language(cls, value: object) -> str:
        raw = str(value or '').strip().lower()
        if raw.startswith('en'):
            return 'en'
        return 'zh-CN'

    @field_validator('mode', mode='before')
    @classmethod
    def _normalize_legacy_mode(cls, value: object) -> str:
        if value in {'plan_a', 'plan_b', 'auto', None, ''}:
            return 'auto'
        return str(value)

    @field_validator('default_workspace')
    @classmethod
    def _validate_default_workspace(cls, value: str) -> str:
        cleaned = (value or '').strip()
        if cleaned and not Path(cleaned).is_absolute():
            raise ValueError('默认项目目录必须填写本机绝对路径或留空。')
        return cleaned

    def adaptive_profile(self, host_model: str | None = None) -> Literal['orchestrator', 'standalone']:
        """Adaptive profile: Orchestrator uses native simple execution; standalone models use local agy acp."""
        name = (host_model or '').strip().casefold()
        if not name or 'orchestrator' in name:
            return 'orchestrator'
        return 'standalone'

    def resolve_route(self, task_type: str, executor: str | None = None,
                      model: str | None = None, effort: str | None = None,
                      host_model: str | None = None) -> tuple[str, str | None, str | None]:
        """Resolve (executor, model, effort). executor is 'codex', 'antigravity', or 'native'."""
        chosen = (executor or '').strip().casefold()
        if chosen and chosen not in _VALID_EXECUTORS:
            raise ValueError(f'不支持的执行通道：{executor}（可选：auto、codex、antigravity、native）。')
        if chosen in _CODEX_EXECUTORS:
            return 'codex', (model or self.codex_model), (effort or self.codex_effort)
        if chosen in _AGY_EXECUTORS:
            return 'antigravity', (model or self.simple_model), (effort or self.simple_effort)
        if chosen in _NATIVE_EXECUTORS:
            return 'native', None, None

        kind = (task_type or 'complex').strip().casefold()
        if kind in {t.casefold() for t in self.simple_types}:
            if self.adaptive_profile(host_model) == 'standalone':
                return 'antigravity', (model or self.simple_model), (effort or self.simple_effort)
            return 'native', None, None
        return 'codex', (model or self.codex_model), (effort or self.codex_effort)


def format_validation_error(exc: Exception) -> str:
    """Turn Pydantic ValidationError into concise Chinese feedback."""
    if not isinstance(exc, ValidationError):
        return str(exc)
    field_names = {
        'mode': '协作模式',
        'codex_model': 'Codex 模型',
        'codex_effort': 'Codex 思考强度',
        'codex_access': 'Codex 权限',
        'simple_model': '简单任务模型',
        'simple_effort': '简单任务思考强度',
        'simple_access': 'Antigravity 权限',
        'timeout': '超时时间（15–900 秒）',
        'default_workspace': '默认项目目录',
    }
    messages = []
    for err in exc.errors():
        loc = '.'.join(str(part) for part in err.get('loc', ()))
        label = field_names.get(loc, loc or '参数')
        msg = str(err.get('msg', '格式无效')).removeprefix('Value error, ').strip()
        if 'greater than or equal to' in msg or 'less than or equal to' in msg:
            messages.append(f'{label}超出允许范围')
        else:
            messages.append(f'{label}无效：{msg}')
    return '；'.join(messages) if messages else '配置参数无效。'


def default_data_dir() -> Path:
    return Path(os.environ.get('LOCALAPPDATA') or Path.home()) / 'AgentCollab' / 'codex-collab'


def config_path(data_dir: Path) -> Path:
    return data_dir / 'config.json'


def load_config(data_dir: Path) -> CollabConfig:
    path = config_path(data_dir)
    if path.is_file():
        raw = path.read_bytes()
        try:
            return CollabConfig.model_validate_json(raw)
        except ValueError:
            corrupt = path.with_suffix('.corrupt.json')
            try:
                os.replace(path, corrupt)
            except OSError:
                pass
            return CollabConfig()
    return CollabConfig()


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp: Path | None = None
    try:
        with NamedTemporaryFile(dir=path.parent, prefix='.codex-collab-', delete=False) as stream:
            temp = Path(stream.name)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
        temp = None
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def save_config(data_dir: Path, cfg: CollabConfig) -> CollabConfig:
    validated = CollabConfig.model_validate(cfg.model_dump())
    atomic_write(config_path(data_dir), (validated.model_dump_json(indent=2) + '\n').encode('utf-8'))
    return validated
