import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_UI_LOCK_PATH, cleanupStaleLock } from './lock.mjs';

export const PROTOCOL_DIR = '.gtask';

export function getProtocolPaths(workspace) {
  const root = path.resolve(workspace);
  const base = path.join(root, PROTOCOL_DIR);
  return {
    workspace: root,
    base,
    inbox: path.join(base, 'inbox'),
    done: path.join(base, 'done'),
    logs: path.join(base, 'logs'),
    readme: path.join(base, 'README.md'),
  };
}

export function initProtocolDir(workspace) {
  const paths = getProtocolPaths(workspace);
  fs.mkdirSync(paths.inbox, { recursive: true });
  fs.mkdirSync(paths.done, { recursive: true });
  fs.mkdirSync(paths.logs, { recursive: true });

  if (!fs.existsSync(paths.readme)) {
    fs.writeFileSync(
      paths.readme,
      [
        '# .gtask Protocol Directory',
        '',
        'This folder bridges Antigravity CLI (`agy`) / `herdr` with Gemini Mac App Task Mode:',
        '',
        '- `inbox/<task-id>.md`: Task briefs dispatched from CLI.',
        '- `done/<task-id>.md`: Completion receipts written by Gemini Mac App.',
        '- `logs/`: Optional dispatch logs.',
        '',
        'Add the parent workspace folder to Gemini Mac App **Connected Folders** once so Task Mode can read `inbox/` and write `done/`.',
        '',
      ].join('\n'),
      'utf8'
    );
  }

  return paths;
}

/**
 * Writes a task brief into .gtask/inbox/<taskId>.md with a standardized
 * receipt footer so Gemini Task Mode knows where and how to report completion.
 */
export function writeTaskBrief({ workspace, taskId, title, body, skipReceiptFooter = false }) {
  const paths = initProtocolDir(workspace);
  const inboxRel = path.posix.join(PROTOCOL_DIR, 'inbox', `${taskId}.md`);
  const doneRel = path.posix.join(PROTOCOL_DIR, 'done', `${taskId}.md`);
  const inboxAbs = path.join(paths.inbox, `${taskId}.md`);
  const doneAbs = path.join(paths.done, `${taskId}.md`);

  const header = [
    '---',
    `task_id: ${taskId}`,
    `title: ${title || taskId}`,
    `created_at: ${new Date().toISOString()}`,
    `workspace: ${paths.workspace}`,
    `receipt_file: ${doneRel}`,
    '---',
    '',
  ].join('\n');

  const receiptFooter = skipReceiptFooter
    ? ''
    : [
        '',
        '---',
        '',
        '## 完成回执要求（必须执行）',
        '',
        `任务全部完成后，请务必在工作区中创建文件 \`${doneRel}\`（绝对路径：\`${doneAbs}\`），按以下格式写入结果摘要：`,
        '',
        '```markdown',
        '---',
        `task_id: ${taskId}`,
        'status: completed # 或 blocked / failed',
        '---',
        '',
        '## 执行摘要',
        '- 简述完成了什么',
        '',
        '## 变更文件',
        '- 列出新增/修改的文件路径',
        '',
        '## 验证结果',
        '- 列出运行过的检查/测试结果，或未验证项与阻塞原因',
        '```',
        '',
      ].join('\n');

  const fullContent = `${header}${body.trim()}\n${receiptFooter}`;
  fs.writeFileSync(inboxAbs, fullContent, 'utf8');

  return {
    taskId,
    workspace: paths.workspace,
    inboxRel,
    inboxAbs,
    doneRel,
    doneAbs,
    content: fullContent,
  };
}

/**
 * Generates the compact trigger prompt sent to Gemini Mac App's input field.
 * Keeping the UI prompt short avoids clipboard/formatting glitches and lets
 * Gemini Task Mode read the full spec directly from the local workspace.
 */
export function buildDispatchPrompt({ workspace, inboxRel, inboxAbs, doneRel, mentionPrefix = '' }) {
  const prefix = mentionPrefix ? `${mentionPrefix.trim()} ` : '';
  return [
    `${prefix}请阅读任务文件 \`${inboxRel}\`（工作区：\`${workspace}\`，完整路径：\`${inboxAbs}\`），严格按其中步骤执行。`,
    `执行完成后，务必将结果回执写入 \`${doneRel}\`。`,
  ].join('\n');
}

export function listTasks(workspace) {
  const paths = getProtocolPaths(workspace);
  if (!fs.existsSync(paths.inbox)) return [];

  const inboxFiles = fs
    .readdirSync(paths.inbox)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .reverse();

  return inboxFiles.map((file) => {
    const taskId = file.replace(/\.md$/, '');
    const inboxPath = path.join(paths.inbox, file);
    const donePath = path.join(paths.done, file);
    const inboxStat = fs.statSync(inboxPath);
    const isDone = fs.existsSync(donePath);
    const doneStat = isDone ? fs.statSync(donePath) : null;
    let receiptStatus = isDone ? 'done' : 'pending';

    if (isDone) {
      const text = fs.readFileSync(donePath, 'utf8');
      const match = text.match(/^status:\s*([a-zA-Z0-9_-]+)/m);
      if (match) receiptStatus = match[1];
    }

    return {
      taskId,
      status: receiptStatus,
      isDone,
      inboxPath,
      donePath: isDone ? donePath : null,
      createdAt: inboxStat.mtime.toISOString(),
      completedAt: doneStat ? doneStat.mtime.toISOString() : null,
    };
  });
}

const DURATION_UNITS_MS = {
  ms: 1,
  s: 1000,
  sec: 1000,
  secs: 1000,
  m: 60 * 1000,
  min: 60 * 1000,
  mins: 60 * 1000,
  h: 60 * 60 * 1000,
  hr: 60 * 60 * 1000,
  hrs: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  days: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  wk: 7 * 24 * 60 * 60 * 1000,
  wks: 7 * 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  weeks: 7 * 24 * 60 * 60 * 1000,
};

/**
 * Parses a human duration string into milliseconds.
 * Bare numbers default to days (e.g. "7" -> 7d). Supports ms/s/m/h/d/w units.
 */
export function parseDurationMs(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Invalid duration "${value}". Expected a non-negative number or duration (e.g. 7d, 24h, 30m).`);
    }
    return Math.round(value * DURATION_UNITS_MS.d);
  }

  const raw = String(value ?? '').trim();
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]*)$/);
  if (!match) {
    throw new Error(`Invalid duration "${raw}". Examples: 7d, 24h, 30m, 2w, or 7 (days).`);
  }

  const num = Number(match[1]);
  const unitKey = (match[2] || 'd').toLowerCase();
  const mult = DURATION_UNITS_MS[unitKey];
  if (!Number.isFinite(num) || num < 0 || !mult) {
    throw new Error(`Invalid duration "${raw}". Supported units: ms, s, m, h, d, w.`);
  }
  return Math.round(num * mult);
}

export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function isInsideDir(baseDir, targetPath) {
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function lstatSafe(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

function isProtocolTaskFilename(name) {
  return !name.startsWith('.') && name.toLowerCase().endsWith('.md');
}

function measureEntry(entryPath) {
  const st = fs.lstatSync(entryPath);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    return { size: st.size, files: 1, isDirectory: false, mtimeMs: st.mtimeMs };
  }
  let size = 0;
  let files = 0;
  let latestMtimeMs = st.mtimeMs;
  for (const name of fs.readdirSync(entryPath)) {
    const child = measureEntry(path.join(entryPath, name));
    size += child.size;
    files += child.files;
    if (child.mtimeMs > latestMtimeMs) latestMtimeMs = child.mtimeMs;
  }
  return { size, files, isDirectory: true, mtimeMs: latestMtimeMs };
}

function listDirEntriesSafe(dirPath) {
  const st = lstatSafe(dirPath);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return [];
  return fs.readdirSync(dirPath).sort();
}

function toRelPosix(workspaceRoot, absPath) {
  return path.relative(workspaceRoot, absPath).split(path.sep).join('/');
}

/**
 * Cleans cached protocol files under `.gtask/` safely with layered defaults:
 * - Default: removes completed tasks (`done/*` + matching `inbox/*`) and `.gtask/logs/*`,
 *   while preserving pending tasks, root `plan-*.md`, `README.md`, and custom files/dirs.
 * - Optional scopes: `--keep <n>`, `--older-than <dur>`, `--include-pending`, `--plans`,
 *   `--no-logs`, `--all`, `--purge` (guarded by `--force` if pending tasks exist).
 */
export function cleanProtocolCache(workspace, options = {}) {
  const paths = getProtocolPaths(workspace);
  const dryRun = Boolean(options.dryRun);
  const purge = Boolean(options.purge);
  const force = Boolean(options.force);
  const all = Boolean(options.all);
  const includePending = all || Boolean(options.includePending);
  const includePlans = all || Boolean(options.includePlans);
  const includeLogs = options.includeLogs !== false;
  const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
  const cleanLock = options.cleanStaleLock !== false;
  const lockPath = options.lockPath || DEFAULT_UI_LOCK_PATH;

  let keep = 0;
  const hasKeepOption = options.keep !== undefined && options.keep !== null && options.keep !== false;
  if (hasKeepOption) {
    if (options.keep === true || String(options.keep).trim() === '') {
      throw new Error('Invalid --keep value. Expected a non-negative integer (e.g. --keep 5).');
    }
    const parsedKeep = Number(options.keep);
    if (!Number.isInteger(parsedKeep) || parsedKeep < 0) {
      throw new Error(`Invalid --keep value "${options.keep}". Expected a non-negative integer.`);
    }
    keep = parsedKeep;
  }

  let olderThanMs = null;
  if (options.olderThanMs !== undefined && options.olderThanMs !== null) {
    if (!Number.isFinite(options.olderThanMs) || options.olderThanMs < 0) {
      throw new Error(`Invalid olderThanMs value "${options.olderThanMs}".`);
    }
    olderThanMs = options.olderThanMs;
  } else if (options.olderThan !== undefined && options.olderThan !== null && options.olderThan !== false) {
    if (options.olderThan === true) {
      throw new Error('Invalid --older-than value. Examples: 7d, 24h, 30m, 2w, or 7 (days).');
    }
    olderThanMs = parseDurationMs(options.olderThan);
  }

  if (purge) {
    const conflicts = [];
    if (hasKeepOption) conflicts.push('--keep');
    if (olderThanMs !== null) conflicts.push('--older-than');
    if (options.includeLogs === false) conflicts.push('--no-logs');
    if (options.includePending) conflicts.push('--include-pending');
    if (options.includePlans) conflicts.push('--plans');
    if (all) conflicts.push('--all');
    if (conflicts.length > 0) {
      throw new Error(
        `Cannot combine --purge with selective cleanup flag(s): ${conflicts.join(', ')}. ` +
          'Run --purge [--dry-run] [--force] alone, or omit --purge.'
      );
    }
  }

  const staleLock = cleanLock
    ? cleanupStaleLock({ lockPath, dryRun })
    : { lockPath, exists: false, stale: false, cleaned: false, wouldClean: false, pid: null };

  const mode = purge
    ? 'purge'
    : all
      ? 'all'
      : includePending || includePlans || !includeLogs || keep > 0 || olderThanMs !== null
        ? 'custom'
        : 'default';

  const baseStat = lstatSafe(paths.base);
  const baseResult = {
    workspace: paths.workspace,
    baseDir: paths.base,
    exists: Boolean(baseStat),
    dryRun,
    mode,
    options: {
      keep,
      olderThanMs,
      includePending,
      includeLogs,
      includePlans,
      all,
      purge,
      force,
    },
    deleted: [],
    skipped: {
      pending: [],
      kept: [],
      recent: [],
      logs: [],
      plans: [],
      custom: [],
    },
    counts: {
      deletedFiles: 0,
      deletedEntries: 0,
      completedTasksDeleted: 0,
      pendingTasksDeleted: 0,
      pendingSkipped: 0,
      keptTasks: 0,
      plansSkipped: 0,
      customSkipped: 0,
    },
    freedBytes: 0,
    staleLock,
  };

  if (!baseStat) {
    return baseResult;
  }

  if (baseStat.isSymbolicLink()) {
    if (!purge) {
      throw new Error(
        `Refusing to traverse symlinked protocol directory: ${paths.base}. ` +
          'Use --purge to remove the symlink itself without touching its target.'
      );
    }
    baseResult.deleted.push({
      path: paths.base,
      relPath: toRelPosix(paths.workspace, paths.base),
      category: 'purge-symlink',
      size: baseStat.size,
      files: 1,
      isDirectory: false,
    });
    baseResult.freedBytes = baseStat.size;
    baseResult.counts.deletedFiles = 1;
    baseResult.counts.deletedEntries = 1;
    if (!dryRun) {
      fs.unlinkSync(paths.base);
    }
    return baseResult;
  }

  if (!baseStat.isDirectory()) {
    if (!purge) {
      throw new Error(`Protocol path is not a directory: ${paths.base}`);
    }
    baseResult.deleted.push({
      path: paths.base,
      relPath: toRelPosix(paths.workspace, paths.base),
      category: 'purge',
      size: baseStat.size,
      files: 1,
      isDirectory: false,
    });
    baseResult.freedBytes = baseStat.size;
    baseResult.counts.deletedFiles = 1;
    baseResult.counts.deletedEntries = 1;
    if (!dryRun) {
      fs.rmSync(paths.base, { force: true });
    }
    return baseResult;
  }

  // Classify inbox/ and done/ entries: only regular `.md` files (non-dotfile, non-directory)
  // are treated as protocol task units (matching listTasks()). Dotfiles like `.DS_Store` are
  // ignored so they never count as pending tasks or consume `--keep` slots; non-task custom items
  // inside inbox/ or done/ are preserved under `skipped.custom`.
  const doneTaskNames = [];
  const inboxTaskNames = [];

  for (const name of listDirEntriesSafe(paths.done)) {
    if (name.startsWith('.')) continue;
    const abs = path.join(paths.done, name);
    const st = lstatSafe(abs);
    if (!st) continue;
    if (isProtocolTaskFilename(name) && !st.isDirectory()) {
      doneTaskNames.push(name);
    } else {
      baseResult.counts.customSkipped += 1;
      baseResult.skipped.custom.push({
        path: abs,
        relPath: toRelPosix(paths.workspace, abs),
        isDirectory: st.isDirectory(),
      });
    }
  }

  for (const name of listDirEntriesSafe(paths.inbox)) {
    if (name.startsWith('.')) continue;
    const abs = path.join(paths.inbox, name);
    const st = lstatSafe(abs);
    if (!st) continue;
    if (isProtocolTaskFilename(name) && !st.isDirectory()) {
      inboxTaskNames.push(name);
    } else {
      baseResult.counts.customSkipped += 1;
      baseResult.skipped.custom.push({
        path: abs,
        relPath: toRelPosix(paths.workspace, abs),
        isDirectory: st.isDirectory(),
      });
    }
  }

  const doneSet = new Set(doneTaskNames);
  const inboxSet = new Set(inboxTaskNames);

  // Detect pending tasks (present in inbox/ without matching done/)
  const pendingEntries = [];
  for (const name of inboxTaskNames) {
    if (doneSet.has(name)) continue;
    const abs = path.join(paths.inbox, name);
    const meta = measureEntry(abs);
    pendingEntries.push({
      name,
      taskId: name.replace(/\.md$/i, ''),
      path: abs,
      relPath: toRelPosix(paths.workspace, abs),
      category: 'pending-inbox',
      size: meta.size,
      files: meta.files,
      isDirectory: meta.isDirectory,
      mtimeMs: meta.mtimeMs,
    });
  }

  if (purge) {
    if (!dryRun && !force && pendingEntries.length > 0) {
      throw new Error(
        `Refusing to --purge ${paths.base} while ${pendingEntries.length} pending task(s) exist. ` +
          'Run with --dry-run to preview, or pass --purge --force to override.'
      );
    }

    const totalMeta = measureEntry(paths.base);
    baseResult.deleted.push({
      path: paths.base,
      relPath: toRelPosix(paths.workspace, paths.base),
      category: 'purge',
      size: totalMeta.size,
      files: totalMeta.files,
      isDirectory: true,
    });
    baseResult.freedBytes = totalMeta.size;
    baseResult.counts.deletedFiles = totalMeta.files;
    baseResult.counts.deletedEntries = 1;
    baseResult.counts.completedTasksDeleted = doneTaskNames.length;
    baseResult.counts.pendingTasksDeleted = pendingEntries.length;

    if (!dryRun) {
      fs.rmSync(paths.base, { recursive: true, force: true });
    }
    return baseResult;
  }

  const isOldEnough = (mtimeMs) => olderThanMs === null || nowMs - mtimeMs >= olderThanMs;

  // 1. Completed task groups (done/<name> + optional paired inbox/<name>)
  const completedGroups = [];
  for (const name of doneTaskNames) {
    const doneAbs = path.join(paths.done, name);
    const doneMeta = measureEntry(doneAbs);
    const items = [
      {
        path: doneAbs,
        relPath: toRelPosix(paths.workspace, doneAbs),
        category: 'completed-done',
        size: doneMeta.size,
        files: doneMeta.files,
        isDirectory: doneMeta.isDirectory,
        mtimeMs: doneMeta.mtimeMs,
      },
    ];
    let groupMtimeMs = doneMeta.mtimeMs;
    if (inboxSet.has(name)) {
      const inboxAbs = path.join(paths.inbox, name);
      const inboxMeta = measureEntry(inboxAbs);
      items.push({
        path: inboxAbs,
        relPath: toRelPosix(paths.workspace, inboxAbs),
        category: 'completed-inbox',
        size: inboxMeta.size,
        files: inboxMeta.files,
        isDirectory: inboxMeta.isDirectory,
        mtimeMs: inboxMeta.mtimeMs,
      });
      if (inboxMeta.mtimeMs > groupMtimeMs) groupMtimeMs = inboxMeta.mtimeMs;
    }
    completedGroups.push({
      name,
      taskId: name.replace(/\.md$/i, ''),
      mtimeMs: groupMtimeMs,
      items,
    });
  }

  // Sort newest first so `--keep <n>` retains the N most recently completed tasks
  completedGroups.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  const toDelete = [];

  for (let idx = 0; idx < completedGroups.length; idx++) {
    const group = completedGroups[idx];
    if (idx < keep) {
      baseResult.counts.keptTasks += 1;
      for (const item of group.items) {
        baseResult.skipped.kept.push({ path: item.path, relPath: item.relPath, category: item.category });
      }
      continue;
    }
    if (!isOldEnough(group.mtimeMs)) {
      for (const item of group.items) {
        baseResult.skipped.recent.push({ path: item.path, relPath: item.relPath, category: item.category });
      }
      continue;
    }
    baseResult.counts.completedTasksDeleted += 1;
    toDelete.push(...group.items);
  }

  // 2. Pending tasks (inbox/ entries without a matching done/ receipt)
  for (const entry of pendingEntries) {
    if (!includePending) {
      baseResult.counts.pendingSkipped += 1;
      baseResult.skipped.pending.push({ path: entry.path, relPath: entry.relPath, taskId: entry.taskId });
      continue;
    }
    if (!isOldEnough(entry.mtimeMs)) {
      baseResult.skipped.recent.push({ path: entry.path, relPath: entry.relPath, category: entry.category });
      continue;
    }
    baseResult.counts.pendingTasksDeleted += 1;
    toDelete.push(entry);
  }

  // 3. Logs under .gtask/logs/
  for (const name of listDirEntriesSafe(paths.logs)) {
    const abs = path.join(paths.logs, name);
    const meta = measureEntry(abs);
    const item = {
      path: abs,
      relPath: toRelPosix(paths.workspace, abs),
      category: 'logs',
      size: meta.size,
      files: meta.files,
      isDirectory: meta.isDirectory,
      mtimeMs: meta.mtimeMs,
    };
    if (!includeLogs) {
      baseResult.skipped.logs.push({ path: item.path, relPath: item.relPath });
      continue;
    }
    if (!isOldEnough(item.mtimeMs)) {
      baseResult.skipped.recent.push({ path: item.path, relPath: item.relPath, category: item.category });
      continue;
    }
    toDelete.push(item);
  }

  // 4. Root entries inside .gtask/ (plan-*.md vs README.md vs custom user artifacts)
  const reservedRootNames = new Set(['inbox', 'done', 'logs', 'README.md']);
  for (const name of listDirEntriesSafe(paths.base)) {
    if (reservedRootNames.has(name)) continue;
    const abs = path.join(paths.base, name);
    const meta = measureEntry(abs);
    const isPlanFile = !meta.isDirectory && /^plan-.*\.md$/i.test(name);
    if (isPlanFile) {
      const item = {
        path: abs,
        relPath: toRelPosix(paths.workspace, abs),
        category: 'plan',
        size: meta.size,
        files: meta.files,
        isDirectory: false,
        mtimeMs: meta.mtimeMs,
      };
      if (!includePlans) {
        baseResult.counts.plansSkipped += 1;
        baseResult.skipped.plans.push({ path: item.path, relPath: item.relPath });
        continue;
      }
      if (!isOldEnough(item.mtimeMs)) {
        baseResult.skipped.recent.push({ path: item.path, relPath: item.relPath, category: item.category });
        continue;
      }
      toDelete.push(item);
    } else {
      baseResult.counts.customSkipped += 1;
      baseResult.skipped.custom.push({
        path: abs,
        relPath: toRelPosix(paths.workspace, abs),
        isDirectory: meta.isDirectory,
      });
    }
  }

  // Execute deletions (guarded strictly inside paths.base)
  for (const item of toDelete) {
    if (!isInsideDir(paths.base, item.path)) {
      throw new Error(`Refusing to delete path outside ${paths.base}: ${item.path}`);
    }
    if (!dryRun) {
      fs.rmSync(item.path, { recursive: item.isDirectory, force: true });
    }
    baseResult.deleted.push({
      path: item.path,
      relPath: item.relPath,
      category: item.category,
      size: item.size,
      files: item.files,
      isDirectory: item.isDirectory,
    });
    baseResult.freedBytes += item.size;
    baseResult.counts.deletedFiles += item.files;
    baseResult.counts.deletedEntries += 1;
  }

  return baseResult;
}
