---
name: codex-delegate
description: 指导主大脑通过 Codex 协作插件在本工作区安全地按自适应三层分工委派任务（Codex 攻坚/修 Bug/审查，Hydrogen 常规活，主大脑统筹与验收）。
---

# Codex 协作委派指南

当 `codex-collab` 自动协作开启时，遵循以下直接工作区自适应三层分工流程：

## 1. 先核对总开关与配置

1. 动笔改代码前，先调用 `codex_config` 确认 `enabled` 及默认模型配置。
2. 若 `enabled == false`，直接由当前 Antigravity 模型自行完成（除非用户明确点名调用 Codex）。
3. 如需判断剩余额度，调用 `codex_quota` 查看 Google Antigravity 与 OpenAI Codex 的当前订阅计划、动态额度窗口与重置时间。

## 2. 严格按自适应三层分工触发 `codex_run`

- **自己做**：问答、拆解方案、1–2 文件/20 行内极小修改、前端视觉微调、最终验收。
- **简单常规活（`simple` / `docs` / `test`）**：
  - 使用 `Orchestrator` 系列模型时直接原生处理；
  - 使用任意非 Orchestrator 单独模型时调用 `codex_run(workspace=..., task_type=..., host_model=...)` 派给本机 `agy acp`（Hydrogen）。
- **必须派给 Codex（禁止私自代劳）**：
  - `bug`（查 Bug / 修 Bug）、`complex`（复杂开发）、`refactor`（跨文件重构）、`architecture`（架构设计）、`review`（独立代码审查）；
  - 或主大脑/Hydrogen 连续 1–2 轮未解决的卡点。

## 3. 调用参数与验收闭环

调用 `codex_run` 时：
- `workspace`：当前项目的**本机绝对路径**（直接在本工作区读写，不创建多余 worktree）。
- `task_type`：准确选择 `bug` / `complex` / `architecture` / `review` / `refactor` / `simple` / `docs` / `test`。
- `host_model`：传入当前 Antigravity 对话模型名（供自适应判定与记录）。
- `model` / `effort`：除非用户临时指定，否则**留空**，沿用面板配置。
- `prompt`：写清目标、涉及文件、约束条件和必须执行的验证/测试命令。

等待与验收：
1. 任务运行期间主大脑不并发修改相同文件，调用 `codex_status(task_id, wait_seconds=15)` 等待终态。
2. 核对返回的 `result` 与改动文件（必要时复跑关键测试）再汇报用户。
3. 如需追加修改，调用 `codex_follow_up(task_id, prompt, wait_seconds=15)`；如需调设置或查看本地对话存档，调用 `codex_panel`。
