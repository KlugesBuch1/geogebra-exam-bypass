'use strict';

(() => {
  const EFFORTS = ['off', 'low', 'high', 'max'];
  const EFFORT_LABELS = { off: 'Off', low: 'Low', high: 'High', max: 'Max' };
  const STORAGE_KEY = 'deepseek-reasoning';
  const MAX_PROMPT = 12000;
  const CHEVRON_SVG = '<svg class="reasoning-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 3 5 5-5 5"/></svg>';

  const bridge = window.aiChat || null;

  const state = {
    messages: [],
    effort: loadEffort(),
    model: 'deepseek-flash',
    configured: false,
    streaming: false,
    requestId: null,
    activeAssistant: null,
    timer: null,
    toastTimer: null,
    stickToBottom: true,
    unsubscribe: null,
  };

  const els = {
    messages: document.getElementById('messages'),
    thread: document.getElementById('thread'),
    empty: document.getElementById('empty-state'),
    prompt: document.getElementById('prompt'),
    composer: document.getElementById('composer'),
    send: document.getElementById('send'),
    iconSend: document.querySelector('.icon-send'),
    iconStop: document.querySelector('.icon-stop'),
    reasoning: document.getElementById('reasoning'),
    reasoningValue: document.getElementById('reasoning-value'),
    reasoningBars: Array.from(document.querySelectorAll('.reasoning-bars i')),
    newChat: document.getElementById('new-chat'),
    banner: document.getElementById('config-banner'),
    bannerTitle: document.getElementById('config-title'),
    bannerDetail: document.getElementById('config-detail'),
    modelNote: document.getElementById('model-note'),
    toast: document.getElementById('toast'),
  };

  let renderFrame = 0;
  let renderTarget = null;

  function loadEffort() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return EFFORTS.includes(stored) ? stored : 'high';
    } catch {
      return 'high';
    }
  }

  function makeId() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function formatDuration(ms) {
    const seconds = Math.max(0, ms) / 1000;
    if (seconds < 10) {
      return `${seconds.toFixed(1)}s`;
    }
    if (seconds < 60) {
      return `${Math.round(seconds)}s`;
    }
    const minutes = Math.floor(seconds / 60);
    return `${minutes}m ${Math.round(seconds % 60)}s`;
  }

  function updateReasoningUI() {
    const index = EFFORTS.indexOf(state.effort);
    const label = EFFORT_LABELS[state.effort];
    els.reasoningValue.textContent = label;
    els.reasoning.dataset.effort = state.effort;
    els.reasoning.setAttribute(
      'aria-label',
      `Reasoning effort: ${label}. Click to cycle off, low, high, max.`
    );
    els.reasoning.title = `Reasoning effort: ${label} — click to cycle off, low, high, max`;
    for (let i = 0; i < els.reasoningBars.length; i += 1) {
      els.reasoningBars[i].classList.toggle('on', i < index);
    }
    els.modelNote.textContent = `${state.model} · reasoning ${label.toLowerCase()}`;
  }

  function setEffort(effort) {
    if (!EFFORTS.includes(effort)) {
      return;
    }
    state.effort = effort;
    try {
      localStorage.setItem(STORAGE_KEY, effort);
    } catch {
      // The preference simply does not persist when storage is unavailable.
    }
    updateReasoningUI();
  }

  function cycleEffort() {
    const index = EFFORTS.indexOf(state.effort);
    setEffort(EFFORTS[(index + 1) % EFFORTS.length]);
  }

  function updateComposerState() {
    if (state.streaming) {
      els.send.disabled = false;
      els.send.classList.add('is-stop');
      els.send.setAttribute('aria-label', 'Stop response');
      els.send.title = 'Stop response';
      els.iconSend.hidden = true;
      els.iconStop.hidden = false;
      els.messages.setAttribute('aria-busy', 'true');
    } else {
      els.send.classList.remove('is-stop');
      els.iconSend.hidden = false;
      els.iconStop.hidden = true;
      els.send.setAttribute('aria-label', 'Send message');
      els.send.title = state.configured ? 'Send message' : 'Set DS-API-KEY first';
      els.send.disabled = !state.configured || els.prompt.value.trim().length === 0;
      els.messages.removeAttribute('aria-busy');
    }
    els.prompt.placeholder = state.configured
      ? 'Ask about the problem…'
      : 'Set DS-API-KEY, then restart GeoGebra';
  }

  function autoResize() {
    els.prompt.style.height = 'auto';
    els.prompt.style.height = `${Math.min(els.prompt.scrollHeight, 144)}px`;
  }

  function isNearBottom() {
    return els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
  }

  function scrollToBottom(force = false) {
    if (force || state.stickToBottom) {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
  }

  function showBanner(title, detail) {
    els.bannerTitle.textContent = title;
    els.bannerDetail.textContent = detail;
    els.banner.hidden = false;
  }

  function showToast(text) {
    els.toast.textContent = text;
    els.toast.classList.add('show');
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
    }
    state.toastTimer = setTimeout(() => {
      els.toast.classList.remove('show');
      state.toastTimer = null;
    }, 2200);
  }

  function hideToast() {
    els.toast.classList.remove('show');
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
  }

  async function connect() {
    if (!bridge) {
      showBanner(
        'Desktop app required',
        'Open this chat with Ctrl+3 in GeoGebra Classic to reach DeepSeek.'
      );
      updateComposerState();
      return;
    }

    try {
      const status = await bridge.getStatus();
      state.configured = Boolean(status && status.configured);
      if (status && typeof status.model === 'string' && status.model) {
        state.model = status.model;
      }
      if (state.configured) {
        els.banner.hidden = true;
      } else {
        showBanner(
          'DS-API-KEY is not set',
          'Add it to your environment, then restart GeoGebra. The key stays in the desktop process.'
        );
      }
      state.unsubscribe = bridge.onEvent(receiveEvent);
    } catch {
      showBanner(
        'Could not read the configuration',
        'Restart GeoGebra and try Ctrl+3 again.'
      );
    }

    updateReasoningUI();
    updateComposerState();
    els.prompt.focus();
  }

  function startTimer(message, view) {
    stopTimer();
    const tick = () => {
      if (!state.streaming || state.activeAssistant !== message) {
        return;
      }
      view.reasoningTime.textContent = formatDuration(performance.now() - message.startedAt);
    };
    state.timer = setInterval(tick, 100);
    tick();
  }

  function stopTimer() {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
  }

  function createReasoningView(message) {
    const details = document.createElement('details');
    details.className = 'reasoning-block';
    details.hidden = true;

    const summary = document.createElement('summary');
    summary.innerHTML = `${CHEVRON_SVG}<span class="reasoning-title">Thinking</span><span class="reasoning-time"></span>`;
    summary.addEventListener('click', () => {
      message.reasoningUserToggled = true;
    });

    const text = document.createElement('div');
    text.className = 'reasoning-text';
    details.append(summary, text);

    return {
      details,
      title: summary.querySelector('.reasoning-title'),
      time: summary.querySelector('.reasoning-time'),
      text,
    };
  }

  function createMessageView(message) {
    if (message.role === 'user') {
      const article = document.createElement('article');
      article.className = 'message message-user';
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      bubble.textContent = message.content;
      article.append(bubble);
      return { article };
    }

    const article = document.createElement('article');
    article.className = 'message message-assistant';
    if (message.status === 'streaming') {
      article.dataset.streaming = 'true';
    }

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = '∂';

    const shell = document.createElement('div');
    shell.className = 'assistant-shell';

    const reasoning = createReasoningView(message);
    reasoning.title.textContent = message.status === 'streaming' ? 'Thinking' : 'Thought process';
    reasoning.time.textContent = message.startedAt
      ? formatDuration((message.endedAt || performance.now()) - message.startedAt)
      : '';
    reasoning.text.textContent = message.reasoning || '';
    initReasoningView(message, reasoning);

    const answer = document.createElement('div');
    answer.className = 'answer markdown';
    if (message.content) {
      answer.dataset.empty = 'false';
      renderMarkdown(answer, message.content);
    } else {
      answer.dataset.empty = 'true';
    }

    const errorBox = document.createElement('div');
    errorBox.className = 'error-box';
    errorBox.setAttribute('role', 'alert');
    errorBox.hidden = true;

    const tools = document.createElement('div');
    tools.className = 'message-tools';
    tools.hidden = true;
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'tool-button';
    copyButton.textContent = 'Copy';
    copyButton.addEventListener('click', () => {
      copyToClipboard(message.content, copyButton);
    });
    const meta = document.createElement('span');
    meta.className = 'message-meta';
    tools.append(copyButton, meta);

    shell.append(reasoning.details, answer, errorBox, tools);
    article.append(avatar, shell);

    return {
      article,
      shell,
      details: reasoning.details,
      reasoningTitle: reasoning.title,
      reasoningTime: reasoning.time,
      reasoningText: reasoning.text,
      answer,
      errorBox,
      tools,
      copyButton,
      meta,
    };
  }

  function initReasoningView(message, view) {
    if (!message.reasoning) {
      view.details.hidden = true;
      view.details.open = false;
      return;
    }
    view.details.hidden = false;
    view.details.open = Boolean(message.reasoningUserToggled);
    view.title.textContent = message.status === 'aborted' ? 'Reasoning (stopped)' : 'Thought process';
  }

  function appendMessage(message) {
    if (els.empty.hidden === false) {
      els.empty.hidden = true;
      els.thread.hidden = false;
    }
    const view = createMessageView(message);
    message.view = view;
    els.thread.append(view.article);
    if (message.role === 'assistant' && message.status !== 'streaming') {
      paintStoredMessage(message);
    }
    scrollToBottom();
    return view;
  }

  function renderThread() {
    els.thread.replaceChildren();
    const hasMessages = state.messages.length > 0;
    els.empty.hidden = hasMessages;
    els.thread.hidden = !hasMessages;
    if (!hasMessages) {
      updateComposerState();
      return;
    }
    for (const message of state.messages) {
      const view = createMessageView(message);
      message.view = view;
      els.thread.append(view.article);
      if (message.role === 'assistant' && message.status !== 'streaming') {
        paintStoredMessage(message);
      }
    }
    scrollToBottom(true);
  }

  function paintStoredMessage(message) {
    const view = message.view;
    if (!view || message.role !== 'assistant') {
      return;
    }
    view.article.removeAttribute('data-streaming');
    if (message.reasoning) {
      view.details.hidden = false;
      view.details.open = Boolean(message.reasoningUserToggled);
      view.reasoningTitle.textContent = message.status === 'aborted'
        ? 'Reasoning (stopped)'
        : 'Thought process';
      view.reasoningTime.textContent = formatDuration(
        (message.endedAt || performance.now()) - message.startedAt
      );
    } else {
      view.details.hidden = true;
    }
    if (message.content) {
      view.answer.dataset.empty = 'false';
      addTools(message, view);
    }
    if (message.error) {
      view.answer.hidden = !message.content;
      showError(message, view);
    } else if (!message.content) {
      message.error = message.status === 'aborted'
        ? 'Stopped before an answer arrived.'
        : 'No answer was returned.';
      view.answer.hidden = true;
      showError(message, view);
    }
  }

  function addTools(message, view) {
    if (!message.content) {
      return;
    }
    view.tools.hidden = false;
    const reasoningLabel = message.effort === 'off'
      ? 'No reasoning'
      : `${EFFORT_LABELS[message.effort] || 'High'} reasoning`;
    view.meta.textContent = message.status === 'aborted'
      ? `${reasoningLabel} · stopped`
      : reasoningLabel;
  }

  function showError(message, view) {
    view.errorBox.hidden = false;
    view.errorBox.classList.toggle('error-note', Boolean(message.content));
    view.errorBox.replaceChildren();

    const text = document.createElement('p');
    text.textContent = message.error || 'The request failed.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'retry-button';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => retryMessage(message));
    view.errorBox.append(text, retry);
  }

  function scheduleMarkdown(message) {
    renderTarget = message;
    if (renderFrame) {
      return;
    }
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      const target = renderTarget;
      renderTarget = null;
      if (target && target.view) {
        renderMarkdown(target.view.answer, target.content);
      }
    });
  }

  function flushMarkdown(message) {
    if (renderFrame) {
      cancelAnimationFrame(renderFrame);
      renderFrame = 0;
      renderTarget = null;
    }
    if (message.view) {
      renderMarkdown(message.view.answer, message.content);
    }
  }

  function appendReasoning(message, text) {
    if (typeof text !== 'string' || !text || !message.view) {
      return;
    }
    if (!message.reasoning) {
      message.view.details.hidden = false;
      message.view.details.open = true;
    }
    message.reasoning += text;
    message.view.reasoningText.textContent = message.reasoning;
    if (message.view.details.open) {
      message.view.reasoningText.scrollTop = message.view.reasoningText.scrollHeight;
    }
    scrollToBottom();
  }

  function appendContent(message, text) {
    if (typeof text !== 'string' || !text || !message.view) {
      return;
    }
    message.content += text;
    message.view.answer.hidden = false;
    message.view.answer.dataset.empty = 'false';
    scheduleMarkdown(message);
    scrollToBottom();
  }

  function receiveEvent(payload) {
    if (!payload || payload.id !== state.requestId || !state.activeAssistant) {
      return;
    }
    const message = state.activeAssistant;
    switch (payload.type) {
      case 'start':
        break;
      case 'reasoning':
        appendReasoning(message, payload.text);
        break;
      case 'content':
        appendContent(message, payload.text);
        break;
      case 'finish':
        message.finishReason = payload.reason;
        break;
      case 'usage':
        message.usage = payload.usage;
        break;
      case 'done':
        finalizeAssistant('done');
        break;
      case 'aborted':
        finalizeAssistant('aborted');
        break;
      case 'error':
        failAssistant(payload.message || 'The request failed.');
        break;
      default:
        break;
    }
  }

  function finalizeAssistant(status) {
    const message = state.activeAssistant;
    if (!message || !message.view) {
      return;
    }
    stopTimer();
    state.streaming = false;
    state.requestId = null;
    message.endedAt = performance.now();
    message.status = status;
    message.view.article.removeAttribute('data-streaming');

    if (message.reasoning) {
      if (!message.reasoningUserToggled) {
        message.view.details.open = false;
      }
      message.view.reasoningTitle.textContent = status === 'aborted'
        ? 'Reasoning (stopped)'
        : 'Thought process';
      message.view.reasoningTime.textContent = formatDuration(
        message.endedAt - message.startedAt
      );
    } else {
      message.view.details.hidden = true;
    }

    if (message.content) {
      flushMarkdown(message);
      message.view.answer.dataset.empty = 'false';
      addTools(message, message.view);
    } else if (status === 'aborted') {
      message.error = 'Stopped before an answer arrived.';
      message.view.answer.hidden = true;
      showError(message, message.view);
    } else {
      message.error = 'DeepSeek returned an empty answer.';
      message.view.answer.hidden = true;
      showError(message, message.view);
    }

    state.activeAssistant = null;
    updateComposerState();
    scrollToBottom();
    els.prompt.focus();
  }

  function failAssistant(reason) {
    const message = state.activeAssistant;
    if (!message || !message.view) {
      return;
    }
    stopTimer();
    state.streaming = false;
    state.requestId = null;
    message.endedAt = performance.now();
    message.status = 'error';
    message.error = reason;
    message.view.article.removeAttribute('data-streaming');

    if (message.reasoning) {
      if (!message.reasoningUserToggled) {
        message.view.details.open = false;
      }
      message.view.reasoningTitle.textContent = 'Reasoning (interrupted)';
      message.view.reasoningTime.textContent = formatDuration(
        message.endedAt - message.startedAt
      );
    }

    if (message.content) {
      flushMarkdown(message);
      addTools(message, message.view);
    }
    message.view.answer.hidden = !message.content;
    showError(message, message.view);

    state.activeAssistant = null;
    updateComposerState();
    scrollToBottom();
    els.prompt.focus();
  }

  function retryMessage(message) {
    if (state.streaming) {
      return;
    }
    const index = state.messages.indexOf(message);
    let userIndex = index - 1;
    while (userIndex >= 0 && state.messages[userIndex].role !== 'user') {
      userIndex -= 1;
    }
    if (userIndex < 0) {
      return;
    }
    const prompt = state.messages[userIndex].content;
    state.messages = state.messages.slice(0, userIndex);
    renderThread();
    sendPrompt(prompt);
  }

  function sendPrompt(text) {
    const prompt = text.trim().slice(0, MAX_PROMPT);
    if (!prompt || !state.configured || !bridge || state.streaming) {
      return;
    }

    hideToast();
    state.stickToBottom = true;

    const user = { role: 'user', content: prompt };
    state.messages.push(user);
    appendMessage(user);

    const assistant = {
      role: 'assistant',
      content: '',
      reasoning: '',
      error: '',
      status: 'streaming',
      effort: state.effort,
      startedAt: performance.now(),
      endedAt: 0,
      reasoningUserToggled: false,
    };
    state.messages.push(assistant);
    const view = appendMessage(assistant);
    state.activeAssistant = assistant;
    state.streaming = true;
    state.requestId = makeId();
    updateComposerState();
    scrollToBottom(true);
    startTimer(assistant, view);

    const history = state.messages
      .filter((message) => message !== assistant)
      .filter((message) => message.role === 'user'
        || (message.role === 'assistant' && message.content.trim().length > 0))
      .map((message) => ({ role: message.role, content: message.content }));

    try {
      bridge.send({
        id: state.requestId,
        effort: state.effort,
        messages: history,
      });
    } catch {
      failAssistant('Could not start the request. Try again.');
    }
  }

  function startNewChat() {
    if (state.streaming && bridge) {
      bridge.abort(state.requestId);
    }
    stopTimer();
    state.messages = [];
    state.streaming = false;
    state.requestId = null;
    state.activeAssistant = null;
    state.stickToBottom = true;
    renderThread();
    hideToast();
    els.prompt.value = '';
    autoResize();
    updateComposerState();
    els.prompt.focus();
  }

  function onSubmit(event) {
    event.preventDefault();
    if (state.streaming) {
      if (bridge) {
        bridge.abort(state.requestId);
      }
      return;
    }
    sendPrompt(els.prompt.value);
    if (els.prompt.value.trim() && state.streaming) {
      els.prompt.value = '';
      autoResize();
      updateComposerState();
    }
  }

  function handleLinkClick(event) {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const anchor = target.closest('a[data-external]');
    if (!anchor) {
      return;
    }
    event.preventDefault();
    const url = anchor.getAttribute('href');
    if (bridge && /^https?:\/\//i.test(url)) {
      bridge.openExternal(url);
    } else {
      showToast('Links open from the desktop app.');
    }
  }

  function fallbackCopy(text) {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      return copied;
    } catch {
      return false;
    }
  }

  async function copyToClipboard(text, button) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = fallbackCopy(text);
    }
    if (!copied) {
      showToast('Could not copy.');
      return;
    }
    button.textContent = 'Copied';
    setTimeout(() => {
      if (button.isConnected) {
        button.textContent = 'Copy';
      }
    }, 1400);
  }

  function appendInline(parent, text) {
    const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(~~[^~\n]+~~)|(\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\))/g;
    let lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.append(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      if (match[1]) {
        const code = document.createElement('code');
        code.textContent = match[1].slice(1, -1);
        parent.append(code);
      } else if (match[2] || match[3]) {
        const strong = document.createElement('strong');
        appendInline(strong, match[0].slice(2, -2));
        parent.append(strong);
      } else if (match[4] || match[5]) {
        const em = document.createElement('em');
        appendInline(em, match[0].slice(1, -1));
        parent.append(em);
      } else if (match[6]) {
        const del = document.createElement('del');
        del.textContent = match[6].slice(2, -2);
        parent.append(del);
      } else if (match[7]) {
        const anchor = document.createElement('a');
        anchor.href = match[9];
        anchor.dataset.external = 'true';
        anchor.rel = 'noreferrer noopener';
        anchor.textContent = match[8];
        parent.append(anchor);
      }
      lastIndex = pattern.lastIndex;
    }
    if (lastIndex < text.length) {
      parent.append(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function isBlockStart(line) {
    return /^\s*$/.test(line)
      || /^\s*```/.test(line)
      || /^#{1,4}\s+/.test(line)
      || /^\s*>\s?/.test(line)
      || /^\s*([-*+]|\d+\.)\s+/.test(line)
      || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line);
  }

  function renderMarkdown(container, text) {
    container.replaceChildren();
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*$/.test(line)) {
        i += 1;
        continue;
      }

      const fence = line.match(/^\s*```([A-Za-z0-9_+-]*)\s*$/);
      if (fence) {
        const language = fence[1];
        i += 1;
        const codeLines = [];
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          i += 1;
        }
        const pre = document.createElement('pre');
        if (language) {
          pre.dataset.language = language;
        }
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.append(code);
        container.append(pre);
        continue;
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        const level = Math.min(4, heading[1].length + 1);
        const element = document.createElement(`h${level}`);
        appendInline(element, heading[2]);
        container.append(element);
        i += 1;
        continue;
      }

      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
        container.append(document.createElement('hr'));
        i += 1;
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i += 1;
        }
        const quote = document.createElement('blockquote');
        renderMarkdown(quote, quoteLines.join('\n'));
        container.append(quote);
        continue;
      }

      const listItem = line.match(/^\s*([-*+]|\d+\.)\s+/);
      if (listItem) {
        const ordered = /\d/.test(listItem[1]);
        const list = document.createElement(ordered ? 'ol' : 'ul');
        while (i < lines.length) {
          const item = lines[i].match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
          if (!item) {
            break;
          }
          const listEntry = document.createElement('li');
          appendInline(listEntry, item[2]);
          list.append(listEntry);
          i += 1;
        }
        container.append(list);
        continue;
      }

      const paragraph = [];
      while (i < lines.length && !isBlockStart(lines[i])) {
        paragraph.push(lines[i]);
        i += 1;
      }
      if (paragraph.length > 0) {
        const p = document.createElement('p');
        appendInline(p, paragraph.join('\n'));
        container.append(p);
      } else {
        // Defensive: never let an unrecognised block stall the loop.
        i += 1;
      }
    }
  }

  function bindEvents() {
    els.composer.addEventListener('submit', onSubmit);

    els.prompt.addEventListener('input', () => {
      autoResize();
      updateComposerState();
    });

    els.prompt.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!state.streaming) {
          els.composer.requestSubmit();
        }
      }
    });

    els.reasoning.addEventListener('click', cycleEffort);
    els.newChat.addEventListener('click', startNewChat);

    els.messages.addEventListener('scroll', () => {
      state.stickToBottom = isNearBottom();
    }, { passive: true });

    document.querySelectorAll('.suggestion').forEach((button) => {
      button.addEventListener('click', () => {
        els.prompt.value = button.dataset.prompt || '';
        autoResize();
        updateComposerState();
        els.prompt.focus();
      });
    });

    document.addEventListener('click', handleLinkClick);

    window.addEventListener('beforeunload', () => {
      if (state.unsubscribe) {
        state.unsubscribe();
      }
    });
  }

  function init() {
    bindEvents();
    updateReasoningUI();
    updateComposerState();
    autoResize();
    connect();
  }

  init();
})();
