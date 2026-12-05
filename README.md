<div align="center">

<img src="assets/logo.svg" alt="Codex 协作 Logo" width="72" height="72" />

# Antigravity × Codex 协作插件 (`codex-collab`)

**单 Google AI Pro 账号 + ChatGPT Plus（OpenAI Codex）的 Antigravity 原生自适应多模型协作插件**

**简体中文** | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Antigravity Plugin](https://img.shields.io/badge/Antigravity-Native%20Plugin%20%2B%20MCP%20App-059669.svg)](#一键安装)
[![Zero API Key](https://img.shields.io/badge/Auth-Official%20Subscription%20Only-1d4ed8.svg)](#安全与隐私边界)

</div>

---

## 这是什么？

**`codex-collab`** 是一款直接运行在 **Google Antigravity** 内部（左侧栏 / 对话辅助面板）的原生插件与 MCP App。它把你现有的 **Google AI Pro（Antigravity）** 与 **ChatGPT Plus（OpenAI Codex）** 两条订阅额度无缝整合到同一个项目工作区中，实现：

- **零配置自适应三层分工**：根据你在 Antigravity 选择的模型自动路由——日常问答与极小修改由主大脑自理，步骤明确的常规活由轻量模型（Hydrogen）承接，疑难 Bug、跨文件重构与独立代码审查强制委派 Codex（`gpt-6.2-sol`）攻坚。
- **直接本工作区协作**：不创建多余的 Git Worktree 副本、无需手动“应用补丁”，Codex / Hydrogen 直接读写你当前项目文件夹（含未提交的新代码），改完编辑器立刻可见。
- **不污染 Codex 客户端 + Markdown 本地对话存档**：默认使用 Codex 官方临时会话（`ephemeral=True`），不往 Codex App 聊天列表里堆砌记录；所有轮次的**指令 / 过程说明 / 模型回复**自动存档在本地插件面板，以 Markdown 富文本展示，且支持点击 `[文件名:行号]` 直接跳转打开代码文件或定位所在文件夹。
- **双平台 5 小时 / 周额度实时看板**：一屏查看 Google AI Pro 与 ChatGPT Plus 的 5 小时剩余额度、周剩余额度与各自重置倒计时。
- **零 API Key、零硬编码路径、开箱即用**：完全复用本机官方客户端登录态，首次运行自动准备独立 Python 虚拟环境。

---

## 界面预览

### 1. 主面板：双平台额度看板 + 任务记录 + Markdown 对话存档
支持实时展示双平台 5h / 周额度与重置倒计时，对话记录中仅保留清爽的「指令」「过程说明」「模型回复」，完整渲染 Markdown 格式与可点击的文件跳转芯片：

![任务记录与 Markdown 对话存档](docs/panel-tasks.png)

### 2. 模型与设置：自适应模式 + 双平台模型与思考强度自选
支持分别配置 Codex 模型（`low`–`ultra`）与简单任务模型（`low`–`xhigh`）、工作区权限、默认项目路径、超时时间与「不写入 Codex 会话列表」即时开关：

![模型与设置页](docs/panel-settings.png)

### 3. 分工与环境：三层强制路由表与本机环境自检

![三层分工与环境路径](docs/panel-routing.png)

---

## 自适应三层分工机制（什么时候谁来做？）

本插件参考了 Google Antigravity 原生 **Orchestrator（规划者 + Hydrogen 执行者 + 摩擦回退）** 机制与主流开源多模型协作实践（如 `oh-my-opencode`、跨厂商交叉 Code Review），将研发任务划分为清晰的三层：

```mermaid
flowchart TD
    U[用户在 Antigravity 发起任务] --> C{自动协作总开关<br/>是否开启?}
    C -- 已关闭 --> M0[当前 Antigravity 模型自行处理]
    C -- 已开启 --> T{判断任务类型与复杂度}

    T -- 问答 / 方案讨论 / 20行内微调<br/>前端样式微调 / 最终验收 --> M1[主大脑直接处理<br/>零子进程开销 · 上下文最全]

    T -- 简单常规活<br/>simple / docs / test --> H{当前 Antigravity 所选模型}
    H -- Orchestrator 系列<br/>Neon / Carbon --> H1[Antigravity 原生自动处理<br/>内部无缝切 Hydrogen]
    H -- 任意单独模型<br/>Gemini Neon / Claude Opus 等 --> H2[经本机 agy acp 派发<br/>使用面板配置的简单任务模型]

    T -- 查Bug / 修Bug / 复杂开发<br/>跨文件重构 / 架构 / 代码审查 --> X[强制委派 Codex<br/>GPT-6.2-Sol 直接本工作区攻坚]

    H2 -- 执行失败 --> X
    M1 -- 连改 1~2 轮未解决 --> X
    X --> R[主大脑复核结果与测试证据后汇报]
```

### 详细路由对照表

| 层级 | 任务场景 | 类型标识 | 执行方式 | 设计原因 |
| --- | --- | --- | --- | --- |
| **第一层：主大脑自理** | 纯技术问答、代码解释、需求澄清、方案拆解、1–2 文件约 20 行内极小微调、前端页面/样式微调、任务验收 | — | **当前 Antigravity 对话直接完成** | 零子进程启动耗时，保留完整对话上下文与 UI 交互审美优势 |
| **第二层：轻量执行层** | 步骤明确的文档/README/注释、常规单元测试、按清单改样板代码 | `simple`、`docs`、`test` | 选 **Orchestrator**：原生自动处理（不另起进程）<br>选 **任意单独模型**：派本机 `agy acp`（默认 `gemini-4-hydrogen` / `high`） | 把高吞吐机械活交给高速省额度的 Hydrogen，节省主力模型与 Codex 额度 |
| **第三层：深度攻坚与互审** | 缺陷定位与修复、跨多文件复杂开发与深度重构、核心算法/状态机/并发问题、独立代码审查（跨厂商找漏洞与边界 Bug） | `bug`、`complex`、`refactor`、`architecture`、`review` | **强制调用 `codex_run` 派给 Codex**（默认 `gpt-6.2-sol` / `high`） | 发挥 Codex 深度推理与自主跑测强项，跨厂商视角消除单一模型盲区，同时分担 Google 账号额度 |
| **升级兜底机制** | 轻量模型执行失败，或主大脑连续 1–2 轮未能定位/修复的问题 | `bug` / `complex` | **自动升级委派 Codex** | 防止轻量模型死循环消耗额度 |

> **完全受你控制**：
> - 点击面板右上角 **「自动协作：已开启 / 已关闭」** 可随时暂停自动委派（关闭后所有任务回到当前 Antigravity 模型自行处理）；
> - 在对话中说「这次不要用 Codex，你自己改」或「直接让 Codex 审查这段代码」，随时可临时覆盖默认规则。

---

## 前置条件

使用本插件前，请确保本机已满足以下 3 项（**不需要配置任何 API Key**）：

1. 已安装并登录官方 **Google Antigravity**（App 及 `agy` CLI）。
2. 已安装并登录官方 **OpenAI Codex** 客户端（ChatGPT Plus / Pro 账号）。
3. 本机已安装 [`uv`](https://docs.astral.sh/uv/)（推荐，秒级建环境）或 **Python 3.11+**。

---

## 一键安装

### 方式一：Windows PowerShell 一行命令安装（推荐）

```powershell
irm https://raw.githubusercontent.com/ROCK-VK/antigravity-codex-collab/main/install.ps1 | iex
```

### 方式二：macOS / Linux 一行命令安装

```bash
curl -fsSL https://raw.githubusercontent.com/ROCK-VK/antigravity-codex-collab/main/install.sh | sh
```

### 方式三：克隆仓库并通过官方 `agy` CLI 安装（跨平台通用）

```bash
git clone https://github.com/ROCK-VK/antigravity-codex-collab.git
agy plugin install ./antigravity-codex-collab
```

> **首次启动说明**：安装后在 Antigravity 对话界面点击**右上角的「切换侧面板」**，在侧面板中打开 **「Codex 协作」**（也可从左侧栏进入）；首次启动会自动在插件数据目录的 `venv` 中准备 Python 依赖（约 10–30 秒），之后每次启动均为秒开。

---

## 详细使用方式

### 1. 打开控制面板与查看额度
- **推荐方式**：在 Antigravity 对话界面点击**右上角的「切换侧面板」**，然后在侧面板里打开 **「Codex 协作」**；
- 也可以在 Antigravity **左侧边栏**（全局大视图）点击 **「Codex 协作」**，或在对话中直接输入：`打开 Codex 协作面板`。
- 点击顶栏 **「刷新额度」** 即可同时拉取 Google AI Pro 与 ChatGPT Plus 的最新模型目录、5 小时额度、周额度及重置倒计时。

### 2. 配置你喜欢的模型与思考强度
切到 **「模型与设置」** 标签：
- **复杂任务模型（Codex）**：选择模型（如 `GPT-6.2-Sol`、`GPT-6.2-Astra` 等）和思考强度（`low` / `medium` / `high` / `xhigh` / `max` / `ultra`），下拉选择后立即自动保存。
- **简单任务模型（本机 `agy acp`）**：当你在 Antigravity 顶栏选择非 Orchestrator 的单独模型时生效，推荐 `Gemini 4 Hydrogen` + `high`。
- **不写入 Codex 客户端会话列表（默认开启）**：使用官方 `ephemeral=True` 临时会话，避免 Codex App 侧边栏堆满自动化任务历史；如希望同步到 Codex App 聊天列表，取消勾选即可。

### 3. 日常对话自动触发示例
安装并开启后，你不需要记忆任何工具名，像平时一样跟 Antigravity 聊天即可：

- **自动派给 Codex**：
  - `排查一下登录态偶发失效的根因并修复，补齐单元测试跑到全绿`
  - `对 src/auth 和 src/session 做一次严格的代码审查，重点找并发竞态和权限漏洞`
  - `把支付状态机重构为清晰的模块并跑通现有回归测试`
- **自动走轻量模型（Hydrogen）**：
  - `给 config.py 和 store.py 补齐常规边界单元测试`
  - `更新项目的 API 使用文档和函数注释`
- **主大脑直接秒回（不额外起子进程）**：
  - `解释一下 server.py 里的轮询去重逻辑`
  - `把按钮圆角从 6px 改成 8px，顺便微调一下文案`

### 4. 查看 Markdown 对话记录与点击文件跳转
在 **「任务记录」** 选中任意历史任务，切到 **「对话记录」**（或 **「执行结果」**）：
- 界面会以 Markdown 富文本渲染标题、列表、代码块与加粗重点，去掉嘈杂的终端原始命令流，只保留 **指令 / 过程说明 / 模型回复**；
- 看到类似 `src/adapter/codex_client.py:372` 的蓝色文件芯片时：
  - **直接单击**：在对话右侧面板里优先调用 Antigravity 原生文件视图打开该代码文件；在全局视图中会自动打开资源管理器定位所在文件夹并高亮选中该文件；
  - **按住 `Ctrl` + 单击**（或点击顶部「项目目录」）：直接用系统文件管理器打开对应文件夹；
- 如需让 Codex 在同一上下文继续改，直接点 **「继续会话」** 追加指令即可。

---

## 安全与隐私边界

- **绝不触碰凭证与 API Key**：插件不会读取、复制或上传任何账号凭证，严格屏蔽常见 API Key 环境变量，仅通过官方 `openai-codex` SDK（`app-server`）与官方 `agy acp` 协议调用本机已登录订阅。
- **并发写保护**：禁止同一项目工作区或同一会话同时运行多个写入任务，避免文件互相覆盖；跨进程按 `owner_pid` 校验防止误中断其他实例任务。
- **本地存档脱敏**：本地对话记录自动脱敏常见令牌格式；文件跳转白名单仅限已协作项目目录内真实存在的文件/目录，仅通过系统文件管理器定位，绝不执行任何脚本或可执行程序。

---

## 常见问题（FAQ）

**Q：为什么任务跑完后在 Codex App 的历史列表里看不到？**
A：这是默认开启的防污染设计（`ephemeral=True`），完整多轮对话保存在本插件「任务记录 → 对话记录」中。如果你希望写入 Codex App 历史列表，在「模型与设置」里取消勾选「不写入 Codex 客户端会话列表」即可。

**Q：如何临时关闭自动协作，让当前 Antigravity 模型自己全权处理？**
A：点击面板右上角绿色的 **「自动协作：已开启」** 按钮切换为「已关闭」即可立即生效，随时可一键重新开启。

**Q：更新插件代码后界面没变？**
A：Antigravity 不会自动刷新已打开的旧面板 iframe，关闭当前「Codex 协作」面板标签页后重新打开一次即可加载最新界面。

---

## 本地开发与构建

```powershell
# 1. 构建单文件前端面板（修改 ui/ 后执行）
cd ui
npm install
node build.mjs
cd ..

# 2. 同步安装自包含插件到本机 Antigravity
python scripts/install_plugin.py

# 3. 校验插件清单并运行自动化测试
agy plugin validate --strict .
python -m unittest discover -s tests -v
```

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
