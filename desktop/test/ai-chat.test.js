'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ChatError,
  EFFORT_LEVELS,
  buildRequestBody,
  createSseParser,
  normalizeMessages,
  readApiBase,
  readApiKey,
  streamChatCompletion,
} = require('../ai-chat');

const MESSAGES = [{ role: 'user', content: 'What is 1 + 1?' }];

function sseResponse(chunks, status = 200) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function splitEvery(text, size) {
  const chunks = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}

test('reasoning levels map to the documented thinking parameters', () => {
  assert.deepEqual(EFFORT_LEVELS, ['off', 'low', 'high', 'max']);

  const off = buildRequestBody(MESSAGES, 'off');
  assert.deepEqual(off.thinking, { type: 'disabled' });
  assert.equal('reasoning_effort' in off, false);

  for (const effort of ['low', 'high', 'max']) {
    const body = buildRequestBody(MESSAGES, effort);
    assert.deepEqual(body.thinking, { type: 'enabled' });
    assert.equal(body.reasoning_effort, effort);
  }

  assert.equal(buildRequestBody(MESSAGES, 'high').model, 'deepseek-flash');
  assert.equal(buildRequestBody(MESSAGES, 'high').stream, true);
});

test('unknown reasoning levels are rejected', () => {
  assert.throws(() => buildRequestBody(MESSAGES, 'ultra'), (error) => {
    assert.ok(error instanceof ChatError);
    assert.equal(error.code, 'bad_request');
    return true;
  });
});

test('the base prompts are always included', () => {
  const withoutDrawing = buildRequestBody(MESSAGES, 'high');
  assert.equal(withoutDrawing.messages.length, 2);
  assert.equal(withoutDrawing.messages[0].role, 'system');
  assert.match(withoutDrawing.messages[0].content, /Probability Calculator/);
  assert.match(withoutDrawing.messages[0].content, /Interval/);
  assert.match(withoutDrawing.messages[0].content, /BinomialDist/);
  assert.match(withoutDrawing.messages[0].content, /Exam Calculation Steps/);
  assert.doesNotMatch(withoutDrawing.messages[0].content, /```geogebra/);
  assert.deepEqual(withoutDrawing.messages.slice(1), MESSAGES);
});

test('drawing appends the canvas contract to the system prompt', () => {
  const withDrawing = buildRequestBody(MESSAGES, 'high', {
    drawing: true,
    canvas: [{ name: 'A', type: 'point' }, { name: 'c', type: 'circle' }],
  });
  assert.equal(withDrawing.messages.length, 2);
  assert.equal(withDrawing.messages[0].role, 'system');
  assert.match(withDrawing.messages[0].content, /Probability Calculator/);
  assert.match(withDrawing.messages[0].content, /Exam Calculation Steps/);
  assert.match(withDrawing.messages[0].content, /```geogebra/);
  assert.match(withDrawing.messages[0].content, /A \(point\)/);
  assert.match(withDrawing.messages[0].content, /c \(circle\)/);
  assert.deepEqual(withDrawing.messages.slice(1), MESSAGES);

  const off = buildRequestBody(MESSAGES, 'high', {
    drawing: false,
    canvas: [{ name: 'A', type: 'point' }],
  });
  assert.equal(off.messages[0].role, 'system');
  assert.match(off.messages[0].content, /Probability Calculator/);
  assert.match(off.messages[0].content, /Exam Calculation Steps/);
  assert.doesNotMatch(off.messages[0].content, /A \(point\)/);
  assert.deepEqual(off.messages.slice(1), MESSAGES);
});

test('the exam-steps contract is the last rule in the system prompt', () => {
  const body = buildRequestBody(MESSAGES, 'high', {
    drawing: true,
    canvas: [],
  });
  const content = body.messages[0].content;
  const steps = content.indexOf('Exam Calculation Steps');
  assert.ok(steps > content.indexOf('Probability Calculator'));
  assert.ok(steps > content.indexOf('```geogebra'));
  assert.equal(content.indexOf('Exam Calculation Steps', steps + 1), -1);
});

test('messages must be a non-empty user-ended conversation', () => {
  assert.throws(() => normalizeMessages([]), /no message/i);
  assert.throws(
    () => normalizeMessages([{ role: 'assistant', content: 'Hello' }]),
    /last message/i
  );
  assert.throws(
    () => normalizeMessages([{ role: 'user', content: '   ' }]),
    /empty/i
  );
  assert.throws(
    () => normalizeMessages([{ role: 'system', content: 'Nope' }, MESSAGES[0]]),
    /role/i
  );
  assert.deepEqual(normalizeMessages(MESSAGES), MESSAGES);
});

test('the key comes from DS-API-KEY and is trimmed', () => {
  assert.equal(readApiKey({ 'DS-API-KEY': '  sk-test  ' }), 'sk-test');
  assert.equal(readApiKey({ DS_API_KEY: 'fallback' }), 'fallback');
  assert.equal(readApiKey({}), '');
  assert.equal(readApiKey({ 'DS-API-KEY': 'primary', DS_API_KEY: 'fallback' }), 'primary');
});

test('the API base defaults to DeepSeek and accepts an http test server', () => {
  assert.equal(readApiBase({}), 'https://api.deepseek.com');
  assert.equal(readApiBase({ DS_API_BASE: 'http://127.0.0.1:9999/' }), 'http://127.0.0.1:9999');
  assert.equal(readApiBase({ DS_API_BASE: 'javascript:alert(1)' }), 'https://api.deepseek.com');
});

test('SSE parser handles split chunks, CRLF and reasoning content', () => {
  const events = [];
  const parser = createSseParser((event) => events.push(event));
  const payload = [
    'data: {"choices":[{"delta":{"reasoning_content":"Think"}}]}\r\n\r\n',
    'data: {"choices":[{"delta":{"content":"Answer"}}]}\r\n\r\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"total_tokens":9}}\r\n\r\n',
    'data: [DONE]\r\n\r\n',
  ].join('');

  for (const chunk of splitEvery(payload, 5)) {
    parser.feed(chunk);
  }
  parser.end();

  assert.equal(parser.isDone(), true);
  assert.deepEqual(events[0], { type: 'reasoning', text: 'Think' });
  assert.deepEqual(events[1], { type: 'content', text: 'Answer' });
  assert.deepEqual(events[2], { type: 'finish', reason: 'stop' });
  assert.deepEqual(events[3], { type: 'usage', usage: { total_tokens: 9 } });
  assert.equal(parser.result().finishReason, 'stop');
});

test('streamChatCompletion sends the right request and emits streamed text', async () => {
  const encoder = new TextEncoder();
  const raw = [
    'data: {"choices":[{"delta":{"reasoning_content":"Check "}}]}\n\n',
    'data: {"choices":[{"delta":{"reasoning_content":"the sum."}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"1 + 1 = 2"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"."},"finish_reason":"stop"}]}\n\n',
    'data: [DONE]\n\n',
  ].join('');

  let requestUrl = '';
  let requestOptions = null;
  const fetchImpl = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    const stream = new ReadableStream({
      start(controller) {
        for (const chunk of splitEvery(raw, 11)) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });
    return new Response(stream, { status: 200 });
  };

  const events = [];
  const result = await streamChatCompletion({
    messages: MESSAGES,
    effort: 'high',
    apiKey: 'sk-test',
    fetchImpl,
    onEvent: (event) => events.push(event),
  });

  assert.equal(requestUrl, 'https://api.deepseek.com/chat/completions');
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.headers.Authorization, 'Bearer sk-test');
  assert.equal(requestOptions.headers.Accept, 'text/event-stream');
  const body = JSON.parse(requestOptions.body);
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /Probability Calculator/);
  assert.match(body.messages[0].content, /Exam Calculation Steps/);
  assert.deepEqual(body.messages.slice(1), MESSAGES);
  assert.deepEqual(body.thinking, { type: 'enabled' });
  assert.equal(body.reasoning_effort, 'high');

  const reasoning = events.filter((event) => event.type === 'reasoning').map((event) => event.text).join('');
  const content = events.filter((event) => event.type === 'content').map((event) => event.text).join('');
  assert.equal(reasoning, 'Check the sum.');
  assert.equal(content, '1 + 1 = 2.');
  assert.equal(result.finishReason, 'stop');
});

test('HTTP 401 becomes an actionable key error', async () => {
  const fetchImpl = async () => new Response(
    JSON.stringify({ error: { message: 'Authentication Fails' } }),
    { status: 401, headers: { 'Content-Type': 'application/json' } }
  );

  await assert.rejects(
    streamChatCompletion({ messages: MESSAGES, effort: 'off', apiKey: 'bad', fetchImpl }),
    (error) => {
      assert.ok(error instanceof ChatError);
      assert.equal(error.code, 'http');
      assert.equal(error.status, 401);
      assert.match(error.message, /rejected the API key/i);
      assert.match(error.message, /DS-API-KEY/);
      return true;
    }
  );
});

test('a missing key fails before any fetch', async () => {
  let called = false;
  const fetchImpl = async () => {
    called = true;
    return new Response('', { status: 200 });
  };

  await assert.rejects(
    streamChatCompletion({ messages: MESSAGES, effort: 'low', apiKey: '', fetchImpl }),
    (error) => {
      assert.ok(error instanceof ChatError);
      assert.equal(error.code, 'missing_key');
      assert.match(error.message, /DS-API-KEY is not set/);
      return true;
    }
  );
  assert.equal(called, false);
});

test('an in-stream API error is surfaced', async () => {
  const fetchImpl = async () => sseResponse([
    'data: {"error":{"message":"context length exceeded"}}\n\n',
  ]);

  await assert.rejects(
    streamChatCompletion({ messages: MESSAGES, effort: 'max', apiKey: 'sk-test', fetchImpl }),
    /context length exceeded/
  );
});

test('aborting the request propagates AbortError', async () => {
  const controller = new AbortController();
  const fetchImpl = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

  const pending = streamChatCompletion({
    messages: MESSAGES,
    effort: 'high',
    apiKey: 'sk-test',
    fetchImpl,
    signal: controller.signal,
  });
  controller.abort();

  await assert.rejects(pending, (error) => error.name === 'AbortError');
});
