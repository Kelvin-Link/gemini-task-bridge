import fs from 'node:fs';
import path from 'node:path';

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
