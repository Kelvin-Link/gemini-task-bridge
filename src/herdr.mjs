import { spawnSync } from 'node:child_process';

export function getHerdrContext(env = process.env) {
  return {
    inHerdr: env.HERDR_ENV === '1',
    workspaceId: env.HERDR_WORKSPACE_ID || null,
    tabId: env.HERDR_TAB_ID || null,
    paneId: env.HERDR_PANE_ID || null,
  };
}

function runHerdr(args) {
  const res = spawnSync('herdr', args, {
    encoding: 'utf8',
    env: { ...process.env, HERDR_ENV: '1' },
  });
  return {
    ok: res.status === 0,
    code: res.status,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

/**
 * Reports custom agent lifecycle & metadata into Herdr so that Gemini Mac App
 * appears as a first-class monitored agent inside a Herdr pane.
 */
export class HerdrReporter {
  constructor({
    paneId = process.env.HERDR_PANE_ID || null,
    source = 'gtask',
    agentLabel = 'gemini-app',
    displayAgent = 'Gemini App',
    enabled = process.env.HERDR_ENV === '1',
    execFn = runHerdr,
  } = {}) {
    this.paneId = paneId;
    this.source = source;
    this.agentLabel = agentLabel;
    this.displayAgent = displayAgent;
    this.enabled = Boolean(enabled && paneId);
    this.execFn = execFn;
    this.seq = 0;
    this.lastState = null;
    this.lastMessage = null;
  }

  nextSeq() {
    this.seq += 1;
    return String(this.seq);
  }

  reportState(state, message = '') {
    if (!this.enabled) return { skipped: true, state, message };
    // Avoid redundant identical updates while preserving real transitions
    if (state === this.lastState && message === this.lastMessage) {
      return { skipped: true, unchanged: true, state, message };
    }

    const args = [
      'pane',
      'report-agent',
      '--source',
      this.source,
      '--agent',
      this.agentLabel,
      '--state',
      state,
      '--seq',
      this.nextSeq(),
    ];
    if (message) {
      args.push('--message', message);
    }
    args.push(this.paneId);
    const res = this.execFn(args);
    if (res && res.ok !== false) {
      this.lastState = state;
      this.lastMessage = message;
    }
    return res;
  }

  reportMetadata({ title = null, displayAgent = this.displayAgent } = {}) {
    if (!this.enabled) return { skipped: true };
    const args = [
      'pane',
      'report-metadata',
      '--source',
      this.source,
      '--agent',
      this.agentLabel,
      '--seq',
      this.nextSeq(),
    ];
    if (displayAgent) args.push('--display-agent', displayAgent);
    if (title) args.push('--title', title);
    args.push(this.paneId);
    return this.execFn(args);
  }

  renameAgent(name) {
    if (!this.enabled || !name) return { skipped: true };
    return this.execFn(['agent', 'rename', this.paneId, name]);
  }

  release() {
    if (!this.enabled) return { skipped: true };
    return this.execFn([
      'pane',
      'release-agent',
      '--source',
      this.source,
      '--agent',
      this.agentLabel,
      '--seq',
      this.nextSeq(),
      this.paneId,
    ]);
  }

  notify(title, body = '', sound = 'none') {
    if (!this.enabled) return { skipped: true };
    const args = ['notification', 'show', title];
    if (body) args.push('--body', body);
    if (sound) args.push('--sound', sound);
    return this.execFn(args);
  }
}

export function extractGtaskResultBlock(text) {
  if (!text) return null;
  let scope = text;
  const promptMatches = [...text.matchAll(/^\[gtask\] >>> Received prompt -> task=/gm)];
  if (promptMatches.length > 0) {
    scope = text.slice(promptMatches[promptMatches.length - 1].index);
  }
  const matches = [...scope.matchAll(/=== GTASK RESULT:[^\n]*===([\s\S]*?)=== END GTASK RESULT ===/g)];
  if (matches.length === 0) return null;
  const last = matches[matches.length - 1];
  return last[0].trim();
}

/**
 * Dispatches a prompt line into a running `gtask herdr-agent` pane using
 * `herdr pane run` + `herdr agent wait` + `herdr agent read` (since
 * `herdr agent prompt` only targets built-in `interactive_ready` agent kinds).
 */
export function promptHerdrWorker({
  target,
  text,
  wait = true,
  timeoutSec = 900,
  readLines = 80,
  execFn = runHerdr,
} = {}) {
  if (!target || !text) {
    throw new Error('promptHerdrWorker requires target and text');
  }

  const infoRes = execFn(['agent', 'get', target]);
  if (!infoRes.ok) {
    throw new Error(`herdr agent get ${target} failed: ${infoRes.stderr || infoRes.stdout}`);
  }
  const infoJson = JSON.parse(infoRes.stdout);
  const agentInfo = infoJson?.result?.agent;
  if (!agentInfo?.pane_id) {
    throw new Error(`Could not resolve pane_id for agent "${target}"`);
  }
  if (agentInfo.agent_status === 'blocked') {
    throw new Error(`Agent "${target}" is currently blocked`);
  }

  const paneId = agentInfo.pane_id;
  const runRes = execFn(['pane', 'run', paneId, text]);
  if (!runRes.ok) {
    throw new Error(`herdr pane run ${paneId} failed: ${runRes.stderr || runRes.stdout}`);
  }

  if (!wait) {
    return { ok: true, target, paneId, status: 'dispatched', resultText: null };
  }

  const startWait = execFn([
    'agent',
    'wait',
    target,
    '--until',
    'working',
    '--until',
    'blocked',
    '--timeout',
    '5000',
  ]);
  if (!startWait.ok) {
    throw new Error(`Agent "${target}" did not enter working/blocked within 5s: ${startWait.stderr || startWait.stdout}`);
  }

  const startAgent = JSON.parse(startWait.stdout)?.result?.agent;
  let finalAgent = startAgent;
  if (startAgent?.agent_status !== 'blocked') {
    const doneWait = execFn([
      'agent',
      'wait',
      target,
      '--timeout',
      String(Math.max(1, Math.round(timeoutSec)) * 1000),
    ]);
    if (!doneWait.ok) {
      throw new Error(`herdr agent wait ${target} failed: ${doneWait.stderr || doneWait.stdout}`);
    }
    finalAgent = JSON.parse(doneWait.stdout)?.result?.agent;
  }

  const readRes = execFn(['agent', 'read', target, '--source', 'recent-unwrapped', '--lines', String(readLines)]);
  const rawOutput = readRes.ok ? readRes.stdout : '';
  const finalStatus = finalAgent?.agent_status || 'unknown';
  const resultBlock = finalStatus === 'blocked' ? null : extractGtaskResultBlock(rawOutput);
  const failedInBlock = Boolean(resultBlock && /\(status=(failed|timeout)/.test(resultBlock));

  return {
    ok: finalStatus !== 'blocked' && !failedInBlock,
    target,
    paneId,
    status: failedInBlock ? 'failed' : finalStatus,
    resultBlock,
    rawOutput,
  };
}
