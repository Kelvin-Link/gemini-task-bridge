---
name: gemini-task-bridge
description: Dispatch planned tasks from Antigravity CLI (agy) / herdr to Gemini Mac App Task Mode using gtask and Herdr's native agent lifecycle monitoring. Use when delegating tasks to Gemini Mac App.
---

# Gemini Task Bridge (`gtask`)

Use `gtask` to dispatch tasks from Antigravity CLI (`agy`) to **Gemini Mac App Task Mode**, either directly or as a monitored **Herdr** agent pane.

## Mode 1: Inside Herdr (Recommended when orchestrating with `herdr`)

Start one or more dedicated Gemini worker panes (with `--new`, multiple workers can run concurrently against the same `Gemini.app` via `gtask`'s short UI lock and per-conversation `AXIdentifier` tracking):

```bash
gtask herdr-agent --workspace "$PWD" --name gemini-worker --new
```

> **Concurrency rule**: Multiple concurrent read-only/review workers may share `$PWD`. If concurrent workers **edit files**, give each worker an isolated `--workspace` (e.g. a `git worktree`) so edits do not collide.

Then dispatch and monitor cleanly (note: `herdr agent prompt` only targets built-in `interactive_ready` agents, so use `gtask herdr-prompt` or `herdr pane run` + `herdr agent wait` + `herdr agent read`):

```bash
HERDR_ENV=1 herdr agent list
gtask herdr-prompt gemini-worker "@file docs/task-<name>.md" --wait --timeout 900
# With reference images uploaded via Gemini.app:
gtask herdr-prompt gemini-worker "@file docs/task-<name>.md" --image docs/ref1.jpg --image docs/ref2.png --wait --timeout 900
```

Or with raw Herdr primitives (inline `@image <path>` or YAML frontmatter `images:` in the task `.md` file also uploads attachments):

```bash
HERDR_ENV=1 herdr pane run <pane_id> "@image docs/ref1.jpg @file docs/task-<name>.md"
HERDR_ENV=1 herdr agent wait gemini-worker --until working --timeout 5000
HERDR_ENV=1 herdr agent wait gemini-worker --timeout 900000
HERDR_ENV=1 herdr agent read gemini-worker
```

Herdr will automatically show live `working` / `blocked` (approval needed) / `idle` states and desktop notifications.

## Mode 2: Standalone CLI Dispatch & Conversation Diagnostics

```bash
gtask doctor
gtask conversations
gtask dispatch --file docs/task-<name>.md --image docs/ref1.jpg --workspace "$PWD" --dry-run
gtask dispatch --file docs/task-<name>.md --image docs/ref1.jpg --workspace "$PWD" --new --wait --timeout 900
gtask switch <conversation-id>
gtask read-last --via-copy --conversation <conversation-id>
gtask save-images --out docs/generated --prefix hero --conversation <conversation-id>
```

## Review

After `.gtask/done/<task-id>.md` arrives, read the receipt and verify changes via `git status` and `git diff`.
