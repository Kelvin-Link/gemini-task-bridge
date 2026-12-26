import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { getClipboard, setClipboard } from './cli-utils.mjs';
import { withUiLockSync } from './lock.mjs';

export const GEMINI_APP_PATH = '/Applications/Gemini.app';
export const GEMINI_PROCESS_NAME = 'Gemini';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SWIFT_AX_BIN = path.resolve(__dirname, '../bin/gemini-ax');
export const SWIFT_AX_SRC = path.resolve(__dirname, './gemini-ax.swift');

export function hasSwiftAx() {
  return fs.existsSync(SWIFT_AX_BIN);
}

export function buildSwiftAx() {
  const res = spawnSync('swiftc', ['-O', SWIFT_AX_SRC, '-o', SWIFT_AX_BIN], {
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(`swiftc failed: ${res.stderr || res.stdout}`);
  }
  return SWIFT_AX_BIN;
}

function runSwiftAx(args, { input = undefined } = {}) {
  const opts = { encoding: 'utf8' };
  if (input !== undefined) opts.input = input;
  const res = spawnSync(SWIFT_AX_BIN, args, opts);
  if (res.status !== 0) {
    throw new Error(`gemini-ax ${args.join(' ')} failed: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return JSON.parse((res.stdout || '').trim());
}

function runJxa(script, env = {}) {
  const res = spawnSync('osascript', ['-l', 'JavaScript', '-e', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  if (res.status !== 0) {
    const stderr = (res.stderr || '').trim();
    if (/not allowed assistive access|不允许辅助访问|1002/i.test(stderr)) {
      throw new Error(
        `macOS Accessibility permission required for terminal.\n` +
          `Grant access in: System Settings -> Privacy & Security -> Accessibility.\n` +
          `Raw error: ${stderr}`
      );
    }
    throw new Error(`JXA execution failed (exit ${res.status}): ${stderr || res.stdout}`);
  }
  return (res.stdout || '').trim();
}

export function checkGeminiEnvironment() {
  const installed = fs.existsSync(GEMINI_APP_PATH);
  const pgrep = spawnSync('pgrep', ['-x', GEMINI_PROCESS_NAME], { encoding: 'utf8' });
  const running = pgrep.status === 0;
  const herdrCheck = spawnSync('which', ['herdr'], { encoding: 'utf8' });
  const hasHerdr = herdrCheck.status === 0;
  const swiftAxReady = hasSwiftAx();

  let accessibilityOk = false;
  let accessibilityError = null;
  if (swiftAxReady) {
    try {
      const info = runSwiftAx(['inspect']);
      accessibilityOk = Boolean(info.trusted);
      if (!accessibilityOk) {
        accessibilityError = 'AXIsProcessTrusted() returned false. Grant Accessibility permission to your terminal.';
      }
    } catch (err) {
      accessibilityError = err.message;
    }
  } else {
    try {
      const out = runJxa(`
        const se = Application("System Events");
        JSON.stringify({ frontmost: se.processes.whose({ frontmost: true })[0].name() });
      `);
      JSON.parse(out);
      accessibilityOk = true;
    } catch (err) {
      accessibilityError = err.message;
    }
  }

  return {
    platform: process.platform,
    installed,
    appPath: GEMINI_APP_PATH,
    running,
    axBackend: swiftAxReady ? 'swift-native' : 'jxa-fallback',
    swiftAxBin: swiftAxReady ? SWIFT_AX_BIN : null,
    accessibilityOk,
    accessibilityError,
    hasHerdr,
    herdrPath: hasHerdr ? herdrCheck.stdout.trim() : null,
  };
}

export function parseModelSelectorDescription(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const suffixes = [
    '，选择模型',
    ', 选择模型',
    ', select model',
    ', choose model',
    '，切换模型',
    ', switch model',
  ];
  const lower = trimmed.toLowerCase();
  for (const suffix of suffixes) {
    if (lower.endsWith(suffix.toLowerCase())) {
      const name = trimmed.slice(0, trimmed.length - suffix.length).trim();
      return name || null;
    }
  }
  for (const sep of ['，', ',']) {
    const idx = trimmed.indexOf(sep);
    if (idx !== -1) {
      const head = trimmed.slice(0, idx).trim();
      const tail = trimmed.slice(idx + sep.length).trim();
      if (head && (tail.includes('模型') || /model/i.test(tail))) {
        return head;
      }
    }
  }
  return trimmed;
}

export function inspectGemini() {
  if (hasSwiftAx()) {
    return runSwiftAx(['inspect']);
  }

  const raw = runJxa(`
    const se = Application("System Events");
    let frontmostApp = null;
    try {
      frontmostApp = se.processes.whose({ frontmost: true })[0].name();
    } catch (_) {}

    const procs = se.processes.whose({ name: "Gemini" });
    if (procs.length === 0) {
      JSON.stringify({ running: false, frontmostApp });
    } else {
      const proc = procs[0];
      const wins = proc.windows();
      const result = {
        running: true,
        trusted: true,
        frontmostApp,
        windowCount: wins.length,
        windowTitle: null,
        activeConversationId: null,
        activeConversationStatus: null,
        hasComposer: false,
        composerDescription: null,
        composerFocused: false,
        composerTextLength: 0,
        attachedContext: null,
        isTaskMode: false,
        isAntigravityMode: false,
        hasModelSelector: false,
        selectedModel: null,
        modelSelectorDescription: null,
        hasMicButton: false,
        hasStopButton: false,
        planStatus: null,
        needsApproval: false,
        approvalButtons: [],
        approvalReason: null,
        approvalPrompt: null,
        failedTurnErrorCount: 0,
        failedTurnError: null,
        copyButtonCount: 0,
        recentConversations: [],
        latestResponsePreview: null
      };

      if (wins.length > 0) {
        const win = wins[0];
        try { result.windowTitle = win.name(); } catch (_) {}
        const elems = win.entireContents();
        let sawRemoveChip = false;
        const responseTexts = [];

        for (let i = 0; i < elems.length; i++) {
          const e = elems[i];
          let role = "", id = "", desc = "", help = "";
          try { role = e.role(); } catch (_) { continue; }
          try { id = e.attributes.byName("AXIdentifier").value() || ""; } catch (_) {}
          try { desc = e.description() || ""; } catch (_) {}
          try { help = e.help() || ""; } catch (_) {}

          if (role === "AXTextArea") {
            if (!result.hasComposer || /Gemini/i.test(help)) {
              result.hasComposer = true;
              result.composerDescription = desc;
              try { result.composerFocused = Boolean(e.focused()); } catch (_) {}
              try { result.composerTextLength = String(e.value() || "").length; } catch (_) {}
            }
          } else if (role === "AXButton") {
            if (id === "tab_stop_model_selector") {
              result.hasModelSelector = true;
              result.modelSelectorDescription = desc || null;
              if (desc) {
                const m = desc.match(/^(.+?)(?:，选择模型|, 选择模型|, select model|, choose model|，切换模型|, switch model)$/i);
                result.selectedModel = (m ? m[1] : desc).trim() || null;
              }
            }
            if (id === "mic_button") result.hasMicButton = true;
            if (id === "stop_button") result.hasStopButton = true;
            if (id === "copy-button") result.copyButtonCount++;
            if (/移除此选择|Remove/i.test(help)) {
              sawRemoveChip = true;
            } else if (sawRemoveChip && help) {
              result.attachedContext = help;
              sawRemoveChip = false;
            } else {
              sawRemoveChip = false;
            }
            if (/显示计划进度|plan progress|Show plan/i.test(help)) {
              result.planStatus = desc || "active";
            }
          } else if (role === "AXStaticText") {
            try {
              const val = String(e.value() || "").trim();
              if (val.length >= 20 && !/^info$/i.test(val)) {
                responseTexts.push(val);
              }
            } catch (_) {}
          }
        }

        if (responseTexts.length > 0) {
          result.latestResponsePreview = responseTexts[responseTexts.length - 1].slice(0, 240);
        }
      }

      JSON.stringify(result);
    }
  `);

  return JSON.parse(raw);
}

export function activateGeminiApp() {
  const res = spawnSync('open', ['-a', GEMINI_APP_PATH], { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`Failed to open Gemini.app: ${res.stderr || res.status}`);
  }
}

export function listConversations({ ensureSidebar = false } = {}) {
  if (!hasSwiftAx()) {
    throw new Error('listConversations requires the native Swift AX helper (run: gtask build-ax)');
  }
  const args = ['conversations'];
  if (ensureSidebar) {
    args.push('--ensure-sidebar');
    return withUiLockSync(() => runSwiftAx(args));
  }
  return runSwiftAx(args);
}

export function switchConversation(conversationId) {
  if (!conversationId) {
    throw new Error('switchConversation requires a conversationId');
  }
  if (!hasSwiftAx()) {
    throw new Error('switchConversation requires the native Swift AX helper (run: gtask build-ax)');
  }
  return withUiLockSync(() => runSwiftAx(['switch', String(conversationId)]));
}

export function inspectConversation(conversationId) {
  if (!conversationId) {
    return inspectGemini();
  }
  if (!hasSwiftAx()) {
    throw new Error('inspectConversation requires the native Swift AX helper (run: gtask build-ax)');
  }
  return withUiLockSync(() => {
    const sw = runSwiftAx(['switch', String(conversationId)]);
    const ui = inspectGemini();
    return { ...ui, switchedFromSwitchCmd: !sw.alreadySelected };
  });
}

export function setGeminiModel(targetModel) {
  if (!targetModel) {
    throw new Error('setGeminiModel requires a targetModel');
  }
  if (!hasSwiftAx()) {
    throw new Error('setGeminiModel requires the native Swift AX helper (run: gtask build-ax)');
  }
  return withUiLockSync(() => runSwiftAx(['set-model', String(targetModel)]));
}

export function approveGemini({
  decision = 'allow',
  label = null,
  conversationId = null,
  restoreFocus = true,
} = {}) {
  if (!hasSwiftAx()) {
    throw new Error('approveGemini requires the native Swift AX helper (run: gtask build-ax)');
  }
  const args = ['approve', '--decision', String(decision || 'allow')];
  if (label) args.push('--label', String(label));
  if (conversationId) args.push('--conversation', String(conversationId));
  if (!restoreFocus) args.push('--no-restore-focus');
  return withUiLockSync(() => runSwiftAx(args));
}

export function sendToGemini({
  prompt,
  mode = 'auto',
  startNew = false,
  ensureTaskMode = true,
  targetModel = null,
  requireModel = null,
  workspace = null,
  trustFolder = true,
  attachFiles = [],
  submit = true,
  restoreFocus = true,
  delayMs = 250,
  submitWaitMs = null,
}) {
  const resolvedAttachments = (attachFiles || []).filter(Boolean).map((p) => path.resolve(String(p)));
  for (const filePath of resolvedAttachments) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Attachment file not found: ${filePath}`);
    }
  }

  if (mode === 'clipboard') {
    if (resolvedAttachments.length > 0) {
      throw new Error('Attaching reference files requires mode="auto" (Swift AX backend), not mode="clipboard".');
    }
    return withUiLockSync(() => {
      setClipboard(prompt);
      activateGeminiApp();
      return {
        mode: 'clipboard',
        backend: 'open',
        submitted: false,
        clipboardRestored: false,
        message: 'Prompt copied to clipboard and Gemini.app activated. Press Cmd+V and Enter.',
      };
    });
  }

  if (resolvedAttachments.length > 0 && !hasSwiftAx()) {
    throw new Error('Attaching reference files requires the native Swift AX helper (run: gtask build-ax)');
  }

  const attachLeaseMs = Math.min(300000, Math.max(120000, resolvedAttachments.length * 40000 + 60000));
  const lockOpts =
    resolvedAttachments.length > 0
      ? { timeoutMs: Math.min(330000, attachLeaseMs + 30000), staleMs: attachLeaseMs, leaseMs: attachLeaseMs }
      : { timeoutMs: 60000, staleMs: 45000, leaseMs: 45000 };

  return withUiLockSync(() => {
    if (hasSwiftAx()) {
      const args = ['send', '--delay-ms', String(delayMs), '--prompt-stdin'];
      if (submitWaitMs !== null && submitWaitMs !== undefined) {
        args.push('--submit-wait-ms', String(submitWaitMs));
      }
      if (startNew) args.push('--new');
      if (!ensureTaskMode) args.push('--no-task-mode');
      if (targetModel) args.push('--model', String(targetModel));
      if (requireModel) args.push('--require-model', String(requireModel));
      if (workspace) args.push('--workspace', String(workspace));
      if (trustFolder) args.push('--trust-folder');
      for (const filePath of resolvedAttachments) {
        args.push('--attach-file', filePath);
      }
      if (!submit) args.push('--no-submit');
      if (!restoreFocus) args.push('--no-restore-focus');
      const result = runSwiftAx(args, { input: prompt });
      return {
        mode: 'auto',
        backend: 'swift-native',
        ...result,
        clipboardRestored: result.clipboardRestored ?? true,
      };
    }

    const prevClipboard = getClipboard();
    setClipboard(prompt);

    try {

      const raw = runJxa(
      `
      const se = Application("System Events");
      const app = Application("Gemini");

      const startNew = $.NSProcessInfo.processInfo.environment.objectForKey("GTASK_START_NEW").js === "1";
      const doSubmit = $.NSProcessInfo.processInfo.environment.objectForKey("GTASK_SUBMIT").js === "1";
      const doRestoreFocus = $.NSProcessInfo.processInfo.environment.objectForKey("GTASK_RESTORE_FOCUS").js === "1";
      const delaySec = Number($.NSProcessInfo.processInfo.environment.objectForKey("GTASK_DELAY_MS").js || "250") / 1000;

      let prevApp = null;
      try { prevApp = se.processes.whose({ frontmost: true })[0].name(); } catch (_) {}

      app.activate();
      delay(0.35);

      const proc = se.processes.byName("Gemini");
      let waited = 0;
      while (proc.windows().length === 0 && waited < 3) {
        delay(0.2);
        waited += 0.2;
      }
      if (proc.windows().length === 0) throw new Error("Gemini window did not open within 3s");

      if (startNew) {
        se.keystroke("o", { using: ["command down", "shift down"] });
        delay(0.5);
      }

      const win = proc.windows[0];
      const elems = win.entireContents();
      let composer = null;
      for (let i = 0; i < elems.length; i++) {
        const e = elems[i];
        try {
          if (e.role() === "AXTextArea") {
            let help = "";
            try { help = e.help() || ""; } catch (_) {}
            if (/Gemini/i.test(help)) { composer = e; break; }
            if (!composer) composer = e;
          }
        } catch (_) {}
      }
      if (!composer) throw new Error("Could not locate Gemini prompt AXTextArea.");

      try { composer.focused = true; } catch (_) {}
      delay(0.15);
      if (startNew) {
        se.keystroke("a", { using: "command down" });
        delay(0.05);
      }
      se.keystroke("v", { using: "command down" });
      delay(delaySec);

      let pastedLength = 0;
      try { pastedLength = String(composer.value() || "").length; } catch (_) {}

      let submitted = false;
      if (doSubmit) {
        se.keyCode(36);
        submitted = true;
        delay(0.25);
      }

      if (doRestoreFocus && prevApp && prevApp !== "Gemini") {
        try { Application(prevApp).activate(); } catch (_) {}
      }

      JSON.stringify({
        ok: true,
        mode: "auto",
        backend: "jxa-fallback",
        previousApp: prevApp,
        windowTitle: (() => { try { return win.name(); } catch(_) { return null; } })(),
        pastedLength,
        submitted,
        restoredFocusTo: doRestoreFocus && prevApp !== "Gemini" ? prevApp : null
      });
      `,
      {
        GTASK_START_NEW: startNew ? '1' : '0',
        GTASK_SUBMIT: submit ? '1' : '0',
        GTASK_RESTORE_FOCUS: restoreFocus ? '1' : '0',
        GTASK_DELAY_MS: String(delayMs),
      }
    );

      const result = JSON.parse(raw);
      return { ...result, clipboardRestored: prevClipboard !== null };
    } finally {
      if (prevClipboard !== null) {
        try {
          setClipboard(prevClipboard);
        } catch (_) {}
      }
    }
  }, lockOpts);
}

export function readLastResponse({ viaCopy = false, conversationId = null } = {}) {
  if (!viaCopy) {
    const info = conversationId ? inspectConversation(conversationId) : inspectGemini();
    return {
      source: 'ax-preview',
      windowTitle: info.windowTitle,
      conversationId: info.activeConversationId || conversationId || null,
      copyButtonCount: info.copyButtonCount,
      text: info.latestResponsePreview || '',
    };
  }

  return withUiLockSync(() => {
    const prevClipboard = getClipboard();
    try {
      if (hasSwiftAx()) {
        if (conversationId) {
          runSwiftAx(['switch', String(conversationId)]);
        }
        const meta = runSwiftAx(['press-copy']);
        const copied = getClipboard() || '';
        return {
          source: 'copy-button',
          windowTitle: meta.windowTitle || null,
          conversationId: conversationId || null,
          text: copied,
        };
      }
      const raw = runJxa(`
        const se = Application("System Events");
        const proc = se.processes.byName("Gemini");
        if (proc.windows().length === 0) throw new Error("No open Gemini window");
        const win = proc.windows[0];
        const elems = win.entireContents();
        let lastCopyBtn = null;
        for (let i = 0; i < elems.length; i++) {
          const e = elems[i];
          try {
            if (e.role() === "AXButton" && e.attributes.byName("AXIdentifier").value() === "copy-button") {
              lastCopyBtn = e;
            }
          } catch (_) {}
        }
        if (!lastCopyBtn) throw new Error("No copy-button found in active Gemini window");
        lastCopyBtn.actions.byName("AXPress").perform();
        delay(0.25);
        JSON.stringify({ windowTitle: win.name(), pressed: true });
      `);
      const meta = JSON.parse(raw);
      const copied = getClipboard() || '';
      return {
        source: 'copy-button',
        windowTitle: meta.windowTitle,
        text: copied,
      };
    } finally {
      if (prevClipboard !== null) {
        try {
          setClipboard(prevClipboard);
        } catch (_) {}
      }
    }
  });
}

export function saveGeneratedImages({
  outDir = process.cwd(),
  prefix = 'gemini-image',
  conversationId = null,
  all = false,
  restoreFocus = true,
} = {}) {
  if (!hasSwiftAx()) {
    throw new Error('saveGeneratedImages requires the native Swift AX helper (run: gtask build-ax)');
  }
  const resolvedDir = path.resolve(String(outDir));
  fs.mkdirSync(resolvedDir, { recursive: true });

  const saveLeaseMs = all ? 300000 : 120000;
  return withUiLockSync(() => {
    if (conversationId) {
      runSwiftAx(['switch', String(conversationId)]);
    }
    const args = ['save-images', '--out-dir', resolvedDir, '--prefix', String(prefix)];
    if (all) args.push('--all');
    if (!restoreFocus) args.push('--no-restore-focus');
    return runSwiftAx(args);
  }, { timeoutMs: saveLeaseMs + 30000, staleMs: saveLeaseMs, leaseMs: saveLeaseMs });
}
