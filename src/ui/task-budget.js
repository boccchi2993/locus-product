export const TOOL_RENEWAL_DEFAULTS = { limitRenewals: false, maxRenewals: 2 };

export function toolRenewalSettings(settings) {
  const value = settings.maxRenewals;
  const maxRenewals = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return {
    limitRenewals: settings.limitRenewals === true || settings.limitRenewals === 'true' || settings.limitRenewals === '1',
    maxRenewals: Number.isSafeInteger(maxRenewals) && maxRenewals > 0 ? maxRenewals : TOOL_RENEWAL_DEFAULTS.maxRenewals,
  };
}

export function pausedTaskReason(reason) {
  return reason === 'budget_exhausted' || reason === 'consecutive_errors_paused' ? reason : null;
}

export const CONTINUE_PAUSED_TASK = 'Continue the task from where it paused. '
  + 'Use the results already in this conversation and ask before repeating any write with an unknown outcome.';
