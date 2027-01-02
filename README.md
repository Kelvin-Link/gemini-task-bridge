<div align="center">

<img src="./docs/assets/hero-banner.jpg" alt="Your main coding agent is buried in work while your idle Gemini Mac App sheep is sunbathing right next door." width="100%" />

# gemini-task-bridge (`gtask`)

### **Your main coding agent is buried in work — while your idle Gemini Mac App sheep is sunbathing right next door.**

*Time to put it to pasture. An unofficial, zero-dependency macOS CLI bridge that wires your local **Gemini Mac App (Task Mode & image generation)** into your terminal, **Claude Code**, **Antigravity CLI (`agy`)**, **Codex**, **Cursor**, and optionally **Herdr**.*

**English** | [简体中文](./README.zh-CN.md)

[![macOS](https://img.shields.io/badge/platform-macOS-black?style=flat-square)](#60-second-quick-start)
[![Node](https://img.shields.io/badge/node-%3E%3D20-2ea44f?style=flat-square)](#60-second-quick-start)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-5B7CFA?style=flat-square)](#security-privacy--non-goals)
[![Swift AX](https://img.shields.io/badge/Swift%20AX-~30ms-7C3AED?style=flat-square)](#how-it-works)
[![License: MIT](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

[⚡ 60s Quick Start](#60-second-quick-start) · [🐑 Four Herding Scenarios](#four-herding-scenarios) · [⚙️ How It Works](#how-it-works) · [🖥️ Mac mini Unattended Tips](#mac-mini--unattended-screen-off-playbook) · [📖 Command Reference](#reference--advanced-guides)

</div>

---

## Why `gtask`?

Your main CLI coding agent burns through rate limits buried under piles of tasks — while **Gemini Mac App's Task Mode** (local folder read/write + tool execution + high-res image generation) sits idle with unused desktop capacity right on your Mac. `gtask` delegates work cleanly across them without window switching or broken copy-paste.

| Before `gtask` | With `gtask` |
| --- | --- |
| Main CLI agent hits limits while Gemini Mac App lounges idle | **Offload heavy work to your local Gemini Mac App** — herd research, drafts, edits & image gen |
| Endless Alt-Tabbing and broken Markdown paste | **Clean file handoff** (`.gtask/inbox` → `.gtask/done`); only a 2-line trigger hits the composer |
| Staring at image upload spinners, afraid to touch the keyboard | **0.3s focus & clipboard return**; per-image `AXBusyIndicator` tracking submits automatically in the background |
| One window, one manual task at a time | **Herds of parallel Gemini chats**, tracked by unique sidebar IDs with a leased cross-process lock |

---

## Four Herding Scenarios

### 1. Wake the Flock: Offload Heavy Tasks to Your Local Gemini Mac App

<p align="center">
  <img src="./docs/assets/scene-1-quota.jpg" alt="Wake the flock and herd heavy tasks to Gemini" width="560" />
</p>

Install the bundled skill once (`gtask install-skill`) and let **Claude Code**, **Antigravity (`agy`)**, **Codex**, or **Cursor** write a structured plan, dispatch it to Gemini Mac App, wait for the receipt, and review the diff — **no Herdr required**.

```bash
gtask install-skill
gtask dispatch --file plan.md --workspace "$PWD" --new --wait
```

### 2. Toss Reference Images In, Collect High-Res Art Locally

<p align="center">
  <img src="./docs/assets/scene-2-images.jpg" alt="Toss reference images in and collect high-res exports" width="560" />
</p>

Pass one or more `--image` files (or declare `images:` in Markdown frontmatter). `gtask` selects files natively via `NSOpenPanel`, waits for every upload spinner to clear before submitting, and exports generated images straight to disk.

```bash
gtask dispatch --file brief.md --image refs/1.jpg --image refs/2.png --new --wait
gtask save-images --out generated --prefix hero --all
```

### 3. 0.3s Focus Return: Sip Coffee in Peace While Three Clones Work

<p align="center">
  <img src="./docs/assets/scene-3-parallel.jpg" alt="0.3s focus return while three fluffy Gemini clones work in parallel" width="560" />
</p>

Your clipboard is backed up and restored in ~0.3s, focus returns to your terminal immediately while large images finish uploading in the background, and a leased cross-process lock lets multiple Gemini workers graze through tasks in parallel.

```bash
gtask conversations
gtask switch sidebar.conversation.c_xxxxxxxx
gtask read-last --via-copy --conversation sidebar.conversation.c_xxxxxxxx
```

### 4. Optional Herdr Upgrade: Your Multi-Worker Digital Ranch Console

<p align="center">
  <img src="./docs/assets/scene-4-herdr.jpg" alt="Herdr multi-worker digital ranch console" width="560" />
</p>

**No Herdr required** for any core CLI feature. If you already orchestrate agents with `herdr`, `gtask herdr-agent` turns each Gemini chat into a first-class monitored worker with live `idle` / `working` / `blocked` status lights, foreground & background approval detection (auto-confirming inline cards in the background via `AXPress` with a 2-attempt circuit breaker), and desktop alerts when human intervention is needed.

```bash
gtask herdr-agent --name gemini-worker --new
gtask herdr-prompt gemini-worker "@file .gtask/plan.md" --wait
```

---

## How It Works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
    <img alt="gtask Architecture Diagram" src="./docs/assets/architecture-light.svg" width="100%" />
  </picture>
</p>

- **Native Swift AX Engine (`~30ms`)**: Compiles [`src/gemini-ax.swift`](./src/gemini-ax.swift) locally with Apple's built-in `swiftc` (only Xcode Command Line Tools needed — **no full Xcode required**).
- **Deterministic Image Upload Tracking**: Watches each attachment's real `AXBusyIndicator` plus `send_button.AXEnabled` before pressing Send in the background — no blind sleep timers.
- **Zero-Glitch File Protocol**: Long plans live in `.gtask/inbox/<task-id>.md`; results return in `.gtask/done/<task-id>.md` once file writes stabilize.

---

## 60-Second Quick Start

> **Requires**: macOS + `/Applications/Gemini.app` + Node.js >= 20 + Accessibility permission for your terminal app.
> **Recommended**: `xcode-select --install` (for ~25x faster native Swift AX; full Xcode is **not** required).

### 1. Install

```bash
# Option A: Install globally via npm (auto-compiles bin/gemini-ax on postinstall)
npm install -g github:Kelvin-Link/gemini-task-bridge

# Option B: Clone & link locally
git clone https://github.com/Kelvin-Link/gemini-task-bridge.git
cd gemini-task-bridge
./install.sh   # or: npm link
```

### 2. Run a read-only health check

```bash
gtask doctor
gtask inspect
```

### 3. Safe 3-step smoke test

```bash
# 1) Dry-run — touches neither Gemini.app nor clipboard
gtask dispatch --file scripts/sample-task.md --dry-run

# 2) Paste into a fresh Gemini chat without pressing Send
gtask dispatch --file scripts/sample-task.md --new --no-submit

# 3) Full automated round-trip — wait for .gtask/done/<task-id>.md
gtask dispatch --file scripts/sample-task.md --workspace "$PWD" --new --wait --timeout 900
```

> Tip: Add `.gtask/` to your project's `.gitignore`.

---

## Mac mini / Unattended Screen-Off Playbook

Because macOS isolates Accessibility (`AXUIElement`) windows whenever the screen **locks** or **displays go to sleep** (`gtask inspect` will report `Window: (none)`), use this quick checklist if you run `gtask` unattended on a Mac mini with the monitor powered off:

1. **Disable automatic display sleep**: `System Settings -> Lock Screen -> Turn display off when inactive -> Never` (or `sudo pmset -a displaysleep 0`).
2. **Disable the screen saver idle timer**: Set Screen Saver to `Never` in System Settings, or run:
   ```bash
   defaults -currentHost write com.apple.screensaver idleTime -int 0
   ```
   *(If left at default, the screen saver still triggers Lock Screen even when display sleep is Never.)*
3. **Power off the monitor physically (or use a dummy plug if headless)**:
   - With a connected monitor, simply press the monitor's physical power button — most HDMI/DP monitors retain EDID (`Online: Yes`) while the panel stays completely dark.
   - If you run completely **headless** (no monitor cable plugged in), attach an inexpensive physical **HDMI/USB-C dummy plug** or an open-source virtual display such as [DeskPad](https://github.com/Stengo/DeskPad).
4. **General remote-session & temporary awake tips**:
   - If you use any remote desktop software, disable its *"Lock screen on disconnect"* option.
   - Prefer not to change global settings? Wrap long jobs with macOS's native `caffeinate -d`.

---

## Reference & Advanced Guides

<details>
<summary><strong>📖 Full CLI Command Reference & Model Selection</strong></summary>

| Command | Description |
| --- | --- |
| `gtask doctor [--json]` | Check Gemini.app, Swift AX backend, Accessibility permission, and live window state |
| `gtask inspect [--json]` | Inspect live window (conversation ID, model, folder, attached & uploading files, plan status) |
| `gtask dispatch [options]` | Write `.gtask/inbox/<id>.md` and deliver to Gemini (`--file`, `--prompt`, `--image`, `--new`, `--wait`, `--direct`) |
| `gtask wait <task-id>` | Wait for `.gtask/done/<task-id>.md` receipt |
| `gtask status` | List pending & completed tasks in `.gtask/` |
| `gtask clean [options]` | Safely clean cached `.gtask/` files (completed tasks & logs by default; supports `--dry-run`, `--keep <n>`, `--older-than <dur>`, `--plans`, `--include-pending`, `--all`, `--purge`) |
| `gtask conversations` | List sidebar conversations with unique `sidebar.conversation.c_*` IDs and status |
| `gtask switch <id>` | Switch Gemini in the background to a specific conversation ID |
| `gtask read-last [--via-copy]` | Read latest reply preview or full text via Copy button |
| `gtask save-images --out <dir>` | Export generated image(s) locally via `Save Image...` |
| `gtask install-skill` | Install bundled agent skill(s) into `~/.agents/skills` or `~/.gemini/skills` |
| `gtask build-ax [--optional]` | Compile native Swift AX helper (`src/gemini-ax.swift` -> `bin/gemini-ax`) |
| `gtask herdr-agent` | *(Optional)* Run as a monitored Herdr pane agent |
| `gtask herdr-prompt <target> <text>` | *(Optional)* Prompt a `gtask herdr-agent` worker and wait for receipt |

**Model selection**: By default, `gtask` keeps whichever model is currently active in Gemini Mac App.
- Auto-switch for one run: `--model Pro` (matches any label shown in Gemini's model picker)
- Default via env var: `export GTASK_DEFAULT_MODEL=Pro`
- Verify without switching: `--require-model Pro`
- Opt out when env var is set: `--no-model`

Run `gtask help` for all flags, or `gtask --version` to print the version.

</details>

<details>
<summary><strong>🧩 Integrate with Claude Code / Antigravity (agy) / Codex / Cursor</strong></summary>

Install the bundled agent skill once:

```bash
# Default: ~/.agents/skills/gemini-task-bridge/
gtask install-skill

# Or install into ~/.gemini/skills/
gtask install-skill --target gemini
```

Then ask your coding agent:
> "Write a task plan and dispatch it to Gemini Mac App using `gtask dispatch --file ... --workspace "$PWD" --new --wait`, then review the diff when the receipt comes back."

</details>

<details>
<summary><strong>🎛️ Optional: Multi-Worker Digital Ranch inside Herdr</strong></summary>

```bash
# Optionally install the multi-agent orchestrator runbook skill too
gtask install-skill --with-orchestrator

# Launch a dedicated Gemini worker pane
HERDR_ENV=1 herdr tab create --label gemini-worker --cwd "$PWD" --no-focus
HERDR_ENV=1 herdr pane run <pane_id> "gtask herdr-agent --name gemini-worker --new"

# Dispatch & wait for completion + receipt
gtask herdr-prompt gemini-worker "@file .gtask/plan-demo.md" --wait --timeout 900
gtask herdr-prompt gemini-worker "@file .gtask/plan-demo.md" --image docs/ref.jpg --wait --timeout 900
```

> **Concurrency rule**: Multiple read-only/review workers may share `$PWD`. For concurrent file-editing workers, isolate each worker in its own `git worktree` (`--workspace <worktree-path>`).

</details>

<details>
<summary><strong>🛠️ Troubleshooting & FAQ</strong></summary>

- **`Accessibility: DENIED` in `gtask doctor`**: Open `System Settings -> Privacy & Security -> Accessibility`, enable your terminal app (Terminal / iTerm2 / Ghostty / Herdr), then restart the terminal.
- **Do I need full Xcode?**: No. Only `xcode-select --install` (a few hundred MB) is needed to compile `bin/gemini-ax`.
- **First-time folder permission sheet**: `gtask` confirms Gemini's folder trust dialog by default; pass `--no-trust-folder` to confirm manually.
- **Slow JXA fallback**: Run `xcode-select --install && gtask build-ax` to enable the ~30ms native Swift AX engine.
- **UI label changes after a Gemini.app update**: Run `gtask doctor --json` and `gtask inspect --json` (redacting private titles) when opening an issue.

</details>

---

## Security, Privacy & Non-Goals

- **100% local execution**: Zero external network calls and zero telemetry.
- **Public macOS APIs only**: Uses documented `AXUIElement`, `NSWorkspace`, and `NSPasteboard` APIs on your own signed-in desktop app.
- **Zero runtime dependencies**: Plain Node.js ESM + a single auditable Swift source file ([`src/gemini-ax.swift`](./src/gemini-ax.swift)).
- **What `gtask` does NOT do**:
  - Does **not** reverse-engineer private APIs/RPCs, capture traffic, or modify `/Applications/Gemini.app`.
  - Does **not** extract, store, or proxy cookies, OAuth tokens, or account credentials.
  - Does **not** support multi-account rotation, credential sharing, or rate-limit/quota circumvention.
  - Does **not** bypass macOS OS-level permission dialogs or hidden authorization checks (standalone `gtask dispatch` never auto-clicks inline approval cards; in `gtask herdr-agent` worker mode, inline confirmation cards are auto-confirmed via `AXPress` with `[AUTO-APPROVED]` audit logging and a 2-attempt circuit breaker that falls back to Herdr's `blocked` state for human confirmation).

## Development & License

```bash
npm test          # Run unit tests
gtask build-ax    # Recompile bin/gemini-ax after editing src/gemini-ax.swift
```

> **Disclaimer**: This is an independent, unofficial open-source project and is not affiliated with, endorsed by, or sponsored by Google LLC. "Gemini" and "Google" are trademarks of Google LLC. This tool interacts solely via local macOS Accessibility APIs with your own signed-in desktop app; users are responsible for complying with applicable Terms of Service and using reasonable request rates.

Released under the [MIT License](./LICENSE).
