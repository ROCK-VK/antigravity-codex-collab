<div align="center">

<img src="assets/logo.svg" alt="Codex Collab Logo" width="72" height="72" />

# Antigravity × Codex Collab Plugin (`codex-collab`)

**Adaptive multi-model collaboration plugin for Google Antigravity (Free / Pro / Ultra) + OpenAI Codex (Plus / Pro / Team / Enterprise & all tiers)**

[简体中文](README.md) | **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Antigravity Plugin](https://img.shields.io/badge/Antigravity-Native%20Plugin%20%2B%20MCP%20App-059669.svg)](#one-command-install)
[![Zero API Key](https://img.shields.io/badge/Auth-Official%20Subscription%20Only-1d4ed8.svg)](#security--privacy)

</div>

---

## Overview

**`codex-collab`** is a native **Google Antigravity** plugin and MCP App that runs directly inside Antigravity's conversation side panel and left sidebar. It unifies your existing **Google Antigravity (Free / Pro / Ultra)** and **OpenAI Codex (ChatGPT Free / Go / Plus / Pro / Pro Max / Team / Business / Enterprise / Edu)** subscriptions inside the same live workspace—with **zero API keys required**:

- **All-Subscription Dynamic Quota Dashboard**: Automatically detects your real subscription tier and renders only the actual quota windows reported by official APIs (`1h` / `5h` / `daily` / `weekly` / `monthly`, **ChatGPT Pro weekly-only without fake 5h bars**, Unlimited tiers, and Credits balances).
- **Built-In Bilingual UI (`EN / 中文`)**: Toggle the entire plugin panel between English and Simplified Chinese with one click in the top bar (persisted automatically).
- **Zero-Config Adaptive 3-Tier Routing**: Automatically adapts to whichever model you pick in Antigravity—Q&A and tiny edits stay in the main brain, routine tasks route to lightweight Hydrogen, and deep debugging, multi-file refactoring, and independent cross-vendor code reviews are delegated to Codex (`gpt-6.2-sol`).
- **Direct Workspace Collaboration**: No extra Git worktrees or manual "apply patch" steps. Codex and Hydrogen read and edit your live project directory directly (including uncommitted files), with changes immediately visible in your editor.
- **No Codex History Pollution + Markdown Local Transcripts**: Uses official Codex ephemeral threads (`ephemeral=True`) by default so your Codex App sidebar stays clean, while archiving every turn's **Prompt / Commentary / Model Reply** locally with rich Markdown rendering and clickable `[file:line]` jump links.
- **Self-Contained & Portable**: Powered by Antigravity's built-in `agy-node` + `${PLUGIN_ROOT}` launcher. On first run it automatically bootstraps an isolated Python virtual environment in `${PLUGIN_DATA}/venv` via `uv` (or Python 3.11+).

---

## Screenshots

### 1. Dashboard: All-Tier Dynamic Quotas, Bilingual Toggle & Markdown Transcripts
Automatically adapts quota cards to your subscription (e.g., **ChatGPT Pro** weekly-only without fabricating a 5-hour window), includes a one-click `中文 / EN` toggle, and renders clean transcripts (**Prompt**, **Commentary**, **Model Reply**) with Markdown and clickable file jump chips:

![Task history and Markdown transcript](docs/panel-tasks-en.png)

### 2. Models & Settings
Configure Codex model & reasoning effort (`low`–`ultra`), lightweight task model & `thought_level` (`low`–`xhigh`), permissions, timeout, and the ephemeral history toggle:

![Models and settings panel](docs/panel-settings-en.png)

### 3. Routing Matrix & Local Diagnostics

![3-tier routing table and environment](docs/panel-routing-en.png)

---

## Adaptive 3-Tier Task Routing

Inspired by Google Antigravity's native **Orchestrator** (Planner + Hydrogen Executor + friction fallback) and community multi-model coding workflows (e.g., `oh-my-opencode` and cross-vendor code review), work is automatically divided across three tiers:

![Adaptive 3-Tier Collaboration Architecture](docs/architecture-en.png)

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

## Prerequisites & Supported Subscriptions

No API keys are needed—just official local sign-ins:

1. **Google Antigravity** (App & `agy` CLI) installed and signed in — supports **Free / Google AI Pro / Google AI Ultra** and all official quota groups.
2. **OpenAI Codex** desktop/CLI installed and signed in — supports **ChatGPT Free / Go / Plus / Pro / Pro Lite / Pro Max / Team / Business / Enterprise / Edu** (automatically handles weekly-only plans like ChatGPT Pro, Unlimited tiers, and Credits balances).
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

1. **Open the Panel, Switch Language & Check Quotas**: In an Antigravity conversation, click **Toggle Side Panel** in the top-right corner and open **Codex 协作** (or open it from the left sidebar / ask *"open the Codex Collab panel"* in chat). Click **`EN`** in the top bar to switch the UI to English (saved automatically), and click **Refresh Quotas** to probe live plans, windows, and reset countdowns across both platforms.
2. **Pick Models & Thinking Effort**: In **Models & Settings**, choose your preferred Codex model & reasoning effort (`low`–`ultra`) and routine-task model & `thought_level` (`low`–`xhigh`). Changes save automatically.
3. **Collaborate Naturally**: Just describe your task in chat—bug fixes, complex refactors, and reviews automatically delegate to Codex while returning verified results to Antigravity.
4. **Read Markdown Transcripts & Jump to Files**:
   - View clean Markdown-rendered replies in **Transcript** and **Result**;
   - **Click** any `[file:line]` chip to open it in Antigravity's side pane (or automatically reveal it in Explorer/Finder from global views);
   - **`Ctrl+Click`** (or click the workspace path) to open the containing folder directly;
   - Use **Follow Up** to continue iterating on a completed task.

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
