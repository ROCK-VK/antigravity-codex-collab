<div align="center">

<img src="assets/logo.svg" alt="Codex Collab Logo" width="72" height="72" />

# Antigravity × Codex Collab Plugin (`codex-collab`)

**Adaptive multi-model collaboration plugin for Google Antigravity (Google AI Pro) + OpenAI Codex (ChatGPT Plus)**

[简体中文](README.md) | **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Antigravity Plugin](https://img.shields.io/badge/Antigravity-Native%20Plugin%20%2B%20MCP%20App-059669.svg)](#one-command-install)
[![Zero API Key](https://img.shields.io/badge/Auth-Official%20Subscription%20Only-1d4ed8.svg)](#security--privacy)

</div>

---

## Overview

**`codex-collab`** is a native **Google Antigravity** plugin and MCP App that runs directly inside Antigravity's sidebar and conversation auxiliary pane. It pairs your existing **Google AI Pro (Antigravity)** and **ChatGPT Plus (OpenAI Codex)** subscriptions inside the same project workspace—with **zero API keys required**:

- **Zero-Config Adaptive 3-Tier Routing**: Automatically adapts to whichever model you pick in Antigravity—Q&A and tiny edits stay in the main brain, routine tasks route to lightweight Hydrogen, and deep debugging, multi-file refactoring, and independent cross-vendor code reviews are delegated to Codex (`gpt-6.2-sol`).
- **Direct Workspace Collaboration**: No extra Git worktrees or manual "apply patch" steps. Codex and Hydrogen read and edit your live project directory directly (including uncommitted files), with changes immediately visible in your editor.
- **No Codex History Pollution + Markdown Local Transcripts**: Uses official Codex ephemeral threads (`ephemeral=True`) by default so your Codex App sidebar stays clean, while archiving every turn's **Prompt / Commentary / Final Reply** locally with rich Markdown rendering and clickable `[file:line]` jump links.
- **Live Dual-Platform Quota Dashboard**: Monitor 5-hour and weekly remaining quotas plus reset countdowns for both Google AI Pro and ChatGPT Plus in one place.
- **Self-Contained & Portable**: Powered by Antigravity's built-in `agy-node` + `${PLUGIN_ROOT}` launcher. On first run it automatically bootstraps an isolated Python virtual environment in `${PLUGIN_DATA}/venv` via `uv` (or Python 3.11+).

---

## Screenshots

### 1. Dashboard: Dual Quotas, Task History & Markdown Transcripts
Displays 5-hour / weekly quotas and clean transcripts (**Prompt**, **Commentary**, **Model Reply**) with rich Markdown and clickable file jump chips:

![Task history and Markdown transcript](docs/panel-tasks.png)

### 2. Models & Settings
Configure Codex model & reasoning effort (`low`–`ultra`), lightweight task model & `thought_level` (`low`–`xhigh`), permissions, timeout, and the ephemeral history toggle:

![Models and settings panel](docs/panel-settings.png)

### 3. Routing Table & Local Diagnostics

![3-tier routing table and environment](docs/panel-routing.png)

---

## Adaptive 3-Tier Task Routing

Inspired by Google Antigravity's native **Orchestrator** (Planner + Hydrogen Executor + friction fallback) and community multi-model coding workflows (e.g., `oh-my-opencode` and cross-vendor code review), work is automatically divided across three tiers:

```mermaid
flowchart TD
    U[User Request in Antigravity] --> C{Auto-Collab Toggle<br/>Enabled?}
    C -- Off --> M0[Handled directly by active Antigravity model]
    C -- On --> T{Classify Task Complexity}

    T -- Q&A / Planning / Tiny edit <= 20 lines<br/>Minor UI tweaks / Final review --> M1[Main Brain Directly<br/>Zero subprocess overhead]

    T -- Routine work<br/>simple / docs / test --> H{Active Antigravity Model}
    H -- Orchestrator Series<br/>Neon / Carbon --> H1[Native Antigravity Handling<br/>Built-in Hydrogen switching]
    H -- Any Standalone Model<br/>Gemini Neon / Claude Opus etc. --> H2[Local agy acp Delegation<br/>Configured simple model]

    T -- Bug fix / Complex feature<br/>Multi-file refactor / Architecture / Review --> X[Mandatory Codex Delegation<br/>GPT-6.2-Sol in direct workspace]

    H2 -- Execution fails --> X
    M1 -- Unresolved after 1-2 tries --> X
    X --> R[Main Brain verifies results & tests]
```

### Routing Matrix

| Tier | Scenarios | Task Types | Execution Path | Rationale |
| --- | --- | --- | --- | --- |
| **Tier 1: Main Brain** | Technical Q&A, code explanation, planning, tiny edits (1–2 files, ~20 lines), minor UI/CSS tweaks, final review | — | **Handled directly in active Antigravity chat** | Zero subprocess startup latency; keeps full conversation context |
| **Tier 2: Lightweight Worker** | Well-defined docs/README/comments, routine unit tests, mechanical checklist edits | `simple`, `docs`, `test` | With **Orchestrator**: handled natively<br>With **Standalone model**: routed to local `agy acp` (default `gemini-4-hydrogen` / `high`) | Offloads high-throughput routine work to fast Hydrogen, conserving frontier & Codex quota |
| **Tier 3: Deep Specialist & Reviewer** | Bug investigation & fixing, multi-file complex features/refactoring, core algorithms/concurrency, independent cross-vendor code review | `bug`, `complex`, `refactor`, `architecture`, `review` | **Delegated to Codex via `codex_run`** (default `gpt-6.2-sol` / `high`) | Leverages Codex's autonomous debugging & test-running strength and catches single-vendor blind spots |
| **Escalation Fallback** | Lightweight worker fails, or main brain cannot resolve an issue within 1–2 attempts | `bug` / `complex` | **Auto-escalated to Codex** | Prevents spinning in circles on tough bugs |

> **Full User Control**:
> - Toggle **Auto-Collab On/Off** anytime from the top-right pill in the panel.
> - Override per request naturally in chat (e.g., *"handle this directly without Codex"* or *"ask Codex to review this module"*).

---

## Prerequisites

No API keys are needed—just official local sign-ins:

1. **Google Antigravity** (App & `agy` CLI) installed and signed in.
2. **OpenAI Codex** desktop/CLI installed and signed in with ChatGPT Plus / Pro.
3. [`uv`](https://docs.astral.sh/uv/) (recommended) or **Python 3.11+**.

---

## One-Command Install

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/ROCK-VK/antigravity-codex-collab/main/install.ps1 | iex
```

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/ROCK-VK/antigravity-codex-collab/main/install.sh | sh
```

### Official `agy` CLI (Cross-Platform)

```bash
git clone https://github.com/ROCK-VK/antigravity-codex-collab.git
agy plugin install ./antigravity-codex-collab
```

> **First Launch**: After installation, click **Toggle Side Panel** in the top-right corner of an Antigravity conversation and open **Codex 协作** (also available from the left sidebar). On first launch, `launch.mjs` automatically creates `${PLUGIN_DATA}/venv` and installs Python dependencies (~10–30s); subsequent starts are instant.

---

## Usage Guide

1. **Open the Panel & Check Quotas**: In an Antigravity conversation, click **Toggle Side Panel** in the top-right corner and open **Codex 协作** (or open it from the left sidebar / ask *"open the Codex Collab panel"* in chat). Click **刷新额度 (Refresh Quotas)** to probe live 5-hour and weekly windows for both Google AI Pro and ChatGPT Plus.
2. **Pick Models & Thinking Effort**: In **模型与设置 (Models & Settings)**, choose your preferred Codex model & reasoning effort (`low`–`ultra`) and simple-task model & `thought_level` (`low`–`xhigh`). Changes save automatically.
3. **Collaborate Naturally**: Just describe your task in chat—bug fixes, complex refactors, and reviews automatically delegate to Codex while returning verified results to Antigravity.
4. **Read Markdown Transcripts & Jump to Files**:
   - View clean Markdown-rendered replies in **对话记录 (Transcript)** and **执行结果 (Result)**;
   - **Click** any `[file:line]` chip to open it in Antigravity's side pane (or automatically reveal it in Explorer/Finder from global views);
   - **`Ctrl+Click`** (or click the workspace path) to open the containing folder directly;
   - Use **继续会话 (Follow Up)** to continue iterating on a completed task.

---

## Security & Privacy

- **Zero Credential Access**: Never reads, stores, or transmits credentials or API keys. Explicitly strips API-key environment variables and talks strictly to official local `openai-codex` (`app-server`) and `agy acp` clients.
- **Direct-Workspace Safety**: Blocks concurrent write tasks targeting the same workspace or session, tracks `owner_pid` to avoid cross-instance interference, sanitizes common token patterns in local transcripts, and restricts file reveal links strictly to registered workspace directories via Explorer/Finder (never executing files).

---

## Local Development

```bash
# 1. Build single-file MCP App UI
cd ui && npm install && node build.mjs && cd ..

# 2. Install self-contained plugin locally
python scripts/install_plugin.py

# 3. Validate plugin manifest and run unit tests
agy plugin validate --strict .
python -m unittest discover -s tests -v
```

## License

Released under the [MIT License](LICENSE).
