import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getProtocolPaths } from './protocol.mjs';
import { sleep } from './cli-utils.mjs';

/**
 * Waits for .gtask/done/<taskId>.md to appear and stabilize (non-empty and mtime settled).
 */
export async function waitForReceipt({
  workspace,
  taskId,
  timeoutSec = 600,
  pollMs = 1500,
  onTick = null,
}) {
  const paths = getProtocolPaths(workspace);
  const donePath = path.join(paths.done, `${taskId}.md`);
  const deadline = Date.now() + timeoutSec * 1000;
  const startedAt = Date.now();

  let lastSize = -1;
  let stableCount = 0;

  while (Date.now() < deadline) {
    if (fs.existsSync(donePath)) {
      const stat = fs.statSync(donePath);
      if (stat.size > 0) {
        if (stat.size === lastSize) {
          stableCount++;
        } else {
          lastSize = stat.size;
          stableCount = 0;
        }
        // Require 1 full poll cycle of unchanged non-empty file to avoid reading mid-write
        if (stableCount >= 1) {
          const content = fs.readFileSync(donePath, 'utf8');
          const statusMatch = content.match(/^status:\s*([a-zA-Z0-9_-]+)/m);
          return {
            found: true,
            taskId,
            donePath,
            status: statusMatch ? statusMatch[1] : 'completed',
            elapsedMs: Date.now() - startedAt,
            content,
          };
        }
      }
    }

    if (onTick) {
      onTick({ elapsedMs: Date.now() - startedAt, donePath });
    }
    await sleep(pollMs);
  }

  return {
    found: false,
    taskId,
    donePath,
    status: 'timeout',
    elapsedMs: Date.now() - startedAt,
    content: null,
  };
}

/**
 * Optionally notifies a running herdr agent when the Gemini receipt arrives.
 */
export function notifyHerdrAgent({ agentName, taskId, donePath, status }) {
  const msg = `[gtask] Gemini task "${taskId}" finished with status=${status}. Please read receipt: ${donePath}`;
  const res = spawnSync('herdr', ['agent', 'prompt', agentName, msg], {
    encoding: 'utf8',
    env: { ...process.env, HERDR_ENV: '1' },
  });
  return {
    ok: res.status === 0,
    status: res.status,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}
