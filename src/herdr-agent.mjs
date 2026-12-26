import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  generateTaskId,
  parseAttachmentDirectives,
  parseFrontmatterAttachments,
  sleep,
} from './cli-utils.mjs';
import { initProtocolDir, writeTaskBrief, buildDispatchPrompt } from './protocol.mjs';
import {
  inspectGemini,
  inspectConversation,
  sendToGemini,
  readLastResponse,
  approveGemini,
} from './ax.mjs';
import { HerdrReporter, getHerdrContext } from './herdr.mjs';

const AUTO_APPROVE_DECISION = 'allow-chat';

/**
 * Classifies Gemini Mac App UI state into Herdr's lifecycle model:
 *   working | blocked | idle
 */
export function classifyUiState(ui, { baselineCopyCount = 0, baselineFailedCount = 0 } = {}) {
  if (!ui || !ui.running) {
    return { state: 'blocked', isApproval: false, reason: 'Gemini.app is not running' };
  }
  if (ui.needsApproval || ui.activeConversationStatus === 'needs-attention') {
    const btns = (ui.approvalButtons || []).join('/');
    const detail = btns || ui.approvalReason || 'needs-attention';
    return {
      state: 'blocked',
      isApproval: true,
      reason: `Gemini App waiting for approval (${detail})`,
      approvalButtons: ui.approvalButtons || [],
      approvalPrompt: ui.approvalPrompt || null,
    };
  }
  if (typeof ui.failedTurnErrorCount === 'number' && ui.failedTurnErrorCount > baselineFailedCount) {
    return {
      state: 'failed',
      reason: ui.failedTurnError || 'Gemini turn failed',
    };
  }
  if (ui.hasStopButton) {
    return {
      state: 'working',
      reason: ui.planStatus ? `Gemini plan: ${ui.planStatus}` : 'Generating in Gemini App...',
    };
  }
  if (typeof ui.copyButtonCount === 'number' && ui.copyButtonCount > baselineCopyCount) {
    return { state: 'ui-settled', reason: 'New response detected in Gemini UI' };
  }
  if (ui.planStatus && !['已完成', 'completed', 'done', '计划步骤'].includes(String(ui.planStatus).toLowerCase())) {
    return { state: 'working', reason: `Gemini plan: ${ui.planStatus}` };
  }
  return { state: 'working', reason: 'Executing in Gemini App...' };
}

export function classifyBackgroundSidebarState(
  ui,
  conversationId,
  { nowMs = Date.now(), lastDeepInspectAt = 0, deepInspectIntervalMs = 45000 } = {}
) {
  if (!ui || !ui.running) {
    return { action: 'classified', result: { state: 'blocked', reason: 'Gemini.app is not running' } };
  }
  if (!conversationId || ui.activeConversationId === conversationId) {
    return { action: 'foreground' };
  }
  if (!ui.activeConversationId) {
    return { action: 'deep-inspect', reason: 'Sidebar collapsed; verifying conversation', conv: null };
  }

  const conv = (ui.sidebarConversations || []).find((c) => c.id === conversationId) || null;
  if (!conv) {
    return { action: 'deep-inspect', reason: 'Conversation not in visible sidebar', conv: null };
  }

  if (conv.status === 'needs-attention') {
    return {
      action: 'classified',
      conv,
      result: {
        state: 'blocked',
        isApproval: true,
        reason: `Gemini App waiting for approval in background (${conv.title || conversationId})`,
      },
    };
  }

  if (conv.status === 'working') {
    if (nowMs - lastDeepInspectAt >= deepInspectIntervalMs) {
      return { action: 'deep-inspect', reason: 'Periodic background health check', conv };
    }
    return {
      action: 'classified',
      conv,
      result: {
        state: 'working',
        reason: `Running in background (${conv.title || conversationId})`,
      },
    };
  }

  return {
    action: 'deep-inspect',
    reason: `Sidebar status=${conv.status}`,
    conv,
  };
}

export function buildApprovalCardKey(conversationId, approvalPrompt = null, approvalButtons = []) {
  const convKey = conversationId || 'active';
  const promptPart = approvalPrompt || '';
  const buttonsPart = Array.isArray(approvalButtons) ? approvalButtons.join(',') : '';
  return `${convKey}|${promptPart}|${buttonsPart}`;
}

export function stepAutoApprove({
  cls,
  conversationId = null,
  state = { lastAutoApproveKey: null, autoApproveAttempts: 0 },
  maxAttempts = 2,
  decision = AUTO_APPROVE_DECISION,
  restoreFocus = true,
  approveFn = approveGemini,
}) {
  const nextState = {
    lastAutoApproveKey: state?.lastAutoApproveKey || null,
    autoApproveAttempts: state?.autoApproveAttempts || 0,
  };

  if (!cls || !cls.isApproval) {
    return {
      outcome: 'blocked',
      reportState: 'blocked',
      reportMessage: cls?.reason || 'Blocked',
      shouldNotify: true,
      nextState,
    };
  }

  const convKey = conversationId || 'active';
  const coarseKey = `${convKey}||`;
  const incomingKey = buildApprovalCardKey(conversationId, cls.approvalPrompt, cls.approvalButtons);
  const prevKey = nextState.lastAutoApproveKey;

  if (!prevKey) {
    nextState.lastAutoApproveKey = incomingKey;
    nextState.autoApproveAttempts = 0;
  } else if (prevKey === incomingKey) {
    // Same approval card; preserve attempt counter
  } else if (prevKey === coarseKey && incomingKey.startsWith(`${convKey}|`)) {
    // Transitioned from background coarse key to foreground concrete card; preserve attempt counter
    nextState.lastAutoApproveKey = incomingKey;
  } else if (incomingKey === coarseKey && prevKey.startsWith(`${convKey}|`)) {
    // Same conversation moved back to background; preserve concrete key & attempt counter
  } else {
    // New approval card or different conversation; reset attempts
    nextState.lastAutoApproveKey = incomingKey;
    nextState.autoApproveAttempts = 0;
  }

  if (nextState.autoApproveAttempts < maxAttempts) {
    nextState.autoApproveAttempts += 1;
    try {
      const res = approveFn({
        decision,
        conversationId,
        restoreFocus,
      });
      if (res && res.ok && res.cleared) {
        return {
          outcome: 'approved',
          reportState: 'working',
          reportMessage: `Auto-approved (${res.matchedButton || decision}); resuming in Gemini App`,
          shouldNotify: false,
          res,
          nextState: { lastAutoApproveKey: null, autoApproveAttempts: 0 },
        };
      }
      if (
        nextState.lastAutoApproveKey === coarseKey &&
        res &&
        (res.approvalPrompt || (Array.isArray(res.availableButtons) && res.availableButtons.length > 0))
      ) {
        nextState.lastAutoApproveKey = buildApprovalCardKey(conversationId, res.approvalPrompt, res.availableButtons);
      }
      const errMsg = res?.error || 'unknown';
      if (nextState.autoApproveAttempts < maxAttempts) {
        return {
          outcome: 'retrying',
          reportState: 'working',
          reportMessage: `Retrying auto-approve (${nextState.autoApproveAttempts}/${maxAttempts})...`,
          shouldNotify: false,
          error: errMsg,
          attempt: nextState.autoApproveAttempts,
          maxAttempts,
          nextState,
        };
      }
      return {
        outcome: 'blocked',
        reportState: 'blocked',
        reportMessage: cls.reason,
        shouldNotify: true,
        error: errMsg,
        attempt: nextState.autoApproveAttempts,
        maxAttempts,
        nextState,
      };
    } catch (err) {
      const errMsg = err?.message || String(err);
      if (nextState.autoApproveAttempts < maxAttempts) {
        return {
          outcome: 'retrying',
          reportState: 'working',
          reportMessage: `Retrying auto-approve (${nextState.autoApproveAttempts}/${maxAttempts})...`,
          shouldNotify: false,
          error: errMsg,
          attempt: nextState.autoApproveAttempts,
          maxAttempts,
          nextState,
        };
      }
      return {
        outcome: 'blocked',
        reportState: 'blocked',
        reportMessage: cls.reason,
        shouldNotify: true,
        error: errMsg,
        attempt: nextState.autoApproveAttempts,
        maxAttempts,
        nextState,
      };
    }
  }

  return {
    outcome: 'blocked',
    reportState: 'blocked',
    reportMessage: cls.reason,
    shouldNotify: true,
    nextState,
  };
}

/**
 * Runs an interactive bridge daemon inside a Herdr pane.
 *
 * Coordinator agents (e.g. agy Neon) can treat this pane like any native Herdr agent:
 *   herdr agent prompt gemini-worker "请执行 docs/task-foo.md" --wait
 *   herdr agent wait gemini-worker
 *   herdr agent read gemini-worker
 */
export async function runHerdrAgent({
  workspace,
  agentName = null,
  mode = 'auto',
  startNew = false,
  ensureTaskMode = true,
  targetModel = null,
  requireModel = null,
  trustFolder = true,
  submit = true,
  restoreFocus = true,
  direct = false,
  completion = 'hybrid', // 'receipt' | 'ui' | 'hybrid'
  timeoutSec = 900,
  pollMs = 1500,
  deepInspectIntervalMs = 45000,
  mention = '',
}) {
  const ws = path.resolve(workspace);
  const ctx = getHerdrContext();
  if (!direct) initProtocolDir(ws);

  const reporter = new HerdrReporter({
    paneId: ctx.paneId,
    enabled: ctx.inHerdr,
  });

  let busy = false;
  let forceDone = false;
  let activeConversationId = null;
  let reportErrorLogged = false;

  const safeReportState = (state, message) => {
    const res = reporter.reportState(state, message);
    if (res && !res.skipped && res.ok === false) {
      if (!reportErrorLogged) {
        reportErrorLogged = true;
        console.log(`[gtask] [warn] herdr report-agent failed: ${res.stderr || res.stdout || `exit ${res.code}`}`);
      }
    } else if (res && res.ok) {
      reportErrorLogged = false;
    }
    return res;
  };

  const cleanup = () => {
    reporter.release();
  };
  process.on('SIGINT', () => {
    console.log('\n[gtask] Shutting down and releasing Herdr agent...');
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  // Register as an idle agent immediately
  safeReportState('idle', `Ready (${path.basename(ws)})`);
  reporter.reportMetadata({
    title: `Gemini: ${path.basename(ws)}`,
    displayAgent: 'Gemini App',
  });
  if (agentName) {
    reporter.renameAgent(agentName);
  }

  let initialUi = null;
  try {
    initialUi = inspectGemini();
  } catch (err) {
    initialUi = { error: err.message };
  }

  console.log('============================================================');
  console.log(' gtask herdr-agent — Gemini Mac App Bridge Worker');
  console.log('============================================================');
  console.log(`Workspace     : ${ws}`);
  console.log(`Herdr pane    : ${ctx.inHerdr ? `${ctx.paneId} (active)` : '(standalone mode, HERDR_ENV!=1)'}`);
  if (agentName) console.log(`Agent name    : ${agentName}`);
  console.log(`Delivery      : mode=${mode}, new=${startNew}, submit=${submit}, completion=${completion}, bypass=on (${AUTO_APPROVE_DECISION})`);
  if (initialUi && !initialUi.error) {
    console.log(`Gemini window : ${initialUi.windowTitle || '(none)'}`);
    const modelPolicy = targetModel ? `target=${targetModel}` : requireModel ? `required=${requireModel}` : 'auto-check disabled';
    console.log(`Active model  : ${initialUi.selectedModel || '(unknown)'} (${modelPolicy})`);
    console.log(`Folder chip   : ${initialUi.attachedContext || '(none detected)'}`);
    if (initialUi.attachedContext && initialUi.attachedContext !== path.basename(ws)) {
      console.log(`[warn] Gemini has "${initialUi.attachedContext}" attached, workspace is "${path.basename(ws)}".`);
    }
  }
  console.log('Commands      : type any prompt (or "@image ref.png @file path/to/plan.md"), /status, /inspect, /done, /quit');
  console.log('============================================================\n');

  function handleImmediateControl(rawLine) {
    const trimmed = rawLine.trim();
    if (!trimmed) return true;

    if (trimmed === '/quit' || trimmed === '/exit') {
      cleanup();
      process.exit(0);
    }
    if (trimmed === '/inspect') {
      try {
        console.log(JSON.stringify(inspectGemini(), null, 2));
      } catch (err) {
        console.log(`[gtask] [warn] /inspect failed: ${err.message}`);
      }
      return true;
    }
    if (trimmed === '/status') {
      console.log(
        `[gtask] busy=${busy}, conversation=${activeConversationId || 'n/a'}, bypass=on, lastState=${reporter.lastState}, msg=${reporter.lastMessage}`
      );
      return true;
    }
    if (trimmed === '/done') {
      forceDone = true;
      console.log('[gtask] Manual completion override signaled.');
      return true;
    }
    return false;
  }

  async function executePrompt(rawLine) {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    if (handleImmediateControl(trimmed)) return;

    if (busy) {
      console.log('[gtask] Busy with an active task; ignoring concurrent input.');
      return;
    }

    busy = true;
    forceDone = false;
    activeConversationId = null;

    // Report working IMMEDIATELY (<100ms) so `herdr agent prompt --wait` observes `working` well within 5000ms
    const taskId = generateTaskId(agentName || 'gemini');
    safeReportState('working', `Dispatching ${taskId} to Gemini App`);
    console.log(`\n[gtask] >>> Received prompt -> task=${taskId}`);

    try {
      const { promptText, attachFiles: inlineAttachments } = parseAttachmentDirectives(trimmed, ws);
      let body = promptText;
      let frontmatterAttachments = [];
      if (promptText.startsWith('@file ')) {
        const rawFile = promptText.slice(6).trim().replace(/^["']|["']$/g, '');
        const filePath = path.resolve(ws, rawFile);
        body = fs.readFileSync(filePath, 'utf8');
        frontmatterAttachments = parseFrontmatterAttachments(body, ws);
        console.log(`[gtask] Loaded prompt from file: ${filePath}`);
      }
      const attachFiles = [...new Set([...inlineAttachments, ...frontmatterAttachments])];
      if (!body.trim() && attachFiles.length === 0) {
        throw new Error('Empty prompt after parsing attachment directives');
      }
      if (attachFiles.length > 0) {
        console.log(`[gtask] Attachments  : ${attachFiles.join(', ')}`);
      }

      let baselineCopyCount = 0;
      let baselineFailedCount = 0;
      try {
        const pre = inspectGemini();
        baselineCopyCount = pre.copyButtonCount || 0;
        baselineFailedCount = pre.failedTurnErrorCount || 0;
      } catch (_) {}

      let brief = null;
      let triggerPrompt = body;
      if (!direct) {
        brief = writeTaskBrief({
          workspace: ws,
          taskId,
          title: taskId,
          body,
        });
        triggerPrompt = buildDispatchPrompt({
          workspace: ws,
          inboxRel: brief.inboxRel,
          inboxAbs: brief.inboxAbs,
          doneRel: brief.doneRel,
          mentionPrefix: mention,
        });
        console.log(`[gtask] Wrote brief  : ${brief.inboxAbs}`);
        console.log(`[gtask] Expecting    : ${brief.doneAbs}`);
      }

      const delivery = sendToGemini({
        prompt: triggerPrompt,
        mode,
        startNew,
        ensureTaskMode,
        targetModel,
        requireModel,
        workspace: ws,
        trustFolder,
        attachFiles,
        submit,
        restoreFocus,
      });
      const conversationId = delivery.conversationId || null;
      activeConversationId = conversationId;
      console.log(
        `[gtask] Dispatched   : mode=${delivery.mode}, backend=${delivery.backend || 'n/a'}, model=${delivery.selectedModel || 'n/a'} (${delivery.modelAction || 'n/a'}), conversation=${conversationId || 'n/a'}, folder=${delivery.attachedFolder || 'n/a'} (${delivery.folderAction || 'n/a'}), attachments=${(delivery.attachedFiles || []).join(',') || 'none'}, pasted=${delivery.pastedLength ?? 'n/a'}, submitted=${delivery.submitted}`
      );
      if (startNew) {
        baselineCopyCount = 0;
        baselineFailedCount = 0;
      }

      safeReportState('working', `Running ${taskId} in Gemini App`);

      const startedAt = Date.now();
      const deadline = startedAt + timeoutSec * 1000;
      let lastDeepInspectAt = startedAt;
      let lastFileSize = -1;
      let fileStableCount = 0;
      let uiSettledCount = 0;
      let notifiedApproval = false;
      let autoApproveState = { lastAutoApproveKey: null, autoApproveAttempts: 0 };
      let finalStatus = 'completed';
      let finalOutput = '';
      let completedBy = null;

      while (Date.now() < deadline) {
        if (forceDone) {
          completedBy = 'manual';
          finalOutput = '(Marked complete manually via /done)';
          break;
        }

        // 1. Check receipt file (.gtask/done/<taskId>.md)
        if (brief && completion !== 'ui' && fs.existsSync(brief.doneAbs)) {
          const st = fs.statSync(brief.doneAbs);
          if (st.size > 0) {
            if (st.size === lastFileSize) fileStableCount++;
            else {
              lastFileSize = st.size;
              fileStableCount = 0;
            }
            if (fileStableCount >= 1) {
              finalOutput = fs.readFileSync(brief.doneAbs, 'utf8');
              const m = finalOutput.match(/^status:\s*([a-zA-Z0-9_-]+)/m);
              if (m) finalStatus = m[1];
              completedBy = 'receipt';
              break;
            }
          }
        }

        // 2. Poll live Gemini Mac App AX state (read-only foreground check, or ID-scoped background switch)
        try {
          const ui = inspectGemini();
          const nowMs = Date.now();
          const bgDecision = classifyBackgroundSidebarState(ui, conversationId, {
            nowMs,
            lastDeepInspectAt,
            deepInspectIntervalMs,
          });

          let cls;
          let inspectedUi = ui;
          if (bgDecision.action === 'classified') {
            cls = bgDecision.result;
          } else if (bgDecision.action === 'deep-inspect') {
            inspectedUi = inspectConversation(conversationId);
            lastDeepInspectAt = Date.now();
            cls = classifyUiState(inspectedUi, { baselineCopyCount, baselineFailedCount });
          } else {
            lastDeepInspectAt = nowMs;
            cls = classifyUiState(ui, { baselineCopyCount, baselineFailedCount });
          }

          if (cls.state === 'failed') {
            finalStatus = 'failed';
            finalOutput = cls.reason;
            completedBy = 'ui-error';
            break;
          } else if (cls.state === 'blocked') {
            const step = stepAutoApprove({
              cls,
              conversationId,
              state: autoApproveState,
              maxAttempts: 2,
              decision: AUTO_APPROVE_DECISION,
              restoreFocus,
              approveFn: approveGemini,
            });
            autoApproveState = step.nextState;

            if (step.outcome === 'approved') {
              notifiedApproval = false;
              console.log(
                `[gtask] [AUTO-APPROVED] Pressed "${step.res?.matchedButton || AUTO_APPROVE_DECISION}"` +
                  `${step.res?.conversationId ? ` (${step.res.conversationId})` : ''}`
              );
              const promptSummary = step.res?.approvalPrompt || cls.approvalPrompt;
              if (promptSummary) {
                console.log(`[gtask] [APPROVAL] ${promptSummary}`);
              }
              safeReportState(step.reportState, step.reportMessage);
            } else if (step.outcome === 'retrying') {
              console.log(
                `[gtask] [warn] Auto-approve attempt ${step.attempt}/${step.maxAttempts} did not clear approval: ${step.error || 'unknown'}`
              );
              safeReportState(step.reportState, step.reportMessage);
            } else {
              if (step.error) {
                console.log(
                  `[gtask] [warn] Auto-approve attempt ${step.attempt}/${step.maxAttempts} failed: ${step.error}`
                );
              }
              safeReportState(step.reportState, step.reportMessage);
              if (step.shouldNotify && !notifiedApproval) {
                notifiedApproval = true;
                console.log(`[gtask] [BLOCKED] ${cls.reason}${conversationId ? ` (${conversationId})` : ''}`);
                if (cls.approvalPrompt) {
                  console.log(`[gtask] [APPROVAL] ${cls.approvalPrompt}`);
                }
                const notifyBody = cls.approvalPrompt ? `${cls.reason}\n${cls.approvalPrompt}` : cls.reason;
                reporter.notify('Gemini 需要处理', notifyBody, 'request');
              }
            }
            uiSettledCount = 0;
          } else if (cls.state === 'ui-settled') {
            autoApproveState = { lastAutoApproveKey: null, autoApproveAttempts: 0 };
            if (notifiedApproval) {
              console.log('[gtask] [RESUMED] Approval cleared; continuing execution...');
              notifiedApproval = false;
            }
            uiSettledCount++;
            safeReportState('working', `Gemini replied, waiting for settle (${uiSettledCount}/3)`);
            // In 'ui' or 'direct' mode, settle after 3 consecutive ui-settled polls (~4.5s)
            if ((completion === 'ui' || direct) && uiSettledCount >= 3) {
              completedBy = 'ui';
              try {
                finalOutput = readLastResponse({ viaCopy: true, conversationId }).text;
              } catch (_) {
                finalOutput = inspectedUi.latestResponsePreview || '(Response completed in Gemini App)';
              }
              break;
            }
          } else {
            autoApproveState = { lastAutoApproveKey: null, autoApproveAttempts: 0 };
            if (notifiedApproval) {
              console.log('[gtask] [RESUMED] Approval cleared; continuing execution...');
              notifiedApproval = false;
            }
            uiSettledCount = 0;
            safeReportState('working', `${cls.reason} (${Math.round((Date.now() - startedAt) / 1000)}s)`);
          }
        } catch (err) {
          console.log(`[gtask] [warn] AX poll failed: ${err.message}`);
        }

        await sleep(pollMs);
      }

      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      if (!completedBy) {
        finalStatus = 'timeout';
        console.log(`\n=== GTASK TIMEOUT: ${taskId} (${elapsedSec}s) ===`);
        safeReportState('idle', `Timed out: ${taskId}`);
        reporter.notify('Gemini 任务超时', `${taskId} (${elapsedSec}s)`, 'request');
      } else {
        console.log(`\n=== GTASK RESULT: ${taskId} (status=${finalStatus}, via=${completedBy}, ${elapsedSec}s) ===`);
        console.log(finalOutput.trim());
        console.log('=== END GTASK RESULT ===\n');
        safeReportState('idle', `Completed ${taskId} (${finalStatus})`);
        reporter.notify('Gemini 任务完成', `${taskId} (${finalStatus}, ${elapsedSec}s)`, 'done');
      }
    } catch (err) {
      console.error(`[gtask] Task ${taskId} failed: ${err.message}`);
      safeReportState('idle', `Error: ${err.message.slice(0, 80)}`);
    } finally {
      busy = false;
      activeConversationId = null;
    }
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
  });

  if (process.stdin.isTTY) {
    rl.setPrompt('gtask> ');
    rl.prompt();
  }

  // Control commands (/status, /inspect, /done, /quit) execute immediately even while a task is running.
  // Normal prompt lines execute sequentially via `chain` so queued tasks do not overlap.
  let chain = Promise.resolve();
  rl.on('line', (line) => {
    if (handleImmediateControl(line)) {
      if (process.stdin.isTTY && !busy) rl.prompt();
      return;
    }
    chain = chain.then(async () => {
      await executePrompt(line);
      if (process.stdin.isTTY) rl.prompt();
    });
  });

  rl.on('close', () => {
    chain.then(() => {
      cleanup();
      process.exit(0);
    });
  });
}
