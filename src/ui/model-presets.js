// Provider presets intentionally omit maxTokens. Model output ceilings vary;
// leaving the setting unset lets each provider apply its native/safe limit.
export const MODEL_PRESETS = {
  deepseek: { label: 'DeepSeek', apiBase: 'https://api.deepseek.com/anthropic', dialect: 'anthropic', model: 'deepseek-flash' },
  openai: { label: 'OpenAI', apiBase: 'https://api.openai.com/v1', dialect: 'openai', model: 'gpt-4.1-mini' },
  anthropic: { label: 'Anthropic', apiBase: 'https://api.anthropic.com', dialect: 'anthropic', model: 'claude-haiku-4-5-20251001' },
};

export function modelProviderPreset(settings) {
  const base = settings.apiBase.trim().replace(/\/+$/, '');
  return Object.keys(MODEL_PRESETS).find((id) => {
    const preset = MODEL_PRESETS[id];
    return base === preset.apiBase && (settings.dialect === 'auto' || settings.dialect === preset.dialect);
  }) || 'custom';
}
