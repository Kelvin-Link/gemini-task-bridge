#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseArgs,
  generateTaskId,
  parseAttachmentDirectives,
  parseFrontmatterAttachments,
  resolveModelOptions,
} from '../src/cli-utils.mjs';
import {
  initProtocolDir,
  writeTaskBrief,
  buildDispatchPrompt,
  listTasks,
  cleanProtocolCache,
  formatBytes,
} from '../src/protocol.mjs';
import {
  checkGeminiEnvironment,
  inspectGemini,
  listConversations,
  switchConversation,
  sendToGemini,
  readLastResponse,
  saveGeneratedImages,
  buildSwiftAx,
} from '../src/ax.mjs';
import { waitForReceipt, notifyHerdrAgent } from '../src/watcher.mjs';
import { runHerdrAgent } from '../src/herdr-agent.mjs';
import { promptHerdrWorker } from '../src/herdr.mjs';

const HELP = `gtask — Bridge Antigravity CLI (agy) / herdr with Gemini Mac App Task Mode

Usage:
  gtask doctor [--json]
      Check Gemini.app installation, Accessibility permission, and live window state.

  gtask inspect [--json]
      Read live Gemini Mac App UI state (window title, active conversation ID, attached folder, plan progress).

  gtask conversations [--ensure-sidebar] [--json]
      List sidebar conversations with their unique AX conversation IDs and background status.

  gtask switch <conversation-id> [--json]
      Switch Gemini Mac App in the background to the exact conversation ID (sidebar.conversation.c_...).

  gtask init [workspace]
      Initialize .gtask/{inbox,done,logs} protocol directory in workspace (default: cwd).

  gtask dispatch [options]
      Create a task brief in .gtask/inbox/<id>.md and deliver trigger prompt to Gemini Mac App.
      Options:
        --file <path>          Read task body from a markdown/text file
        --prompt <text>        Inline task body (alternative to --file; or pipe via stdin)
        --image <path>         Upload reference image/file via Gemini.app (repeatable)
        --attach <path>        Alias for --image (repeatable)
        --direct               Send --prompt directly to Gemini without writing .gtask/inbox file
        --workspace <dir>      Target workspace directory (default: cwd)
        --id <task-id>         Custom task ID (default: timestamp-slug)
        --title <title>        Task title in frontmatter
        --mention <text>       Optional prefix (e.g. "@Computer use")
        --mode <auto|clipboard> Delivery mode (default: auto)
        --new                  Open a fresh Gemini conversation (Shift+Cmd+O) before pasting
        --no-task-mode         Do not auto-switch out of Antigravity / into Task Mode
        --model <name>         Ensure Gemini uses <name> before pasting, auto-switching if needed (default: keep current, or GTASK_DEFAULT_MODEL)
        --no-model             Skip automatic model check/switch
        --require-model <name> Abort before pasting if Gemini active model does not match (no auto-switch)
        --no-attach-folder     Do not auto-attach --workspace folder in Gemini UI
        --no-trust-folder      Do not auto-confirm Gemini's first-time folder access sheet
        --no-submit            Paste into Gemini input box without pressing Return
        --no-restore-focus     Keep Gemini focused after dispatch
        --dry-run              Preview brief & prompt without touching Gemini.app or clipboard
        --wait                 Wait until .gtask/done/<id>.md appears
        --timeout <sec>        Timeout for --wait in seconds (default: 600)
        --notify-herdr <name>  Send completion notice to a herdr agent when receipt arrives
        --json                 Output structured JSON

  gtask wait <task-id> [--workspace <dir>] [--timeout <sec>] [--notify-herdr <name>] [--json]
      Wait for .gtask/done/<task-id>.md and print its contents.

  gtask status [--workspace <dir>] [--json]
      List pending and completed tasks in .gtask/.

  gtask clean [workspace] [options]
      Clean cached protocol files in .gtask/ (by default removes completed tasks & logs,
      while preserving pending tasks, root plan-*.md files, README.md, and custom files).
      Options:
        --workspace <dir>      Target workspace directory (default: cwd)
        --dry-run              Preview files to remove without deleting anything
        --keep <n>             Keep the N most recently completed tasks
        --older-than <dur>     Only remove items older than duration (e.g. 7d, 24h, 30m, 7)
        --include-pending      Also remove pending inbox tasks without a done receipt
        --plans                Also remove root .gtask/plan-*.md files
        --no-logs              Keep files inside .gtask/logs/
        --all                  Remove completed + pending tasks, logs, and root plan-*.md files
        --purge                Remove the entire .gtask/ directory (requires --force if pending tasks exist)
        --force                Allow --purge when pending tasks exist
        --no-lock              Skip stale UI lock cleanup in temp dir
        --json                 Output structured JSON

  gtask read-last [--via-copy] [--conversation <id>] [--json]
      Read the latest response from the active Gemini window (or a specific conversation ID).

  gtask save-images [--out <dir>] [--prefix <name>] [--conversation <id>] [--all] [--json]
      Download generated image(s) from the active (or specified) Gemini conversation via Save Image... dialog.

  gtask herdr-agent [options]
      Run inside a Herdr pane to expose Gemini Mac App as a first-class monitored Herdr agent
      (supports herdr agent list / wait / read + live blocked/working/idle states).
      Options:
        --workspace <dir>         Target workspace directory (default: cwd)
        --name <agent-name>       Rename this Herdr agent pane (e.g. gemini-worker)
        --mode <auto|clipboard>   Delivery mode (default: auto)
        --new                     Start a fresh Gemini conversation per task
        --no-task-mode            Do not auto-switch out of Antigravity / into Task Mode
        --model <name>            Ensure Gemini uses <name> before pasting, auto-switching if needed (default: keep current, or GTASK_DEFAULT_MODEL)
        --no-model                Skip automatic model check/switch
        --require-model <name>    Abort before pasting if Gemini active model does not match (no auto-switch)
        --no-trust-folder         Do not auto-confirm Gemini's first-time folder access sheet
        --direct                  Send prompts directly without .gtask/inbox receipt files
        --completion <mode>       receipt | ui | hybrid (default: hybrid)
        --mention <text>          Optional prefix (e.g. "@Computer use")
        --timeout <sec>           Per-task timeout in seconds (default: 900)
        --poll-ms <ms>            Status poll interval in ms (default: 1500)
        --no-submit               Paste only without pressing Return
        --no-restore-focus        Do not restore terminal focus after paste

  gtask herdr-prompt <target> <text> [--image <path> ...] [--wait] [--timeout <sec>] [--lines <n>] [--json]
      Dispatch a prompt to a running gtask herdr-agent Herdr worker using
      herdr pane run + herdr agent wait + herdr agent read.
      (--image / --attach prepends @image directives so the worker uploads reference files.)

  gtask build-ax [--optional]
      Recompile the native Swift Accessibility helper (bin/gemini-ax).
      With --optional, exits 0 with a warning if swiftc is unavailable or not on macOS.

  gtask install-skill [--target agents|gemini] [--dir <path>] [--with-orchestrator]
      Install bundled agent skill(s) into ~/.agents/skills (default) or ~/.gemini/skills.
`;

async function readStdinIfPiped() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function out(data, asJson) {
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
  } else if (typeof data === 'string') {
    console.log(data);
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
}

const BOOLEAN_FLAGS = [
  'version',
  'v',
  'help',
  'h',
  'json',
  'ensure-sidebar',
  'via-copy',
  'all',
  'optional',
  'with-orchestrator',
  'wait',
  'direct',
  'new',
  'task-mode',
  'attach-folder',
  'trust-folder',
  'submit',
  'restore-focus',
  'dry-run',
  'include-pending',
  'plans',
  'logs',
  'purge',
  'force',
  'lock',
];

const CLEAN_ALLOWED_FLAGS = new Set([
  'workspace',
  'dry-run',
  'keep',
  'older-than',
  'include-pending',
  'plans',
  'logs',
  'all',
  'purge',
  'force',
  'lock',
  'json',
]);

async function main() {
  const { positionals, flags, multiFlags } = parseArgs(process.argv.slice(2), {
    booleanFlags: BOOLEAN_FLAGS,
  });
  const cmd = positionals[0];

  if (flags.version || flags.v || cmd === 'version') {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    console.log(pkg.version || '0.0.0');
    process.exit(0);
  }

  if (!cmd || cmd === 'help' || flags.help || flags.h) {
    console.log(HELP);
    process.exit(0);
  }

  const asJson = Boolean(flags.json);

  if (cmd === 'doctor') {
    const env = checkGeminiEnvironment();
    let ui = null;
    if (env.running && env.accessibilityOk) {
      try {
        ui = inspectGemini();
      } catch (err) {
        ui = { error: err.message };
      }
    }
    const report = { env, ui };
    if (asJson) {
      out(report, true);
    } else {
      console.log('=== gtask doctor ===');
      console.log(`macOS Gemini.app : ${env.installed ? 'OK' : 'MISSING'} (${env.appPath})`);
      console.log(`Gemini running   : ${env.running ? 'YES' : 'NO'}`);
      console.log(`AX backend       : ${env.axBackend}`);
      if (env.axBackend === 'jxa-fallback') {
        console.log('  hint: run "gtask build-ax" (requires Xcode Command Line Tools) for ~25x faster native AX.');
      }
      console.log(`Accessibility    : ${env.accessibilityOk ? 'OK' : 'DENIED'}`);
      if (env.accessibilityError) console.log(`  error: ${env.accessibilityError}`);
      console.log(`herdr CLI        : ${env.hasHerdr ? env.herdrPath : 'not found'}`);
      if (ui && !ui.error) {
        console.log(`Active window    : ${ui.windowTitle || '(none)'}`);
        console.log(`Composer ready   : ${ui.hasComposer ? 'YES' : 'NO'} (${ui.composerDescription || ''})`);
        console.log(`Mode             : ${ui.isAntigravityMode ? 'Antigravity' : ui.isTaskMode ? 'Task Mode' : 'Chat / Active'}`);
        console.log(`Model            : ${ui.selectedModel || (ui.hasModelSelector ? '(unknown)' : '(none)')}`);
        console.log(`Attached folder  : ${ui.attachedContext || '(none detected)'}`);
        console.log(`Plan status      : ${ui.planStatus || '(idle / none)'}${ui.hasStopButton ? ' [generating]' : ''}`);
        console.log(`Copy buttons     : ${ui.copyButtonCount}`);
        if (ui.needsApproval) {
          console.log(`Approval needed  : YES (${ui.approvalReason || (ui.approvalButtons || []).join('/')})`);
          if (ui.approvalPrompt) console.log(`Approval prompt  : ${ui.approvalPrompt}`);
        }
        if (ui.failedTurnError) console.log(`Turn error       : ${ui.failedTurnError}`);
      }
    }
    process.exit(env.installed && env.accessibilityOk ? 0 : 1);
  }

  if (cmd === 'inspect') {
    const info = inspectGemini();
    if (asJson) {
      out(info, true);
    } else {
      console.log(`Running          : ${info.running}`);
      console.log(`Window           : ${info.windowTitle || '(none)'}`);
      console.log(`Conversation ID  : ${info.activeConversationId || '(none)'}${info.activeConversationStatus ? ` [${info.activeConversationStatus}]` : ''}`);
      if (info.needsApproval) {
        console.log(`Approval needed  : YES (${info.approvalReason || (info.approvalButtons || []).join('/')})`);
        if (info.approvalPrompt) console.log(`Approval prompt  : ${info.approvalPrompt}`);
      }
      console.log(`Composer ready   : ${info.hasComposer} (${info.composerDescription || ''})`);
      console.log(`Mode             : ${info.isAntigravityMode ? 'Antigravity' : info.isTaskMode ? 'Task Mode' : 'Chat / Active'}`);
      console.log(`Model            : ${info.selectedModel || (info.hasModelSelector ? '(unknown)' : '(none)')}`);
      console.log(`Attached context : ${info.attachedContext || '(none)'}`);
      if (info.attachedFiles?.length) {
        console.log(`Attached files   : ${info.attachedFiles.join(', ')}`);
      }
      console.log(`Plan indicator   : ${info.planStatus || '(none)'}${info.hasStopButton ? ' [generating]' : ''}`);
      console.log(`Copy buttons     : ${info.copyButtonCount}`);
      if (info.failedTurnError) {
        console.log(`Turn error       : ${info.failedTurnError}`);
      }
      if (info.recentConversations?.length) {
        console.log(`Recent chats     : ${info.recentConversations.slice(0, 5).join(' | ')}`);
      }
      if (info.latestResponsePreview) {
        console.log(`Latest preview   : ${info.latestResponsePreview}`);
      }
    }
    return;
  }

  if (cmd === 'conversations') {
    const res = listConversations({ ensureSidebar: Boolean(flags['ensure-sidebar']) });
    if (asJson) {
      out(res, true);
    } else {
      console.log(`Sidebar open     : ${res.sidebarOpen}`);
      console.log(`Active ID        : ${res.activeConversationId || '(none)'}`);
      for (const c of res.conversations || []) {
        const mark = c.selected ? '*' : ' ';
        console.log(`${mark} ${c.id.padEnd(40)} [${c.status}] ${c.title}`);
      }
    }
    return;
  }

  if (cmd === 'switch') {
    const targetId = positionals[1] || flags.conversation || flags.id;
    if (!targetId) {
      console.error('Error: gtask switch requires <conversation-id>');
      process.exit(2);
    }
    const res = switchConversation(String(targetId));
    if (asJson) {
      out(res, true);
    } else {
      console.log(`Switched to ${res.conversationId} (selected=${res.selected}, title=${res.title || ''})`);
    }
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'init') {
    const workspace = path.resolve(positionals[1] || flags.workspace || process.cwd());
    const paths = initProtocolDir(workspace);
    if (asJson) {
      out(paths, true);
    } else {
      console.log(`Initialized gtask protocol directory at: ${paths.base}`);
      console.log(`  inbox: ${paths.inbox}`);
      console.log(`  done : ${paths.done}`);
      console.log(`\nNext step: make sure "${path.basename(workspace)}" is added to Gemini Mac App Connected Folders.`);
    }
    return;
  }

  if (cmd === 'status') {
    const workspace = path.resolve(flags.workspace || process.cwd());
    const tasks = listTasks(workspace);
    if (asJson) {
      out({ workspace, tasks }, true);
    } else if (tasks.length === 0) {
      console.log(`No tasks found in ${path.join(workspace, '.gtask', 'inbox')}`);
    } else {
      console.log(`Tasks in ${workspace}:`);
      for (const t of tasks) {
        const badge = t.isDone ? `[${t.status}]` : '[pending]';
        console.log(`  ${badge.padEnd(12)} ${t.taskId}  (created ${t.createdAt})`);
      }
    }
    return;
  }

  if (cmd === 'clean') {
    const unknownFlags = Object.keys(flags).filter((k) => !CLEAN_ALLOWED_FLAGS.has(k));
    if (unknownFlags.length > 0) {
      console.error(
        `Error: unknown flag(s) for "gtask clean": ${unknownFlags.map((f) => `--${f}`).join(', ')}. Run "gtask help" for valid options.`
      );
      process.exit(2);
    }
    if (positionals.length > 2) {
      console.error(
        `Error: unexpected extra argument(s) for "gtask clean": ${positionals.slice(2).join(' ')}`
      );
      process.exit(2);
    }
    if (flags.workspace !== undefined) {
      if (typeof flags.workspace !== 'string' || !flags.workspace.trim()) {
        console.error('Error: --workspace requires a directory path.');
        process.exit(2);
      }
      if (positionals[1]) {
        console.error('Error: specify workspace either as a positional argument or with --workspace, not both.');
        process.exit(2);
      }
    }

    const workspace = path.resolve(flags.workspace || positionals[1] || process.cwd());
    const res = cleanProtocolCache(workspace, {
      dryRun: Boolean(flags['dry-run']),
      keep: flags.keep,
      olderThan: flags['older-than'],
      includePending: Boolean(flags['include-pending']),
      includeLogs: flags.logs !== false,
      includePlans: Boolean(flags.plans),
      all: Boolean(flags.all),
      purge: Boolean(flags.purge),
      force: Boolean(flags.force),
      cleanStaleLock: flags.lock !== false,
    });

    if (asJson) {
      out(res, true);
      return;
    }

    const prefix = res.dryRun ? '[dry-run] ' : '';
    if (!res.exists) {
      console.log(`${prefix}Nothing to clean (no .gtask directory in ${res.workspace}).`);
    } else if (res.deleted.length === 0) {
      console.log(`${prefix}Nothing matched for cleanup in ${res.baseDir}.`);
    } else {
      const verb = res.dryRun ? 'Would remove' : 'Removed';
      console.log(
        `${prefix}${verb} ${res.counts.deletedFiles} file(s) (${formatBytes(res.freedBytes)}) in ${res.baseDir}:`
      );
      const previewLimit = 30;
      for (const item of res.deleted.slice(0, previewLimit)) {
        const tag = `[${item.category}]`.padEnd(18);
        console.log(`  ${tag} ${item.relPath} (${formatBytes(item.size)})`);
      }
      if (res.deleted.length > previewLimit) {
        console.log(`  ... and ${res.deleted.length - previewLimit} more entry(s) (use --json for full list)`);
      }
    }

    if (res.staleLock?.cleaned) {
      console.log(`Cleaned stale UI lock: ${res.staleLock.lockPath}`);
    } else if (res.staleLock?.wouldClean) {
      console.log(`${prefix}Would clean stale UI lock: ${res.staleLock.lockPath}`);
    }

    if (res.mode === 'purge' && res.dryRun && !res.options.force && res.counts.pendingTasksDeleted > 0) {
      console.log(
        `Note: ${res.counts.pendingTasksDeleted} pending task(s) exist (executing --purge requires --force).`
      );
    }
    if (res.counts.keptTasks > 0) {
      console.log(`Kept ${res.counts.keptTasks} most recent completed task(s) (--keep).`);
    }
    if (res.counts.pendingSkipped > 0) {
      console.log(
        `Kept ${res.counts.pendingSkipped} pending task(s) (use --include-pending or --all to clean).`
      );
    }
    if (res.counts.plansSkipped > 0) {
      console.log(
        `Kept ${res.counts.plansSkipped} plan-*.md file(s) in .gtask/ (use --plans or --all to clean).`
      );
    }
    if (res.counts.customSkipped > 0) {
      console.log(
        `Kept ${res.counts.customSkipped} custom item(s) in .gtask/ (use --purge to remove entire .gtask/).`
      );
    }
    return;
  }

  if (cmd === 'read-last') {
    const res = readLastResponse({
      viaCopy: Boolean(flags['via-copy']),
      conversationId: flags.conversation ? String(flags.conversation) : null,
    });
    if (asJson) {
      out(res, true);
    } else {
      console.log(res.text);
    }
    return;
  }

  if (cmd === 'save-images') {
    const outDir = path.resolve(String(flags.out || flags['out-dir'] || flags.dir || process.cwd()));
    const prefix = String(flags.prefix || 'gemini-image');
    const conversationId = flags.conversation ? String(flags.conversation) : null;
    const all = Boolean(flags.all);
    const restoreFocus = flags['restore-focus'] !== false;
    const res = saveGeneratedImages({ outDir, prefix, conversationId, all, restoreFocus });
    if (asJson) {
      out(res, true);
    } else {
      console.log(`Saved ${res.savedFiles.length} image(s) to ${res.outDir}:`);
      for (const f of res.savedFiles) console.log(`  - ${f}`);
    }
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'build-ax') {
    const optional = Boolean(flags.optional);
    if (process.platform !== 'darwin') {
      const msg = 'Skipping Swift AX build: gemini-task-bridge requires macOS.';
      if (optional) {
        console.warn(`[gtask] ${msg}`);
        return;
      }
      throw new Error(msg);
    }
    try {
      const outBin = buildSwiftAx();
      console.log(`Compiled native Swift AX helper: ${outBin}`);
    } catch (err) {
      if (optional) {
        console.warn(`[gtask] Optional Swift AX build skipped (${err.message.split('\n')[0]}).`);
        console.warn('[gtask] Install Xcode Command Line Tools (xcode-select --install) and run "gtask build-ax" later.');
        return;
      }
      throw err;
    }
    return;
  }

  if (cmd === 'install-skill') {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const skillsRoot = path.resolve(__dirname, '../skills');
    const target = String(flags.target || 'agents').toLowerCase();
    let destBase;
    if (flags.dir) {
      destBase = path.resolve(String(flags.dir));
    } else if (target === 'gemini') {
      destBase = path.join(os.homedir(), '.gemini', 'skills');
    } else if (target === 'agents') {
      destBase = path.join(os.homedir(), '.agents', 'skills');
    } else {
      console.error(`Error: unknown --target "${target}". Use "agents", "gemini", or --dir <path>.`);
      process.exit(2);
    }

    const toInstall = ['gemini-task-bridge'];
    if (flags['with-orchestrator']) {
      toInstall.push('herdr-orchestrator');
    }

    const installed = [];
    for (const skillName of toInstall) {
      const srcDir = path.join(skillsRoot, skillName);
      const dstDir = path.join(destBase, skillName);
      if (!fs.existsSync(srcDir)) {
        throw new Error(`Bundled skill not found: ${srcDir}`);
      }
      let dstLstat = null;
      try {
        dstLstat = fs.lstatSync(dstDir);
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
      if (dstLstat) {
        if (dstLstat.isSymbolicLink() && !fs.existsSync(dstDir)) {
          // Remove dangling symlink so mkdirSync + cpSync can recreate cleanly
          fs.unlinkSync(dstDir);
        } else if (fs.existsSync(dstDir) && fs.realpathSync(dstDir) === fs.realpathSync(srcDir)) {
          installed.push(dstDir);
          continue;
        }
      }
      fs.mkdirSync(dstDir, { recursive: true });
      fs.cpSync(srcDir, dstDir, { recursive: true, force: true });
      installed.push(dstDir);
    }

    if (asJson) {
      out({ installed }, true);
    } else {
      for (const p of installed) {
        console.log(`Installed skill: ${p}`);
      }
    }
    return;
  }

  if (cmd === 'herdr-prompt') {
    const target = positionals[1];
    const baseText = positionals[2] || flags.prompt || (await readStdinIfPiped()).trim();
    if (!target || !baseText) {
      console.error('Error: gtask herdr-prompt requires <target> and <text>');
      process.exit(2);
    }
    const cliImages = [
      ...(multiFlags.image || []),
      ...(multiFlags.attach || []),
      ...(multiFlags['attach-file'] || []),
    ].map((p) => path.resolve(String(p)));
    const prefix = cliImages.map((p) => `@image ${JSON.stringify(p)}`).join(' ');
    const text = prefix ? `${prefix} ${baseText}` : String(baseText);
    const res = promptHerdrWorker({
      target: String(target),
      text,
      wait: Boolean(flags.wait),
      timeoutSec: Number(flags.timeout || 900),
      readLines: Number(flags.lines || 80),
    });
    if (asJson) {
      out(res, true);
    } else if (!flags.wait) {
      console.log(`Dispatched to ${res.target} (${res.paneId}).`);
    } else {
      console.log(res.resultBlock || res.rawOutput || `Status: ${res.status}`);
    }
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'herdr-agent') {
    const { targetModel, requireModel } = resolveModelOptions(flags);
    await runHerdrAgent({
      workspace: path.resolve(flags.workspace || process.cwd()),
      agentName: flags.name ? String(flags.name) : null,
      mode: String(flags.mode || 'auto'),
      startNew: Boolean(flags.new),
      ensureTaskMode: flags['task-mode'] !== false,
      targetModel,
      requireModel,
      trustFolder: flags['trust-folder'] !== false,
      submit: flags.submit !== false,
      restoreFocus: flags['restore-focus'] !== false,
      direct: Boolean(flags.direct),
      completion: String(flags.completion || 'hybrid'),
      timeoutSec: Number(flags.timeout || 900),
      pollMs: Number(flags['poll-ms'] || 1500),
      mention: typeof flags.mention === 'string' ? flags.mention : '',
    });
    return;
  }

  if (cmd === 'wait') {
    const taskId = positionals[1] || flags.id;
    if (!taskId) {
      console.error('Error: gtask wait requires <task-id>');
      process.exit(2);
    }
    const workspace = path.resolve(flags.workspace || process.cwd());
    const timeoutSec = Number(flags.timeout || 600);
    const res = await waitForReceipt({ workspace, taskId, timeoutSec });
    let herdrNotice = null;
    if (res.found && flags['notify-herdr']) {
      herdrNotice = notifyHerdrAgent({
        agentName: String(flags['notify-herdr']),
        taskId,
        donePath: res.donePath,
        status: res.status,
      });
    }
    if (asJson) {
      out({ ...res, herdrNotice }, true);
    } else if (res.found) {
      console.log(res.content);
    } else {
      console.error(`Timed out after ${timeoutSec}s waiting for ${res.donePath}`);
    }
    process.exit(res.found ? 0 : 124);
  }

  if (cmd === 'dispatch') {
    const workspace = path.resolve(flags.workspace || process.cwd());
    const direct = Boolean(flags.direct);
    const mode = String(flags.mode || 'auto');
    const startNew = Boolean(flags.new);
    const ensureTaskMode = flags['task-mode'] !== false;
    const { targetModel, requireModel } = resolveModelOptions(flags);
    const attachFolder = flags['attach-folder'] !== false;
    const trustFolder = flags['trust-folder'] !== false;
    const submit = flags.submit !== false;
    const restoreFocus = flags['restore-focus'] !== false;
    const dryRun = Boolean(flags['dry-run']);

    let body = '';
    let inlineAttachments = [];
    if (flags.file) {
      body = fs.readFileSync(path.resolve(String(flags.file)), 'utf8');
    } else if (typeof flags.prompt === 'string') {
      const parsed = parseAttachmentDirectives(flags.prompt, workspace);
      body = parsed.promptText;
      inlineAttachments = parsed.attachFiles;
    } else {
      const parsed = parseAttachmentDirectives(await readStdinIfPiped(), workspace);
      body = parsed.promptText;
      inlineAttachments = parsed.attachFiles;
    }

    const cliImages = [
      ...(multiFlags.image || []),
      ...(multiFlags.attach || []),
      ...(multiFlags['attach-file'] || []),
    ].map((p) => path.resolve(workspace, String(p)));
    const frontmatterImages = flags.file ? parseFrontmatterAttachments(body, workspace) : [];
    const attachFiles = [...new Set([...cliImages, ...inlineAttachments, ...frontmatterImages])];

    for (const filePath of attachFiles) {
      if (!fs.existsSync(filePath)) {
        console.error(`Error: attachment file not found: ${filePath}`);
        process.exit(2);
      }
    }

    if (!body.trim() && attachFiles.length === 0) {
      console.error('Error: provide --file <path>, --prompt <text>, or pipe text via stdin.');
      process.exit(2);
    }

    let brief = null;
    let triggerPrompt = body.trim();

    if (!direct) {
      const slug = flags.title || (flags.file ? path.basename(String(flags.file), path.extname(String(flags.file))) : 'task');
      const taskId = String(flags.id || generateTaskId(slug));
      if (dryRun) {
        const inboxRel = `.gtask/inbox/${taskId}.md`;
        const inboxAbs = path.join(workspace, '.gtask', 'inbox', `${taskId}.md`);
        const doneRel = `.gtask/done/${taskId}.md`;
        brief = { taskId, workspace, inboxRel, inboxAbs, doneRel, dryRun: true };
      } else {
        brief = writeTaskBrief({
          workspace,
          taskId,
          title: flags.title ? String(flags.title) : taskId,
          body,
        });
      }
      triggerPrompt = buildDispatchPrompt({
        workspace,
        inboxRel: brief.inboxRel,
        inboxAbs: brief.inboxAbs,
        doneRel: brief.doneRel,
        mentionPrefix: typeof flags.mention === 'string' ? flags.mention : '',
      });
    }

    // Read-only context check against current Gemini window
    let contextWarning = null;
    let detectedModel = null;
    try {
      const ui = inspectGemini();
      detectedModel = ui.selectedModel || null;
      const wsName = path.basename(workspace);
      if (ui.running && ui.attachedContext && ui.attachedContext !== wsName && (dryRun || mode === 'clipboard' || !attachFolder)) {
        contextWarning = `Gemini currently has folder "${ui.attachedContext}" attached, while --workspace is "${wsName}".`;
      }
      if (ui.running && requireModel && detectedModel && detectedModel.toLowerCase() !== requireModel.trim().toLowerCase()) {
        const modelWarn = `Gemini current model is "${detectedModel}", expected "${requireModel}".`;
        contextWarning = contextWarning ? `${contextWarning} ${modelWarn}` : modelWarn;
      }
    } catch (_) {}

    if (dryRun) {
      const preview = {
        dryRun: true,
        mode,
        startNew,
        submit,
        restoreFocus,
        detectedModel,
        targetModel,
        requireModel,
        attachFiles,
        brief,
        triggerPrompt,
        contextWarning,
      };
      if (asJson) {
        out(preview, true);
      } else {
        console.log('=== DRY RUN (no changes to Gemini.app) ===');
        if (brief) console.log(`Task ID     : ${brief.taskId}\nInbox file  : ${brief.inboxAbs}\nReceipt file: ${brief.doneRel}`);
        console.log(`Delivery    : mode=${mode}, new=${startNew}, submit=${submit}, restoreFocus=${restoreFocus}`);
        const modelPlan = targetModel
          ? detectedModel && detectedModel.toLowerCase() !== targetModel.toLowerCase()
            ? `target=${targetModel}, will auto-switch`
            : `target=${targetModel}`
          : requireModel
            ? `required=${requireModel}`
            : 'auto-check disabled';
        console.log(`Model       : ${detectedModel || '(unknown)'} (${modelPlan})`);
        if (attachFiles.length) console.log(`Attachments : ${attachFiles.join(', ')}`);
        if (contextWarning) console.log(`Warning     : ${contextWarning}`);
        console.log('\n--- Trigger Prompt ---\n' + triggerPrompt);
      }
      return;
    }

    const delivery = sendToGemini({
      prompt: triggerPrompt,
      mode,
      startNew,
      ensureTaskMode,
      targetModel,
      requireModel,
      workspace: attachFolder ? workspace : null,
      trustFolder,
      attachFiles,
      submit,
      restoreFocus,
    });

    let waitResult = null;
    let herdrNotice = null;
    if (flags.wait && brief) {
      const timeoutSec = Number(flags.timeout || 600);
      waitResult = await waitForReceipt({ workspace, taskId: brief.taskId, timeoutSec });
      if (waitResult.found && flags['notify-herdr']) {
        herdrNotice = notifyHerdrAgent({
          agentName: String(flags['notify-herdr']),
          taskId: brief.taskId,
          donePath: waitResult.donePath,
          status: waitResult.status,
        });
      }
    }

    const summary = {
      brief: brief ? { taskId: brief.taskId, inboxAbs: brief.inboxAbs, doneAbs: brief.doneAbs } : null,
      triggerPrompt,
      contextWarning,
      delivery,
      waitResult,
      herdrNotice,
    };

    if (asJson) {
      out(summary, true);
    } else {
      if (brief) {
        console.log(`Dispatched task: ${brief.taskId}`);
        console.log(`  inbox  : ${brief.inboxAbs}`);
        console.log(`  receipt: ${brief.doneAbs}`);
      } else {
        console.log('Dispatched direct prompt to Gemini.');
      }
      console.log(
        `  mode   : ${delivery.mode} (taskMode=${delivery.taskModeEnsured ?? 'n/a'}, model=${delivery.selectedModel || 'n/a'} [${delivery.modelAction || 'n/a'}], conversation=${delivery.conversationId || 'n/a'}, folder=${delivery.attachedFolder || 'n/a'} [${delivery.folderAction || 'n/a'}], attachments=${(delivery.attachedFiles || []).join(',') || 'none'}, submitted=${delivery.submitted}, pastedLength=${delivery.pastedLength ?? 'n/a'})`
      );
      if (contextWarning) console.log(`  warn   : ${contextWarning}`);
      if (waitResult) {
        console.log(`  wait   : status=${waitResult.status} (${Math.round(waitResult.elapsedMs / 1000)}s)`);
        if (waitResult.found) {
          console.log('\n--- Receipt ---\n' + waitResult.content);
        }
      }
    }

    if (waitResult && !waitResult.found) {
      process.exit(124);
    }
    return;
  }

  console.error(`Unknown command: ${cmd}\nRun "gtask help" for usage.`);
  process.exit(2);
}

main().catch((err) => {
  console.error(`gtask error: ${err.message}`);
  process.exit(1);
});
