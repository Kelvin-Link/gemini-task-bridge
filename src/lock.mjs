import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_UI_LOCK_PATH = path.join(os.tmpdir(), 'gtask-gemini-ui.lock');

const WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  if (ms <= 0) return;
  Atomics.wait(WAIT_BUF, 0, 0, ms);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function tryCleanupStaleLock(lockPath, staleMs) {
  const ownerFile = path.join(lockPath, 'owner.json');
  try {
    const now = Date.now();
    if (fs.existsSync(ownerFile)) {
      const raw = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
      const acquiredAt = Number(raw.acquiredAt || 0);
      const ownerExpiresAt = Number(raw.expiresAt || 0);
      const effectiveExpiry = Math.max(acquiredAt + staleMs, ownerExpiresAt);
      if (isPidAlive(raw.pid) && now - acquiredAt >= -5000 && now < effectiveExpiry) {
        return false;
      }
    } else {
      const st = fs.statSync(lockPath);
      if (now - st.mtimeMs < Math.min(staleMs, 2000)) {
        return false;
      }
    }
    fs.rmSync(lockPath, { recursive: true, force: true });
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Acquires an atomic directory-based mutex around Gemini.app GUI / clipboard operations
 * so multiple concurrent gtask processes serialize their UI interactions cleanly.
 * Writes an owner lease (`expiresAt`) so long-running live holders (e.g. image uploads/saves)
 * are never torn down by another process using a shorter default `staleMs`.
 */
export function withUiLockSync(
  fn,
  {
    lockPath = DEFAULT_UI_LOCK_PATH,
    timeoutMs = 30000,
    staleMs = 30000,
    leaseMs = staleMs,
    pollMs = 75,
  } = {}
) {
  const deadline = Date.now() + timeoutMs;
  const effectiveLeaseMs = Math.max(staleMs, leaseMs);
  const token = crypto.randomUUID();
  const ownerFile = path.join(lockPath, 'owner.json');
  let acquired = false;

  while (!acquired) {
    try {
      fs.mkdirSync(lockPath);
      const now = Date.now();
      fs.writeFileSync(
        ownerFile,
        JSON.stringify({
          pid: process.pid,
          token,
          acquiredAt: now,
          expiresAt: now + effectiveLeaseMs,
        }),
        'utf8'
      );
      acquired = true;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      if (tryCleanupStaleLock(lockPath, staleMs)) {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out after ${timeoutMs}ms waiting for Gemini UI lock (${lockPath})`);
      }
      sleepSync(pollMs);
    }
  }

  try {
    return fn();
  } finally {
    try {
      if (fs.existsSync(ownerFile)) {
        const raw = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
        if (raw.token === token) {
          fs.rmSync(lockPath, { recursive: true, force: true });
        }
      } else {
        fs.rmSync(lockPath, { recursive: true, force: true });
      }
    } catch (_) {}
  }
}
