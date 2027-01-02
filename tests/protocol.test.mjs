import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseArgs,
  generateTaskId,
  parseAttachmentDirectives,
  parseFrontmatterAttachments,
  getDefaultGeminiModel,
  resolveModelOptions,
} from '../src/cli-utils.mjs';
import {
  initProtocolDir,
  writeTaskBrief,
  buildDispatchPrompt,
  listTasks,
  parseDurationMs,
  formatBytes,
  cleanProtocolCache,
} from '../src/protocol.mjs';
import { cleanupStaleLock } from '../src/lock.mjs';
import { waitForReceipt } from '../src/watcher.mjs';
import { parseModelSelectorDescription } from '../src/ax.mjs';

test('parseArgs handles flags, booleans, values, and positionals', () => {
  const res = parseArgs([
    'dispatch',
    '--file',
    'plan.md',
    '--mode=clipboard',
    '--new',
    '--no-submit',
    '--wait',
  ]);
  assert.deepEqual(res.positionals, ['dispatch']);
  assert.equal(res.flags.file, 'plan.md');
  assert.equal(res.flags.mode, 'clipboard');
  assert.equal(res.flags.new, true);
  assert.equal(res.flags.submit, false);
  assert.equal(res.flags.wait, true);

  const multi = parseArgs(['dispatch', '--image', 'a.png', '--image=b.jpg', '--attach', 'c.webp']);
  assert.deepEqual(multi.multiFlags.image, ['a.png', 'b.jpg']);
  assert.deepEqual(multi.multiFlags.attach, ['c.webp']);
});

test('parseAttachmentDirectives and parseFrontmatterAttachments extract and resolve paths', () => {
  const ws = '/tmp/demo-ws';
  const parsed = parseAttachmentDirectives(
    '@image refs/a.png @attach "refs/my image.jpg" @file docs/plan.md',
    ws
  );
  assert.equal(parsed.promptText, '@file docs/plan.md');
  assert.deepEqual(parsed.attachFiles, [
    path.resolve(ws, 'refs/a.png'),
    path.resolve(ws, 'refs/my image.jpg'),
  ]);

  const md = [
    '---',
    'title: Image Gen',
    'images:',
    '  - docs/ref1.jpg',
    '  - "docs/ref 2.png"',
    '---',
    '',
    'Generate hero image.',
  ].join('\n');
  assert.deepEqual(parseFrontmatterAttachments(md, ws), [
    path.resolve(ws, 'docs/ref1.jpg'),
    path.resolve(ws, 'docs/ref 2.png'),
  ]);
});

test('generateTaskId sanitizes slug and avoids same-second collisions', () => {
  const id = generateTaskId('Hello World / Feature #1');
  assert.match(id, /^\d{8}-\d{6}-[0-9a-f]{4}-hello-world-feature-1$/);
  const id2 = generateTaskId('Hello World / Feature #1');
  assert.notEqual(id, id2);
});

test('protocol creates inbox brief and lists pending -> done lifecycle', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-test-'));
  try {
    initProtocolDir(tmp);
    const brief = writeTaskBrief({
      workspace: tmp,
      taskId: 'demo-001',
      title: 'Smoke Test',
      body: '## 目标\n创建一个 hello.txt 文件。',
    });

    assert.equal(fs.existsSync(brief.inboxAbs), true);
    assert.match(brief.content, /receipt_file: \.gtask\/done\/demo-001\.md/);
    assert.match(brief.content, /完成回执要求/);

    const prompt = buildDispatchPrompt(brief);
    assert.match(prompt, /\.gtask\/inbox\/demo-001\.md/);
    assert.match(prompt, /\.gtask\/done\/demo-001\.md/);

    let tasks = listTasks(tmp);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].status, 'pending');

    // Simulate Gemini Task Mode writing receipt asynchronously
    setTimeout(() => {
      fs.writeFileSync(
        brief.doneAbs,
        '---\ntask_id: demo-001\nstatus: completed\n---\n\n## 执行摘要\n- Created hello.txt\n',
        'utf8'
      );
    }, 120);

    const receipt = await waitForReceipt({
      workspace: tmp,
      taskId: 'demo-001',
      timeoutSec: 5,
      pollMs: 80,
    });
    assert.equal(receipt.found, true);
    assert.equal(receipt.status, 'completed');
    assert.match(receipt.content, /Created hello\.txt/);

    tasks = listTasks(tmp);
    assert.equal(tasks[0].isDone, true);
    assert.equal(tasks[0].status, 'completed');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseModelSelectorDescription extracts model name from localized AX descriptions', () => {
  assert.equal(parseModelSelectorDescription('Pro，选择模型'), 'Pro');
  assert.equal(parseModelSelectorDescription('Thinking, select model'), 'Thinking');
  assert.equal(parseModelSelectorDescription('Pro, Choose model'), 'Pro');
  assert.equal(parseModelSelectorDescription('Flash'), 'Flash');
  assert.equal(parseModelSelectorDescription(''), null);
});

test('resolveModelOptions defaults to keeping active model and honors env/flag overrides', () => {
  assert.equal(getDefaultGeminiModel({}), null);
  assert.equal(getDefaultGeminiModel({ GTASK_DEFAULT_MODEL: 'Pro' }), 'Pro');
  assert.equal(getDefaultGeminiModel({ GTASK_DEFAULT_MODEL: 'none' }), null);

  assert.deepEqual(resolveModelOptions({}, null), { targetModel: null, requireModel: null });
  assert.deepEqual(resolveModelOptions({}, 'Pro'), { targetModel: 'Pro', requireModel: null });
  assert.deepEqual(resolveModelOptions({ model: 'Thinking' }, null), { targetModel: 'Thinking', requireModel: null });
  assert.deepEqual(resolveModelOptions({ model: false }, 'Pro'), { targetModel: null, requireModel: null });
  assert.deepEqual(resolveModelOptions({ model: 'none' }, 'Pro'), { targetModel: null, requireModel: null });
  assert.deepEqual(resolveModelOptions({ 'require-model': 'Pro' }, 'Thinking'), { targetModel: null, requireModel: 'Pro' });
});

test('parseDurationMs and formatBytes handle common units and reject invalid inputs', () => {
  assert.equal(parseDurationMs('7'), 7 * 86400 * 1000);
  assert.equal(parseDurationMs('7d'), 7 * 86400 * 1000);
  assert.equal(parseDurationMs('12h'), 12 * 3600 * 1000);
  assert.equal(parseDurationMs('30m'), 30 * 60 * 1000);
  assert.equal(parseDurationMs('15s'), 15 * 1000);
  assert.equal(parseDurationMs('2w'), 14 * 86400 * 1000);
  assert.equal(parseDurationMs('0.5d'), 12 * 3600 * 1000);
  assert.throws(() => parseDurationMs('-1d'), /Invalid duration/);
  assert.throws(() => parseDurationMs('abc'), /Invalid duration/);
  assert.throws(() => parseDurationMs('7x'), /Invalid duration/);

  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');
});

function setMtime(filePath, ms) {
  const dt = new Date(ms);
  fs.utimesSync(filePath, dt, dt);
}

test('cleanProtocolCache defaults safely: cleans completed tasks & logs while keeping pending, plans, and custom files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-clean-'));
  const lockPath = path.join(tmp, 'test-ui.lock');
  try {
    const paths = initProtocolDir(tmp);
    const now = 1_750_000_000_000;
    const day = 86400 * 1000;

    // 2 completed tasks (old & recent) + 1 pending task
    const oldBrief = writeTaskBrief({ workspace: tmp, taskId: 't-old', body: 'old task' });
    fs.writeFileSync(oldBrief.doneAbs, '---\nstatus: completed\n---\nold done', 'utf8');
    setMtime(oldBrief.inboxAbs, now - 10 * day);
    setMtime(oldBrief.doneAbs, now - 10 * day);

    const newBrief = writeTaskBrief({ workspace: tmp, taskId: 't-new', body: 'new task' });
    fs.writeFileSync(newBrief.doneAbs, '---\nstatus: completed\n---\nnew done', 'utf8');
    setMtime(newBrief.inboxAbs, now - 1 * day);
    setMtime(newBrief.doneAbs, now - 1 * day);

    const pendingBrief = writeTaskBrief({ workspace: tmp, taskId: 't-pending', body: 'running task' });
    setMtime(pendingBrief.inboxAbs, now - 1 * day);

    // Log file, root plan-*.md, and custom user artifact
    const logFile = path.join(paths.logs, 'worker.log');
    fs.writeFileSync(logFile, 'some logs\n', 'utf8');
    setMtime(logFile, now - 10 * day);

    const planFile = path.join(paths.base, 'plan-demo.md');
    fs.writeFileSync(planFile, '# demo plan\n', 'utf8');
    setMtime(planFile, now - 10 * day);

    const customArtifact = path.join(paths.base, 'marketing-output.md');
    fs.writeFileSync(customArtifact, '# keep me\n', 'utf8');

    // Dry run should delete nothing
    const dry = cleanProtocolCache(tmp, { dryRun: true, nowMs: now, lockPath });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.counts.completedTasksDeleted, 2);
    assert.equal(dry.counts.pendingSkipped, 1);
    assert.equal(dry.counts.plansSkipped, 1);
    assert.equal(dry.counts.customSkipped, 1);
    assert.equal(fs.existsSync(oldBrief.doneAbs), true);

    // --keep 1 + --older-than 5d keeps newest completed task and cleans only older completed + older log
    const filtered = cleanProtocolCache(tmp, {
      keep: 1,
      olderThan: '5d',
      nowMs: now,
      lockPath,
    });
    assert.equal(filtered.counts.keptTasks, 1);
    assert.equal(filtered.counts.completedTasksDeleted, 1);
    assert.equal(fs.existsSync(oldBrief.inboxAbs), false);
    assert.equal(fs.existsSync(oldBrief.doneAbs), false);
    assert.equal(fs.existsSync(logFile), false);
    // Protected / kept items still exist
    assert.equal(fs.existsSync(newBrief.inboxAbs), true);
    assert.equal(fs.existsSync(newBrief.doneAbs), true);
    assert.equal(fs.existsSync(pendingBrief.inboxAbs), true);
    assert.equal(fs.existsSync(planFile), true);
    assert.equal(fs.existsSync(customArtifact), true);
    assert.equal(fs.existsSync(paths.readme), true);

    // --all removes remaining completed, pending, and plan-*.md, while still keeping README & custom output
    const allRes = cleanProtocolCache(tmp, { all: true, nowMs: now, lockPath });
    assert.equal(allRes.counts.completedTasksDeleted, 1);
    assert.equal(allRes.counts.pendingTasksDeleted, 1);
    assert.equal(fs.existsSync(newBrief.doneAbs), false);
    assert.equal(fs.existsSync(pendingBrief.inboxAbs), false);
    assert.equal(fs.existsSync(planFile), false);
    assert.equal(fs.existsSync(customArtifact), true);
    assert.equal(fs.existsSync(paths.readme), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('cleanProtocolCache --purge guards pending tasks unless --force is passed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-purge-'));
  const lockPath = path.join(tmp, 'test-ui.lock');
  try {
    initProtocolDir(tmp);
    writeTaskBrief({ workspace: tmp, taskId: 'still-running', body: 'in progress' });

    // Dry run succeeds and previews purge
    const dry = cleanProtocolCache(tmp, { purge: true, dryRun: true, lockPath });
    assert.equal(dry.mode, 'purge');
    assert.equal(dry.counts.pendingTasksDeleted, 1);
    assert.equal(fs.existsSync(path.join(tmp, '.gtask')), true);

    // Real purge without --force refuses
    assert.throws(
      () => cleanProtocolCache(tmp, { purge: true, lockPath }),
      /Refusing to --purge.*pending task/
    );
    assert.equal(fs.existsSync(path.join(tmp, '.gtask')), true);

    // Real purge with --force removes entire .gtask directory
    const purged = cleanProtocolCache(tmp, { purge: true, force: true, lockPath });
    assert.equal(purged.mode, 'purge');
    assert.equal(fs.existsSync(path.join(tmp, '.gtask')), false);

    // Cleaning a workspace without .gtask returns cleanly
    const empty = cleanProtocolCache(tmp, { lockPath });
    assert.equal(empty.exists, false);
    assert.equal(empty.deleted.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('cleanupStaleLock cleans dead/expired locks and preserves live locks', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-lock-clean-'));
  try {
    const liveLock = path.join(tmp, 'live.lock');
    fs.mkdirSync(liveLock);
    fs.writeFileSync(
      path.join(liveLock, 'owner.json'),
      JSON.stringify({
        pid: process.pid,
        token: 'live',
        acquiredAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      }),
      'utf8'
    );
    const liveRes = cleanupStaleLock({ lockPath: liveLock });
    assert.equal(liveRes.exists, true);
    assert.equal(liveRes.stale, false);
    assert.equal(liveRes.cleaned, false);
    assert.equal(fs.existsSync(liveLock), true);

    const staleLock = path.join(tmp, 'stale.lock');
    fs.mkdirSync(staleLock);
    fs.writeFileSync(
      path.join(staleLock, 'owner.json'),
      JSON.stringify({
        pid: 999999,
        token: 'dead',
        acquiredAt: Date.now() - 120_000,
        expiresAt: Date.now() - 60_000,
      }),
      'utf8'
    );
    const dryRes = cleanupStaleLock({ lockPath: staleLock, dryRun: true });
    assert.equal(dryRes.stale, true);
    assert.equal(dryRes.wouldClean, true);
    assert.equal(fs.existsSync(staleLock), true);

    const cleanRes = cleanupStaleLock({ lockPath: staleLock });
    assert.equal(cleanRes.stale, true);
    assert.equal(cleanRes.cleaned, true);
    assert.equal(fs.existsSync(staleLock), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseArgs booleanFlags prevents swallowing positional arguments', () => {
  const res = parseArgs(['clean', '--dry-run', '--all', '/tmp/target-ws'], {
    booleanFlags: ['dry-run', 'all'],
  });
  assert.deepEqual(res.positionals, ['clean', '/tmp/target-ws']);
  assert.equal(res.flags['dry-run'], true);
  assert.equal(res.flags.all, true);
});

test('cleanProtocolCache guards symlinked .gtask, ignores dotfiles like .DS_Store, respects --all --no-logs and rejects --purge conflicts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-clean-edge-'));
  const lockPath = path.join(tmp, 'test-ui.lock');
  try {
    // 1. Symlinked .gtask must never traverse external directory
    const extTarget = path.join(tmp, 'external-important');
    fs.mkdirSync(path.join(extTarget, 'done'), { recursive: true });
    const extFile = path.join(extTarget, 'done', 'keep.md');
    fs.writeFileSync(extFile, 'precious', 'utf8');

    const symlinkWs = path.join(tmp, 'ws-symlink');
    fs.mkdirSync(symlinkWs, { recursive: true });
    fs.symlinkSync(extTarget, path.join(symlinkWs, '.gtask'));

    assert.throws(
      () => cleanProtocolCache(symlinkWs, { lockPath }),
      /Refusing to traverse symlinked protocol directory/
    );
    assert.equal(fs.existsSync(extFile), true);

    // --purge unlinks only the symlink itself, leaving external target untouched
    const purgeLinkRes = cleanProtocolCache(symlinkWs, { purge: true, lockPath });
    assert.equal(purgeLinkRes.deleted[0].category, 'purge-symlink');
    assert.equal(purgeLinkRes.deleted[0].isDirectory, false);
    assert.equal(fs.existsSync(path.join(symlinkWs, '.gtask')), false);
    assert.equal(fs.existsSync(extFile), true);

    // 2. .DS_Store in inbox/done does not fake pending or steal --keep slots; --all --no-logs keeps logs
    const ws = path.join(tmp, 'ws-normal');
    fs.mkdirSync(ws, { recursive: true });
    const paths = initProtocolDir(ws);
    const now = 1_750_000_000_000;
    const day = 86400 * 1000;

    const t1 = writeTaskBrief({ workspace: ws, taskId: 't1', body: 'older' });
    fs.writeFileSync(t1.doneAbs, 'done1', 'utf8');
    setMtime(t1.inboxAbs, now - 5 * day);
    setMtime(t1.doneAbs, now - 5 * day);

    const t2 = writeTaskBrief({ workspace: ws, taskId: 't2', body: 'newer' });
    fs.writeFileSync(t2.doneAbs, 'done2', 'utf8');
    setMtime(t2.inboxAbs, now - 1 * day);
    setMtime(t2.doneAbs, now - 1 * day);

    // Simulate macOS Finder dotfiles & custom subdir inside inbox/done
    const inboxDs = path.join(paths.inbox, '.DS_Store');
    const doneDs = path.join(paths.done, '.DS_Store');
    fs.writeFileSync(inboxDs, 'ds', 'utf8');
    fs.writeFileSync(doneDs, 'ds', 'utf8');
    setMtime(doneDs, now); // newer than t2; must NOT consume --keep 1 slot
    const doneCustomDir = path.join(paths.done, 'notes');
    fs.mkdirSync(doneCustomDir);
    fs.writeFileSync(path.join(doneCustomDir, 'keep.txt'), 'hi', 'utf8');

    const logFile = path.join(paths.logs, 'run.log');
    fs.writeFileSync(logFile, 'log', 'utf8');
    const planFile = path.join(paths.base, 'plan-a.md');
    fs.writeFileSync(planFile, '# plan', 'utf8');

    // --purge conflicts with selective filters
    assert.throws(
      () => cleanProtocolCache(ws, { purge: true, keep: 1, lockPath }),
      /Cannot combine --purge with selective cleanup/
    );
    assert.throws(
      () => cleanProtocolCache(ws, { purge: true, olderThan: '7d', lockPath }),
      /Cannot combine --purge with selective cleanup/
    );
    assert.throws(
      () => cleanProtocolCache(ws, { purge: true, includeLogs: false, lockPath }),
      /Cannot combine --purge with selective cleanup/
    );

    // --keep 1 must keep t2 (not .DS_Store), delete t1, and leave custom subdir intact
    const keepRes = cleanProtocolCache(ws, { keep: 1, includeLogs: false, nowMs: now, lockPath });
    assert.equal(keepRes.counts.keptTasks, 1);
    assert.equal(keepRes.counts.completedTasksDeleted, 1);
    assert.equal(keepRes.counts.pendingSkipped, 0);
    assert.equal(fs.existsSync(t1.doneAbs), false);
    assert.equal(fs.existsSync(t2.doneAbs), true);
    assert.equal(fs.existsSync(doneCustomDir), true);
    assert.equal(fs.existsSync(logFile), true);

    // --all --no-logs cleans t2 & plan-a.md while preserving logs/
    const allNoLogs = cleanProtocolCache(ws, { all: true, includeLogs: false, nowMs: now, lockPath });
    assert.equal(allNoLogs.counts.completedTasksDeleted, 1);
    assert.equal(fs.existsSync(t2.doneAbs), false);
    assert.equal(fs.existsSync(planFile), false);
    assert.equal(fs.existsSync(logFile), true);

    // With only .DS_Store in inbox/ (no real pending tasks), --purge succeeds without --force
    const purgeRes = cleanProtocolCache(ws, { purge: true, lockPath });
    assert.equal(purgeRes.mode, 'purge');
    assert.equal(fs.existsSync(paths.base), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('cleanupStaleLock recovers corrupted/empty owner.json after creation grace window', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-lock-corrupt-'));
  try {
    const corruptLock = path.join(tmp, 'corrupt.lock');
    fs.mkdirSync(corruptLock);
    const ownerFile = path.join(corruptLock, 'owner.json');
    fs.writeFileSync(ownerFile, '', 'utf8'); // 0-byte truncated file

    // Just created -> within grace window -> treated as not stale yet
    const fresh = cleanupStaleLock({ lockPath: corruptLock, staleMs: 30000 });
    assert.equal(fresh.stale, false);
    assert.equal(fresh.cleaned, false);
    assert.equal(fs.existsSync(corruptLock), true);

    // Aged past grace window -> marked stale and cleaned safely
    setMtime(ownerFile, Date.now() - 5000);
    setMtime(corruptLock, Date.now() - 5000);
    const aged = cleanupStaleLock({ lockPath: corruptLock, staleMs: 30000 });
    assert.equal(aged.stale, true);
    assert.equal(aged.cleaned, true);
    assert.equal(fs.existsSync(corruptLock), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI gtask clean & install-skill end-to-end validation and symlink safety', () => {
  const gtaskBin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/gtask.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-cli-e2e-'));
  try {
    const cwdWs = path.join(tmp, 'cwd-ws');
    const targetWs = path.join(tmp, 'target-ws');
    fs.mkdirSync(cwdWs, { recursive: true });
    fs.mkdirSync(targetWs, { recursive: true });

    const cwdTask = writeTaskBrief({ workspace: cwdWs, taskId: 'cwd-1', body: 'do not touch' });
    fs.writeFileSync(cwdTask.doneAbs, 'done', 'utf8');

    const targetTask = writeTaskBrief({ workspace: targetWs, taskId: 'target-1', body: 'clean me' });
    fs.writeFileSync(targetTask.doneAbs, 'done', 'utf8');

    // 1. Typo flag (--dryrun) must exit 2 and delete nothing
    const typo = spawnSync(process.execPath, [gtaskBin, 'clean', '--dryrun', '--no-lock'], {
      cwd: cwdWs,
      encoding: 'utf8',
    });
    assert.equal(typo.status, 2);
    assert.match(typo.stderr, /unknown flag/i);
    assert.equal(fs.existsSync(cwdTask.doneAbs), true);

    // 2. --workspace missing value must exit 2 with clean error
    const missingWs = spawnSync(process.execPath, [gtaskBin, 'clean', '--workspace', '--dry-run'], {
      cwd: cwdWs,
      encoding: 'utf8',
    });
    assert.equal(missingWs.status, 2);
    assert.match(missingWs.stderr, /--workspace requires a directory path/);

    // 3. Boolean flag before positional target path must clean ONLY targetWs, NEVER cwdWs
    const runTarget = spawnSync(
      process.execPath,
      [gtaskBin, 'clean', '--all', '--no-lock', targetWs],
      { cwd: cwdWs, encoding: 'utf8' }
    );
    assert.equal(runTarget.status, 0, runTarget.stderr);
    assert.equal(fs.existsSync(targetTask.doneAbs), false);
    assert.equal(fs.existsSync(cwdTask.doneAbs), true);

    // 4. install-skill handles dangling symlink & same-target symlink gracefully
    const skillsDest = path.join(tmp, 'skills-dest');
    fs.mkdirSync(skillsDest, { recursive: true });
    const danglingLink = path.join(skillsDest, 'gemini-task-bridge');
    fs.symlinkSync(path.join(tmp, 'non-existent-dir'), danglingLink);

    const inst1 = spawnSync(
      process.execPath,
      [gtaskBin, 'install-skill', '--dir', skillsDest, '--json'],
      { cwd: cwdWs, encoding: 'utf8' }
    );
    assert.equal(inst1.status, 0, inst1.stderr);
    assert.equal(fs.existsSync(path.join(danglingLink, 'SKILL.md')), true);

    // Replace with symlink to bundled skill dir and verify install-skill skips copy cleanly
    fs.rmSync(danglingLink, { recursive: true, force: true });
    const bundledSkillDir = path.resolve(path.dirname(gtaskBin), '../skills/gemini-task-bridge');
    fs.symlinkSync(bundledSkillDir, danglingLink);
    const inst2 = spawnSync(
      process.execPath,
      [gtaskBin, 'install-skill', '--dir', skillsDest, '--json'],
      { cwd: cwdWs, encoding: 'utf8' }
    );
    assert.equal(inst2.status, 0, inst2.stderr);
    assert.equal(fs.lstatSync(danglingLink).isSymbolicLink(), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
