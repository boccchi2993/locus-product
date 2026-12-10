import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODEL_PRESETS, modelProviderPreset } from '../src/ui/model-presets.js';

test('provider presets do not impose model-specific max token values', () => {
  assert.equal(MODEL_PRESETS.openai.model, 'gpt-4.1-mini');
  assert.equal(MODEL_PRESETS.anthropic.model, 'claude-haiku-4-5-20251001');
  for (const preset of Object.values(MODEL_PRESETS)) {
    assert.equal(Object.hasOwn(preset, 'maxTokens'), false);
  }
});

test('provider selection continues to recognize model endpoint presets', () => {
  assert.equal(modelProviderPreset({ apiBase: MODEL_PRESETS.openai.apiBase, dialect: 'openai' }), 'openai');
  assert.equal(modelProviderPreset({ apiBase: MODEL_PRESETS.anthropic.apiBase, dialect: 'anthropic' }), 'anthropic');
});
