/** Bilingual UI strings (zh-CN / en) for the codex-collab MCP App panel. */

export type Lang = 'zh-CN' | 'en';

export interface TextPack {
  appTitle: string;
  modePaused: string;
  modeAdaptive: string;
  toggleOn: string;
  toggleOff: string;
  langSwitchBtn: string;
  langSwitchTitle: string;
  refreshQuota: string;
  refreshing: string;
  newTask: string;
  close: string;
  cancel: string;
  connecting: string;
  loading: string;
  googleCardDefault: string;
  googleCardSub: string;
  codexCardDefault: string;
  codexCardSub: string;
  statusUnknown: string;
  statusRefreshing: string;
  statusConnected: string;
  statusUnavailable: string;
  quotaUnknown: string;
  quotaWaiting: string;
  quotaQuerying: string;
  quotaResetPrefix: string;
  quotaFullIdle: string;
  quotaResetUnknown: string;
  quotaResetSoon: string;
  quotaUnlimitedLabel: string;
  quotaUnlimitedDesc: string;
  quotaNoFixedWindow: string;
  quotaCreditsLabel: string;
  tabTasks: string;
  tabSettings: string;
  tabRouting: string;
  filterAll: string;
  filterRunning: string;
  filterCompleted: string;
  filterIssue: string;
  refreshTasks: string;
  emptyTasks: string;
  detailResult: string;
  detailTranscript: string;
  detailEvents: string;
  actionFollowUp: string;
  actionRetry: string;
  actionCancel: string;
  loadingDetail: string;
  loadingTranscript: string;
  projectDirLabel: string;
  projectDirTip: string;
  taskMetaType: string;
  taskMetaExec: string;
  taskMetaModel: string;
  taskMetaEffort: string;
  codexSessionLabel: string;
  noticePrefix: string;
  errorPrefix: string;
  defaultLabel: string;
  runningResultPlaceholder: string;
  noReplyYet: string;
  noEventsYet: string;
  transcriptAgyMeta: string;
  transcriptSyncedMeta: string;
  transcriptLocalMeta: string;
  transcriptArchivePrefix: string;
  transcriptPendingFile: string;
  rolePrompt: string;
  roleCommentary: string;
  roleReply: string;
  roleError: string;
  turnPrefix: string;
  turnSuffix: string;
  inProgress: string;
  runningSec: (s: number) => string;
  pausedNotice: string;
  adaptiveTitle: string;
  adaptiveDesc: string;
  codexSectionTitle: string;
  codexSectionSub: string;
  codexModelLabel: string;
  codexEffortLabel: string;
  codexAccessLabel: string;
  accessFullCodex: string;
  accessWorkspaceCodex: string;
  accessReadOnlyCodex: string;
  simpleSectionTitle: string;
  simpleSectionSub: string;
  simpleModelLabel: string;
  simpleEffortLabel: string;
  simpleAccessLabel: string;
  accessFullSimple: string;
  accessReadOnlySimple: string;
  workspaceSectionTitle: string;
  defaultWorkspaceLabel: string;
  workspacePlaceholder: string;
  timeoutLabel: string;
  noSyncLabel: string;
  saveGeneralBtn: string;
  routingHeadingPaused: string;
  routingHeadingAdaptive: string;
  routingTitle: (mode: string) => string;
  routingSub: string;
  colType: string;
  colScenario: string;
  colChannel: string;
  colDefaultModel: string;
  routePausedTarget: string;
  routePausedModel: string;
  routeCodexTarget: string;
  routeSimpleTarget: string;
  routeSimpleModel: (m: string, e: string) => string;
  cliSectionTitle: string;
  notDetected: string;
  modalFollowUpTitle: string;
  modalFollowUpLabel: string;
  modalFollowUpPlaceholder: string;
  modalSendBtn: string;
  modalSendingBtn: string;
  modalNewTitle: string;
  modalWorkspaceLabel: string;
  modalTypeLabel: string;
  modalExecLabel: string;
  execAuto: string;
  execCodex: string;
  execAgy: string;
  modalModelLabel: string;
  modalEffortLabel: string;
  modalPromptLabel: string;
  modalPromptPlaceholder: string;
  modalSubmitBtn: string;
  modalSubmittingBtn: string;
  modalRouteHint: string;
  errMissingWorkspacePrompt: string;
  errMissingFollowUp: string;
  errTimeoutRange: string;
  errSubmitFailed: string;
  errFollowUpFailed: string;
  errCommFailed: string;
  errOpFailed: string;
  errDelegatedFallback: string;
  errCannotOpenPath: (p: string) => string;
  msgSubmitted: string;
  msgFollowUpSent: string;
  msgProbing: string;
  msgProbed: string;
  msgEnabling: string;
  msgDisabling: string;
  msgEnabled: string;
  msgDisabled: string;
  msgTasksRefreshed: string;
  msgProcessing: string;
  msgCancelled: string;
  msgRetried: string;
  msgDone: string;
  msgModelSaved: string;
  msgNoSyncOn: string;
  msgNoSyncOff: string;
  msgGeneralSaved: string;
  msgLangSwitched: string;
  efforts: Record<string, string>;
  states: Record<string, string>;
  phases: Record<string, string>;
  taskTypes: Record<string, string>;
  formatSpan: (days: number, hours: number, mins: number) => string;
  formatWindowLabel: (kind: string, fallbackName?: string) => string;
}

const ZH: TextPack = {
  appTitle: 'Codex 协作',
  modePaused: '自动协作已暂停',
  modeAdaptive: '自适应 · Orchestrator 原生 / 单模型 agy + Codex',
  toggleOn: '自动协作：已开启',
  toggleOff: '自动协作：已关闭',
  langSwitchBtn: 'EN',
  langSwitchTitle: 'Switch interface to English',
  refreshQuota: '刷新额度',
  refreshing: '刷新中...',
  newTask: '新建任务',
  close: '关闭',
  cancel: '取消',
  connecting: '正在连接 Codex 协作插件服务...',
  loading: '正在加载...',
  googleCardDefault: 'Google Antigravity',
  googleCardSub: '本机 Antigravity（支持 Free / Pro / Ultra）',
  codexCardDefault: 'OpenAI Codex',
  codexCardSub: 'Codex（复杂与修 Bug 主力，支持全订阅）',
  statusUnknown: '未探测',
  statusRefreshing: '刷新中',
  statusConnected: '已连接',
  statusUnavailable: '不可用',
  quotaUnknown: '未知',
  quotaWaiting: '等待刷新',
  quotaQuerying: '正在查询官方额度...',
  quotaResetPrefix: '重置：',
  quotaFullIdle: '满额，未开始计窗',
  quotaResetUnknown: '重置时间未知',
  quotaResetSoon: '即将重置',
  quotaUnlimitedLabel: '额度窗口',
  quotaUnlimitedDesc: '当前订阅无固定时间窗限制（Unlimited）',
  quotaNoFixedWindow: '当前订阅未返回固定时间窗（按套餐配额动态分配）',
  quotaCreditsLabel: '可用 Credits',
  tabTasks: '任务记录',
  tabSettings: '模型与设置',
  tabRouting: '分工与环境',
  filterAll: '全部',
  filterRunning: '进行中',
  filterCompleted: '已完成',
  filterIssue: '异常 / 中断',
  refreshTasks: '刷新任务',
  emptyTasks: '暂无匹配任务。日常简单任务在 Antigravity 对话中直接完成；复杂开发与修 Bug 会记录在此。',
  detailResult: '执行结果',
  detailTranscript: '对话记录',
  detailEvents: '事件记录',
  actionFollowUp: '继续会话',
  actionRetry: '重试',
  actionCancel: '取消',
  loadingDetail: '正在读取任务详情...',
  loadingTranscript: '正在读取本地对话存档...',
  projectDirLabel: '项目目录：',
  projectDirTip: '点击在文件夹中打开项目目录',
  taskMetaType: '任务类型：',
  taskMetaExec: '执行器：',
  taskMetaModel: '模型：',
  taskMetaEffort: '思考强度：',
  codexSessionLabel: 'Codex 会话：',
  noticePrefix: '提示：',
  errorPrefix: '错误：',
  defaultLabel: '默认',
  runningResultPlaceholder: '任务正在执行中，完成后显示结果...',
  noReplyYet: '暂无回复文本。',
  noEventsYet: '暂无事件记录。',
  transcriptAgyMeta: '本机 Antigravity ACP · 本地存档',
  transcriptSyncedMeta: '已同步到 Codex 客户端',
  transcriptLocalMeta: '仅本地存档（未同步到 Codex 客户端）',
  transcriptArchivePrefix: '本地存档：',
  transcriptPendingFile: '任务完成后自动生成本地存档',
  rolePrompt: '指令',
  roleCommentary: '过程说明',
  roleReply: '模型回复',
  roleError: '错误信息',
  turnPrefix: '第 ',
  turnSuffix: ' 轮',
  inProgress: '进行中',
  runningSec: (s) => `已运行 ${s}s`,
  pausedNotice: '自动协作当前已关闭（主大脑将自行处理全部任务）。点击右上角「自动协作：已关闭」可随时恢复。',
  adaptiveTitle: '自适应协作模式',
  adaptiveDesc: 'Antigravity 选择 Orchestrator 时简单活原生自动处理、复杂活派 Codex；选择任意单独模型时简单活自动走本机 agy acp、复杂活派 Codex。',
  codexSectionTitle: '复杂任务模型（Codex / ChatGPT 全订阅）',
  codexSectionSub: '负责 bug、complex、architecture、review、refactor 类型任务',
  codexModelLabel: 'Codex 模型',
  codexEffortLabel: '思考强度（推理等级）',
  codexAccessLabel: 'Codex 工作区权限',
  accessFullCodex: 'full · 完全访问（可运行测试与修改）',
  accessWorkspaceCodex: 'workspace · 仅限当前工作区读写',
  accessReadOnlyCodex: 'read-only · 只读分析',
  simpleSectionTitle: '简单任务模型（本机 agy acp / Google Antigravity）',
  simpleSectionSub: 'Antigravity 选择非 Orchestrator 的单独模型时，简单任务自动使用以下配置',
  simpleModelLabel: '简单任务模型',
  simpleEffortLabel: '思考强度（thought_level）',
  simpleAccessLabel: 'Antigravity ACP 权限',
  accessFullSimple: 'full · 完全访问（受信项目）',
  accessReadOnlySimple: 'read-only · 只读与 Plan 模式',
  workspaceSectionTitle: '工作区与执行边界',
  defaultWorkspaceLabel: '默认项目绝对路径（可选）',
  workspacePlaceholder: '例如 D:\\Projects\\MyApp 或 /Users/you/my-app',
  timeoutLabel: '单任务超时时间（秒，15–900）',
  noSyncLabel: '不写入 Codex 客户端会话列表（使用临时会话，完整对话记录仅存本地插件内查看，勾选即时生效）',
  saveGeneralBtn: '保存路径与超时',
  routingHeadingPaused: '已关闭自动协作',
  routingHeadingAdaptive: '自适应模式',
  routingTitle: (mode) => `三层分工与强制路由表（${mode} · 本工作区直连）`,
  routingSub: '问答、极小微调（20 行内）、前端样式微调与验收由主大脑自理；步骤明确的常规活自适应走原生或 Hydrogen；查 Bug、复杂重构、核心逻辑与代码审查强制派给 Codex；失败 1–2 轮自动升级 Codex。',
  colType: '类型标识',
  colScenario: '适用场景',
  colChannel: '执行通道',
  colDefaultModel: '默认模型 / 思考强度',
  routePausedTarget: '已关闭自动协作',
  routePausedModel: '由当前 Antigravity 模型自行处理',
  routeCodexTarget: 'Codex（OpenAI 官方订阅）',
  routeSimpleTarget: '自适应（Orchestrator→原生 / 单模型→agy acp）',
  routeSimpleModel: (m, e) => `单模型时用 ${m} / ${e}`,
  cliSectionTitle: '本机 CLI 与环境路径',
  notDetected: '未检测到',
  modalFollowUpTitle: '继续原会话追加指令',
  modalFollowUpLabel: '追加指令',
  modalFollowUpPlaceholder: '说明下一步修改要求或补充测试条件...',
  modalSendBtn: '发送指令',
  modalSendingBtn: '发送中...',
  modalNewTitle: '新建协作任务',
  modalWorkspaceLabel: '项目绝对路径',
  modalTypeLabel: '任务类型',
  modalExecLabel: '执行通道',
  execAuto: '自动（按自适应方案路由）',
  execCodex: 'Codex（OpenAI 官方订阅）',
  execAgy: 'Antigravity 本机（agy acp）',
  modalModelLabel: '模型',
  modalEffortLabel: '思考强度',
  modalPromptLabel: '任务说明',
  modalPromptPlaceholder: '写明目标、涉及文件以及需要运行的测试命令...',
  modalSubmitBtn: '开始执行',
  modalSubmittingBtn: '提交中...',
  modalRouteHint: '简单任务在 Orchestrator 对话中默认原生处理；如需从面板直接下发，请将执行通道选为「Antigravity 本机」或「Codex」。',
  errMissingWorkspacePrompt: '请填写项目绝对路径和任务说明。',
  errMissingFollowUp: '请填写追加指令。',
  errTimeoutRange: '单任务超时时间必须在 15 到 900 秒之间。',
  errSubmitFailed: '提交任务失败，请检查参数。',
  errFollowUpFailed: '继续会话失败，请检查任务状态。',
  errCommFailed: '与插件服务通信失败。',
  errOpFailed: '操作失败，请检查参数。',
  errDelegatedFallback: '当前模式未经桥接派发，请调整执行通道后重试。',
  errCannotOpenPath: (p) => `无法打开路径：${p}`,
  msgSubmitted: '任务已提交，正在后台执行。',
  msgFollowUpSent: '已向原会话发送追加指令。',
  msgProbing: '正在获取 Google Antigravity 与 Codex 官方额度及模型目录...',
  msgProbed: '已更新官方额度与可用模型目录。',
  msgEnabling: '正在开启自动协作...',
  msgDisabling: '正在关闭自动协作...',
  msgEnabled: '已开启自动协作。',
  msgDisabled: '已关闭自动协作（可随时再次开启）。',
  msgTasksRefreshed: '任务列表已刷新。',
  msgProcessing: '正在处理任务操作...',
  msgCancelled: '已发送取消请求。',
  msgRetried: '已重新提交任务。',
  msgDone: '操作已完成。',
  msgModelSaved: '模型与权限配置已保存。',
  msgNoSyncOn: '已设为仅本地存档（不写入 Codex 会话列表）。',
  msgNoSyncOff: '已设为同步写入 Codex 会话列表。',
  msgGeneralSaved: '工作区与执行边界设置已保存。',
  msgLangSwitched: '界面语言已切换为简体中文。',
  efforts: {
    low: '低 · 快速响应',
    medium: '中 · 均衡',
    high: '高 · 推荐',
    xhigh: '极高 · 深度推理',
    max: '最大 · 重度任务',
    ultra: '极致 · 最深推理',
  },
  states: {
    running: '运行中',
    cancelling: '取消中',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消',
    interrupted: '已中断',
  },
  phases: {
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
  },
  taskTypes: {
    bug: '缺陷排查与修复',
    complex: '复杂开发与重构',
    architecture: '架构设计与方案',
    review: '代码审查与核查',
    refactor: '跨文件深度重构',
    simple: '简单改动与小修',
    docs: '文档与注释编写',
    test: '常规单元测试',
  },
  formatSpan: (days, hours, mins) =>
    days > 0 ? `约 ${days}天${hours}小时后` : hours > 0 ? `约 ${hours}小时${mins}分后` : `约 ${mins}分钟后`,
  formatWindowLabel: (kind, fallbackName) => {
    const k = kind.toLowerCase();
    if (k === '5h') return '5 小时额度';
    if (k === 'weekly') return '周额度';
    if (k === 'daily') return '日额度';
    if (k === 'monthly') return '月额度';
    if (k === '1h') return '1 小时额度';
    if (k === 'primary') return '主窗口额度';
    if (k === 'secondary') return '周期额度';
    if (/^\d+h$/.test(k)) return `${k.slice(0, -1)} 小时额度`;
    if (/^\d+d$/.test(k)) return `${k.slice(0, -1)} 天额度`;
    if (/^\d+m$/.test(k)) return `${k.slice(0, -1)} 分钟额度`;
    return fallbackName || kind || '套餐额度';
  },
};

const EN: TextPack = {
  appTitle: 'Codex Collab',
  modePaused: 'Auto-Collab Paused',
  modeAdaptive: 'Adaptive · Orchestrator Native / Standalone agy + Codex',
  toggleOn: 'Auto-Collab: On',
  toggleOff: 'Auto-Collab: Off',
  langSwitchBtn: '中文',
  langSwitchTitle: '切换界面为简体中文',
  refreshQuota: 'Refresh Quotas',
  refreshing: 'Refreshing...',
  newTask: 'New Task',
  close: 'Close',
  cancel: 'Cancel',
  connecting: 'Connecting to Codex Collab server...',
  loading: 'Loading...',
  googleCardDefault: 'Google Antigravity',
  googleCardSub: 'Local Antigravity (Free / Pro / Ultra)',
  codexCardDefault: 'OpenAI Codex',
  codexCardSub: 'Codex (Complex, Bugs & Reviews · All Tiers)',
  statusUnknown: 'Not Probed',
  statusRefreshing: 'Refreshing',
  statusConnected: 'Connected',
  statusUnavailable: 'Unavailable',
  quotaUnknown: 'N/A',
  quotaWaiting: 'Click Refresh Quotas',
  quotaQuerying: 'Querying official quotas...',
  quotaResetPrefix: 'Resets: ',
  quotaFullIdle: '100% full, window not started',
  quotaResetUnknown: 'Reset time unknown',
  quotaResetSoon: 'Resetting soon',
  quotaUnlimitedLabel: 'Quota Window',
  quotaUnlimitedDesc: 'No fixed time-window cap on this plan (Unlimited)',
  quotaNoFixedWindow: 'No fixed time-window limits reported for this tier',
  quotaCreditsLabel: 'Credits Balance',
  tabTasks: 'Tasks',
  tabSettings: 'Models & Settings',
  tabRouting: 'Routing & Env',
  filterAll: 'All',
  filterRunning: 'Active',
  filterCompleted: 'Completed',
  filterIssue: 'Issues',
  refreshTasks: 'Refresh',
  emptyTasks: 'No matching tasks. Simple tasks run natively in Antigravity; complex development, bug fixes, and reviews appear here.',
  detailResult: 'Result',
  detailTranscript: 'Transcript',
  detailEvents: 'Events',
  actionFollowUp: 'Follow Up',
  actionRetry: 'Retry',
  actionCancel: 'Cancel',
  loadingDetail: 'Loading task details...',
  loadingTranscript: 'Loading local transcript...',
  projectDirLabel: 'Workspace: ',
  projectDirTip: 'Click to open project folder',
  taskMetaType: 'Type: ',
  taskMetaExec: 'Executor: ',
  taskMetaModel: 'Model: ',
  taskMetaEffort: 'Effort: ',
  codexSessionLabel: 'Codex Thread: ',
  noticePrefix: 'Notice: ',
  errorPrefix: 'Error: ',
  defaultLabel: 'Default',
  runningResultPlaceholder: 'Task is running; output will appear upon completion...',
  noReplyYet: 'No reply text available.',
  noEventsYet: 'No events recorded.',
  transcriptAgyMeta: 'Local Antigravity ACP · Archived Locally',
  transcriptSyncedMeta: 'Synced to Codex App History',
  transcriptLocalMeta: 'Local Archive Only (Not Synced to Codex App)',
  transcriptArchivePrefix: 'Archive: ',
  transcriptPendingFile: 'Saved automatically when task completes',
  rolePrompt: 'Prompt',
  roleCommentary: 'Commentary',
  roleReply: 'Model Reply',
  roleError: 'Error',
  turnPrefix: 'Turn ',
  turnSuffix: '',
  inProgress: 'Running',
  runningSec: (s) => `${s}s elapsed`,
  pausedNotice: 'Auto-Collab is paused (active Antigravity model handles all tasks). Click "Auto-Collab: Off" in the top right to resume.',
  adaptiveTitle: 'Adaptive Collaboration Mode',
  adaptiveDesc: 'With Orchestrator models, routine tasks run natively and complex tasks delegate to Codex. With any standalone model, routine tasks route via local agy acp while complex tasks delegate to Codex.',
  codexSectionTitle: 'Complex Tasks (Codex · All ChatGPT Plans)',
  codexSectionSub: 'Handles bug, complex, architecture, review, and refactor tasks',
  codexModelLabel: 'Codex Model',
  codexEffortLabel: 'Reasoning Effort',
  codexAccessLabel: 'Codex Workspace Access',
  accessFullCodex: 'full · Full access (edits & tests)',
  accessWorkspaceCodex: 'workspace · Workspace-scoped write',
  accessReadOnlyCodex: 'read-only · Read-only analysis',
  simpleSectionTitle: 'Routine Tasks (Local agy acp · Google Antigravity)',
  simpleSectionSub: 'Used automatically for routine tasks when a non-Orchestrator standalone model is active',
  simpleModelLabel: 'Routine Task Model',
  simpleEffortLabel: 'Thinking Effort (thought_level)',
  simpleAccessLabel: 'Antigravity ACP Access',
  accessFullSimple: 'full · Full access (trusted workspace)',
  accessReadOnlySimple: 'read-only · Read-only / Plan mode',
  workspaceSectionTitle: 'Workspace & Execution Limits',
  defaultWorkspaceLabel: 'Default Project Path (Optional)',
  workspacePlaceholder: 'e.g. D:\\Projects\\MyApp or /Users/you/my-app',
  timeoutLabel: 'Task Timeout (seconds, 15–900)',
  noSyncLabel: 'Keep Codex App history clean (use ephemeral sessions; archive transcripts locally)',
  saveGeneralBtn: 'Save Path & Timeout',
  routingHeadingPaused: 'Auto-Collab Paused',
  routingHeadingAdaptive: 'Adaptive Mode',
  routingTitle: (mode) => `3-Tier Routing Matrix (${mode} · Direct Workspace)`,
  routingSub: 'Main brain handles Q&A, tiny edits (<=20 lines), minor UI tweaks, and reviews. Routine tasks route adaptively to native Orchestrator or Hydrogen. Bugs, refactors, core logic, and reviews delegate to Codex (with auto-escalation after 1–2 failed tries).',
  colType: 'Task Type',
  colScenario: 'Use Case',
  colChannel: 'Execution Path',
  colDefaultModel: 'Default Model / Effort',
  routePausedTarget: 'Auto-Collab Paused',
  routePausedModel: 'Handled by active Antigravity model',
  routeCodexTarget: 'Codex (OpenAI Subscription)',
  routeSimpleTarget: 'Adaptive (Orchestrator -> Native / Standalone -> agy acp)',
  routeSimpleModel: (m, e) => `${m} / ${e} on standalone models`,
  cliSectionTitle: 'Local CLI & Runtime Paths',
  notDetected: 'Not detected',
  modalFollowUpTitle: 'Follow Up in Same Session',
  modalFollowUpLabel: 'Follow-up Instruction',
  modalFollowUpPlaceholder: 'Describe next changes or additional verification steps...',
  modalSendBtn: 'Send',
  modalSendingBtn: 'Sending...',
  modalNewTitle: 'New Collaboration Task',
  modalWorkspaceLabel: 'Absolute Project Path',
  modalTypeLabel: 'Task Type',
  modalExecLabel: 'Executor',
  execAuto: 'Auto (Adaptive Routing)',
  execCodex: 'Codex (OpenAI Subscription)',
  execAgy: 'Local Antigravity (agy acp)',
  modalModelLabel: 'Model',
  modalEffortLabel: 'Thinking Effort',
  modalPromptLabel: 'Task Instructions',
  modalPromptPlaceholder: 'Specify goals, target files, and test commands to run...',
  modalSubmitBtn: 'Start Task',
  modalSubmittingBtn: 'Submitting...',
  modalRouteHint: 'Routine tasks run natively in Orchestrator chats; to launch directly from this panel, pick "Local Antigravity" or "Codex".',
  errMissingWorkspacePrompt: 'Please provide both the absolute project path and task instructions.',
  errMissingFollowUp: 'Please enter a follow-up instruction.',
  errTimeoutRange: 'Task timeout must be between 15 and 900 seconds.',
  errSubmitFailed: 'Failed to submit task. Please check parameters.',
  errFollowUpFailed: 'Failed to follow up. Please check task state.',
  errCommFailed: 'Communication with plugin server failed.',
  errOpFailed: 'Operation failed. Please check parameters.',
  errDelegatedFallback: 'This route delegates to native chat. Choose an explicit executor to run from the panel.',
  errCannotOpenPath: (p) => `Cannot open path: ${p}`,
  msgSubmitted: 'Task submitted and running in background.',
  msgFollowUpSent: 'Follow-up instruction sent.',
  msgProbing: 'Probing official Google Antigravity & Codex quotas and models...',
  msgProbed: 'Updated official quotas and available models.',
  msgEnabling: 'Enabling Auto-Collab...',
  msgDisabling: 'Pausing Auto-Collab...',
  msgEnabled: 'Auto-Collab enabled.',
  msgDisabled: 'Auto-Collab paused (you can re-enable anytime).',
  msgTasksRefreshed: 'Task list refreshed.',
  msgProcessing: 'Processing task action...',
  msgCancelled: 'Cancellation requested.',
  msgRetried: 'Task resubmitted.',
  msgDone: 'Action completed.',
  msgModelSaved: 'Model and permission settings saved.',
  msgNoSyncOn: 'Switched to local-only archive (ephemeral Codex threads).',
  msgNoSyncOff: 'Switched to syncing threads to Codex App history.',
  msgGeneralSaved: 'Workspace and timeout settings saved.',
  msgLangSwitched: 'Interface switched to English.',
  efforts: {
    low: 'Low · Fast',
    medium: 'Medium · Balanced',
    high: 'High · Recommended',
    xhigh: 'XHigh · Deep Reasoning',
    max: 'Max · Heavy Tasks',
    ultra: 'Ultra · Maximum Depth',
  },
  states: {
    running: 'Running',
    cancelling: 'Cancelling',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
    interrupted: 'Interrupted',
  },
  phases: {
    preparing: 'Preparing',
    starting_turn: 'Starting Turn',
    thinking: 'Thinking',
    executing_command: 'Running Command',
    executing_tool: 'Running Tool',
    responding: 'Responding',
    cancelling: 'Cancelling',
    deadline_reached: 'Timeout Reached',
    server_restarted: 'Interrupted by Restart',
    server_stopped: 'Interrupted by Stop',
    runtime_error: 'Runtime Error',
  },
  taskTypes: {
    bug: 'Bug Investigation & Fix',
    complex: 'Complex Dev & Refactor',
    architecture: 'Architecture & Design',
    review: 'Code Review & Audit',
    refactor: 'Multi-File Refactoring',
    simple: 'Simple Edit',
    docs: 'Docs & Comments',
    test: 'Routine Unit Tests',
  },
  formatSpan: (days, hours, mins) =>
    days > 0 ? `in ~${days}d ${hours}h` : hours > 0 ? `in ~${hours}h ${mins}m` : `in ~${mins}m`,
  formatWindowLabel: (kind, fallbackName) => {
    const k = kind.toLowerCase();
    if (k === '5h') return '5-Hour Limit';
    if (k === 'weekly') return 'Weekly Limit';
    if (k === 'daily') return 'Daily Limit';
    if (k === 'monthly') return 'Monthly Limit';
    if (k === '1h') return '1-Hour Limit';
    if (k === 'primary') return 'Primary Limit';
    if (k === 'secondary') return 'Secondary Limit';
    if (/^\d+h$/.test(k)) return `${k.slice(0, -1)}-Hour Limit`;
    if (/^\d+d$/.test(k)) return `${k.slice(0, -1)}-Day Limit`;
    if (/^\d+m$/.test(k)) return `${k.slice(0, -1)}-Min Limit`;
    return fallbackName || kind || 'Plan Limit';
  },
};

export function getText(lang: Lang | string | undefined): TextPack {
  return String(lang || '').toLowerCase().startsWith('en') ? EN : ZH;
}
