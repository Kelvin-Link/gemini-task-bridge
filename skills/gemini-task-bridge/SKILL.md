---
name: gemini-task-bridge
description: Dispatch planned tasks from Antigravity CLI (agy) / herdr to Gemini Mac App Task Mode using gtask and Herdr's native agent lifecycle monitoring. Use when delegating tasks to Gemini Mac App.
---

# Gemini Task Bridge (`gtask`)

Use `gtask` to dispatch planned tasks from Antigravity CLI (`agy`) or other coding CLIs to **Gemini Mac App Task Mode**, exposing it as a monitored **Herdr** agent pane.

> **MANDATORY RULE inside Herdr (`HERDR_ENV=1`)**:
> Whenever you are running inside Herdr (`HERDR_ENV=1`), you **MUST** use **Mode 1** (`herdr tab create` + `gtask herdr-agent` + `gtask herdr-prompt`).
> **NEVER** use standalone `gtask dispatch --wait` inside Herdr — bypassing Herdr hides live agent status from the user and disables `gtask herdr-agent`'s automatic bypass approval loop.

## Mode 1: Inside Herdr (Required whenever `HERDR_ENV=1`)

1. Check if a `gemini-app` worker is already running for this workspace in Herdr:
   ```bash
   HERDR_ENV=1 herdr agent list
   ```
2. If none is running for this workspace, start one (or multiple `--new` workers for concurrent tasks) in background Herdr tabs:
   ```bash
   HERDR_ENV=1 herdr tab create --workspace "$HERDR_WORKSPACE_ID" --label gemini-worker --cwd "$PWD" --no-focus
   # Replace <pane_id> with .result.root_pane.pane_id from above:
   HERDR_ENV=1 herdr pane run <pane_id> "gtask herdr-agent --name gemini-worker --new"
   ```
   > **Concurrency**: Multiple `gtask herdr-agent --new` workers (e.g. `gemini-worker-1`, `gemini-worker-2`) can run concurrently against the same `Gemini.app` — `gtask` serializes the 1–2s UI delivery via an atomic lock and tracks each conversation independently by `sidebar.conversation.c_*` ID. Read-only/review workers may share `$PWD`; workers that **edit files** must each use an isolated `--workspace` (e.g. a `git worktree`).
3. Write the task plan to `.gtask/plan-<name>.md`, then dispatch and wait via native Herdr lifecycle events (optionally pass `--image` / `--attach` or frontmatter `images:` to upload reference images via Gemini.app):
   ```bash
   gtask herdr-prompt gemini-worker "@file .gtask/plan-<name>.md" --wait --timeout 900
   # With reference images (repeatable):
   gtask herdr-prompt gemini-worker "@file .gtask/plan-<name>.md" --image docs/ref1.jpg --image docs/ref2.png --wait --timeout 900
   ```
   (Note: `herdr agent prompt` only targets built-in `interactive_ready` agents; `gtask herdr-prompt` wraps `herdr pane run` + `herdr agent wait` + `herdr agent read`. With raw `herdr pane run`, you can also pass `@image path/to/ref.jpg @file .gtask/plan-<name>.md`, or declare `images:` in the `.md` YAML frontmatter.)

Herdr automatically shows live `working` / `blocked` / `idle` states and desktop notifications. `gtask herdr-agent` runs in bypass mode (auto-approving Gemini.app inline confirmation cards in the background via `AXPress`, logged as `[AUTO-APPROVED]`, falling back to Herdr `blocked` only after 2 failed attempts or an OS-level dialog that cannot be cleared). Set `GTASK_DEFAULT_MODEL` in your shell environment (or pass `--model <name>`) to auto-switch models on dispatch.

## Mode 2: Diagnostics & Non-Herdr Fallback (Only when `HERDR_ENV!=1`)

```bash
gtask doctor
gtask conversations
gtask switch <conversation-id>
gtask read-last --via-copy --conversation <conversation-id>
gtask save-images --out docs/generated --prefix hero --conversation <conversation-id>
# Non-Herdr standalone dispatch only (do NOT use when HERDR_ENV=1):
gtask dispatch --file .gtask/plan-<name>.md --workspace "$PWD" --new --wait --timeout 900
```

## Cache Cleanup

When cleaning historical `.gtask/` files, **prefer `gtask clean` over `rm -rf .gtask`** so pending tasks from concurrent workers and custom output files in `.gtask/` are preserved safely:

```bash
gtask clean --dry-run --json            # Preview what would be removed
gtask clean                             # Default: completed inbox/done pairs + logs + stale UI lock
gtask clean --keep 5                    # Keep the 5 most recent completed tasks
gtask clean --older-than 7d --plans     # Remove items older than 7 days (including root .gtask/plan-*.md)
gtask clean --all                       # Remove completed + pending tasks, logs, and plan-*.md (keeps custom files & README)
# Only when the user explicitly asks to remove the entire .gtask/ directory:
gtask clean --purge --force
```

## Review

After `.gtask/done/<task-id>.md` arrives (or `herdr-prompt` returns), read the receipt and verify changes via `git status` and `git diff`.
