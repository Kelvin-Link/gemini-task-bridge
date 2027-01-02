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

function inspectLockState(lockPath, staleMs) {
  if (!fs.existsSync(lockPath)) {
    return { exists: false, stale: false, pid: null };
  }
  const ownerFile = path.join(lockPath, 'owner.json');
  const now = Date.now();
  const graceMs = Math.min(staleMs, 2000);
  try {
    if (fs.existsSync(ownerFile)) {
      const raw = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
      const acquiredAt = Number(raw.acquiredAt || 0);
      const ownerExpiresAt = Number(raw.expiresAt || 0);
      const effectiveExpiry = Math.max(acquiredAt + staleMs, ownerExpiresAt);
      if (isPidAlive(raw.pid) && now - acquiredAt >= -5000 && now < effectiveExpiry) {
        return { exists: true, stale: false, pid: raw.pid };
      }
      return { exists: true, stale: true, pid: Number.isInteger(raw.pid) ? raw.pid : null };
    }
    const st = fs.statSync(lockPath);
    if (now - st.mtimeMs < graceMs) {
      return { exists: true, stale: false, pid: null };
    }
    return { exists: true, stale: true, pid: null };
  } catch (_) {
    // Handle truncated/corrupted owner.json: treat as live only during brief creation grace window,
    // otherwise mark stale so a crashed holder never deadlocks the UI lock permanently.
    try {
      const statTarget = fs.existsSync(ownerFile) ? ownerFile : lockPath;
      const st = fs.statSync(statTarget);
      if (now - st.mtimeMs < graceMs) {
        return { exists: true, stale: false, pid: null };
      }
      return { exists: true, stale: true, pid: null };
    } catch (statErr) {
      if (statErr?.code === 'ENOENT') {
        return { exists: false, stale: false, pid: null };
      }
      return { exists: true, stale: false, pid: null };
    }
  }
}

function removeStaleLockSafely(lockPath, staleMs) {
  // Atomically rename to a unique sibling path before recursive removal to narrow TOCTOU windows.
  const reapingPath = `${lockPath}.reaping-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.renameSync(lockPath, reapingPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    throw err;
  }
  // Re-verify the renamed directory wasn't freshly recreated by a live process before deleting.
  const renamedState = inspectLockState(reapingPath, staleMs);
  if (renamedState.exists && !renamedState.stale) {
    try {
      fs.renameSync(reapingPath, lockPath);
    } catch (_) {}
    return false;
  }
  fs.rmSync(reapingPath, { recursive: true, force: true });
  return true;
}

function tryCleanupStaleLock(lockPath, staleMs) {
  const state = inspectLockState(lockPath, staleMs);
  if (!state.exists || !state.stale) return false;
  try {
    return removeStaleLockSafely(lockPath, staleMs);
  } catch (_) {
    return false;
  }
}

/**
 * Safely checks and removes a stale Gemini UI lock directory (dead PID or expired lease).
 * Never removes a lock held by a live process within its active lease.
 */
export function cleanupStaleLock({
  lockPath = DEFAULT_UI_LOCK_PATH,
  staleMs = 30000,
  dryRun = false,
} = {}) {
  const state = inspectLockState(lockPath, staleMs);
  if (!state.exists) {
    return { lockPath, exists: false, stale: false, cleaned: false, wouldClean: false, pid: null };
  }
  if (!state.stale) {
    return { lockPath, exists: true, stale: false, cleaned: false, wouldClean: false, pid: state.pid };
  }
  if (dryRun) {
    return { lockPath, exists: true, stale: true, cleaned: false, wouldClean: true, pid: state.pid };
  }
  try {
    const removed = removeStaleLockSafely(lockPath, staleMs);
    return { lockPath, exists: true, stale: true, cleaned: removed, wouldClean: false, pid: state.pid };
  } catch (err) {
    return {
      lockPath,
      exists: true,
      stale: true,
      cleaned: false,
      wouldClean: false,
      pid: state.pid,
      error: err?.message || String(err),
    };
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
