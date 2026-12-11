import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pausedTaskMessage, modelErrorMessage, taskNoticeMessage, toolResultPresentation } from '../src/ui/timeline-presentation.js';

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

test('translates legacy session and tool limit notices at display time', () => {
  assert.equal(taskNoticeMessage({ code: 'session_changed', message: '会话已切换，丢弃本次任务的后续结果。' }),
    'The conversation changed. Subsequent results from this task were discarded.');
  assert.match(taskNoticeMessage({ code: 'budget_exhausted', message: '已达到本任务的工具调用上限（8 次），任务已暂停。' }),
    /8 calls\. Select Continue/);
  assert.equal(taskNoticeMessage({ code: 'external', message: '用户的文件名' }), '用户的文件名');
});

test('translates legacy model errors and preserves HTTP details and token guidance', () => {
  assert.equal(modelErrorMessage('响应不是 JSON'), 'The provider response was not valid JSON.');
  assert.equal(taskNoticeMessage({ code: 'model_call_failed', message: '模型调用失败: HTTP 400（当前 max_tokens=123，可能超出该模型的上限，请在设置中调低）' }),
    'Model request failed: HTTP 400 Try lowering Max output tokens (currently 123) in Settings.');
});
