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

const LEGACY_MODEL_REQUEST_PREFIX = "\u6a21\u578b\u8c03\u7528\u5931\u8d25: ";
const LEGACY_NO_VISIBLE_TEXT = "\u54cd\u5e94\u4e2d\u6ca1\u6709\u53ef\u89c1\u6587\u672c\u5185\u5bb9\uff08";
const LEGACY_BUDGET_LIMIT = "\u5df2\u8fbe\u5230\u672c\u4efb\u52a1\u7684\u5de5\u5177\u8c03\u7528\u4e0a\u9650\uff08";
const LEGACY_MODEL_ERRORS = new Map([
  ["\u54cd\u5e94\u4e0d\u662f JSON", "The provider response was not valid JSON."],
  ["\u54cd\u5e94\u683c\u5f0f\u4e0d\u7b26\u5408\u9884\u671f", "The provider returned an unexpected response format."],
  ["\u54cd\u5e94\u4e2d\u6ca1\u6709\u53ef\u89c1\u6587\u672c\u5185\u5bb9", "The provider returned no visible text."],
  ["\u6a21\u578b\u5728\u751f\u6210\u53ef\u89c1\u56de\u7b54\u524d\u8fbe\u5230 token \u4e0a\u9650\uff08finish_reason: length\uff09", "The model reached its output limit before returning visible text."],
  ["\u6a21\u578b\u5728\u751f\u6210\u53ef\u89c1\u56de\u7b54\u524d\u8fbe\u5230 token \u4e0a\u9650\uff08stop_reason: max_tokens\uff09", "The model reached its output limit before returning visible text."],
  ["\u8fde\u63a5\u5931\u8d25", "Could not connect to the provider."],
]);

export function taskNoticeMessage({ kind, code, message = '', modelFailure }) {
  if (Object.hasOwn(LEGACY_TASK_NOTICES, code)) return LEGACY_TASK_NOTICES[code];
  if (code === 'model_call_failed') {
    const legacyPrefix = message.startsWith(LEGACY_MODEL_REQUEST_PREFIX);
    const detail = legacyPrefix ? message.slice(LEGACY_MODEL_REQUEST_PREFIX.length) : message;
    if (!modelFailure && !legacyPrefix && !HAN.test(detail)) return detail;
    return 'Model request failed. ' + modelErrorMessage({ ...modelFailure, message: detail });
  }
  if (code === 'budget_exhausted') {
    const legacyLimit = message.startsWith(LEGACY_BUDGET_LIMIT)
      ? message.slice(LEGACY_BUDGET_LIMIT.length).match(/^\d+(?= )/)?.[0]
      : null;
    const count = legacyLimit ? ' of ' + legacyLimit + ' calls' : '';
    return 'The task reached its tool call limit' + count + '. Select Continue to resume, or raise the limit in Settings.';
  }
  if (!HAN.test(message)) return message;
  return kind === 'error' ? 'An error occurred while running the task.' : 'The task reported an unspecified issue.';
}

export function modelErrorMessage({ name, status, message = '' } = {}) {
  // Historical Harness events contain only a message. Accept an explicit
  // HTTP status at the start of that text without classifying its prose.
  const structuredStatus = Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
  const legacyHttp = !name || name === 'HttpError' || structuredStatus !== null
    ? message.match(/^HTTP ([1-5]\d{2})(?=$|[\s:,\uff0c.\uff08])/) : null;
  const httpStatus = structuredStatus ?? (legacyHttp ? Number(legacyHttp[1]) : null);
  if (httpStatus) {
    if (name === 'BodyReadError') return 'Could not read the provider response after HTTP ' + httpStatus + '.';
    const detail = message.slice(legacyHttp?.[0].length ?? 0).replace(/^[\s:,\uff0c.]+/, '');
    const summary = 'The provider returned HTTP ' + httpStatus + '.';
    return detail && !HAN.test(detail) ? summary + ' ' + detail : summary;
  }
  // The current adapters use ParseError for both built-in and provider
  // messages. Only exact built-in strings carry specific meanings here.
  if (!name || name === 'ParseError' || name === 'Error') {
    const known = LEGACY_MODEL_ERRORS.get(message);
    if (known) return known;
    if (message.startsWith(LEGACY_NO_VISIBLE_TEXT)
      && /^(?:finish_reason|stop_reason): [a-z][a-z0-9_]*\uff09$/.test(message.slice(LEGACY_NO_VISIBLE_TEXT.length))) {
      return 'The provider returned no visible text.';
    }
  }
  if (name === 'TimeoutError') return 'The model request timed out.';
  if (message && !HAN.test(message)) return message;
  return 'The model request could not be completed.';
}
