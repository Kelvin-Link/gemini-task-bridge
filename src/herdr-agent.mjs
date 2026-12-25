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
import { inspectGemini, inspectConversation, sendToGemini, readLastResponse } from './ax.mjs';
import { HerdrReporter, getHerdrContext } from './herdr.mjs';

/**
 * Classifies Gemini Mac App UI state into Herdr's lifecycle model:
 *   working | blocked | idle
 */
export function classifyUiState(ui, { baselineCopyCount = 0, baselineFailedCount = 0 } = {}) {
  if (!ui || !ui.running) {
    return { state: 'blocked', reason: 'Gemini.app is not running' };
  }
  if (ui.needsApproval) {
    const btns = (ui.approvalButtons || []).join('/');
    return {
      state: 'blocked',
      reason: `Gemini App waiting for approval (${btns || 'action required'})`,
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
  if (!conversationId || !ui.activeConversationId || ui.activeConversationId === conversationId) {
    return { action: 'foreground' };
  }

  const conv = (ui.sidebarConversations || []).find((c) => c.id === conversationId) || null;
  if (!conv) {
    return { action: 'deep-inspect', reason: 'Conversation not in visible sidebar', conv: null };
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

/**
 * Runs an interactive bridge daemon inside a Herdr pane.
 *
 * Coordinator agents (e.g. agy) can treat this pane like any native Herdr agent:
 *   gtask herdr-prompt gemini-worker "@file docs/task-foo.md" --wait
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
  reporter.reportState('idle', `Ready (${path.basename(ws)})`);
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
  console.log(`Delivery      : mode=${mode}, new=${startNew}, submit=${submit}, completion=${completion}`);
  if (initialUi && !initialUi.error) {
    console.log(`Gemini window : ${initialUi.windowTitle || '(none)'}`);
    const modelPolicy = targetModel ? `target=${targetModel}` : requireModel ? `required=${requireModel}` : 'auto-check disabled';
    console.log(`Active model  : ${initialUi.selectedModel || '(unknown)'} (${modelPolicy})`);
    console.log(`Folder chip   : ${initialUi.attachedContext || '(none detected)'}`);
    if (initialUi.attachedContext && initialUi.attachedContext !== path.basename(ws)) {
      console.log(`[warn] Gemini has "${initialUi.attachedContext}" attached, workspace is "${path.basename(ws)}".`);
    }
  }
  console.log('Commands      : type any prompt (or "@image ref.png @file path/to/plan.md"), /status, /inspect, /quit');
  console.log('============================================================\n');

  async function executePrompt(rawLine) {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    if (trimmed === '/quit' || trimmed === '/exit') {
      cleanup();
      process.exit(0);
    }
    if (trimmed === '/inspect') {
      console.log(JSON.stringify(inspectGemini(), null, 2));
      return;
    }
    if (trimmed === '/status') {
      console.log(`[gtask] busy=${busy}, lastState=${reporter.lastState}, msg=${reporter.lastMessage}`);
      return;
    }
    if (trimmed === '/done') {
      forceDone = true;
      console.log('[gtask] Manual completion override signaled.');
      return;
    }

    if (busy) {
      console.log('[gtask] Busy with an active task; ignoring concurrent input.');
      return;
    }

    busy = true;
    forceDone = false;

    // Report working IMMEDIATELY (<100ms) so `herdr agent prompt --wait` observes `working` well within 5000ms
    const taskId = generateTaskId(agentName || 'gemini');
    reporter.reportState('working', `Dispatching ${taskId} to Gemini App`);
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
      console.log(
        `[gtask] Dispatched   : mode=${delivery.mode}, backend=${delivery.backend || 'n/a'}, model=${delivery.selectedModel || 'n/a'} (${delivery.modelAction || 'n/a'}), conversation=${conversationId || 'n/a'}, folder=${delivery.attachedFolder || 'n/a'} (${delivery.folderAction || 'n/a'}), attachments=${(delivery.attachedFiles || []).join(',') || 'none'}, pasted=${delivery.pastedLength ?? 'n/a'}, submitted=${delivery.submitted}`
      );
      if (startNew) {
        baselineCopyCount = 0;
        baselineFailedCount = 0;
      }

      reporter.reportState('working', `Running ${taskId} in Gemini App`);

      const startedAt = Date.now();
      const deadline = startedAt + timeoutSec * 1000;
      let lastDeepInspectAt = startedAt;
      let lastFileSize = -1;
      let fileStableCount = 0;
      let uiSettledCount = 0;
      let notifiedApproval = false;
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
            reporter.reportState('blocked', cls.reason);
            if (!notifiedApproval) {
              notifiedApproval = true;
              console.log(`[gtask] [BLOCKED] ${cls.reason}${conversationId ? ` (${conversationId})` : ''}`);
              reporter.notify('Gemini 需要操作/审批', cls.reason, 'request');
            }
            uiSettledCount = 0;
          } else if (cls.state === 'ui-settled') {
            notifiedApproval = false;
            uiSettledCount++;
            reporter.reportState('working', `Gemini replied, waiting for settle (${uiSettledCount}/3)`);
            // In 'ui' or 'hybrid' (direct) mode, settle after 3 polls (~4.5s) without planStatus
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
            notifiedApproval = false;
            uiSettledCount = 0;
            reporter.reportState('working', `${cls.reason} (${Math.round((Date.now() - startedAt) / 1000)}s)`);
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
        reporter.reportState('idle', `Timed out: ${taskId}`);
        reporter.notify('Gemini 任务超时', `${taskId} (${elapsedSec}s)`, 'request');
      } else {
        console.log(`\n=== GTASK RESULT: ${taskId} (status=${finalStatus}, via=${completedBy}, ${elapsedSec}s) ===`);
        console.log(finalOutput.trim());
        console.log('=== END GTASK RESULT ===\n');
        reporter.reportState('idle', `Completed ${taskId} (${finalStatus})`);
        reporter.notify('Gemini 任务完成', `${taskId} (${finalStatus}, ${elapsedSec}s)`, 'done');
      }
    } catch (err) {
      console.error(`[gtask] Task ${taskId} failed: ${err.message}`);
      reporter.reportState('idle', `Error: ${err.message.slice(0, 80)}`);
    } finally {
      busy = false;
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

  // Process lines sequentially so queued prompts don't overlap
  let chain = Promise.resolve();
  rl.on('line', (line) => {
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
