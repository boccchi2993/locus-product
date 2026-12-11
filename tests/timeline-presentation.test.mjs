import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocusProjector } from '../src/ui/projector.js';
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


test('stable task notice codes take priority and historical notices have neutral English fallback', () => {
  const sessionChanged = 'The conversation changed. Subsequent results from this task were discarded.';
  assert.equal(taskNoticeMessage({ kind: 'warning', code: 'session_changed', message: '会话已切换，丢弃本次任务的后续结果。' }), sessionChanged);
  assert.equal(taskNoticeMessage({ kind: 'warning', code: 'session_changed', message: 'Old English copy' }), sessionChanged);
  assert.equal(taskNoticeMessage({ kind: 'warning', message: '旧版提示，原因未知。' }), 'The task reported an unspecified issue.');
  assert.equal(taskNoticeMessage({ kind: 'error', code: 'legacy_unknown', message: '操作失败。' }), 'An error occurred while running the task.');
  assert.equal(taskNoticeMessage({ kind: 'warning', message: 'A saved English notice.' }), 'A saved English notice.');
  assert.match(taskNoticeMessage({ code: 'budget_exhausted', message: '已达到本任务的工具调用上限（8 次），任务已暂停。' }),
    /8 calls\. Select Continue/);
});

test('HTTP 400 request diagnostics retain status without guessing a response or output error', () => {
  for (const message of ['JSON 请求格式错误', '不支持 max_tokens 参数']) {
    assert.equal(modelErrorMessage({ name: 'HttpError', status: 400, message }), 'The provider returned HTTP 400.');
    assert.equal(taskNoticeMessage({ code: 'model_call_failed', message: '模型调用失败: HTTP 400，' + message }),
      'Model request failed. The provider returned HTTP 400.');
    assert.equal(taskNoticeMessage({ code: 'model_call_failed', modelFailure: { name: 'HttpError', status: 400 },
      message: '模型调用失败: ' + message }), 'Model request failed. The provider returned HTTP 400.');
  }
  assert.equal(modelErrorMessage({ name: 'HttpError', status: 422, message: 'Unsupported parameter max_tokens' }),
    'The provider returned HTTP 422. Unsupported parameter max_tokens');
  assert.equal(taskNoticeMessage({ code: 'model_call_failed',
    message: '模型调用失败: HTTP 400（当前 max_tokens=123，可能超出该模型的上限，请在设置中调低）' }),
    'Model request failed. The provider returned HTTP 400.');
});

test('exact built-in Harness response failures retain their meaning', () => {
  assert.equal(modelErrorMessage({ name: 'ParseError', message: '响应不是 JSON' }), 'The provider response was not valid JSON.');
  assert.equal(modelErrorMessage({ name: 'ParseError', message: '响应中没有可见文本内容（finish_reason: stop）' }),
    'The provider returned no visible text.');
  for (const reason of ['finish_reason: length', 'stop_reason: max_tokens']) {
    assert.equal(modelErrorMessage({ name: 'ParseError', message: '模型在生成可见回答前达到 token 上限（' + reason + '）' }),
      'The model reached its output limit before returning visible text.');
  }
  assert.equal(modelErrorMessage({ name: 'ParseError', message: '响应中的 JSON 有未知提示' }),
    'The model request could not be completed.');
  assert.equal(modelErrorMessage({ name: 'ParseError', message: 'HTTP 400，未知提示' }),
    'The model request could not be completed.');
  assert.equal(modelErrorMessage({ name: 'HttpError', status: 422, message: 'HTTP 400: Request rejected' }),
    'The provider returned HTTP 422. Request rejected');
  assert.equal(modelErrorMessage({ name: 'BodyReadError', status: 200, message: 'Connection interrupted' }),
    'Could not read the provider response after HTTP 200.');
});

test('the timeline projector retains structured model failure metadata', () => {
  const conversation = LocusProjector.createConversation('fixture');
  LocusProjector.projectEvent(conversation, { type: 'error', code: 'model_call_failed',
    modelFailure: { name: 'HttpError', status: 400 }, message: '错误的请求参数' });
  assert.equal(taskNoticeMessage(conversation.items[0]), 'Model request failed. The provider returned HTTP 400.');
});
