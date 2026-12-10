import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pausedTaskMessage, toolResultPresentation } from '../src/ui/timeline-presentation.js';

test('a nonzero bash exit is a failure with its numeric exit label', () => {
  assert.deepEqual(toolResultPresentation({
    tool: 'bash', state: 'done', result: { success: true, exitCode: 2 },
  }), { failed: true, exitCodeLabel: 'exit 2' });
});

test('a failed tool without an exit code never gets a success marker', () => {
  assert.deepEqual(toolResultPresentation({
    tool: 'bash', state: 'failed', result: { success: false },
  }), { failed: true, exitCodeLabel: null });
});

test('zero-exit bash and other successful tools remain successful', () => {
  assert.deepEqual(toolResultPresentation({
    tool: 'bash', state: 'done', result: { success: true, exitCode: 0 },
  }), { failed: false, exitCodeLabel: null });
  assert.deepEqual(toolResultPresentation({
    tool: 'other', state: 'done', result: { success: true, exitCode: 2 },
  }), { failed: false, exitCodeLabel: null });
});

test('paused task reasons have specific timeline copy', () => {
  assert.equal(pausedTaskMessage('budget_exhausted'), 'The tool call limit was reached.');
  assert.equal(pausedTaskMessage('consecutive_errors_paused'), 'Paused after 20 consecutive tool errors.');
});
