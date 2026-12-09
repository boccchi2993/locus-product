import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocusProjector } from '../src/ui/projector.js';
import { createStreamController } from '../src/ui/stream-controller.js';

function fixture() {
  let state;
  const events = [];
  const conv = LocusProjector.createConversation('one');
  const stream = createStreamController({ onChange: (next) => { state = next; } });
  function project(event, target = conv) {
    stream.project(target, event, (entry) => {
      events.push(entry);
      LocusProjector.projectEvent(target, entry);
    });
  }
  function start() {
    const controller = new AbortController();
    const request = stream.call((_body, opts) => opts, {}, { signal: controller.signal });
    assert.equal(request.signal, controller.signal);
    assert.equal(request.stream, true);
    assert.ok(request.timeoutMs > 30000);
    return { controller, delta: request.onDelta };
  }
  project({ type: 'task_start', input: 'question' });
  return { conv, events, project, start, stream, get state() { return state; } };
}

test('renders deltas immediately and commits the canonical answer only once', () => {
  const f = fixture();
  const { delta } = f.start();
  delta({ type: 'reasoning_delta', delta: 'think' });
  delta({ type: 'text_delta', delta: 'hel' });
  delta({ type: 'text_delta', delta: 'lo' });
  assert.equal(f.state.phase, 'streaming');
  assert.equal(f.state.reasoning, 'think');
  assert.equal(f.state.text, 'hello');
  assert.deepEqual(f.conv.items.map(({ kind }) => kind), ['user']);

  delta({ type: 'usage', usage: { inputTokens: 5 } });
  delta({ type: 'finish', stopReason: 'stop' });
  f.project({ type: 'reasoning', content: 'complete reasoning', presentation: 'summary' });
  f.project({ type: 'assistant_text', content: 'hello!' });
  f.project({ type: 'task_end', reason: 'completed' });
  assert.equal(f.state.phase, 'idle');
  assert.equal(f.state.text, '');
  assert.deepEqual(f.conv.items.map(({ content }) => content), ['question', 'complete reasoning', 'hello!']);
  assert.equal(f.conv.items[1].presentation, 'summary');
});

test('tool deltas only change presentation and a new request ignores callbacks from the old round', () => {
  const f = fixture();
  const { delta } = f.start();
  delta({ type: 'text_delta', delta: 'draft tool fence' });
  for (const type of ['tool_call_start', 'tool_call_delta', 'tool_call_done']) {
    delta({ type, index: 0, name: 'bash', delta: '{}' });
  }
  assert.equal(f.state.phase, 'tool-calling');
  assert.equal(f.conv.items.length, 1);
  f.project({ type: 'tool_call', tool: 'bash', input: 'pwd' });
  f.project({ type: 'tool_result', tool: 'bash', success: true, output: '/home' });
  assert.equal(f.state.text, '');
  const next = f.start();
  delta({ type: 'text_delta', delta: 'stale' });
  next.delta({ type: 'text_delta', delta: 'next' });
  assert.equal(f.state.text, 'next');
  assert.equal(f.conv.items.filter(({ kind }) => kind === 'tool').length, 1);
});

test('stopping aborts the task signal and persists visible output without late chunks', () => {
  const f = fixture();
  const { delta, controller } = f.start();
  delta({ type: 'reasoning_delta', delta: 'partial reasoning' });
  delta({ type: 'text_delta', delta: 'partial answer' });
  const task = { signal: controller.signal, cancel: (reason) => controller.abort(reason) };
  f.stream.cancel(task, {});
  assert.equal(f.state.phase, 'aborting');
  assert.equal(controller.signal.reason, 'user');
  delta({ type: 'text_delta', delta: ' late' });
  f.project({ type: 'task_end', reason: 'cancelled' });
  assert.equal(f.state.phase, 'idle');
  assert.deepEqual(f.conv.items.slice(1).map(({ partial, content }) => [partial, content]), [
    [true, 'partial reasoning'], [true, 'partial answer'],
  ]);
  assert.equal(f.events.filter(({ partial }) => partial).length, 2);
});

test('a failed response retains partial output and a different conversation cannot consume it', () => {
  const f = fixture();
  const { delta } = f.start();
  delta({ type: 'text_delta', delta: 'received before failure' });
  const other = LocusProjector.createConversation('two');
  f.project({ type: 'error', message: 'unrelated' }, other);
  assert.equal(f.state.text, 'received before failure');
  delta({ type: 'error' });
  f.project({ type: 'error', code: 'model_call_failed' });
  f.project({ type: 'task_end', reason: 'error' });
  assert.equal(f.state.phase, 'error');
  assert.equal(f.conv.items[1].content, 'received before failure');
  assert.deepEqual(f.conv.items.slice(1).map(({ kind }) => kind), ['assistant', 'error']);
});

test('a buffered response uses the final envelope without synthesizing a preview', () => {
  const f = fixture();
  const { delta } = f.start();
  delta({ type: 'finish', stopReason: 'stop' });
  f.project({ type: 'assistant_text', content: 'buffered' });
  f.project({ type: 'task_end', reason: 'completed' });
  assert.equal(f.conv.items[1].content, 'buffered');
  assert.equal(f.conv.items[1].partial, undefined);
});
