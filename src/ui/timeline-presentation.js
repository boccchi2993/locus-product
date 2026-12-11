const SHELL_TOOLS = new Set(['bash', 'cloud_bash']);

export function toolResultPresentation(item) {
  const result = item && item.result;
  if (!result) {
    return { failed: item?.state === 'failed', exitCodeLabel: null };
  }

  const shellTool = SHELL_TOOLS.has(item.tool);
  const hasExitCode = Number.isInteger(result.exitCode);
  const nonzeroExit = shellTool && hasExitCode && result.exitCode !== 0;
  return {
    failed: item.state === 'failed' || result.success !== true || nonzeroExit,
    exitCodeLabel: nonzeroExit ? 'exit ' + result.exitCode : null,
  };
}

export function pausedTaskMessage(reason) {
  if (reason === 'budget_exhausted') return 'The tool call limit was reached.';
  if (reason === 'consecutive_errors_paused') return 'Paused after 20 consecutive tool errors.';
  return 'This task is paused.';
}

const HAN = /\p{Script=Han}/u;

// The pinned Harness supplies some first-party notices in Chinese. Localize
// known notice codes at display time so saved conversations use the same copy.
const LEGACY_TASK_NOTICES = {
  session_changed: 'The conversation changed. Subsequent results from this task were discarded.',
  task_cancelled: 'The task was cancelled. No further results will be applied.',
  task_cancelled_committed: 'The task was cancelled. Changes already made were kept.',
  consecutive_errors_paused: 'The task paused after consecutive tool errors. Select Continue to resume.',
  tool_budget_renewal_repeated: 'The task stopped after repeated renewal requests were denied.',
  image_gate_failed: 'Locus could not check whether the model supports images.',
  image_capability_cancelled: 'The image capability check was cancelled. The image was not sent.',
  model_truncated: 'The model reached its output limit. Some content may be missing.',
  answer_truncated: 'The answer reached the output limit. Ask the model to continue or narrow the task.',
  persistence_write_failed: 'The task could not finish because Locus could not save its progress.',
  task_cleanup_failed: 'The task ended, but cleanup failed.',
  task_aftermath_failed: 'A follow-up step failed after the task ended.',
};

export function taskNoticeMessage({ code, message = '' }) {
  if (!HAN.test(message)) return message;
  if (code === 'model_call_failed') {
    const detail = message.replace(/^[\p{Script=Han}]+:\s*/u, '');
    return 'Model request failed: ' + modelErrorMessage(detail);
  }
  if (code === 'budget_exhausted') {
    const limit = message.match(/\d+/)?.[0];
    const count = limit ? ' of ' + limit + ' calls' : '';
    return 'The task reached its tool call limit' + count + '. Select Continue to resume, or raise the limit in Settings.';
  }
  return Object.hasOwn(LEGACY_TASK_NOTICES, code) ? LEGACY_TASK_NOTICES[code] : message;
}

export function modelErrorMessage(message) {
  const limit = message.match(/\uff08[\p{Script=Han}]+\s+max_tokens=(\d+)[^\uff09]*\uff09$/u);
  if (limit) {
    const detail = message.slice(0, limit.index);
    return modelErrorMessage(detail) + ' Try lowering Max output tokens (currently ' + limit[1] + ') in Settings.';
  }
  if (!HAN.test(message)) return message;
  if (/max_tokens|finish_reason: length/.test(message)) return 'The model reached its output limit before returning a visible answer.';
  if (/\bJSON\b/.test(message)) return 'The provider response was not valid JSON.';
  return 'The provider could not return a usable response. Check the model and endpoint in Settings.';
}
