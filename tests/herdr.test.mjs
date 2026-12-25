import test from 'node:test';
import assert from 'node:assert/strict';
import { HerdrReporter, promptHerdrWorker, extractGtaskResultBlock } from '../src/herdr.mjs';
import { classifyUiState } from '../src/herdr-agent.mjs';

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
