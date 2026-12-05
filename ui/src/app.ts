import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod/v4';
import { renderMarkdown, toFileUri } from './markdown';
import { getText, Lang, TextPack } from './i18n';

interface QuotaWindow {
  window?: string;
  id?: string;
  name?: string;
  duration_mins?: number | null;
  remaining?: number | null;
  resets_at?: number | null;
}

interface CreditsInfo {
  has_credits?: boolean;
  unlimited?: boolean;
  balance?: string | number | null;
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
  plan_label?: string | null;
  credits?: CreditsInfo | null;
  error?: string | null;
  models: ModelEntry[];
  efforts: string[];
  remaining?: number | null;
  windows?: QuotaWindow[];
}

interface ConfigState {
  enabled: boolean;
  mode: 'auto';
  language?: Lang;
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

const TERMINAL_STATES = new Set(['completed', 'failed', 'cancelled', 'interrupted']);

const app = new App({ name: 'codex-collab', version: '1.1.0' }, {});

let localLangFallback: Lang | null = null;

function currentLang(): Lang {
  const serverLang = state?.config.language;
  if (serverLang === 'en' || serverLang === 'zh-CN') return serverLang;
  return localLangFallback || 'zh-CN';
}

function tx(): TextPack {
  return getText(state?.config.language);
}

function taskTypeLabel(id: string, fallback?: string): string {
  const mapped = tx().taskTypes[id];
  return mapped || fallback || id;
}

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
  const t = tx();
  const label = t.efforts[effort];
  if (!label) return effort;
  return currentLang() === 'en' ? `${effort} (${label})` : `${effort}（${label}）`;
}

function formatPercent(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return tx().quotaUnknown;
  return `${Math.round(val)}%`;
}

function formatReset(ts: number | null | undefined, remaining: number | null | undefined): string {
  const t = tx();
  if (!ts || ts <= 0) {
    if (remaining !== null && remaining !== undefined && remaining >= 100) {
      return t.quotaFullIdle;
    }
    return t.quotaResetUnknown;
  }
  const date = new Date(ts * 1000);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const deltaSec = Math.floor(ts - Date.now() / 1000);
  if (deltaSec <= 0) {
    return currentLang() === 'en' ? `${mm}-${dd} ${hh}:${mi} (${t.quotaResetSoon})` : `${mm}-${dd} ${hh}:${mi}（${t.quotaResetSoon}）`;
  }
  const days = Math.floor(deltaSec / 86400);
  const hours = Math.floor((deltaSec % 86400) / 3600);
  const mins = Math.max(1, Math.floor((deltaSec % 3600) / 60));
  const span = t.formatSpan(days, hours, mins);
  return currentLang() === 'en' ? `${mm}-${dd} ${hh}:${mi} (${span})` : `${mm}-${dd} ${hh}:${mi}（${span}）`;
}

function formatElapsed(task: TaskRecord): string {
  const t = tx();
  if (task.elapsed != null) return `${task.elapsed}s`;
  if (task.started) {
    const sec = Math.max(0, Math.floor(Date.now() / 1000 - task.started));
    return t.runningSec(sec);
  }
  return t.inProgress;
}

function windowSortRank(w: QuotaWindow): number {
  if (typeof w.duration_mins === 'number' && w.duration_mins > 0) return w.duration_mins;
  const k = String(w.window || '').toLowerCase();
  if (k === '1h') return 60;
  if (k === '5h' || k === 'primary') return 300;
  if (k === 'daily') return 1440;
  if (k === 'weekly' || k === 'secondary') return 10080;
  if (k === 'monthly') return 43200;
  return 999999;
}

function sortWindows(info: ProviderInfo | undefined): QuotaWindow[] {
  const list = [...(info?.windows || [])];
  list.sort((a, b) => windowSortRank(a) - windowSortRank(b));
  return list;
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

function renderQuotaCard(defaultTitle: string, subtitle: string, info: ProviderInfo | undefined): string {
  const t = tx();
  const title = (info?.plan_label && info.plan_label.trim()) ? info.plan_label.trim() : defaultTitle;
  const windows = sortWindows(info);
  let statusText = t.statusUnknown;
  let dotClass = '';
  if (probing) {
    statusText = t.statusRefreshing;
    dotClass = 'busy';
  } else if (info?.connected === true) {
    statusText = info.plan && info.plan !== 'unknown'
      ? `${t.statusConnected} (${info.plan})`
      : t.statusConnected;
    dotClass = 'ok';
  } else if (info?.connected === false) {
    statusText = t.statusUnavailable;
    dotClass = 'err';
  }

  const row = (win: QuotaWindow) => {
    const label = t.formatWindowLabel(String(win.window || ''), win.name);
    const rem = win.remaining;
    const pct = rem === null || rem === undefined ? 0 : Math.max(0, Math.min(100, rem));
    const fillClass = rem !== null && rem !== undefined && rem < 20 ? 'err' : rem !== null && rem !== undefined && rem < 50 ? 'warn' : '';
    const resetText = rem === null || rem === undefined
      ? (probing ? t.quotaQuerying : t.quotaWaiting)
      : `${t.quotaResetPrefix}${formatReset(win.resets_at, rem)}`;
    return `
      <div class="quota-row">
        <span class="quota-label">${esc(label)}</span>
        <div class="bar-track"><div class="bar-fill ${fillClass}" style="width:${pct}%"></div></div>
        <span class="quota-pct">${formatPercent(rem)}</span>
        <div class="quota-reset">${esc(resetText)}</div>
      </div>
    `;
  };

  let bodyHtml = '';
  if (windows.length > 0) {
    bodyHtml = windows.map(row).join('');
  }
  if (info?.credits?.unlimited) {
    bodyHtml += `<div class="quota-info-note ok">${esc(t.quotaUnlimitedDesc)}</div>`;
  } else if (windows.length === 0) {
    if (probing) {
      bodyHtml = `<div class="quota-info-note">${esc(t.quotaQuerying)}</div>`;
    } else if (info?.connected === true) {
      bodyHtml = `<div class="quota-info-note">${esc(t.quotaNoFixedWindow)}</div>`;
    } else if (info?.connected == null) {
      bodyHtml = `<div class="quota-info-note">${esc(t.quotaWaiting)}</div>`;
    }
  }

  if (
    info?.credits?.has_credits
    && !info.credits.unlimited
    && info.credits.balance !== null
    && info.credits.balance !== undefined
    && String(info.credits.balance).trim() !== ''
  ) {
    bodyHtml += `<div class="quota-credits-row"><span>${esc(t.quotaCreditsLabel)}</span><span class="quota-credits-val">${esc(info.credits.balance)}</span></div>`;
  }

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
      ${bodyHtml}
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
      errorMessage = data?.error || tx().errCannotOpenPath(filePath);
      renderMain();
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : tx().errCannotOpenPath(filePath);
    renderMain();
  }
}

function getMergedSelectedTask(summary: TaskRecord): TaskRecord {
  const cached = taskDetailCache.get(summary.id);
  if (!cached) return summary;
  return { ...cached, ...summary, result: cached.result, events: cached.events, notice: cached.notice, codex_link: cached.codex_link, transcript_file: cached.transcript_file };
}

function renderTranscriptBody(selected: TaskRecord): string {
  const t = tx();
  const lang = currentLang();
  const doc = transcriptCache.get(selected.id);
  if (!doc && loadingTranscriptFor === selected.id) {
    return `<div class="empty">${esc(t.loadingTranscript)}</div>`;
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
    ? t.transcriptAgyMeta
    : selected.ephemeral === false
      ? t.transcriptSyncedMeta
      : t.transcriptLocalMeta;
  const fileLabel = doc?.file || selected.transcript_file || t.transcriptPendingFile;

  const turnCards = turns.map((turn) => {
    const dt = turn.time ? new Date(turn.time * 1000).toLocaleString(lang === 'en' ? 'en-US' : 'zh-CN', { hour12: false }) : '';
    const blocks: string[] = [
      `<div class="msg-block user"><div class="msg-role">${esc(t.rolePrompt)}</div><pre class="msg-text">${esc(turn.prompt)}</pre></div>`,
    ];
    let hasFinalReply = false;
    for (const entry of turn.entries || []) {
      if (entry.role === 'assistant' && entry.text) {
        const isCommentary = entry.phase === 'commentary';
        const label = isCommentary ? t.roleCommentary : t.roleReply;
        if (!isCommentary) hasFinalReply = true;
        blocks.push(`<div class="msg-block"><div class="msg-role">${esc(label)}</div>${renderMarkdown(entry.text, selected.workspace, lang)}</div>`);
      }
    }
    if (!hasFinalReply && turn.result) {
      blocks.push(`<div class="msg-block"><div class="msg-role">${esc(t.roleReply)}</div>${renderMarkdown(turn.result, selected.workspace, lang)}</div>`);
    }
    if (turn.error) {
      blocks.push(`<div class="msg-block"><div class="msg-role">${esc(t.roleError)}</div><pre class="msg-text">${esc(turn.error)}</pre></div>`);
    }
    return `
      <div class="turn-card">
        <div class="turn-head">
          <span>${esc(`${t.turnPrefix}${turn.turn}${t.turnSuffix}`)} · ${esc(turn.executor)} · ${esc(turn.model || t.defaultLabel)} / ${esc(turn.effort || t.defaultLabel)}</span>
          <span>${esc(dt)}</span>
        </div>
        ${blocks.join('')}
      </div>
    `;
  }).join('');

  return `
    <div class="transcript-meta">${esc(syncLabel)} ｜ ${esc(t.transcriptArchivePrefix)}${esc(fileLabel)}</div>
    ${turnCards}
  `;
}

function renderTasksTab(): string {
  const t = tx();
  const lang = currentLang();
  if (!state) return `<div class="empty">${esc(t.loading)}</div>`;
  const tasks = state.tasks.filter((task) => {
    if (taskFilter === 'running') return task.state === 'running' || task.state === 'cancelling';
    if (taskFilter === 'completed') return task.state === 'completed';
    if (taskFilter === 'issue') return ['failed', 'cancelled', 'interrupted'].includes(task.state);
    return true;
  });

  // Only select from the currently filtered task list so hidden tasks never show stale detail.
  const selectedSummary = tasks.find((task) => task.id === selectedTaskId) || tasks[0] || null;
  if (selectedSummary && selectedSummary.id !== selectedTaskId) {
    selectedTaskId = selectedSummary.id;
  }
  const selected = selectedSummary ? getMergedSelectedTask(selectedSummary) : null;

  const filterBtns = [
    ['all', `${t.filterAll} (${state.tasks.length})`],
    ['running', t.filterRunning],
    ['completed', t.filterCompleted],
    ['issue', t.filterIssue],
  ].map(([id, label]) => `
    <button class="pill-btn ${taskFilter === id ? 'active' : ''}" data-filter="${id}">${esc(label)}</button>
  `).join('');

  const listHtml = tasks.length
    ? tasks.map((task) => {
        const badgeCls = task.state === 'completed' ? 'ok' : ['running', 'cancelling'].includes(task.state) ? 'busy' : ['failed', 'interrupted'].includes(task.state) ? 'err' : '';
        const execLabel = task.executor === 'codex' ? 'Codex' : 'Antigravity';
        const phaseText = !TERMINAL_STATES.has(task.state) && task.phase ? ` · ${t.phases[task.phase] || task.phase}` : '';
        return `
          <div class="task-item ${selected?.id === task.id ? 'selected' : ''}" data-task-id="${esc(task.id)}">
            <div>
              <div class="task-prompt">${esc(task.prompt.slice(0, 96))}</div>
              <div class="task-meta">${esc(task.task_type)} · ${execLabel} · ${esc(task.model || t.defaultLabel)} / ${esc(task.effort || t.defaultLabel)} · ${esc(formatElapsed(task))}${esc(phaseText)}</div>
            </div>
            <span class="state-badge ${badgeCls}">${esc(t.states[task.state] || task.state)}</span>
          </div>
        `;
      }).join('')
    : `<div class="empty">${esc(t.emptyTasks)}</div>`;

  let detailHtml = '';
  if (selected) {
    const canCancel = selected.state === 'running' || selected.state === 'cancelling';
    const isTerminal = TERMINAL_STATES.has(selected.state);
    const canFollow = selected.state === 'completed' || selected.state === 'cancelled';
    const detailLoading = loadingDetailFor === selected.id && !taskDetailCache.has(selected.id);

    let bodyContent = '';
    if (detailLoading && detailTab !== 'transcript') {
      bodyContent = `<div class="empty">${esc(t.loadingDetail)}</div>`;
    } else if (detailTab === 'result') {
      const metaItems = [
        `<div>${esc(t.projectDirLabel)}<a class="md-file-link" href="#" data-file-path="${esc(selected.workspace)}" data-force-folder="1" title="${esc(t.projectDirTip)}">${esc(selected.workspace)}</a></div>`,
        `<div>${esc(t.taskMetaType)}${esc(selected.task_type)} ｜ ${esc(t.taskMetaExec)}${esc(selected.executor)} ｜ ${esc(t.taskMetaModel)}${esc(selected.model || t.defaultLabel)} ｜ ${esc(t.taskMetaEffort)}${esc(selected.effort || t.defaultLabel)}</div>`,
        selected.codex_link ? `<div>${esc(t.codexSessionLabel)}${esc(selected.codex_link)}</div>` : '',
        selected.notice ? `<div class="result-note">${esc(t.noticePrefix)}${esc(selected.notice)}</div>` : '',
        selected.error ? `<div class="result-err">${esc(t.errorPrefix)}${esc(selected.error)}</div>` : '',
      ].filter(Boolean).join('');
      const answerHtml = selected.result
        ? renderMarkdown(selected.result, selected.workspace, lang)
        : `<div class="empty" style="padding:14px 8px">${esc(canCancel ? t.runningResultPlaceholder : t.noReplyYet)}</div>`;
      bodyContent = `
        <div class="result-meta">${metaItems}</div>
        <div class="md-scroll-box" data-scroll-key="detail-result">${answerHtml}</div>
      `;
    } else if (detailTab === 'events') {
      const events = (selected.events || []).map((ev) => {
        const dt = new Date(ev.time * 1000).toTimeString().slice(0, 8);
        const mapped = t.phases[ev.phase];
        const label = mapped
          ? (lang === 'en' ? `${ev.phase} (${mapped})` : `${ev.phase}（${mapped}）`)
          : ev.phase;
        return `${dt}  ${label}`;
      }).join('\n') || t.noEventsYet;
      bodyContent = `<pre class="code-block" data-scroll-key="detail-events">${esc(events)}</pre>`;
    } else {
      bodyContent = renderTranscriptBody(selected);
    }

    detailHtml = `
      <div class="detail-box">
        <div class="detail-actions">
          <button class="btn btn-sm" data-action="follow_up" ${canFollow && !actionBusy ? '' : 'disabled'}>${esc(t.actionFollowUp)}</button>
          <button class="btn btn-sm" data-action="retry" ${isTerminal && !actionBusy ? '' : 'disabled'}>${esc(t.actionRetry)}</button>
          <button class="btn btn-sm btn-danger" data-action="cancel" ${canCancel && !actionBusy ? '' : 'disabled'}>${esc(t.actionCancel)}</button>
        </div>
        <div class="tabs" style="margin-top:0;margin-bottom:10px">
          <button class="tab-btn ${detailTab === 'result' ? 'active' : ''}" data-detail="result">${esc(t.detailResult)}</button>
          <button class="tab-btn ${detailTab === 'transcript' ? 'active' : ''}" data-detail="transcript">${esc(t.detailTranscript)}</button>
          <button class="tab-btn ${detailTab === 'events' ? 'active' : ''}" data-detail="events">${esc(t.detailEvents)}</button>
        </div>
        ${bodyContent}
      </div>
    `;
  }

  return `
    <div class="filter-row">
      <div class="filter-pills">${filterBtns}</div>
      <button class="btn btn-sm" id="btn-refresh-tasks">${esc(t.refreshTasks)}</button>
    </div>
    <div class="task-list" data-scroll-key="task-list">${listHtml}</div>
    ${detailHtml}
  `;
}

function renderSettingsTab(): string {
  if (!state) return '';
  const t = tx();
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
    ? `<div class="notice-bar warn" style="margin-top:0;margin-bottom:12px"><span>${esc(t.pausedNotice)}</span></div>`
    : '';

  return `
    ${pausedNotice}
    <div class="card-soft">
      <h4 class="section-title">${esc(t.adaptiveTitle)}</h4>
      <p class="section-sub" style="margin-bottom:0">${esc(t.adaptiveDesc)}</p>
    </div>

    <div class="section-grid">
      <div class="card">
        <h4 class="section-title">${esc(t.codexSectionTitle)}</h4>
        <p class="section-sub">${esc(t.codexSectionSub)}</p>
        <div class="field">
          <label class="field-label">${esc(t.codexModelLabel)}</label>
          <select class="select" id="cfg-codex-model">
            ${renderOptions(codexModels.map((m) => ({ value: m.id, label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id })), cfg.codex_model)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">${esc(t.codexEffortLabel)}</label>
          <select class="select" id="cfg-codex-effort">
            ${renderOptions(codexEfforts.map((e) => ({ value: e, label: formatEffort(e) })), cfg.codex_effort)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">${esc(t.codexAccessLabel)}</label>
          <select class="select" id="cfg-codex-access">
            ${renderOptions([
              { value: 'full', label: t.accessFullCodex },
              { value: 'workspace', label: t.accessWorkspaceCodex },
              { value: 'read-only', label: t.accessReadOnlyCodex },
            ], cfg.codex_access)}
          </select>
        </div>
      </div>

      <div class="card">
        <h4 class="section-title">${esc(t.simpleSectionTitle)}</h4>
        <p class="section-sub">${esc(t.simpleSectionSub)}</p>
        <div class="field">
          <label class="field-label">${esc(t.simpleModelLabel)}</label>
          <select class="select" id="cfg-simple-model">
            ${renderOptions(agyModels.map((m) => ({ value: m.id, label: m.name ? `${m.name} (${m.id})` : m.id })), cfg.simple_model)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">${esc(t.simpleEffortLabel)}</label>
          <select class="select" id="cfg-simple-effort">
            ${renderOptions(simpleEfforts.map((e) => ({ value: e, label: formatEffort(e) })), cfg.simple_effort)}
          </select>
        </div>
        <div class="field">
          <label class="field-label">${esc(t.simpleAccessLabel)}</label>
          <select class="select" id="cfg-simple-access">
            ${renderOptions([
              { value: 'full', label: t.accessFullSimple },
              { value: 'read-only', label: t.accessReadOnlySimple },
            ], cfg.simple_access)}
          </select>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <h4 class="section-title">${esc(t.workspaceSectionTitle)}</h4>
      <div class="section-grid" style="margin-top:8px">
        <div class="field">
          <label class="field-label">${esc(t.defaultWorkspaceLabel)}</label>
          <input class="input" id="cfg-workspace" value="${esc(cfg.default_workspace)}" placeholder="${esc(t.workspacePlaceholder)}" />
        </div>
        <div class="field">
          <label class="field-label">${esc(t.timeoutLabel)}</label>
          <input class="input" id="cfg-timeout" type="number" min="15" max="900" value="${cfg.timeout}" />
        </div>
      </div>
      <div class="inline-row" style="justify-content:space-between;margin-top:10px">
        <label class="checkbox-row">
          <input type="checkbox" id="cfg-no-sync" ${!cfg.sync_codex_history ? 'checked' : ''} />
          <span>${esc(t.noSyncLabel)}</span>
        </label>
        <button class="btn btn-primary" id="btn-save-general">${esc(t.saveGeneralBtn)}</button>
      </div>
    </div>
  `;
}

function renderRoutingTab(): string {
  if (!state) return '';
  const t = tx();
  const cfg = state.config;
  const rows = state.task_types.map((item) => {
    const isSimple = cfg.simple_types.includes(item.id);
    let target = '';
    let modelStr = '';
    if (!cfg.enabled) {
      target = t.routePausedTarget;
      modelStr = t.routePausedModel;
    } else if (!isSimple) {
      target = t.routeCodexTarget;
      modelStr = `${cfg.codex_model} / ${cfg.codex_effort}`;
    } else {
      target = t.routeSimpleTarget;
      modelStr = t.routeSimpleModel(cfg.simple_model, cfg.simple_effort);
    }
    return `
      <tr>
        <td><strong>${esc(item.id)}</strong></td>
        <td>${esc(taskTypeLabel(item.id, item.label))}</td>
        <td>${esc(target)}</td>
        <td>${esc(modelStr)}</td>
      </tr>
    `;
  }).join('');

  const diagRows = Object.entries(state.diagnostics).map(([k, v]) => `
    <tr>
      <td>${esc(k)}</td>
      <td>${esc(v || t.notDetected)}</td>
    </tr>
  `).join('');

  const modeHeading = !cfg.enabled ? t.routingHeadingPaused : t.routingHeadingAdaptive;

  return `
    <div class="card">
      <h4 class="section-title">${esc(t.routingTitle(modeHeading))}</h4>
      <p class="section-sub" style="margin-top:4px">${esc(t.routingSub)}</p>
      <table class="kv-table" style="margin-top:8px">
        <thead><tr><th>${esc(t.colType)}</th><th>${esc(t.colScenario)}</th><th>${esc(t.colChannel)}</th><th>${esc(t.colDefaultModel)}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="card" style="margin-top:12px">
      <h4 class="section-title">${esc(t.cliSectionTitle)}</h4>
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
  const t = tx();
  modalBusy = submitting;
  const submitNew = document.getElementById('btn-submit-new') as HTMLButtonElement | null;
  if (submitNew) {
    submitNew.disabled = submitting;
    submitNew.textContent = submitting ? t.modalSubmittingBtn : t.modalSubmitBtn;
  }
  const submitFollow = document.getElementById('btn-submit-followup') as HTMLButtonElement | null;
  if (submitFollow) {
    submitFollow.disabled = submitting;
    submitFollow.textContent = submitting ? t.modalSendingBtn : t.modalSendBtn;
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
  const t = tx();

  if (followUpTaskId) {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card">
          <div class="modal-head">
            <span class="modal-title">${esc(t.modalFollowUpTitle)}</span>
            <button class="btn btn-sm" id="btn-close-modal">${esc(t.close)}</button>
          </div>
          <div id="modal-error-slot">${modalError ? `<div class="notice-bar err" style="margin-top:0;margin-bottom:10px"><span>${esc(modalError)}</span></div>` : ''}</div>
          <div class="field">
            <label class="field-label">${esc(t.modalFollowUpLabel)}</label>
            <textarea class="textarea" id="followup-prompt" placeholder="${esc(t.modalFollowUpPlaceholder)}"></textarea>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">${esc(t.cancel)}</button>
            <button class="btn btn-primary" id="btn-submit-followup">${esc(t.modalSendBtn)}</button>
          </div>
        </div>
      </div>
    `;
    bindModalEvents();
    return;
  }

  const cfg = state.config;
  const typeOpts = state.task_types.map((item) => `<option value="${esc(item.id)}">${esc(item.id)} · ${esc(taskTypeLabel(item.id, item.label))}</option>`).join('');
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-card">
        <div class="modal-head">
          <span class="modal-title">${esc(t.modalNewTitle)}</span>
          <button class="btn btn-sm" id="btn-close-modal">${esc(t.close)}</button>
        </div>
        <div id="modal-error-slot">${modalError ? `<div class="notice-bar err" style="margin-top:0;margin-bottom:10px"><span>${esc(modalError)}</span></div>` : ''}</div>
        <div id="modal-route-hint"></div>
        <div class="field">
          <label class="field-label">${esc(t.modalWorkspaceLabel)}</label>
          <input class="input" id="new-workspace" value="${esc(cfg.default_workspace)}" placeholder="${esc(t.workspacePlaceholder)}" />
        </div>
        <div class="section-grid" style="margin-top:0">
          <div class="field">
            <label class="field-label">${esc(t.modalTypeLabel)}</label>
            <select class="select" id="new-type">${typeOpts}</select>
          </div>
          <div class="field">
            <label class="field-label">${esc(t.modalExecLabel)}</label>
            <select class="select" id="new-executor">
              <option value="auto">${esc(t.execAuto)}</option>
              <option value="codex">${esc(t.execCodex)}</option>
              <option value="antigravity">${esc(t.execAgy)}</option>
            </select>
          </div>
        </div>
        <div class="section-grid" style="margin-top:0">
          <div class="field">
            <label class="field-label">${esc(t.modalModelLabel)}</label>
            <select class="select" id="new-model"></select>
          </div>
          <div class="field">
            <label class="field-label">${esc(t.modalEffortLabel)}</label>
            <select class="select" id="new-effort"></select>
          </div>
        </div>
        <div class="field">
          <label class="field-label">${esc(t.modalPromptLabel)}</label>
          <textarea class="textarea" id="new-prompt" placeholder="${esc(t.modalPromptPlaceholder)}"></textarea>
        </div>
        <div class="modal-foot">
          <button class="btn" id="btn-cancel-modal">${esc(t.cancel)}</button>
          <button class="btn btn-primary" id="btn-submit-new">${esc(t.modalSubmitBtn)}</button>
        </div>
      </div>
    </div>
  `;
  bindModalEvents();
  syncNewTaskDropdowns();
}

function syncNewTaskDropdowns(): void {
  if (!state || !modalOpen) return;
  const t = tx();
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
      ? `<div class="modal-hint">${esc(t.modalRouteHint)}</div>`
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
    const t = tx();
    const workspace = (document.getElementById('new-workspace') as HTMLInputElement).value.trim();
    const task_type = (document.getElementById('new-type') as HTMLSelectElement).value;
    const executor = (document.getElementById('new-executor') as HTMLSelectElement).value;
    const model = (document.getElementById('new-model') as HTMLSelectElement).value;
    const effort = (document.getElementById('new-effort') as HTMLSelectElement).value;
    const prompt = (document.getElementById('new-prompt') as HTMLTextAreaElement).value.trim();
    if (!workspace || !prompt) {
      updateModalError(t.errMissingWorkspacePrompt);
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
        updateModalError(data?.error || t.errSubmitFailed);
        return;
      }
      if (data?.config) {
        applyStatePayload(data);
        const lastRes = data.last_action_result as { id?: string; state?: string; message?: string } | undefined;
        if (lastRes?.state === 'delegated_to_native' || lastRes?.state === 'disabled') {
          updateModalError(lastRes.message || tx().errDelegatedFallback);
          renderMain();
          return;
        }
        if (lastRes?.id) {
          selectedTaskId = lastRes.id;
          activeTab = 'tasks';
        }
        modalOpen = false;
        modalError = '';
        setNotice(tx().msgSubmitted);
        renderModal();
        renderMain();
      }
    } catch (err) {
      updateModalError(err instanceof Error ? err.message : tx().errCommFailed);
    } finally {
      setModalSubmitting(false);
    }
  });

  document.getElementById('btn-submit-followup')?.addEventListener('click', async () => {
    if (modalBusy) return;
    const t = tx();
    const prompt = (document.getElementById('followup-prompt') as HTMLTextAreaElement).value.trim();
    const tid = followUpTaskId;
    if (!tid || !prompt) {
      updateModalError(t.errMissingFollowUp);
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
        updateModalError(data?.error || t.errFollowUpFailed);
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
        setNotice(tx().msgFollowUpSent);
        renderModal();
        renderMain();
      }
    } catch (err) {
      updateModalError(err instanceof Error ? err.message : tx().errCommFailed);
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
  const t = tx();
  document.documentElement.lang = currentLang();
  if (!state) {
    root.innerHTML = `<div class="shell"><div class="empty">${esc(t.connecting)}</div></div>`;
    return;
  }

  const savedScroll = captureScrollPositions();

  const enabled = state.config.enabled !== false;
  const modeBadge = !enabled ? t.modePaused : t.modeAdaptive;
  const banner = errorMessage
    ? `<div class="notice-bar err"><span>${esc(errorMessage)}</span><button class="btn btn-sm" id="btn-dismiss-msg">${esc(t.close)}</button></div>`
    : busyMessage
      ? `<div class="notice-bar"><span>${esc(busyMessage)}</span><button class="btn btn-sm" id="btn-dismiss-msg">${esc(t.close)}</button></div>`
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
          <span class="brand-title">${esc(t.appTitle)}</span>
          <span class="mode-pill">${esc(modeBadge)}</span>
        </div>
        <div class="top-actions">
          <button class="toggle-btn ${enabled ? 'on' : 'off'}" id="btn-toggle-enabled">
            <span class="dot ${enabled ? 'ok' : ''}"></span>${esc(enabled ? t.toggleOn : t.toggleOff)}
          </button>
          <button class="btn lang-btn" id="btn-toggle-lang" title="${esc(t.langSwitchTitle)}">${esc(t.langSwitchBtn)}</button>
          <button class="btn" id="btn-refresh-quota" ${probing ? 'disabled' : ''}>${esc(probing ? t.refreshing : t.refreshQuota)}</button>
          <button class="btn btn-primary" id="btn-new-task">${esc(t.newTask)}</button>
        </div>
      </header>

      <section class="quota-grid">
        ${renderQuotaCard(t.googleCardDefault, t.googleCardSub, state.official.google)}
        ${renderQuotaCard(t.codexCardDefault, t.codexCardSub, state.official.codex)}
      </section>

      ${banner}

      <nav class="tabs">
        <button class="tab-btn ${activeTab === 'tasks' ? 'active' : ''}" data-tab="tasks">${esc(t.tabTasks)}</button>
        <button class="tab-btn ${activeTab === 'settings' ? 'active' : ''}" data-tab="settings">${esc(t.tabSettings)}</button>
        <button class="tab-btn ${activeTab === 'routing' ? 'active' : ''}" data-tab="routing">${esc(t.tabRouting)}</button>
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
      errorMessage = data?.error || tx().errOpFailed;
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
    errorMessage = err instanceof Error ? err.message : tx().errCommFailed;
    renderMain();
  }
  return null;
}

async function refreshOfficial(silent = false): Promise<void> {
  if (probing) return;
  probing = true;
  if (!silent) setNotice(tx().msgProbing, 0);
  renderMain();
  try {
    const ok = await callUiTool('ui_refresh_official', {}, !silent);
    if (!silent) {
      if (ok) {
        setNotice(tx().msgProbed);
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
    setNotice(next ? tx().msgEnabling : tx().msgDisabling, 0);
    renderMain();
    const ok = await callUiTool('ui_save_config', { enabled: next });
    if (ok) {
      setNotice(next ? tx().msgEnabled : tx().msgDisabled);
      renderMain();
    }
  });

  document.getElementById('btn-toggle-lang')?.addEventListener('click', async () => {
    const nextLang: Lang = currentLang() === 'en' ? 'zh-CN' : 'en';
    localLangFallback = nextLang;
    renderMain();
    if (modalOpen || followUpTaskId) {
      renderModal();
    }
    const ok = await callUiTool('ui_save_config', { language: nextLang });
    if (ok) {
      if (ok.config.language === nextLang) {
        localLangFallback = null;
      }
      setNotice(tx().msgLangSwitched, 2200);
      renderMain();
      if (modalOpen || followUpTaskId) {
        renderModal();
      }
    }
  });

  document.getElementById('btn-refresh-quota')?.addEventListener('click', () => { void refreshOfficial(false); });
  document.getElementById('btn-refresh-tasks')?.addEventListener('click', async () => {
    const ok = await callUiTool('ui_get_state', {}, true);
    if (ok) {
      setNotice(tx().msgTasksRefreshed, 2000);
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
      const t = tx();
      const actionMessages: Record<string, string> = {
        cancel: t.msgCancelled,
        retry: t.msgRetried,
      };
      actionBusy = true;
      setNotice(t.msgProcessing, 0);
      renderMain();
      try {
        const ok = await callUiTool('ui_task_action', { task_id: selectedTaskId, action });
        if (ok) {
          const lastRes = ok.last_action_result as { id?: string } | undefined;
          if (action === 'retry' && lastRes?.id) {
            selectedTaskId = lastRes.id;
          }
          setNotice(actionMessages[action] || tx().msgDone);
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
        setNotice(tx().msgModelSaved);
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
      setNotice(checked ? tx().msgNoSyncOn : tx().msgNoSyncOff);
      renderMain();
    }
  });

  document.getElementById('btn-save-general')?.addEventListener('click', async () => {
    const ws = (document.getElementById('cfg-workspace') as HTMLInputElement).value.trim();
    const timeoutRaw = Number((document.getElementById('cfg-timeout') as HTMLInputElement).value);
    const noSync = (document.getElementById('cfg-no-sync') as HTMLInputElement).checked;
    if (!Number.isFinite(timeoutRaw) || timeoutRaw < 15 || timeoutRaw > 900) {
      errorMessage = tx().errTimeoutRange;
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
      setNotice(tx().msgGeneralSaved);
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
