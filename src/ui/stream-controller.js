// In-flight model deltas are presentation-only. The harness owns the final
// envelope, provider history, and tool execution.
const STREAM_TIMEOUT_MS = 15 * 60 * 1000;

export function createStreamController({ onChange }) {
  let conversationId = null;
  let phase = 'idle';
  let round = null;
  let text = '';
  let reasoning = '';

  function publish() {
    onChange({ conversationId, phase, text, reasoning });
  }

  function clearRound() {
    round = null;
    text = '';
    reasoning = '';
  }

  function receive(current, event) {
    if (round !== current || (current.signal.aborted && event.type !== 'abort')) return;
    switch (event.type) {
      case 'text_delta':
        text += event.delta;
        break;
      case 'reasoning_delta':
        reasoning += event.delta;
        break;
      case 'tool_call_start':
      case 'tool_call_delta':
      case 'tool_call_done':
        phase = 'tool-calling';
        break;
      case 'error':
        phase = 'error';
        break;
      case 'abort':
        phase = 'aborting';
        break;
      default:
        // Usage and finish are carried by the final envelope.
        return;
    }
    publish();
  }

  function call(invoke, body, opts) {
    if (conversationId == null || !opts?.signal || opts.signal.aborted || opts.stream === false) {
      return invoke(body, opts);
    }
    clearRound();
    const current = { signal: opts.signal };
    round = current;
    phase = 'streaming';
    publish();
    return invoke(body, {
      ...opts,
      stream: true,
      timeoutMs: opts.timeoutMs ?? STREAM_TIMEOUT_MS,
      onDelta: (event) => receive(current, event),
    });
  }

  function publishPartial(project) {
    if (reasoning) project({ type: 'reasoning', content: reasoning, partial: true });
    if (text) project({ type: 'assistant_text', content: text, partial: true });
    clearRound();
  }

  function project(conversation, event, apply) {
    if (event.type === 'task_start') {
      clearRound();
      conversationId = conversation.id;
      if (phase !== 'aborting') phase = 'idle';
    }
    if (conversationId === conversation.id) {
      switch (event.type) {
        case 'task_start':
          break;
        case 'reasoning':
          reasoning = '';
          break;
        case 'assistant_text':
          text = '';
          break;
        case 'tool_call':
          // A textual tool call can look like assistant text until the
          // harness classifies the final envelope. Replace that preview.
          clearRound();
          phase = 'tool-calling';
          break;
        case 'error':
          publishPartial(apply);
          phase = 'error';
          break;
        case 'task_end':
          if (['cancelled', 'session_changed', 'error', 'interrupted', 'persistence_error'].includes(event.reason)) {
            publishPartial(apply);
          }
          clearRound();
          conversationId = null;
          phase = phase === 'error' || event.reason === 'persistence_error' ? 'error' : 'idle';
          break;
        default:
          return apply(event);
      }
      publish();
    }
    return apply(event);
  }

  function cancel(task, session) {
    if (!task || task.signal.aborted) return;
    phase = 'aborting';
    publish();
    task.cancel('user');
    // Test/standalone sessions may own a separate controller.
    if (session.task) session.cancel();
  }

  function settle() {
    // A task can settle during preparation, before a conversation is bound.
    if (phase === 'aborting') {
      phase = 'idle';
      publish();
    }
  }

  return { call, project, cancel, settle };
}
