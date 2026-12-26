import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withUiLockSync } from '../src/lock.mjs';
import { classifyBackgroundSidebarState } from '../src/herdr-agent.mjs';

test('withUiLockSync acquires and releases lock cleanly', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-lock-test-'));
  const lockPath = path.join(tmp, 'ui.lock');
  try {
    const val = withUiLockSync(() => {
      assert.equal(fs.existsSync(lockPath), true);
      return 42;
    }, { lockPath });
    assert.equal(val, 42);
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('withUiLockSync recovers stale lock owned by dead pid and respects live pid timeout', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtask-lock-stale-'));
  const lockPath = path.join(tmp, 'ui.lock');
  try {
    fs.mkdirSync(lockPath);
    fs.writeFileSync(
      path.join(lockPath, 'owner.json'),
      JSON.stringify({ pid: 999999, token: 'dead-token', acquiredAt: Date.now() }),
      'utf8'
    );

    const ok = withUiLockSync(() => 'recovered', { lockPath, timeoutMs: 500 });
    assert.equal(ok, 'recovered');
    assert.equal(fs.existsSync(lockPath), false);

    // Live PID (self) within stale window must cause contention timeout
    fs.mkdirSync(lockPath);
    fs.writeFileSync(
      path.join(lockPath, 'owner.json'),
      JSON.stringify({ pid: process.pid, token: 'live-token', acquiredAt: Date.now() }),
      'utf8'
    );

    assert.throws(
      () => withUiLockSync(() => 'never', { lockPath, timeoutMs: 150, staleMs: 10000, pollMs: 30 }),
      /Timed out/
    );

    // Live PID holding an explicit long lease (expiresAt) MUST NOT be broken by a second
    // process using a shorter default staleMs
    fs.writeFileSync(
      path.join(lockPath, 'owner.json'),
      JSON.stringify({
        pid: process.pid,
        token: 'long-lease-token',
        acquiredAt: Date.now() - 60000,
        expiresAt: Date.now() + 60000,
      }),
      'utf8'
    );
    assert.throws(
      () => withUiLockSync(() => 'never', { lockPath, timeoutMs: 150, staleMs: 50, pollMs: 30 }),
      /Timed out/
    );

    // Dead PID is still recovered immediately even if expiresAt is far in the future
    fs.writeFileSync(
      path.join(lockPath, 'owner.json'),
      JSON.stringify({
        pid: 999999,
        token: 'dead-future-lease',
        acquiredAt: Date.now(),
        expiresAt: Date.now() + 300000,
      }),
      'utf8'
    );
    const recovered = withUiLockSync(() => 'recovered-dead-lease', { lockPath, timeoutMs: 500, staleMs: 50 });
    assert.equal(recovered, 'recovered-dead-lease');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('classifyBackgroundSidebarState handles foreground, working background, periodic watchdog, and settled sidebar states', () => {
  const convId = 'sidebar.conversation.c_1111';
  const otherId = 'sidebar.conversation.c_2222';

  assert.equal(
    classifyBackgroundSidebarState({ running: false }, convId).result.state,
    'blocked'
  );

  assert.equal(
    classifyBackgroundSidebarState({ running: true, activeConversationId: convId }, convId).action,
    'foreground'
  );

  const bgWorking = classifyBackgroundSidebarState(
    {
      running: true,
      activeConversationId: otherId,
      sidebarConversations: [{ id: convId, title: 'Task A', status: 'working', selected: false }],
    },
    convId,
    { nowMs: 10000, lastDeepInspectAt: 5000, deepInspectIntervalMs: 45000 }
  );
  assert.equal(bgWorking.action, 'classified');
  assert.equal(bgWorking.result.state, 'working');
  assert.match(bgWorking.result.reason, /Running in background \(Task A\)/);

  const bgWatchdog = classifyBackgroundSidebarState(
    {
      running: true,
      activeConversationId: otherId,
      sidebarConversations: [{ id: convId, title: 'Task A', status: 'working', selected: false }],
    },
    convId,
    { nowMs: 60000, lastDeepInspectAt: 5000, deepInspectIntervalMs: 45000 }
  );
  assert.equal(bgWatchdog.action, 'deep-inspect');

  const bgReady = classifyBackgroundSidebarState(
    {
      running: true,
      activeConversationId: otherId,
      sidebarConversations: [{ id: convId, title: 'Task A', status: 'ready', selected: false }],
    },
    convId
  );
  assert.equal(bgReady.action, 'deep-inspect');

  const bgNeedsAttention = classifyBackgroundSidebarState(
    {
      running: true,
      activeConversationId: otherId,
      sidebarConversations: [{ id: convId, title: 'Task A', status: 'needs-attention', selected: false }],
    },
    convId
  );
  assert.equal(bgNeedsAttention.action, 'classified');
  assert.equal(bgNeedsAttention.result.state, 'blocked');
  assert.match(bgNeedsAttention.result.reason, /Task A/);

  // When sidebar is collapsed (activeConversationId is null) but conversationId is known,
  // must NOT treat the active window as foreground; must deep-inspect to verify conversation.
  const sidebarCollapsed = classifyBackgroundSidebarState(
    {
      running: true,
      activeConversationId: null,
      sidebarConversations: [],
    },
    convId
  );
  assert.equal(sidebarCollapsed.action, 'deep-inspect');
  assert.equal(sidebarCollapsed.conv, null);
  assert.match(sidebarCollapsed.reason, /Sidebar collapsed/);
});
