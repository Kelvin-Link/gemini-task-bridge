import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SWIFT_AX_BIN, SWIFT_AX_SRC, buildSwiftAx } from '../src/ax.mjs';
import {
  HerdrReporter,
  promptHerdrWorker,
  extractGtaskResultBlock,
} from '../src/herdr.mjs';
import { classifyUiState, stepAutoApprove } from '../src/herdr-agent.mjs';

test('HerdrReporter emits monotonic seq and deduplicates identical states', () => {
  const calls = [];
  const reporter = new HerdrReporter({
    paneId: 'w1:p3',
    enabled: true,
    execFn: (args) => {
      calls.push(args);
      return { ok: true, code: 0, stdout: '', stderr: '' };
    },
  });

  reporter.reportState('idle', 'Ready');
  reporter.reportState('idle', 'Ready'); // duplicate -> skipped
  reporter.reportState('working', 'Running task-1');
  reporter.reportMetadata({ title: 'Gemini: demo' });
  reporter.renameAgent('gemini-worker');
  reporter.notify('Done', 'task-1', 'done');
  reporter.release();

  assert.equal(calls.length, 6);
  assert.deepEqual(calls[0], [
    'pane', 'report-agent',
    '--source', 'gtask',
    '--agent', 'gemini-app',
    '--state', 'idle',
    '--seq', '1',
    '--message', 'Ready',
    'w1:p3',
  ]);
  assert.deepEqual(calls[1], [
    'pane', 'report-agent',
    '--source', 'gtask',
    '--agent', 'gemini-app',
    '--state', 'working',
    '--seq', '2',
    '--message', 'Running task-1',
    'w1:p3',
  ]);
  assert.equal(calls[2][1], 'report-metadata');
  assert.equal(calls[2][calls[2].indexOf('--seq') + 1], '3');
  assert.deepEqual(calls[3], ['agent', 'rename', 'w1:p3', 'gemini-worker']);
  assert.deepEqual(calls[4], ['notification', 'show', 'Done', '--body', 'task-1', '--sound', 'done']);
  assert.deepEqual(calls[5], [
    'pane', 'release-agent',
    '--source', 'gtask',
    '--agent', 'gemini-app',
    '--seq', '4',
    'w1:p3',
  ]);
});

test('classifyUiState detects blocked approval, failed turn, working plan, and ui-settled', () => {
  assert.equal(
    classifyUiState({ running: false }).state,
    'blocked'
  );
  assert.equal(
    classifyUiState({ running: true, needsApproval: true, approvalButtons: ['允许', '拒绝'] }).state,
    'blocked'
  );
  assert.equal(
    classifyUiState(
      { running: true, needsApproval: false, failedTurnErrorCount: 1, failedTurnError: '地区限制 (1060)' },
      { baselineFailedCount: 0 }
    ).state,
    'failed'
  );
  assert.equal(
    classifyUiState(
      { running: true, needsApproval: false, hasStopButton: true, planStatus: '正在启动', copyButtonCount: 2 },
      { baselineCopyCount: 1 }
    ).state,
    'working'
  );
  assert.equal(
    classifyUiState(
      { running: true, needsApproval: false, hasStopButton: false, planStatus: '已完成', copyButtonCount: 3 },
      { baselineCopyCount: 2 }
    ).state,
    'ui-settled'
  );
  assert.equal(
    classifyUiState(
      { running: true, needsApproval: false, hasStopButton: false, planStatus: '正在启动', copyButtonCount: 3 },
      { baselineCopyCount: 2 }
    ).state,
    'ui-settled'
  );
});

test('promptHerdrWorker dispatches via pane run, waits for working -> done, and extracts result block', () => {
  const calls = [];
  const sampleOutput = [
    'gtask> @file scripts/sample-task.md',
    '=== GTASK RESULT: 20261210-180000-gemini (status=completed, via=receipt, 12s) ===',
    'status: completed',
    '=== END GTASK RESULT ===',
  ].join('\n');

  const execFn = (args) => {
    calls.push(args);
    if (args[0] === 'agent' && args[1] === 'get') {
      return {
        ok: true,
        stdout: JSON.stringify({ result: { agent: { pane_id: 'w1G:p2', agent_status: 'idle' } } }),
        stderr: '',
      };
    }
    if (args[0] === 'pane' && args[1] === 'run') {
      return { ok: true, stdout: '{}', stderr: '' };
    }
    if (args[0] === 'agent' && args[1] === 'wait' && args.includes('working')) {
      return {
        ok: true,
        stdout: JSON.stringify({ result: { agent: { pane_id: 'w1G:p2', agent_status: 'working' } } }),
        stderr: '',
      };
    }
    if (args[0] === 'agent' && args[1] === 'wait') {
      return {
        ok: true,
        stdout: JSON.stringify({ result: { agent: { pane_id: 'w1G:p2', agent_status: 'done' } } }),
        stderr: '',
      };
    }
    if (args[0] === 'agent' && args[1] === 'read') {
      return { ok: true, stdout: sampleOutput, stderr: '' };
    }
    return { ok: false, stdout: '', stderr: 'unexpected' };
  };

  const res = promptHerdrWorker({
    target: 'gemini-worker',
    text: '@file scripts/sample-task.md',
    wait: true,
    timeoutSec: 60,
    execFn,
  });

  assert.equal(res.ok, true);
  assert.equal(res.paneId, 'w1G:p2');
  assert.equal(res.status, 'done');
  assert.ok(res.resultBlock.includes('status=completed, via=receipt'));
  assert.deepEqual(calls[1], ['pane', 'run', 'w1G:p2', '@file scripts/sample-task.md']);
  assert.ok(extractGtaskResultBlock('no block') === null);
});

test('HerdrReporter retries state update when report-agent fails', () => {
  let attempt = 0;
  const reporter = new HerdrReporter({
    paneId: 'w1:p9',
    enabled: true,
    execFn: () => {
      attempt += 1;
      return attempt === 1
        ? { ok: false, code: 1, stdout: '', stderr: 'transient error' }
        : { ok: true, code: 0, stdout: '', stderr: '' };
    },
  });

  const first = reporter.reportState('blocked', 'Need approval');
  assert.equal(first.ok, false);
  assert.equal(reporter.lastState, null);

  const second = reporter.reportState('blocked', 'Need approval');
  assert.equal(second.ok, true);
  assert.equal(reporter.lastState, 'blocked');
  assert.equal(attempt, 2);
});

test('classifyUiState handles sidebar needs-attention and preserves approval details', () => {
  const notRunning = classifyUiState({ running: false });
  assert.equal(notRunning.state, 'blocked');
  assert.equal(notRunning.isApproval, false);

  const fromSidebar = classifyUiState({
    running: true,
    needsApproval: false,
    activeConversationStatus: 'needs-attention',
    hasStopButton: false,
    copyButtonCount: 2,
  }, { baselineCopyCount: 1 });
  assert.equal(fromSidebar.state, 'blocked');
  assert.equal(fromSidebar.isApproval, true);
  assert.match(fromSidebar.reason, /needs-attention/);

  const withCard = classifyUiState({
    running: true,
    needsApproval: true,
    approvalButtons: ['拒绝', '允许'],
    approvalPrompt: '运行命令 | curl -sSL https://example.com',
  });
  assert.equal(withCard.state, 'blocked');
  assert.equal(withCard.isApproval, true);
  assert.deepEqual(withCard.approvalButtons, ['拒绝', '允许']);
  assert.equal(withCard.approvalPrompt, '运行命令 | curl -sSL https://example.com');
});

test('extractGtaskResultBlock and promptHerdrWorker ignore stale result blocks on blocked turns', () => {
  const multiTurnOutput = [
    '[gtask] >>> Received prompt -> task=task-1',
    '=== GTASK RESULT: task-1 (status=completed, via=receipt, 10s) ===',
    'status: completed',
    '=== END GTASK RESULT ===',
    '[gtask] >>> Received prompt -> task=task-2',
    '[gtask] [BLOCKED] Gemini App waiting for approval (拒绝/允许)',
  ].join('\n');

  assert.equal(extractGtaskResultBlock(multiTurnOutput), null);

  const execFn = (args) => {
    if (args[0] === 'agent' && args[1] === 'get') {
      return { ok: true, stdout: JSON.stringify({ result: { agent: { pane_id: 'w1:p5', agent_status: 'idle' } } }) };
    }
    if (args[0] === 'pane' && args[1] === 'run') return { ok: true, stdout: '{}' };
    if (args[0] === 'agent' && args[1] === 'wait' && args.includes('working')) {
      return { ok: true, stdout: JSON.stringify({ result: { agent: { pane_id: 'w1:p5', agent_status: 'working' } } }) };
    }
    if (args[0] === 'agent' && args[1] === 'wait') {
      return { ok: true, stdout: JSON.stringify({ result: { agent: { pane_id: 'w1:p5', agent_status: 'blocked' } } }) };
    }
    if (args[0] === 'agent' && args[1] === 'read') {
      return { ok: true, stdout: multiTurnOutput };
    }
    return { ok: false, stdout: '', stderr: 'unexpected' };
  };

  const res = promptHerdrWorker({ target: 'gemini-worker', text: 'task-2', wait: true, execFn });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'blocked');
  assert.equal(res.resultBlock, null);
});

test('extractGtaskResultBlock is not truncated when result body mentions [gtask] >>> Received prompt', () => {
  const output = [
    '[gtask] >>> Received prompt -> task=review-1',
    '=== GTASK RESULT: review-1 (status=completed, via=receipt, 15s) ===',
    'status: completed',
    'Note: code mentions literal `[gtask] >>> Received prompt` inside body.',
    'Also mentions [gtask] >>> Received prompt -> task=fake inline.',
    '=== END GTASK RESULT ===',
  ].join('\n');

  const block = extractGtaskResultBlock(output);
  assert.ok(block !== null);
  assert.match(block, /=== GTASK RESULT: review-1/);
  assert.match(block, /literal `\[gtask\] >>> Received prompt`/);
  assert.match(block, /=== END GTASK RESULT ===$/);
});

test('stepAutoApprove keeps working on 1st failure, trips circuit breaker on 2nd, stabilizes bg->fg key, and resets on new card', () => {
  const convId = 'sidebar.conversation.c_9999';
  const card1 = {
    state: 'blocked',
    isApproval: true,
    reason: 'Gemini App waiting for approval (拒绝/允许)',
    approvalPrompt: '运行命令 | npm test',
    approvalButtons: ['拒绝', '允许'],
  };

  let calls = 0;
  const failApprove = () => {
    calls += 1;
    return { ok: false, cleared: false, error: 'transient failure' };
  };

  // Attempt 1 fails -> stay working, do NOT report blocked or notify
  const s1 = stepAutoApprove({
    cls: card1,
    conversationId: convId,
    state: { lastAutoApproveKey: null, autoApproveAttempts: 0 },
    approveFn: failApprove,
  });
  assert.equal(calls, 1);
  assert.equal(s1.outcome, 'retrying');
  assert.equal(s1.reportState, 'working');
  assert.match(s1.reportMessage, /Retrying auto-approve \(1\/2\)/);
  assert.equal(s1.shouldNotify, false);
  assert.equal(s1.nextState.autoApproveAttempts, 1);

  // Attempt 2 fails -> circuit breaker trips -> report blocked & notify
  const s2 = stepAutoApprove({
    cls: card1,
    conversationId: convId,
    state: s1.nextState,
    approveFn: failApprove,
  });
  assert.equal(calls, 2);
  assert.equal(s2.outcome, 'blocked');
  assert.equal(s2.reportState, 'blocked');
  assert.equal(s2.shouldNotify, true);
  assert.equal(s2.nextState.autoApproveAttempts, 2);

  // Poll 3 on same card -> does NOT invoke approveFn again
  const s3 = stepAutoApprove({
    cls: card1,
    conversationId: convId,
    state: s2.nextState,
    approveFn: failApprove,
  });
  assert.equal(calls, 2);
  assert.equal(s3.outcome, 'blocked');
  assert.equal(s3.reportState, 'blocked');

  // New card -> resets counter and retries (succeeds here)
  const card2 = {
    state: 'blocked',
    isApproval: true,
    reason: 'Gemini App waiting for approval (拒绝/在此对话中允许)',
    approvalPrompt: '运行命令 | git status',
    approvalButtons: ['拒绝', '在此对话中允许'],
  };
  const s4 = stepAutoApprove({
    cls: card2,
    conversationId: convId,
    state: s3.nextState,
    approveFn: () => ({
      ok: true,
      cleared: true,
      matchedButton: '在此对话中允许',
      conversationId: convId,
    }),
  });
  assert.equal(s4.outcome, 'approved');
  assert.equal(s4.reportState, 'working');
  assert.equal(s4.shouldNotify, false);
  assert.equal(s4.nextState.autoApproveAttempts, 0);
  assert.equal(s4.nextState.lastAutoApproveKey, null);

  // Background coarse key -> foreground concrete key keeps attempt count (no 3rd attempt)
  let bgCalls = 0;
  const bgCls = {
    state: 'blocked',
    isApproval: true,
    reason: 'Gemini App waiting for approval in background (Task A)',
  };
  const bg1 = stepAutoApprove({
    cls: bgCls,
    conversationId: convId,
    state: { lastAutoApproveKey: null, autoApproveAttempts: 0 },
    approveFn: () => {
      bgCalls += 1;
      return { ok: false, cleared: false, error: 'not cleared' };
    },
  });
  assert.equal(bgCalls, 1);
  assert.equal(bg1.outcome, 'retrying');

  const fg2 = stepAutoApprove({
    cls: card1,
    conversationId: convId,
    state: bg1.nextState,
    approveFn: () => {
      bgCalls += 1;
      return { ok: false, cleared: false, error: 'still not cleared' };
    },
  });
  assert.equal(bgCalls, 2);
  assert.equal(fg2.outcome, 'blocked');
  assert.equal(fg2.nextState.autoApproveAttempts, 2);

  // Non-approval blocked state reports blocked immediately
  const nonApproval = stepAutoApprove({
    cls: { state: 'blocked', isApproval: false, reason: 'Gemini.app is not running' },
    conversationId: convId,
    state: { lastAutoApproveKey: null, autoApproveAttempts: 0 },
    approveFn: () => { throw new Error('should not be called'); },
  });
  assert.equal(nonApproval.outcome, 'blocked');
  assert.equal(nonApproval.reportState, 'blocked');
  assert.equal(nonApproval.shouldNotify, true);
});

test('bin/gemini-ax selftest passes all pure Swift unit checks', () => {
  const needsBuild =
    !fs.existsSync(SWIFT_AX_BIN) ||
    fs.statSync(SWIFT_AX_SRC).mtimeMs > fs.statSync(SWIFT_AX_BIN).mtimeMs;
  if (needsBuild) {
    buildSwiftAx();
  }
  const raw = execFileSync(SWIFT_AX_BIN, ['selftest'], { encoding: 'utf8' });
  const parsed = JSON.parse(raw);
  assert.equal(parsed.ok, true, `selftest failures: ${JSON.stringify(parsed.failures)}`);
  assert.equal(parsed.failed, 0);
  assert.ok(parsed.passed >= 20);
});
