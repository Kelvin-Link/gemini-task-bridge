import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
} from '../src/protocol.mjs';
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
