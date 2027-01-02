---
name: herdr-orchestrator
description: >-
  Orchestrator workflow for Antigravity CLI (agy) inside Herdr when delegating
  planning, research, copywriting, prototyping, coding, code review, or visual QA
  to parallel Gemini Mac App workers (via gemini-task-bridge / gtask) and
  specialist CLI agents. Load whenever the main agy session is coordinating
  non-trivial work so it stays a lightweight dispatcher and quality gatekeeper
  instead of doing heavy execution itself.
---

# Herdr Orchestrator Runbook

Use this workflow in the main `agy` session inside `herdr`. Pair it with the
`gemini-task-bridge` skill for exact `gtask` CLI syntax.

## 1. Core Role: Dispatcher & Gatekeeper (Never Step In)

- **Main agent (`agy`) owns ONLY**: task decomposition, file-ownership boundaries,
  ground-truth pointers/snapshots, parallel scheduling, automated verification
  (lint/build/Playwright JSON assertions), git/worktree/merge lifecycle, safety
  guardrails, and concise user reporting.
- **NEVER step in yourself** for feature coding, CSS/JS tweaks, bug fixes (even
  "just a few lines" that risk cascading edits), research, long copywriting,
  prototyping, or full code review — delegate to Gemini Mac App via `gtask`.
- **Specialist CLI agents** (e.g., Claude Code in temporary Herdr tabs) handle
  project-specific authenticated CLI mutations when required: read-only on local
  code, `0 worktree`, close tab immediately after completion.

## 2. Parallelism & Isolation Rules

- **Read-only workers** (research, planning, copywriting, read-only code review,
  screenshot review): run multiple `gtask herdr-agent --new` workers concurrently
  sharing `$PWD`.
- **File-editing workers**:
  1. Assign explicit **file ownership** before dispatching.
  2. Each concurrent writer MUST run in its own `git worktree` (`--workspace <path>`)
     with a dedicated dev-server port.
  3. Tasks touching shared global files (layout, base CSS, shared config) MUST run
     serially or split out the shared foundation first.

## 3. Standard Pipeline: Planner → Executor → Reviewer

1. **Planner Gemini** (for complex/multi-file tasks): reads codebase + project
   rules and writes `.gtask/plan-<name>.md` (scope, target files, real data
   fields, measurable acceptance criteria).
   - *Orchestrator check (3 things only)*: scope didn't drift, data fields aren't
     invented, acceptance criteria are testable.
2. **Executor Gemini**: runs in isolated worktree; completes **read → edit →
   project self-checks** (syntax/lint/type checks) in one coarse pass before
   returning a receipt.
3. **Reviewer Gemini** (fresh read-only worker): reviews an **explicit list of
   changed file paths** (do not rely on `git diff` inside worktree sandboxes),
   reporting `P0 / P1 / P2`. Send blocking fixes back to Executor until clean.

## 4. Token-Saving Rules (Orchestrator Context Hygiene)

- **Pointers over Copies**: pass file paths and dump data snapshots into
  `.gtask/` so Gemini reads them directly; do not pull large files into
  orchestrator context just to paste into prompts.
- **Assertions First, Screenshots Second**: verify layout overflow, element
  overlap (`getBoundingClientRect`), image load (`naturalWidth > 0`), computed
  styles, console errors, and a11y via a Playwright script outputting compact JSON.
- **Delegate Bulk Visual Review**: orchestrator captures Playwright screenshots + compact `metrics.json` to `docs/screenshots/` (Gemini Mac App's sandbox blocks local Chrome & `127.0.0.1` loopback), then dispatches a Gemini Visual QA worker to **read those PNGs directly from disk** with an **adversarial defect checklist** (do NOT pass `--image` flags for QA screenshots — reserve `--image` strictly for Nano Banana image-to-image generation, which also avoids the 10-file composer cap). Orchestrator spot-checks only **1–2 key viewport screenshots** (avoid giant `fullPage` images unless necessary) before handing off to the user.
- **Keep Context Slim**: filter verbose logs (`tail`/`grep`/summary JSON), keep
  user replies concise, and recommend `/compact` after merging a milestone.

## 5. Non-Delegable Gatekeeper Red Lines

- Never modify live/production environments or merge before user approval.
- Verify on real dev servers/runtime — never build fake static HTML mirrors.
- Clean up temporary Herdr tabs, temporary dev servers, worktrees, merged
  branches, temporary exploration prototypes, and stale `.gtask/` cache via
  `gtask clean --keep 5` (or `gtask clean --plans`; avoid raw `rm -rf .gtask`)
  after merge.
