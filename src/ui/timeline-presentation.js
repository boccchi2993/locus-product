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
