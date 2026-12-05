import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod/v4';
import { renderMarkdown, toFileUri } from './markdown';

interface QuotaWindow {
  window?: string;
  id?: string;
  duration_mins?: number;
  remaining?: number | null;
  resets_at?: number | null;
}

interface ModelEntry {
  id: string;
  name?: string;
  default?: boolean;
  efforts?: string[];
  default_effort?: string;
}

interface ProviderInfo {
  connected?: boolean | null;
  plan?: string | null;
  error?: string | null;
  models: ModelEntry[];
  efforts: string[];
  remaining?: number | null;
  windows?: QuotaWindow[];
}

interface ConfigState {
  enabled: boolean;
  mode: 'auto';
  codex_model: string;
  codex_effort: string;
  codex_access: 'read-only' | 'workspace' | 'full';
  simple_model: string;
  simple_effort: string;
  simple_access: 'read-only' | 'full';
  sync_codex_history: boolean;
  timeout: number;
  default_workspace: string;
  complex_types: string[];
  simple_types: string[];
}

interface TaskRecord {
  id: string;
  prompt: string;
  workspace: string;
  task_type: string;
  executor: 'codex' | 'antigravity';
  model?: string | null;
  effort?: string | null;
  access?: string;
  state: string;
  phase?: string;
  created?: number | null;
  started?: number | null;
  updated?: number | null;
  elapsed?: number | null;
  result?: string;
  error?: string | null;
  notice?: string;
  ephemeral?: boolean;
  has_transcript?: boolean;
  transcript_file?: string;
  codex_link?: string;
  events?: Array<{ time: number; phase: string }>;
}

interface TranscriptEntry {
  role: 'reasoning' | 'command' | 'file_change' | 'assistant';
  phase?: string;
  text?: string;
  command?: string;
  exit_code?: number | null;
  output?: string;
  duration_ms?: number | null;
  files?: string[];
  time?: number;
}

interface TranscriptTurn {
  turn: number;
  task_id: string;
  time: number;
  executor: string;
  model?: string | null;
  effort?: string | null;
  ephemeral?: boolean;
  prompt: string;
  entries: TranscriptEntry[];
  result?: string | null;
  error?: string | null;
}

interface TranscriptDoc {
  task_id: string;
  file?: string;
  turns: TranscriptTurn[];
}

interface DashboardState {
  version: string;
  config: ConfigState;
  official: {
    checked_at?: number | null;
    codex: ProviderInfo;
    google: ProviderInfo;
  };
  task_types: Array<{ id: string; label: string; group: string }>;
  diagnostics: Record<string, string | null>;
  tasks: TaskRecord[];
  selected_task?: TaskRecord | null;
  error?: string;
  last_action_result?: Record<string, unknown>;
}

const EFFORT_LABELS: Record<string, string> = {
  low: '低 · 快速响应',
  medium: '中 · 均衡',
  high: '高 · 推荐',
  xhigh: '极高 · 深度推理',
  max: '最大 · 重度任务',
  ultra: '极致 · 最深推理',
};

const STATE_LABELS: Record<string, string> = {
  running: '运行中',
  cancelling: '取消中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
};

const PHASE_LABELS: Record<string, string> = {
  preparing: '准备环境',
  starting_turn: '启动会话',
  thinking: '深度思考',
  executing_command: '执行命令',
  executing_tool: '调用工具',
  responding: '生成回复',
  cancelling: '正在取消',
  deadline_reached: '已达超时上限',
  server_restarted: '服务重启中断',
  server_stopped: '服务停止中断',
  runtime_error: '运行异常',
};

const TERMINAL_STATES = new Set(['completed', 'failed', 'cancelled', 'interrupted']);

const app = new App({ name: 'codex-collab', version: '1.0.0' }, {});

let state: DashboardState | null = null;
let activeTab: 'tasks' | 'settings' | 'routing' = 'tasks';
let detailTab: 'result' | 'transcript' | 'events' = 'result';
let taskFilter: 'all' | 'running' | 'completed' | 'issue' = 'all';
let selectedTaskId: string | null = null;

const taskDetailCache = new Map<string, TaskRecord>();
const transcriptCache = new Map<string, TranscriptDoc>();
const MAX_CACHE_ENTRIES = 20;
let loadingDetailFor: string | null = null;
let loadingTranscriptFor: string | null = null;
let mutationEpoch = 0;
let transcriptEpoch = 0;

function setBoundedCache<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

let probing = false;
let actionBusy = false;
let busyMessage = '';
let errorMessage = '';
let noticeTimer: number | null = null;

let modalOpen = false;
let followUpTaskId: string | null = null;
let modalBusy = false;
let modalError = '';

let pollTimer: number | null = null;
let pollingInFlight = false;

function esc(raw: unknown): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function setNotice(msg: string, autoClearMs = 3500): void {
  if (noticeTimer !== null) {
    window.clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  busyMessage = msg;
  if (msg && autoClearMs > 0) {
    noticeTimer = window.setTimeout(() => {
      noticeTimer = null;
      if (busyMessage === msg) {
        busyMessage = '';
        renderMain();
      }
    }, autoClearMs);
  }
}

function clearMessages(): void {
  if (noticeTimer !== null) {
    window.clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  busyMessage = '';
  errorMessage = '';
}

function formatEffort(effort: string): string {
  const label = EFFORT_LABELS[effort];
  return label ? `${effort}（${label}）` : effort;
}

function formatPercent(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '未知';
  return `${Math.round(val)}%`;
}

function formatReset(ts: number | null | undefined, remaining: number | null | undefined): string {
  if (!ts || ts <= 0) {
    if (remaining !== null && remaining !== undefined && remaining >= 100) {
      return '满额，未开始计窗';
    }
    return '重置时间未知';
  }
  const date = new Date(ts * 1000);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const deltaSec = Math.floor(ts - Date.now() / 1000);
  if (deltaSec <= 0) return `${mm}-${dd} ${hh}:${mi}（即将重置）`;
  const days = Math.floor(deltaSec / 86400);
  const hours = Math.floor((deltaSec % 86400) / 3600);
  const mins = Math.max(1, Math.floor((deltaSec % 3600) / 60));
  const span = days > 0 ? `${days}天${hours}小时后` : hours > 0 ? `${hours}小时${mins}分后` : `${mins}分钟后`;
  return `${mm}-${dd} ${hh}:${mi}（约 ${span}）`;
}

function formatElapsed(task: TaskRecord): string {
  if (task.elapsed != null) return `${task.elapsed}s`;
  if (task.started) {
    const sec = Math.max(0, Math.floor(Date.now() / 1000 - task.started));
    return `已运行 ${sec}s`;
  }
  return '进行中';
}

function splitWindows(info: ProviderInfo | undefined): { fiveHour?: QuotaWindow; weekly?: QuotaWindow } {
  const list = info?.windows || [];
  let fiveHour: QuotaWindow | undefined;
  let weekly: QuotaWindow | undefined;
  const rest: QuotaWindow[] = [];
  for (const w of list) {
    const k = String(w.window || '').toLowerCase();
    const wid = String(w.id || '').toLowerCase();
    const dur = w.duration_mins;
    if (k === '5h' || wid.endsWith('-5h') || (typeof dur === 'number' && dur > 0 && dur <= 360)) {
      fiveHour = w;
    } else if (k === 'weekly' || wid.endsWith('-weekly') || (typeof dur === 'number' && dur >= 1440)) {
      weekly = w;
    } else {
      rest.push(w);
    }
  }
  if ((!fiveHour || !weekly) && rest.length) {
    rest.sort((a, b) => (a.resets_at ?? Infinity) - (b.resets_at ?? Infinity));
    if (!fiveHour) fiveHour = rest.shift();
    if (!weekly) weekly = rest.shift();
  }
  return { fiveHour, weekly };
}

function getEffortsFor(provider: 'codex' | 'antigravity', modelId: string): string[] {
  const info = provider === 'codex' ? state?.official.codex : state?.official.google;
  const matched = info?.models.find((m) => m.id === modelId);
  if (matched?.efforts && matched.efforts.length) return matched.efforts;
  if (info?.efforts && info.efforts.length) return info.efforts;
  return provider === 'codex'
    ? ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
    : ['low', 'medium', 'high', 'xhigh'];
}

function renderQuotaCard(title: string, subtitle: string, info: ProviderInfo | undefined): string {
  const { fiveHour, weekly } = splitWindows(info);
  let statusText = '未探测';
  let dotClass = '';
  if (probing) {
    statusText = '刷新中';
    dotClass = 'busy';
  } else if (info?.connected === true) {
    statusText = info.plan ? `已连接 (${info.plan})` : '已连接';
    dotClass = 'ok';
  } else if (info?.connected === false) {
    statusText = '不可用';
    dotClass = 'err';
  }

  const row = (label: string, win?: QuotaWindow) => {
    const rem = win?.remaining;
    const pct = rem === null || rem === undefined ? 0 : Math.max(0, Math.min(100, rem));
    const fillClass = rem !== null && rem !== undefined && rem < 20 ? 'err' : rem !== null && rem !== undefined && rem < 50 ? 'warn' : '';
    const resetText = rem === null || rem === undefined
      ? (probing ? '正在查询官方额度...' : '等待刷新')
      : `重置：${formatReset(win?.resets_at, rem)}`;
    return `
      <div class="quota-row">
        <span class="quota-label">${label}</span>
        <div class="bar-track"><div class="bar-fill ${fillClass}" style="width:${pct}%"></div></div>
        <span class="quota-pct">${formatPercent(rem)}</span>
        <div class="quota-reset">${esc(resetText)}</div>
      </div>
    `;
  };

  const errHtml = !probing && info?.connected === false && info.error
    ? `<div class="quota-error">${esc(info.error)}</div>`
    : '';

  return `
    <div class="card">
      <div class="quota-head">
        <div>
          <span class="quota-title">${esc(title)}</span>
          <span class="quota-sub">${esc(subtitle)}</span>
        </div>
        <span class="status-tag"><span class="dot ${dotClass}"></span>${esc(statusText)}</span>
      </div>
      ${row('5 小时额度', fiveHour)}
      ${row('周额度', weekly)}
      ${errHtml}
    </div>
  `;
}

async function loadTaskDetail(taskId: string): Promise<void> {
  if (loadingDetailFor === taskId) return;
  loadingDetailFor = taskId;
  try {
    const res = await app.callServerTool({ name: 'ui_get_task', arguments: { task_id: taskId } });
    const detail = res.structuredContent as TaskRecord | undefined;
    if (!res.isError && detail && detail.id) {
      setBoundedCache(taskDetailCache, detail.id, detail);
    }
  } catch {
    // Fallback to summary fields already in state.tasks.
  } finally {
    if (loadingDetailFor === taskId) {
      loadingDetailFor = null;
    }
    renderMain();
  }
}

async function loadTranscript(taskId: string): Promise<void> {
  if (loadingTranscriptFor === taskId) return;
  loadingTranscriptFor = taskId;
  const reqEpoch = transcriptEpoch;
  try {
    const res = await app.callServerTool({ name: 'ui_get_transcript', arguments: { task_id: taskId } });
    const doc = res.structuredContent as TranscriptDoc | undefined;
    if (!res.isError && doc && Array.isArray(doc.turns) && reqEpoch === transcriptEpoch) {
      setBoundedCache(transcriptCache, taskId, doc);
    }
  } catch {
    // Fallback rendering uses task fields directly.
  } finally {
    if (loadingTranscriptFor === taskId) {
      loadingTranscriptFor = null;
    }
    renderMain();
  }
}

const auxPaneResultSchema = z.object({ isError: z.boolean().optional() }).passthrough();

async function openLocalPath(filePath: string, forceFolder = false): Promise<void> {
  if (!filePath) return;
  if (!forceFolder) {
    try {
      const res = await app.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri: toFileUri(filePath) },
        },
        auxPaneResultSchema,
      );
      if (!res?.isError) {
        return;
      }
    } catch {
      // Fallback to OS folder reveal via server tool when host surface lacks aux_pane.
    }
  }
  try {
    const res = await app.callServerTool({ name: 'ui_open_path', arguments: { path: filePath } });
    if (res.isError) {
      const data = res.structuredContent as { error?: string } | undefined;
      errorMessage = data?.error || `无法打开路径：${filePath}`;
      renderMain();
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : `无法打开路径：${filePath}`;
    renderMain();
  }
}

function getMergedSelectedTask(summary: TaskRecord): TaskRecord {
  const cached = taskDetailCache.get(summary.id);
  if (!cached) return summary;
  return { ...cached, ...summary, result: cached.result, events: cached.events, notice: cached.notice, codex_link: cached.codex_link, transcript_file: cached.transcript_file };
}

function renderTranscriptBody(selected: TaskRecord): string {
  const doc = transcriptCache.get(selected.id);
  if (!doc && loadingTranscriptFor === selected.id) {
    return '<div class="empty">正在读取本地对话存档...</div>';
  }
  const turns: TranscriptTurn[] = doc?.turns || [{
    turn: 1,
    task_id: selected.id,
    time: selected.updated || selected.created || Date.now() / 1000,
    executor: selected.executor,
    model: selected.model,
    effort: selected.effort,
    ephemeral: selected.ephemeral,
    prompt: selected.prompt,
    entries: selected.result ? [{ role: 'assistant', phase: 'final_answer', text: selected.result }] : [],
    result: selected.result,
    error: selected.error,
  }];
  const syncLabel = selected.executor === 'antigravity'
    ? '本机 Antigravity ACP · 本地存档'
    : selected.ephemeral === false
      ? '已同步到 Codex 客户端'
      : '仅本地存档（未同步到 Codex 客户端）';
  const fileLabel = doc?.file || selected.transcript_file || '任务完成后自动生成本地存档';

  const turnCards = turns.map((turn) => {
    const dt = turn.time ? new Date(turn.time * 1000).toLocaleString('zh-CN', { hour12: false }) : '';
    const blocks: string[] = [
      `<div class="msg-block user"><div class="msg-role">指令</div><pre class="msg-text">${esc(turn.prompt)}</pre></div>`,
    ];
    let hasFinalReply = false;
    for (const entry of turn.entries || []) {
      if (entry.role === 'assistant' && entry.text) {
        const isCommentary = entry.phase === 'commentary';
        const label = isCommentary ? '过程说明' : '模型回复';
        if (!isCommentary) hasFinalReply = true;
        blocks.push(`<div class="msg-block"><div class="msg-role">${label}</div>${renderMarkdown(entry.text, selected.workspace)}</div>`);
      }
    }
    if (!hasFinalReply && turn.result) {
      blocks.push(`<div class="msg-block"><div class="msg-role">模型回复</div>${renderMarkdown(turn.result, selected.workspace)}</div>`);
    }
    if (turn.error) {
      blocks.push(`<div class="msg-block"><div class="msg-role">错误信息</div><pre class="msg-text">${esc(turn.error)}</pre></div>`);
    }
    return `
      <div class="turn-card">
        <div class="turn-head">
          <span>第 ${turn.turn} 轮 · ${esc(turn.executor)} · ${esc(turn.model || '默认')} / ${esc(turn.effort || '默认')}</span>
          <span>${esc(dt)}</span>
        </div>
        ${blocks.join('')}
      </div>
    `;
  }).join('');

  return `
    <div class="transcript-meta">${esc(syncLabel)} ｜ 本地存档：${esc(fileLabel)}</div>
    ${turnCards}
  `;
}

function renderTasksTab(): string {
  if (!state) return '<div class="empty">正在加载...</div>';
  const tasks = state.tasks.filter((t) => {
    if (taskFilter === 'running') return t.state === 'running' || t.state === 'cancelling';
    if (taskFilter === 'completed') return t.state === 'completed';
    if (taskFilter === 'issue') return ['failed', 'cancelled', 'interrupted'].includes(t.state);
    return true;
  });

  // Only select from the currently filtered task list so hidden tasks never show stale detail.
  const selectedSummary = tasks.find((t) => t.id === selectedTaskId) || tasks[0] || null;
  if (selectedSummary && selectedSummary.id !== selectedTaskId) {
    selectedTaskId = selectedSummary.id;
  }
  const selected = selectedSummary ? getMergedSelectedTask(selectedSummary) : null;

  const filterBtns = [
    ['all', `全部 (${state.tasks.length})`],
    ['running', '进行中'],
    ['completed', '已完成'],
    ['issue', '异常 / 中断'],
  ].map(([id, label]) => `
    <button class="pill-btn ${taskFilter === id ? 'active' : ''}" data-filter="${id}">${esc(label)}</button>
  `).join('');

  const listHtml = tasks.length
    ? tasks.map((t) => {
        const badgeCls = t.state === 'completed' ? 'ok' : ['running', 'cancelling'].includes(t.state) ? 'busy' : ['failed', 'interrupted'].includes(t.state) ? 'err' : '';
        const execLabel = t.executor === 'codex' ? 'Codex' : 'Antigravity';
        const phaseText = !TERMINAL_STATES.has(t.state) && t.phase ? ` · ${PHASE_LABELS[t.phase] || t.phase}` : '';
        return `
          <div class="task-item ${selected?.id === t.id ? 'selected' : ''}" data-task-id="${esc(t.id)}">
            <div>
              <div class="task-prompt">${esc(t.prompt.slice(0, 96))}</div>
              <div class="task-meta">${esc(t.task_type)} · ${execLabel} · ${esc(t.model || '默认')} / ${esc(t.effort || '默认')} · ${esc(formatElapsed(t))}${esc(phaseText)}</div>
            </div>
            <span class="state-badge ${badgeCls}">${esc(STATE_LABELS[t.state] || t.state)}</span>
          </div>
        `;
      }).join('')
    : '<div class="empty">暂无匹配任务。日常简单任务在 Antigravity 对话中直接完成；复杂开发与修 Bug 会记录在此。</div>';

  let detailHtml = '';
  if (selected) {
    const canCancel = selected.state === 'running' || selected.state === 'cancelling';
    const isTerminal = TERMINAL_STATES.has(selected.state);
    const canFollow = selected.state === 'completed' || selected.state === 'cancelled';
    const detailLoading = loadingDetailFor === selected.id && !taskDetailCache.has(selected.id);

    let bodyContent = '';
    if (detailLoading && detailTab !== 'transcript') {
      bodyContent = '<div class="empty">正在读取任务详情...</div>';
    } else if (detailTab === 'result') {
      const metaItems = [
        `<div>项目目录：<a class="md-file-link" href="#" data-file-path="${esc(selected.workspace)}" data-force-folder="1" title="点击在文件夹中打开项目目录">${esc(selected.workspace)}</a></div>`,
        `<div>任务类型：${esc(selected.task_type)} ｜ 执行器：${esc(selected.executor)} ｜ 模型：${esc(selected.model || '默认')} ｜ 思考强度：${esc(selected.effort || '默认')}</div>`,
        selected.codex_link ? `<div>Codex 会话：${esc(selected.codex_link)}</div>` : '',
        selected.notice ? `<div class="result-note">提示：${esc(selected.notice)}</div>` : '',
        selected.error ? `<div class="result-err">错误：${esc(selected.error)}</div>` : '',
      ].filter(Boolean).join('');
      const answerHtml = selected.result
        ? renderMarkdown(selected.result, selected.workspace)
        : `<div class="empty" style="padding:14px 8px">${canCancel ? '任务正在执行中，完成后显示结果...' : '暂无回复文本。'}</div>`;
      bodyContent = `
        <div class="result-meta">${metaItems}</div>
        <div class="md-scroll-box" data-scroll-key="detail-result">${answerHtml}</div>
      `;
    } else if (detailTab === 'events') {
      const events = (selected.events || []).map((ev) => {
        const dt = new Date(ev.time * 1000).toTimeString().slice(0, 8);
        const label = PHASE_LABELS[ev.phase] ? `${ev.phase}（${PHASE_LABELS[ev.phase]}）` : ev.phase;
        return `${dt}  ${label}`;
      }).join('\n') || '暂无事件记录。';
      bodyContent = `<pre class="code-block" data-scroll-key="detail-events">${esc(events)}</pre>`;
    } else {
      bodyContent = renderTranscriptBody(selected);
    }

    detailHtml = `
      <div class="detail-box">
        <div class="detail-actions">
          <button class="btn btn-sm" data-action="follow_up" ${canFollow && !actionBusy ? '' : 'disabled'}>继续会话</button>
          <button class="btn btn-sm" data-action="retry" ${isTerminal && !actionBusy ? '' : 'disabled'}>重试</button>
          <button class="btn btn-sm btn-danger" data-action="cancel" ${canCancel && !actionBusy ? '' : 'disabled'}>取消</button>
        </div>
        <div class="tabs" style="margin-top:0;margin-bottom:10px">
          <button class="tab-btn ${detailTab === 'result' ? 'active' : ''}" data-detail="result">执行结果</button>
          <button class="tab-btn ${detailTab === 'transcript' ? 'active' : ''}" data-detail="transcript">对话记录</button>
          <button class="tab-btn ${detailTab === 'events' ? 'active' : ''}" data-detail="events">事件记录</button>
        </div>
        ${bodyContent}
      </div>
    `;
  }

  return `
    <div class="filter-row">
      <div class="filter-pills">${filterBtns}</div>
      <button class="btn btn-sm" id="btn-refresh-tasks">刷新任务</button>
    </div>
    <div class="task-list" data-scroll-key="task-list">${listHtml}</div>
    ${detailHtml}
  `;
}

function renderSettingsTab(): string {
  if (!state) return '';
  const cfg = state.config;
  const codexModels = state.official.codex.models;
  const agyModels = state.official.google.models;
  const codexEfforts = getEffortsFor('codex', cfg.codex_model);
  const simpleEfforts = getEffortsFor('antigravity', cfg.simple_model);

  const renderOptions = (items: Array<{ value: string; label: string }>, current: string) => {
    const exists = items.some((i) => i.value === current);
    const list = exists ? items : [{ value: current, label: current }, ...items];
    return list.map((i) => `<option value="${esc(i.value)}" ${i.value === current ? 'selected' : ''}>${esc(i.label)}</option>`).join('');
  };

  const pausedNotice = !cfg.enabled
    ? `<div class="notice-bar warn" style="margin-top:0;margin-bottom:12px"><span>自动协作当前已关闭（主大脑将自行处理全部任务）。点击右上角「自动协作：已关闭」可随时恢复。</span></div>`
    : '';

  return `
    ${pausedNotice}
    <div class="card-soft">
      <h4 class="section-title">自适应协作模式</h4>
      <p class="section-sub" style="margin-bottom:0">Antigravity 选择 Orchestrator 时简单活原生自动处理、复杂活派 Codex；选择任意单独模型时简单活自动走本机 agy acp、复杂活派 Codex。</p>
    </div>

    <div class="section-grid">
      <div class="card">
        <h4 class="section-title">复杂任务模型（Codex / ChatGPT Plus）</h4>
        <p class="section-sub">负责 bug、complex、architecture、review、refactor 类型任务</p>
        <div class="field">
          <label class="field-label">Codex 模型</label>
          <select class="select" id="cfg-codex-model">
            ${renderOptions(codexModels.map((m) => ({ value: m.id, label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id })), cfg.codex_model)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">思考强度（推理等级）</label>
          <select class="select" id="cfg-codex-effort">
            ${renderOptions(codexEfforts.map((e) => ({ value: e, label: formatEffort(e) })), cfg.codex_effort)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">Codex 工作区权限</label>
          <select class="select" id="cfg-codex-access">
            ${renderOptions([
              { value: 'full', label: 'full · 完全访问（可运行测试与修改）' },
              { value: 'workspace', label: 'workspace · 仅限当前工作区读写' },
              { value: 'read-only', label: 'read-only · 只读分析' },
            ], cfg.codex_access)}
          </select>
        </div>
      </div>

      <div class="card">
        <h4 class="section-title">简单任务模型（本机 agy acp / Google AI Pro）</h4>
        <p class="section-sub">Antigravity 选择非 Orchestrator 的单独模型时，简单任务自动使用以下配置</p>
        <div class="field">
          <label class="field-label">简单任务模型</label>
          <select class="select" id="cfg-simple-model">
            ${renderOptions(agyModels.map((m) => ({ value: m.id, label: m.name ? `${m.name} (${m.id})` : m.id })), cfg.simple_model)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">思考强度（thought_level）</label>
          <select class="select" id="cfg-simple-effort">
            ${renderOptions(simpleEfforts.map((e) => ({ value: e, label: formatEffort(e) })), cfg.simple_effort)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">Antigravity ACP 权限</label>
          <select class="select" id="cfg-simple-access">
            ${renderOptions([
              { value: 'full', label: 'full · 完全访问（受信项目）' },
              { value: 'read-only', label: 'read-only · 只读与 Plan 模式' },
            ], cfg.simple_access)}
          </select>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <h4 class="section-title">工作区与执行边界</h4>
      <div class="section-grid" style="margin-top:8px">
        <div class="field">
          <label class="field-label">默认项目绝对路径（可选）</label>
          <input class="input" id="cfg-workspace" value="${esc(cfg.default_workspace)}" placeholder="例如 D:\\Projects\\MyApp 或 /Users/you/my-app" />
        </div>
        <div class="field">
          <label class="field-label">单任务超时时间（秒，15–900）</label>
          <input class="input" id="cfg-timeout" type="number" min="15" max="900" value="${cfg.timeout}" />
        </div>
      </div>
      <div class="inline-row" style="justify-content:space-between;margin-top:10px">
        <label class="checkbox-row">
          <input type="checkbox" id="cfg-no-sync" ${!cfg.sync_codex_history ? 'checked' : ''} />
          <span>不写入 Codex 客户端会话列表（使用临时会话，完整对话记录仅存本地插件内查看，勾选即时生效）</span>
        </label>
        <button class="btn btn-primary" id="btn-save-general">保存路径与超时</button>
      </div>
    </div>
  `;
}

function renderRoutingTab(): string {
  if (!state) return '';
  const cfg = state.config;
  const rows = state.task_types.map((t) => {
    const isSimple = cfg.simple_types.includes(t.id);
    let target = '';
    let modelStr = '';
    if (!cfg.enabled) {
      target = '已关闭自动协作';
      modelStr = '由当前 Antigravity 模型自行处理';
    } else if (!isSimple) {
      target = 'Codex（ChatGPT Plus）';
      modelStr = `${cfg.codex_model} / ${cfg.codex_effort}`;
    } else {
      target = '自适应（Orchestrator→原生 / 单模型→agy acp）';
      modelStr = `单模型时用 ${cfg.simple_model} / ${cfg.simple_effort}`;
    }
    return `
      <tr>
        <td><strong>${esc(t.id)}</strong></td>
        <td>${esc(t.label)}</td>
        <td>${esc(target)}</td>
        <td>${esc(modelStr)}</td>
      </tr>
    `;
  }).join('');

  const diagRows = Object.entries(state.diagnostics).map(([k, v]) => `
    <tr>
      <td>${esc(k)}</td>
      <td>${esc(v || '未检测到')}</td>
    </tr>
  `).join('');

  const modeHeading = !cfg.enabled ? '已关闭自动协作' : '自适应模式';

  return `
    <div class="card">
      <h4 class="section-title">三层分工与强制路由表（${esc(modeHeading)} · 本工作区直连）</h4>
      <p class="section-sub" style="margin-top:4px">问答、极小微调（20 行内）、前端样式微调与验收由主大脑自理；步骤明确的常规活自适应走原生或 Hydrogen；查 Bug、复杂重构、核心逻辑与代码审查强制派给 Codex；失败 1–2 轮自动升级 Codex。</p>
      <table class="kv-table" style="margin-top:8px">
        <thead><tr><th>类型标识</th><th>适用场景</th><th>执行通道</th><th>默认模型 / 思考强度</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="card" style="margin-top:12px">
      <h4 class="section-title">本机 CLI 与环境路径</h4>
      <table class="kv-table" style="margin-top:8px">
        <tbody>${diagRows}</tbody>
      </table>
    </div>
  `;
}

function closeModal(): void {
  if (modalBusy) return;
  modalOpen = false;
  followUpTaskId = null;
  modalError = '';
  renderModal();
}

function updateModalError(msg: string): void {
  modalError = msg;
  const slot = document.getElementById('modal-error-slot');
  if (slot) {
    slot.innerHTML = msg ? `<div class="notice-bar err" style="margin-top:0;margin-bottom:10px"><span>${esc(msg)}</span></div>` : '';
  }
}

function setModalSubmitting(submitting: boolean): void {
  modalBusy = submitting;
  const submitNew = document.getElementById('btn-submit-new') as HTMLButtonElement | null;
  if (submitNew) {
    submitNew.disabled = submitting;
    submitNew.textContent = submitting ? '提交中...' : '开始执行';
  }
  const submitFollow = document.getElementById('btn-submit-followup') as HTMLButtonElement | null;
  if (submitFollow) {
    submitFollow.disabled = submitting;
    submitFollow.textContent = submitting ? '发送中...' : '发送指令';
  }
  const closeBtn = document.getElementById('btn-close-modal') as HTMLButtonElement | null;
  const cancelBtn = document.getElementById('btn-cancel-modal') as HTMLButtonElement | null;
  if (closeBtn) closeBtn.disabled = submitting;
  if (cancelBtn) cancelBtn.disabled = submitting;
}

function renderModal(): void {
  const modalRoot = document.getElementById('modal-root');
  if (!modalRoot) return;
  if (!state || (!modalOpen && !followUpTaskId)) {
    modalRoot.innerHTML = '';
    return;
  }

  if (followUpTaskId) {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card">
          <div class="modal-head">
            <span class="modal-title">继续原会话追加指令</span>
            <button class="btn btn-sm" id="btn-close-modal">关闭</button>
          </div>
          <div id="modal-error-slot">${modalError ? `<div class="notice-bar err" style="margin-top:0;margin-bottom:10px"><span>${esc(modalError)}</span></div>` : ''}</div>
          <div class="field">
            <label class="field-label">追加指令</label>
            <textarea class="textarea" id="followup-prompt" placeholder="说明下一步修改要求或补充测试条件..."></textarea>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">取消</button>
            <button class="btn btn-primary" id="btn-submit-followup">发送指令</button>
          </div>
        </div>
      </div>
    `;
    bindModalEvents();
    return;
  }

  const cfg = state.config;
  const typeOpts = state.task_types.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.label)}</option>`).join('');
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-card">
        <div class="modal-head">
          <span class="modal-title">新建协作任务</span>
          <button class="btn btn-sm" id="btn-close-modal">关闭</button>
        </div>
        <div id="modal-error-slot">${modalError ? `<div class="notice-bar err" style="margin-top:0;margin-bottom:10px"><span>${esc(modalError)}</span></div>` : ''}</div>
        <div id="modal-route-hint"></div>
        <div class="field">
          <label class="field-label">项目绝对路径</label>
          <input class="input" id="new-workspace" value="${esc(cfg.default_workspace)}" placeholder="例如 D:\\Projects\\MyApp 或 /Users/you/my-app" />
        </div>
        <div class="section-grid" style="margin-top:0">
          <div class="field">
            <label class="field-label">任务类型</label>
            <select class="select" id="new-type">${typeOpts}</select>
          </div>
          <div class="field">
            <label class="field-label">执行通道</label>
            <select class="select" id="new-executor">
              <option value="auto">自动（按当前方案路由）</option>
              <option value="codex">Codex（ChatGPT Plus）</option>
              <option value="antigravity">Antigravity 本机（agy acp）</option>
            </select>
          </div>
        </div>
        <div class="section-grid" style="margin-top:0">
          <div class="field">
            <label class="field-label">模型</label>
            <select class="select" id="new-model"></select>
          </div>
          <div class="field">
            <label class="field-label">思考强度</label>
            <select class="select" id="new-effort"></select>
          </div>
        </div>
        <div class="field">
          <label class="field-label">任务说明</label>
          <textarea class="textarea" id="new-prompt" placeholder="写明目标、涉及文件以及需要运行的测试命令..."></textarea>
        </div>
        <div class="modal-foot">
          <button class="btn" id="btn-cancel-modal">取消</button>
          <button class="btn btn-primary" id="btn-submit-new">开始执行</button>
        </div>
      </div>
    </div>
  `;
  bindModalEvents();
  syncNewTaskDropdowns();
}

function syncNewTaskDropdowns(): void {
  if (!state || !modalOpen) return;
  const typeEl = document.getElementById('new-type') as HTMLSelectElement | null;
  const execEl = document.getElementById('new-executor') as HTMLSelectElement | null;
  const modelEl = document.getElementById('new-model') as HTMLSelectElement | null;
  const effortEl = document.getElementById('new-effort') as HTMLSelectElement | null;
  const hintSlot = document.getElementById('modal-route-hint');
  if (!typeEl || !execEl || !modelEl || !effortEl) return;

  const isSimple = state.config.simple_types.includes(typeEl.value);
  let provider: 'codex' | 'antigravity' = 'codex';
  if (execEl.value === 'antigravity') {
    provider = 'antigravity';
  } else if (execEl.value === 'auto') {
    provider = isSimple ? 'antigravity' : 'codex';
  }

  if (hintSlot) {
    const wouldDelegateNative = execEl.value === 'auto' && isSimple;
    hintSlot.innerHTML = wouldDelegateNative
      ? '<div class="modal-hint">简单任务在 Orchestrator 对话中默认原生处理；如需从面板直接下发，请将执行通道选为「Antigravity 本机」或「Codex」。</div>'
      : '';
  }

  const models = provider === 'codex' ? state.official.codex.models : state.official.google.models;
  const defaultModel = provider === 'codex' ? state.config.codex_model : state.config.simple_model;
  const defaultEffort = provider === 'codex' ? state.config.codex_effort : state.config.simple_effort;

  const prevModel = modelEl.value;
  const targetModel = models.some((m) => m.id === prevModel) ? prevModel : defaultModel;
  modelEl.innerHTML = models.map((m) =>
    `<option value="${esc(m.id)}" ${m.id === targetModel ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id)}</option>`
  ).join('');

  const efforts = getEffortsFor(provider, modelEl.value || targetModel);
  const prevEffort = effortEl.value;
  const targetEffort = efforts.includes(prevEffort) ? prevEffort : (efforts.includes(defaultEffort) ? defaultEffort : efforts[0]);
  effortEl.innerHTML = efforts.map((e) =>
    `<option value="${esc(e)}" ${e === targetEffort ? 'selected' : ''}>${esc(formatEffort(e))}</option>`
  ).join('');
}

function bindModalEvents(): void {
  document.getElementById('btn-close-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
  document.getElementById('modal-backdrop')?.addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) closeModal();
  });

  document.getElementById('new-type')?.addEventListener('change', syncNewTaskDropdowns);
  document.getElementById('new-executor')?.addEventListener('change', syncNewTaskDropdowns);
  document.getElementById('new-model')?.addEventListener('change', syncNewTaskDropdowns);

  document.getElementById('btn-submit-new')?.addEventListener('click', async () => {
    if (modalBusy) return;
    const workspace = (document.getElementById('new-workspace') as HTMLInputElement).value.trim();
    const task_type = (document.getElementById('new-type') as HTMLSelectElement).value;
    const executor = (document.getElementById('new-executor') as HTMLSelectElement).value;
    const model = (document.getElementById('new-model') as HTMLSelectElement).value;
    const effort = (document.getElementById('new-effort') as HTMLSelectElement).value;
    const prompt = (document.getElementById('new-prompt') as HTMLTextAreaElement).value.trim();
    if (!workspace || !prompt) {
      updateModalError('请填写项目绝对路径和任务说明。');
      return;
    }
    updateModalError('');
    setModalSubmitting(true);
    try {
      const res = await app.callServerTool({
        name: 'ui_submit_task',
        arguments: { prompt, workspace, task_type, executor, model, effort },
      });
      const data = res.structuredContent as DashboardState | undefined;
      if (res.isError) {
        updateModalError(data?.error || '提交任务失败，请检查参数。');
        return;
      }
      if (data?.config) {
        applyStatePayload(data);
        const lastRes = data.last_action_result as { id?: string; state?: string; message?: string } | undefined;
        if (lastRes?.state === 'delegated_to_native' || lastRes?.state === 'disabled') {
          updateModalError(lastRes.message || '当前模式未经桥接派发，请调整执行通道后重试。');
          renderMain();
          return;
        }
        if (lastRes?.id) {
          selectedTaskId = lastRes.id;
          activeTab = 'tasks';
        }
        modalOpen = false;
        modalError = '';
        setNotice('任务已提交，正在后台执行。');
        renderModal();
        renderMain();
      }
    } catch (err) {
      updateModalError(err instanceof Error ? err.message : '与插件服务通信失败。');
    } finally {
      setModalSubmitting(false);
    }
  });

  document.getElementById('btn-submit-followup')?.addEventListener('click', async () => {
    if (modalBusy) return;
    const prompt = (document.getElementById('followup-prompt') as HTMLTextAreaElement).value.trim();
    const tid = followUpTaskId;
    if (!tid || !prompt) {
      updateModalError('请填写追加指令。');
      return;
    }
    updateModalError('');
    setModalSubmitting(true);
    try {
      const res = await app.callServerTool({
        name: 'ui_task_action',
        arguments: { task_id: tid, action: 'follow_up', prompt },
      });
      const data = res.structuredContent as DashboardState | undefined;
      if (res.isError) {
        updateModalError(data?.error || '继续会话失败，请检查任务状态。');
        return;
      }
      if (data?.config) {
        applyStatePayload(data);
        const lastRes = data.last_action_result as { id?: string } | undefined;
        if (lastRes?.id) {
          selectedTaskId = lastRes.id;
        }
        followUpTaskId = null;
        modalError = '';
        setNotice('已向原会话发送追加指令。');
        renderModal();
        renderMain();
      }
    } catch (err) {
      updateModalError(err instanceof Error ? err.message : '与插件服务通信失败。');
    } finally {
      setModalSubmitting(false);
    }
  });
}

function isEditingSettingsInput(): boolean {
  if (activeTab !== 'settings') return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  return active.id === 'cfg-workspace' || active.id === 'cfg-timeout';
}

function captureScrollPositions(): { pageY: number; boxes: Map<string, number> } {
  const boxes = new Map<string, number>();
  document.querySelectorAll<HTMLElement>('[data-scroll-key]').forEach((el) => {
    const key = el.dataset.scrollKey;
    if (key) boxes.set(key, el.scrollTop);
  });
  return { pageY: window.scrollY, boxes };
}

function restoreScrollPositions(saved: { pageY: number; boxes: Map<string, number> }): void {
  document.querySelectorAll<HTMLElement>('[data-scroll-key]').forEach((el) => {
    const key = el.dataset.scrollKey;
    if (key && saved.boxes.has(key)) {
      el.scrollTop = saved.boxes.get(key) || 0;
    }
  });
  if (saved.pageY > 0) {
    window.scrollTo(0, saved.pageY);
  }
}

function renderMain(): void {
  const root = document.getElementById('app');
  if (!root) return;
  if (!state) {
    root.innerHTML = `<div class="shell"><div class="empty">正在连接 Codex 协作插件服务...</div></div>`;
    return;
  }

  const savedScroll = captureScrollPositions();

  const enabled = state.config.enabled !== false;
  const modeBadge = !enabled
    ? '自动协作已暂停'
    : '自适应 · Orchestrator 原生 / 单模型 agy + Codex';
  const banner = errorMessage
    ? `<div class="notice-bar err"><span>${esc(errorMessage)}</span><button class="btn btn-sm" id="btn-dismiss-msg">关闭</button></div>`
    : busyMessage
      ? `<div class="notice-bar"><span>${esc(busyMessage)}</span><button class="btn btn-sm" id="btn-dismiss-msg">关闭</button></div>`
      : '';

  const tabBody = activeTab === 'tasks'
    ? renderTasksTab()
    : activeTab === 'settings'
      ? renderSettingsTab()
      : renderRoutingTab();

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <span class="brand-title">Codex 协作</span>
          <span class="mode-pill">${esc(modeBadge)}</span>
        </div>
        <div class="top-actions">
          <button class="toggle-btn ${enabled ? 'on' : 'off'}" id="btn-toggle-enabled">
            <span class="dot ${enabled ? 'ok' : ''}"></span>${enabled ? '自动协作：已开启' : '自动协作：已关闭'}
          </button>
          <button class="btn" id="btn-refresh-quota" ${probing ? 'disabled' : ''}>${probing ? '刷新中...' : '刷新额度'}</button>
          <button class="btn btn-primary" id="btn-new-task">新建任务</button>
        </div>
      </header>

      <section class="quota-grid">
        ${renderQuotaCard('Google AI Pro', '本机 Antigravity（单账号共用）', state.official.google)}
        ${renderQuotaCard('ChatGPT Plus', 'Codex（复杂与修 Bug 主力）', state.official.codex)}
      </section>

      ${banner}

      <nav class="tabs">
        <button class="tab-btn ${activeTab === 'tasks' ? 'active' : ''}" data-tab="tasks">任务记录</button>
        <button class="tab-btn ${activeTab === 'settings' ? 'active' : ''}" data-tab="settings">模型与设置</button>
        <button class="tab-btn ${activeTab === 'routing' ? 'active' : ''}" data-tab="routing">分工与环境</button>
      </nav>

      <main class="panel">${tabBody}</main>
    </div>
  `;

  bindMainEvents();
  restoreScrollPositions(savedScroll);
  schedulePolling();
}

function applyStatePayload(data: DashboardState): void {
  const prevStateById = new Map((state?.tasks || []).map((t) => [t.id, t.state]));
  state = data;
  if (data.selected_task && data.selected_task.id) {
    setBoundedCache(taskDetailCache, data.selected_task.id, data.selected_task);
    if (!selectedTaskId) {
      selectedTaskId = data.selected_task.id;
    }
  }
  if (selectedTaskId) {
    const current = data.tasks.find((t) => t.id === selectedTaskId);
    const prevSt = prevStateById.get(selectedTaskId);
    const stateChanged = Boolean(current && prevSt && prevSt !== current.state);
    if (stateChanged) {
      transcriptEpoch += 1;
      transcriptCache.delete(selectedTaskId);
    }
    if (detailTab === 'transcript' && current && (!TERMINAL_STATES.has(current.state) || stateChanged || !transcriptCache.has(selectedTaskId))) {
      transcriptCache.delete(selectedTaskId);
      void loadTranscript(selectedTaskId);
    }
    if (current && (!taskDetailCache.has(selectedTaskId) || stateChanged) && data.selected_task?.id !== selectedTaskId) {
      void loadTaskDetail(selectedTaskId);
    }
  }
}

function schedulePolling(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  const hasActive = state?.tasks.some((t) => t.state === 'running' || t.state === 'cancelling');
  if (hasActive) {
    pollTimer = window.setTimeout(() => { void pollBackgroundState(); }, 1800);
  }
}

async function pollBackgroundState(): Promise<void> {
  if (pollingInFlight) return;
  pollingInFlight = true;
  const reqEpoch = mutationEpoch;
  try {
    const res = await app.callServerTool({
      name: 'ui_get_state',
      arguments: selectedTaskId ? { selected_task_id: selectedTaskId } : {},
    });
    const data = res.structuredContent as DashboardState | undefined;
    if (reqEpoch !== mutationEpoch) {
      // A newer user action/save occurred while this background poll was in flight; discard stale snapshot.
      schedulePolling();
      return;
    }
    if (!res.isError && data?.config) {
      applyStatePayload(data);
      // Avoid overwriting unsaved user typing in settings inputs during background poll.
      if (!isEditingSettingsInput()) {
        renderMain();
      } else {
        schedulePolling();
      }
    } else {
      schedulePolling();
    }
  } catch {
    schedulePolling();
  } finally {
    pollingInFlight = false;
  }
}

async function callUiTool(name: string, args: Record<string, unknown>, clearErr = true): Promise<DashboardState | null> {
  mutationEpoch += 1;
  if (clearErr) {
    errorMessage = '';
  }
  try {
    const payloadArgs = { ...args };
    if (selectedTaskId && (name === 'ui_get_state' || name === 'ui_save_config' || name === 'ui_refresh_official')) {
      payloadArgs.selected_task_id = selectedTaskId;
    }
    const res = await app.callServerTool({ name, arguments: payloadArgs });
    const data = res.structuredContent as DashboardState | undefined;
    if (res.isError) {
      setNotice('', 0);
      errorMessage = data?.error || '操作失败，请检查参数。';
      renderMain();
      return null;
    }
    if (data && data.config) {
      applyStatePayload(data);
      renderMain();
      return data;
    }
  } catch (err) {
    setNotice('', 0);
    errorMessage = err instanceof Error ? err.message : '与插件服务通信失败。';
    renderMain();
  }
  return null;
}

async function refreshOfficial(silent = false): Promise<void> {
  if (probing) return;
  probing = true;
  if (!silent) setNotice('正在获取 Google AI Pro 与 ChatGPT Plus 官方额度及模型目录...', 0);
  renderMain();
  try {
    const ok = await callUiTool('ui_refresh_official', {}, !silent);
    if (!silent) {
      if (ok) {
        setNotice('已更新官方额度与可用模型目录。');
      } else {
        setNotice('', 0);
      }
    }
  } finally {
    probing = false;
    renderMain();
  }
}

function bindMainEvents(): void {
  document.getElementById('btn-toggle-enabled')?.addEventListener('click', async () => {
    const next = !(state?.config.enabled !== false);
    setNotice(next ? '正在开启自动协作...' : '正在关闭自动协作...', 0);
    renderMain();
    const ok = await callUiTool('ui_save_config', { enabled: next });
    if (ok) {
      setNotice(next ? '已开启自动协作。' : '已关闭自动协作（可随时再次开启）。');
      renderMain();
    }
  });

  document.getElementById('btn-refresh-quota')?.addEventListener('click', () => { void refreshOfficial(false); });
  document.getElementById('btn-refresh-tasks')?.addEventListener('click', async () => {
    const ok = await callUiTool('ui_get_state', {}, true);
    if (ok) {
      setNotice('任务列表已刷新。', 2000);
      renderMain();
    }
  });
  document.getElementById('btn-new-task')?.addEventListener('click', () => {
    modalOpen = true;
    followUpTaskId = null;
    modalError = '';
    renderModal();
  });
  document.getElementById('btn-dismiss-msg')?.addEventListener('click', () => {
    clearMessages();
    renderMain();
  });

  document.querySelectorAll<HTMLAnchorElement>('.md-file-link').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      const targetPath = el.dataset.filePath || '';
      const forceFolder = el.dataset.forceFolder === '1' || ev.ctrlKey || ev.metaKey;
      void openLocalPath(targetPath, forceFolder);
    });
  });

  document.querySelectorAll<HTMLAnchorElement>('.md-ext-link').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      const url = el.dataset.extUrl || '';
      if (url) {
        void app.openLink({ url }).catch(() => {});
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      activeTab = el.dataset.tab as typeof activeTab;
      renderMain();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-detail]').forEach((el) => {
    el.addEventListener('click', () => {
      detailTab = el.dataset.detail as typeof detailTab;
      if (detailTab === 'transcript' && selectedTaskId && !transcriptCache.has(selectedTaskId)) {
        void loadTranscript(selectedTaskId);
      }
      renderMain();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      taskFilter = el.dataset.filter as typeof taskFilter;
      renderMain();
      if (selectedTaskId && !taskDetailCache.has(selectedTaskId)) {
        void loadTaskDetail(selectedTaskId);
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-task-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const tid = el.dataset.taskId || null;
      selectedTaskId = tid;
      if (tid) {
        const summary = state?.tasks.find((t) => t.id === tid);
        if (!taskDetailCache.has(tid) || (summary && !TERMINAL_STATES.has(summary.state))) {
          void loadTaskDetail(tid);
        }
        if (detailTab === 'transcript' && (!transcriptCache.has(tid) || (summary && !TERMINAL_STATES.has(summary.state)))) {
          void loadTranscript(tid);
        }
      }
      renderMain();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const action = el.dataset.action;
      if (!action || !selectedTaskId || actionBusy) return;
      if (action === 'follow_up') {
        followUpTaskId = selectedTaskId;
        modalOpen = false;
        modalError = '';
        renderModal();
        return;
      }
      const actionMessages: Record<string, string> = {
        cancel: '已发送取消请求。',
        retry: '已重新提交任务。',
      };
      actionBusy = true;
      setNotice('正在处理任务操作...', 0);
      renderMain();
      try {
        const ok = await callUiTool('ui_task_action', { task_id: selectedTaskId, action });
        if (ok) {
          const lastRes = ok.last_action_result as { id?: string } | undefined;
          if (action === 'retry' && lastRes?.id) {
            selectedTaskId = lastRes.id;
          }
          setNotice(actionMessages[action] || '操作已完成。');
        }
      } finally {
        actionBusy = false;
        renderMain();
      }
    });
  });

  const saveSelect = (id: string, key: string, extra?: () => Record<string, unknown>) => {
    const el = document.getElementById(id) as HTMLSelectElement | null;
    el?.addEventListener('change', async () => {
      const payload: Record<string, unknown> = { [key]: el.value, ...(extra ? extra() : {}) };
      const ok = await callUiTool('ui_save_config', payload);
      if (ok) {
        setNotice('模型与权限配置已保存。');
        renderMain();
      }
    });
  };

  saveSelect('cfg-codex-model', 'codex_model', () => {
    const model = (document.getElementById('cfg-codex-model') as HTMLSelectElement).value;
    const efforts = getEffortsFor('codex', model);
    const cur = state?.config.codex_effort || 'high';
    return efforts.includes(cur) ? {} : { codex_effort: efforts[0] };
  });
  saveSelect('cfg-codex-effort', 'codex_effort');
  saveSelect('cfg-codex-access', 'codex_access');
  saveSelect('cfg-simple-model', 'simple_model', () => {
    const model = (document.getElementById('cfg-simple-model') as HTMLSelectElement).value;
    const efforts = getEffortsFor('antigravity', model);
    const cur = state?.config.simple_effort || 'high';
    return efforts.includes(cur) ? {} : { simple_effort: efforts[0] };
  });
  saveSelect('cfg-simple-effort', 'simple_effort');
  saveSelect('cfg-simple-access', 'simple_access');

  document.getElementById('cfg-no-sync')?.addEventListener('change', async (ev) => {
    const checked = (ev.target as HTMLInputElement).checked;
    const ok = await callUiTool('ui_save_config', { sync_codex_history: !checked });
    if (ok) {
      setNotice(checked ? '已设为仅本地存档（不写入 Codex 会话列表）。' : '已设为同步写入 Codex 会话列表。');
      renderMain();
    }
  });

  document.getElementById('btn-save-general')?.addEventListener('click', async () => {
    const ws = (document.getElementById('cfg-workspace') as HTMLInputElement).value.trim();
    const timeoutRaw = Number((document.getElementById('cfg-timeout') as HTMLInputElement).value);
    const noSync = (document.getElementById('cfg-no-sync') as HTMLInputElement).checked;
    if (!Number.isFinite(timeoutRaw) || timeoutRaw < 15 || timeoutRaw > 900) {
      errorMessage = '单任务超时时间必须在 15 到 900 秒之间。';
      setNotice('', 0);
      renderMain();
      return;
    }
    const ok = await callUiTool('ui_save_config', {
      default_workspace: ws,
      timeout: Math.round(timeoutRaw),
      sync_codex_history: !noSync,
    });
    if (ok) {
      setNotice('工作区与执行边界设置已保存。');
      renderMain();
    }
  });
}

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && (modalOpen || followUpTaskId)) {
    closeModal();
  }
});

app.ontoolinput = () => {
  if (!state) renderMain();
};

app.ontoolresult = (result) => {
  const payload = result?.structuredContent as DashboardState | undefined;
  if (payload && payload.config) {
    applyStatePayload(payload);
    renderMain();
    if (!state?.official.checked_at && !probing) {
      void refreshOfficial(true);
    }
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot(): Promise<void> {
  renderMain();
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (!state) {
    const loaded = await callUiTool('ui_get_state', {}, false);
    if (loaded && !loaded.official.checked_at && !probing) {
      void refreshOfficial(true);
    }
  }
}

void boot();
