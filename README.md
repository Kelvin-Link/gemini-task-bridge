# gemini-task-bridge (`gtask`)

> **A macOS bridge for Gemini Mac App — put your Gemini quota to work cleanly, thoroughly, and right from your terminal or AI coding agents.**

**English** | [简体中文](./README.zh-CN.md)

[![macOS](https://img.shields.io/badge/platform-macOS-black)](#prerequisites)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](#prerequisites)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-blue)](#security--privacy)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](./LICENSE)

Zero-dependency macOS CLI that turns **Gemini Mac App (Task Mode & image generation)** into a scriptable command-line worker — usable directly from your shell, or as a plug-in sub-agent for **Claude Code**, **Antigravity CLI (`agy`)**, **Codex**, **Cursor**, and optionally **Herdr**.

---

## Why This Exists

- **Use your Gemini quota more thoroughly**: Gemini Mac App's Task Mode (local Connected Folders + tool execution + image generation) sits in its own quota pool, separate from your CLI coding agent. `gtask` bridges them without manual copy-paste.
- **Clean file handoff (`.gtask/inbox` → `.gtask/done`)**: Full task plans and receipt specs are written to `.gtask/inbox/<task-id>.md`; only a 2-line trigger prompt is pasted into Gemini, avoiding long-Markdown clipboard glitches.
- **Fast native Swift Accessibility engine (~30ms)**: Auto-switches into Task Mode, auto-attaches your `--workspace` folder, tracks **per-image upload progress (`AXBusyIndicator`)** before submitting, and exports generated images (`save-images`).
- **Low-friction & concurrent**: Touches the clipboard only during the ~0.3s paste step, returns terminal focus immediately while large images upload and submit in the background, and serializes GUI handoff with a leased cross-process mutex (`src/lock.mjs`) so multiple background Gemini tasks can run in parallel.

---

## How It Works

```mermaid
flowchart TD
    A["Caller: Shell / Claude Code / agy / Codex / Herdr"] --> B["1. Write task brief to .gtask/inbox/task-id.md"]
    B --> C["2. Acquire cross-process leased UI lock (src/lock.mjs)"]
    C --> D["3. Native Swift AX handoff (bin/gemini-ax)"]

    subgraph AX["Swift AX Delivery (~1-3s foreground)"]
        D1["Activate Gemini / verify --new / switch Task Mode"] --> D2["Attach --workspace folder & select --image files"]
        D2 --> D3["Paste 2-line prompt (~0.3s clipboard backup/restore)"]
        D3 --> D4["Return focus to terminal immediately"]
        D4 --> D5["Background wait for per-image AXBusyIndicator + send_button"]
        D5 --> D6["Background AXPress(send_button) & capture sidebar conversation ID"]
    end

    D --> D1
    D6 --> E["4. Release UI lock (multiple Gemini chats run in parallel)"]
    E --> F{"5. Monitor completion"}

    F -->|"Receipt file: .gtask/done/task-id.md stabilized"| G["6. Return receipt to caller"]
    F -->|"UI signal: approval prompt detected"| H["Report blocked & notify user (Herdr mode)"]
    H --> F
    F -->|"UI signal: turn error detected"| I["Fail fast with error"]
```

---

## Prerequisites

| Requirement | Required / Optional | Notes |
| --- | --- | --- |
| macOS + `/Applications/Gemini.app` | **Required** | macOS desktop Gemini app |
| Node.js >= 20 | **Required** | Zero npm runtime dependencies |
| Accessibility permission | **Required** | Grant your terminal app in `System Settings -> Privacy & Security -> Accessibility` |
| Xcode Command Line Tools | **Recommended** | **Full Xcode is NOT required.** Only `xcode-select --install` for compiling `bin/gemini-ax` via `swiftc` (~25x faster than JXA fallback) |
| Claude Code / `agy` / Codex / Cursor | **Optional** | Run `gtask install-skill` so your agent can dispatch tasks to Gemini automatically |
| `herdr` | **Optional** | Only needed for `herdr-agent` / `herdr-prompt` pane lifecycle monitoring; **all core CLI commands work standalone without Herdr** |

---

## Quick Start

### 1. Install

```bash
# Option A: Install directly via npm (compiles bin/gemini-ax on postinstall)
npm install -g github:Kelvin-Link/gemini-task-bridge

# Option B: Clone & link locally
git clone https://github.com/Kelvin-Link/gemini-task-bridge.git
cd gemini-task-bridge
./install.sh   # or: npm link
```

### 2. Verify environment (read-only)

```bash
gtask doctor
gtask inspect
```

### 3. Try a safe 3-step smoke test

```bash
# Step 1: Dry-run (touches neither Gemini.app nor clipboard)
gtask dispatch --file scripts/sample-task.md --dry-run

# Step 2: Paste into a new Gemini chat without pressing Return
gtask dispatch --file scripts/sample-task.md --new --no-submit

# Step 3: Full automated round-trip (wait for .gtask/done/<task-id>.md)
gtask dispatch --file scripts/sample-task.md --workspace "$PWD" --new --wait --timeout 900
```

> Tip: Add `.gtask/` to your project's `.gitignore`.

---

## Usage Scenarios

### Scenario A: Use with Claude Code / Antigravity (`agy`) / Codex / Cursor (No Herdr Required)

Install the bundled agent skill once:

```bash
# Default: ~/.agents/skills/gemini-task-bridge/
gtask install-skill

# Or install into ~/.gemini/skills/
gtask install-skill --target gemini
```

Then simply ask your main coding agent:
> "Write a task plan and dispatch it to Gemini Mac App using `gtask dispatch --file ... --workspace "$PWD" --new --wait`, then review the diff when the receipt comes back."

### Scenario B: Standalone CLI — Reference Images, Generated Image Export & Model Selection

```bash
# Upload one or more reference images (also supports YAML frontmatter `images:` or inline `@image`)
gtask dispatch --file plan.md --image refs/ref1.jpg --image refs/ref2.png --workspace "$PWD" --new --wait

# Export generated image(s) from the conversation to a local folder
gtask save-images --out generated --prefix hero --conversation <conversation-id>
gtask save-images --out generated --prefix shot --all --conversation <conversation-id>

# Inspect & switch background conversations or read the latest reply
gtask conversations
gtask switch <conversation-id>
gtask read-last --via-copy --conversation <conversation-id>
```

**Model selection**: By default, `gtask` keeps whichever model is currently active in Gemini Mac App.
- Auto-switch for a run: `--model Pro` (matches any label shown in Gemini's model selector)
- Set a default via env var: `export GTASK_DEFAULT_MODEL=Pro`
- Strictly verify without switching: `--require-model Pro`
- Opt out when env var is set: `--no-model`

### Scenario C (Optional): Multi-Worker Monitoring inside Herdr

If you orchestrate agents in `herdr`, you can run one or more monitored Gemini workers (`idle` / `working` / `blocked` + desktop approval notifications):

```bash
# Optionally install the multi-agent orchestrator runbook skill too
gtask install-skill --with-orchestrator

# Start a dedicated Gemini worker pane
HERDR_ENV=1 herdr tab create --label gemini-worker --cwd "$PWD" --no-focus
HERDR_ENV=1 herdr pane run <pane_id> "gtask herdr-agent --name gemini-worker --new"

# Dispatch & wait for completion + receipt
gtask herdr-prompt gemini-worker "@file .gtask/plan-demo.md" --wait --timeout 900
gtask herdr-prompt gemini-worker "@file .gtask/plan-demo.md" --image docs/ref.jpg --wait --timeout 900
```

> **Concurrency rule**: Multiple read-only/review workers may share `$PWD`. For concurrent file-editing workers, isolate each worker in its own `git worktree` (`--workspace <worktree-path>`).

---

## Command Reference

| Command | Description |
| --- | --- |
| `gtask doctor [--json]` | Check Gemini.app, Swift AX backend, Accessibility permission, and live window state |
| `gtask inspect [--json]` | Inspect live Gemini window (conversation ID, model, folder, attached & uploading files, plan status) |
| `gtask dispatch [options]` | Write `.gtask/inbox/<id>.md`, deliver to Gemini, optionally `--image`, `--new`, `--wait` |
| `gtask wait <task-id>` | Wait for `.gtask/done/<task-id>.md` receipt |
| `gtask status` | List pending & completed tasks in `.gtask/` |
| `gtask conversations` | List sidebar conversations with unique `sidebar.conversation.c_*` IDs and status |
| `gtask switch <id>` | Switch Gemini in the background to a specific conversation ID |
| `gtask read-last [--via-copy]` | Read latest reply preview or full text via Copy button |
| `gtask save-images --out <dir>` | Export generated image(s) locally via `Save Image...` |
| `gtask install-skill` | Install bundled agent skill(s) into `~/.agents/skills` or `~/.gemini/skills` |
| `gtask build-ax [--optional]` | Compile native Swift AX helper (`src/gemini-ax.swift` -> `bin/gemini-ax`) |
| `gtask herdr-agent` | *(Optional)* Run as a monitored Herdr pane agent |
| `gtask herdr-prompt <target> <text>` | *(Optional)* Prompt a `gtask herdr-agent` worker and wait for receipt |

Run `gtask help` for full flag details, or `gtask --version` to print the CLI version.

---

## Security & Privacy

- **100% local execution**: Zero external network calls and zero telemetry.
- **Public macOS APIs only**: Uses documented `AXUIElement`, `NSWorkspace`, and `NSPasteboard` APIs. Never reads browser cookies, auth tokens, or private endpoints.
- **Zero runtime dependencies**: Plain Node.js ESM + a single auditable Swift source file ([`src/gemini-ax.swift`](./src/gemini-ax.swift)).
- **Respects Gemini approval prompts**: Never bypasses Gemini's interactive safety approval dialogs (surfaces `blocked` state for human review).

---

## Troubleshooting

- **`Accessibility: DENIED` in `gtask doctor`**: Open `System Settings -> Privacy & Security -> Accessibility`, enable your terminal app (Terminal / iTerm2 / Ghostty / Herdr), then restart the terminal.
- **First-time folder permission sheet**: When attaching a new `--workspace` folder for the first time, Gemini may show a folder access confirmation sheet. `gtask` confirms it by default; pass `--no-trust-folder` to confirm manually.
- **Slow JXA fallback**: Run `xcode-select --install && gtask build-ax` to enable the ~30ms native Swift AX engine.
- **UI label changes after a Gemini.app update**: Run `gtask doctor --json` and `gtask inspect --json` (redacting any private titles) when opening an issue.

---

## Development

```bash
npm test          # Run unit tests
gtask build-ax    # Recompile bin/gemini-ax after editing src/gemini-ax.swift
```

## Disclaimer & License

This project is an independent open-source tool and is not affiliated with, endorsed by, or sponsored by Google.

Released under the [MIT License](./LICENSE).
