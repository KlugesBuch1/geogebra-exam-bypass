'use strict';

// DeepSeek chat client for the desktop shell. Kept free of Electron imports so
// request building, SSE parsing and streaming can be exercised with node:test.

const { buildDrawingPrompt } = require('./drawing');
const { buildExamStepsPrompt } = require('./exam-steps');
const { buildProbabilityPrompt } = require('./probability');

const MODEL = 'deepseek-flash';
const EFFORT_LEVELS = ['off', 'low', 'high', 'max'];
const DEFAULT_API_BASE = 'https://api.deepseek.com';
const MAX_MESSAGES = 100;
const MAX_MESSAGE_CHARS = 100000;
const MAX_TOTAL_CHARS = 400000;

class ChatError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'ChatError';
    this.code = code;
    this.status = status;
  }
}

function readApiKey(env = process.env) {
  const key = env['DS-API-KEY'] || env.DS_API_KEY || '';
  return key.trim();
}

function readApiBase(env = process.env) {
  const raw = (env.DS_API_BASE || '').trim();
  if (!raw) {
    return DEFAULT_API_BASE;
  }
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return DEFAULT_API_BASE;
    }
    return raw.replace(/\/+$/, '');
  } catch {
    return DEFAULT_API_BASE;
  }
}

function normalizeMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ChatError('There is no message to send.', 'bad_request');
  }
  if (raw.length > MAX_MESSAGES) {
    throw new ChatError('The conversation is too long. Start a new chat.', 'bad_request');
  }

  let total = 0;
  const messages = raw.map((message) => {
    if (!message || typeof message !== 'object') {
      throw new ChatError('A message is malformed.', 'bad_request');
    }
    const { role, content } = message;
    if (role !== 'user' && role !== 'assistant') {
      throw new ChatError('A message has an unsupported role.', 'bad_request');
    }
    if (typeof content !== 'string' || content.trim() === '') {
      throw new ChatError('A message is empty.', 'bad_request');
    }
    if (content.length > MAX_MESSAGE_CHARS) {
      throw new ChatError('A message is too long.', 'bad_request');
    }
    total += content.length;
    return { role, content };
  });

  if (total > MAX_TOTAL_CHARS) {
    throw new ChatError('The conversation is too long. Start a new chat.', 'bad_request');
  }
  if (messages[messages.length - 1].role !== 'user') {
    throw new ChatError('The last message must come from the user.', 'bad_request');
  }
  return messages;
}

function buildSystemPrompt(options) {
  const parts = [buildProbabilityPrompt()];
  if (options.drawing === true) {
    parts.push(buildDrawingPrompt(options.canvas));
  }
  // Last, so the written exam steps are the final rule the model reads.
  parts.push(buildExamStepsPrompt());
  return parts.join('\n\n');
}

function buildRequestBody(rawMessages, effort, options = {}) {
  if (!EFFORT_LEVELS.includes(effort)) {
    throw new ChatError('Unknown reasoning level.', 'bad_request');
  }
  const messages = normalizeMessages(rawMessages);
  messages.unshift({
    role: 'system',
    content: buildSystemPrompt(options),
  });
  const body = {
    model: MODEL,
    messages,
    stream: true,
  };
  if (effort === 'off') {
    body.thinking = { type: 'disabled' };
  } else {
    body.thinking = { type: 'enabled' };
    body.reasoning_effort = effort;
  }
  return body;
}

function createSseParser(onEvent) {
  let buffer = '';
  let done = false;
  let finishReason = null;
  let usage = null;

  function handleLine(line) {
    if (!line.startsWith('data:')) {
      return;
    }
    const data = line.slice(5).trim();
    if (!data) {
      return;
    }
    if (data === '[DONE]') {
      done = true;
      return;
    }

    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    if (payload && payload.error) {
      const detail = payload.error.message || 'DeepSeek reported an error.';
      throw new ChatError(detail, 'api');
    }

    const choice = payload && Array.isArray(payload.choices) ? payload.choices[0] : null;
    if (choice) {
      const delta = choice.delta || {};
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        onEvent({ type: 'reasoning', text: delta.reasoning_content });
      }
      if (typeof delta.content === 'string' && delta.content) {
        onEvent({ type: 'content', text: delta.content });
      }
      if (choice.finish_reason) {
        finishReason = choice.finish_reason;
        onEvent({ type: 'finish', reason: choice.finish_reason });
      }
    }
    if (payload && payload.usage) {
      usage = payload.usage;
      onEvent({ type: 'usage', usage: payload.usage });
    }
  }

  function feed(chunk) {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      handleLine(line);
    }
  }

  function end() {
    if (buffer.trim()) {
      handleLine(buffer.replace(/\r$/, ''));
    }
    buffer = '';
  }

  return {
    feed,
    end,
    isDone: () => done,
    result: () => ({ finishReason, usage }),
  };
}

async function readErrorDetail(response) {
  try {
    const text = await response.text();
    if (!text) {
      return '';
    }
    try {
      const parsed = JSON.parse(text);
      return (parsed.error && parsed.error.message) || parsed.message || '';
    } catch {
      return text.trim().slice(0, 300);
    }
  } catch {
    return '';
  }
}

async function streamChatCompletion({
  messages,
  effort,
  drawing = false,
  canvas = [],
  apiKey,
  apiBase = DEFAULT_API_BASE,
  fetchImpl = globalThis.fetch,
  signal,
  onEvent = () => {},
}) {
  if (!apiKey) {
    throw new ChatError(
      'DS-API-KEY is not set. Add it to your environment and restart GeoGebra.',
      'missing_key'
    );
  }
  if (typeof fetchImpl !== 'function') {
    throw new ChatError('This Electron build cannot make network requests.', 'network');
  }

  const body = buildRequestBody(messages, effort, { drawing, canvas });
  let response;
  try {
    response = await fetchImpl(`${apiBase}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw error;
    }
    throw new ChatError(
      'Could not reach DeepSeek. Check your internet connection and try again.',
      'network'
    );
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    let message;
    if (response.status === 401 || response.status === 403) {
      message = 'DeepSeek rejected the API key. Check DS-API-KEY and restart GeoGebra.';
    } else if (response.status === 429) {
      message = 'DeepSeek is rate limiting this key. Wait a moment and try again.';
    } else if (response.status >= 500) {
      message = 'DeepSeek is having trouble right now. Try again in a moment.';
    } else {
      message = `DeepSeek returned HTTP ${response.status}.`;
      if (detail) {
        message += ` ${detail}`;
      }
    }
    throw new ChatError(message, 'http', response.status);
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new ChatError('DeepSeek returned an empty response.', 'api');
  }

  const parser = createSseParser(onEvent);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      parser.feed(decoder.decode(value, { stream: true }));
    }
    parser.feed(decoder.decode());
    parser.end();
  } finally {
    reader.releaseLock();
  }
  return parser.result();
}

module.exports = {
  ChatError,
  DEFAULT_API_BASE,
  EFFORT_LEVELS,
  MODEL,
  buildRequestBody,
  buildSystemPrompt,
  createSseParser,
  normalizeMessages,
  readApiBase,
  readApiKey,
  streamChatCompletion,
};
