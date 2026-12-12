const { randomUUID } = require('node:crypto');
const {
  AIProviderError,
  MODE_PROMPTS,
  listModels,
  modelSupportsVision,
  streamChat,
} = require('./ai-providers.cjs');

const MAX_ATTACHMENTS = 8;
const MAX_PROMPT_LENGTH = 100_000;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

function isLoopbackHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;
  const octets = host.split('.');
  return octets.length === 4
    && octets.every((octet) => /^\d+$/.test(octet) && Number(octet) <= 255)
    && Number(octets[0]) === 127;
}

function assertLocalOnlyAllowed(profile, localOnlyMode) {
  if (!localOnlyMode) return;
  let url;
  try {
    url = new URL(profile.baseUrl);
  } catch {
    throw new AIProviderError('INVALID_PROVIDER_URL', 'The configured provider URL is invalid.');
  }
  if (!isLoopbackHost(url.hostname)) {
    throw new AIProviderError(
      'LOCAL_ONLY_BLOCKED',
      'Local-only mode blocks requests to non-local providers. Choose a loopback URL or turn off Local-only mode.',
    );
  }
}

function toPublicError(error) {
  if (error instanceof AIProviderError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
  }
  return {
    code: 'AI_REQUEST_FAILED',
    message: 'The AI request failed. Check the provider settings and try again.',
    retryable: false,
  };
}

function createAiRouter(options) {
  if (!options?.store) throw new Error('An AI router requires a workspace store.');
  const store = options.store;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const emit = options.emit || (() => {});
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(1000, options.timeoutMs)
    : 120_000;
  const discoveryTimeoutMs = Math.min(timeoutMs, 30_000);
  const chunkIntervalMs = Number.isFinite(options.chunkIntervalMs)
    ? Math.max(0, options.chunkIntervalMs)
    : 24;
  const activeStreams = new Map();
  const modelCapabilities = new Map();

  function emitEvent(event) {
    try {
      emit(event);
    } catch (error) {
      if (options.onEmitError) options.onEmitError(error);
    }
  }

  async function getAllowedProfile(providerId) {
    const [profile, settings] = await Promise.all([
      store.getProviderProfile(providerId),
      store.getSettings(),
    ]);
    assertLocalOnlyAllowed(profile, settings.localOnlyMode);
    return { profile, settings };
  }

  async function listProviderModels(providerId) {
    let timedOut = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, discoveryTimeoutMs);
    try {
      const { profile } = await getAllowedProfile(providerId);
      const apiKey = await store.getApiKey(providerId);
      const models = await listModels(profile, {
        apiKey,
        fetchImpl,
        signal: controller.signal,
      });
      modelCapabilities.set(
        providerId,
        new Map(models.map((model) => [model.id, model])),
      );
      return { providerId, status: 'ready', models };
    } catch (error) {
      modelCapabilities.delete(providerId);
      const publicError = timedOut
        ? {
          code: 'TIMEOUT',
          message: 'The provider connection timed out.',
          retryable: true,
        }
        : toPublicError(error);
      return {
        providerId,
        status: publicError.code === 'OLLAMA_OFFLINE' ? 'offline' : 'error',
        models: [],
        error: publicError,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function testConnection(providerId) {
    const result = await listProviderModels(providerId);
    if (result.status !== 'ready') return result;
    return {
      providerId,
      status: 'ready',
      modelCount: result.models.length,
      models: result.models,
    };
  }

  function validateEnvelope(envelope) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      throw new Error('An AI prompt request is required.');
    }
    if (typeof envelope.sessionId !== 'string' || !envelope.sessionId) {
      throw new Error('A session is required for an AI prompt.');
    }
    if (typeof envelope.promptText !== 'string'
        || !envelope.promptText.trim()
        || envelope.promptText.length > MAX_PROMPT_LENGTH) {
      throw new Error(`Prompt text must contain between 1 and ${MAX_PROMPT_LENGTH} characters.`);
    }
    if (typeof envelope.providerId !== 'string' || !envelope.providerId) {
      throw new Error('Choose a provider before sending a prompt.');
    }
    if (typeof envelope.model !== 'string' || !envelope.model.trim()) {
      throw new Error('Choose a model before sending a prompt.');
    }
    const mode = Object.prototype.hasOwnProperty.call(MODE_PROMPTS, envelope.mode)
      ? envelope.mode
      : 'chat';
    const attachmentIds = Array.isArray(envelope.attachmentIds)
      ? [...new Set(envelope.attachmentIds.filter((id) => typeof id === 'string'))]
      : [];
    if (attachmentIds.length > MAX_ATTACHMENTS) {
      throw new Error(`A prompt can include at most ${MAX_ATTACHMENTS} captures.`);
    }
    return {
      sessionId: envelope.sessionId,
      promptText: envelope.promptText.trim(),
      mode,
      attachmentIds,
      providerId: envelope.providerId,
      model: envelope.model.trim(),
      temperature: Number.isFinite(envelope.temperature)
        ? Math.min(2, Math.max(0, envelope.temperature))
        : 0.2,
      regenerateUserMessageId: typeof envelope.regenerateUserMessageId === 'string'
        ? envelope.regenerateUserMessageId
        : '',
    };
  }

  async function loadMessages(sessionId, messages, includeImages) {
    const prepared = [];
    let totalAttachmentBytes = 0;
    for (const message of messages) {
      if (message.status === 'error') continue;
      const attachments = [];
      if (includeImages) {
        for (const attachmentId of message.attachmentIds || []) {
          const png = await store.readCapture(sessionId, attachmentId);
          totalAttachmentBytes += png.length;
          if (totalAttachmentBytes > MAX_ATTACHMENT_BYTES) {
            throw new AIProviderError(
              'ATTACHMENTS_TOO_LARGE',
              'Attached captures exceed the 25 MB total limit for one request.',
            );
          }
          attachments.push({ mimeType: 'image/png', base64: png.toString('base64') });
        }
      }
      prepared.push({
        role: message.role,
        content: message.content,
        attachments,
      });
    }
    return prepared;
  }

  async function runRequest(stream, request) {
    const startedAt = Date.now();
    let userMessage;
    let fullText = '';
    let pendingText = '';
    let flushTimer;
    let usage;
    let timedOut = false;
    const flush = () => {
      if (!pendingText) return;
      const deltaText = pendingText;
      pendingText = '';
      emitEvent({
        type: 'chunk',
        requestId: stream.requestId,
        sessionId: request.sessionId,
        deltaText,
      });
    };
    const scheduleFlush = () => {
      if (flushTimer !== undefined) return;
      if (chunkIntervalMs === 0) {
        flush();
        return;
      }
      flushTimer = setTimeout(() => {
        flushTimer = undefined;
        flush();
      }, chunkIntervalMs);
    };
    const stopFlushTimer = () => {
      if (flushTimer !== undefined) clearTimeout(flushTimer);
      flushTimer = undefined;
    };

    const timeout = setTimeout(() => {
      timedOut = true;
      stream.controller.abort();
    }, timeoutMs);

    try {
      const session = (await store.listSessions())
        .find((item) => item.id === request.sessionId);
      if (!session) throw new AIProviderError('SESSION_NOT_FOUND', 'The selected session no longer exists.');
      const { profile } = await getAllowedProfile(request.providerId);
      let contextMessages = session.messages;
      if (request.regenerateUserMessageId) {
        const userIndex = session.messages.findIndex((message) => (
          message.id === request.regenerateUserMessageId && message.role === 'user'
        ));
        if (userIndex < 0) {
          throw new AIProviderError('MESSAGE_NOT_FOUND', 'The message to regenerate no longer exists.');
        }
        userMessage = session.messages[userIndex];
        const previousAssistant = session.messages
          .slice(userIndex + 1)
          .find((message) => message.role === 'assistant');
        if (previousAssistant) {
          await store.deleteMessage(request.sessionId, previousAssistant.id);
        }
        contextMessages = (await store.listSessions())
          .find((item) => item.id === request.sessionId)?.messages || [];
      } else {
        userMessage = await store.appendMessage(request.sessionId, {
          role: 'user',
          mode: request.mode,
          content: request.promptText,
          attachmentIds: request.attachmentIds,
          providerId: request.providerId,
          model: request.model,
        });
        contextMessages = [...session.messages, userMessage];
      }
      emitEvent({
        type: 'start',
        requestId: stream.requestId,
        sessionId: request.sessionId,
        providerId: request.providerId,
        model: request.model,
        startedAt: new Date(startedAt).toISOString(),
      });
      if (stream.controller.signal.aborted) {
        throw new AIProviderError('REQUEST_ABORTED', 'The request was cancelled.');
      }
      const includeImages = modelSupportsVision(
        profile.type,
        request.model,
        modelCapabilities.get(request.providerId)?.get(request.model),
      );

      const history = await loadMessages(
        request.sessionId,
        contextMessages,
        includeImages,
      );
      let apiKey;
      try {
        apiKey = await store.getApiKey(request.providerId);
      } catch (error) {
        throw new AIProviderError(
          'SECRET_STORAGE_UNAVAILABLE',
          error.message || 'The saved provider credential is unavailable.',
        );
      }
      if (stream.controller.signal.aborted) {
        throw new AIProviderError('REQUEST_ABORTED', 'The request was cancelled.');
      }

      for await (const chunk of streamChat(profile, {
        model: request.model,
        messages: history,
        systemPrompt: MODE_PROMPTS[request.mode],
        temperature: request.temperature,
        signal: stream.controller.signal,
        apiKey,
        fetchImpl,
      })) {
        if (stream.controller.signal.aborted) {
          throw new AIProviderError('REQUEST_ABORTED', 'The request was cancelled.');
        }
        if (chunk.deltaText) {
          fullText += chunk.deltaText;
          pendingText += chunk.deltaText;
          scheduleFlush();
        }
        if (chunk.usage) usage = chunk.usage;
      }
      if (stream.controller.signal.aborted) {
        throw new AIProviderError('REQUEST_ABORTED', 'The request was cancelled.');
      }
      stopFlushTimer();
      flush();
      const durationMs = Date.now() - startedAt;
      await store.appendMessage(request.sessionId, {
        role: 'assistant',
        mode: request.mode,
        content: fullText,
        providerId: request.providerId,
        model: request.model,
        durationMs,
        status: 'complete',
        usage,
      });
      emitEvent({
        type: 'done',
        requestId: stream.requestId,
        sessionId: request.sessionId,
        fullText,
        usage,
        durationMs,
      });
    } catch (error) {
      stopFlushTimer();
      flush();
      const cancelled = stream.cancelled
        || (stream.controller.signal.aborted && !timedOut);
      if (cancelled) {
        let persistenceError;
        if (userMessage) {
          try {
            await store.appendMessage(request.sessionId, {
              role: 'assistant',
              mode: request.mode,
              content: fullText ? `${fullText}\n\n[Stopped by user]` : '[Stopped by user]',
              providerId: request.providerId,
              model: request.model,
              durationMs: Date.now() - startedAt,
              status: 'cancelled',
            });
          } catch (saveError) {
            persistenceError = saveError;
          }
        }
        if (persistenceError) {
          emitEvent({
            type: 'error',
            requestId: stream.requestId,
            sessionId: request.sessionId,
            code: 'SESSION_SAVE_FAILED',
            message: `The response could not be saved locally: ${persistenceError.message}`,
            retryable: false,
          });
        } else {
          emitEvent({
            type: 'cancelled',
            requestId: stream.requestId,
            sessionId: request.sessionId,
            partialText: fullText,
          });
        }
      } else {
        const publicError = timedOut
          ? {
            code: 'TIMEOUT',
            message: 'The AI request timed out. Try again or choose a faster model.',
            retryable: true,
          }
          : toPublicError(error);
        let persistenceError;
        if (userMessage) {
          try {
            await store.appendMessage(request.sessionId, {
              role: 'assistant',
              mode: request.mode,
              content: publicError.message,
              providerId: request.providerId,
              model: request.model,
              durationMs: Date.now() - startedAt,
              status: 'error',
            });
          } catch (saveError) {
            persistenceError = saveError;
          }
        }
        emitEvent({
          type: 'error',
          requestId: stream.requestId,
          sessionId: request.sessionId,
          ...(persistenceError
            ? {
              code: 'SESSION_SAVE_FAILED',
              message: `The response could not be saved locally: ${persistenceError.message}`,
              retryable: false,
            }
            : {}),
          ...(!persistenceError ? publicError : {}),
        });
      }
    } finally {
      clearTimeout(timeout);
      stopFlushTimer();
      activeStreams.delete(stream.requestId);
    }
  }

  function startPrompt(envelope) {
    const request = validateEnvelope(envelope);
    const requestId = randomUUID();
    const stream = {
      requestId,
      sessionId: request.sessionId,
      controller: new AbortController(),
      cancelled: false,
    };
    activeStreams.set(requestId, stream);
    void runRequest(stream, request);
    return requestId;
  }

  function cancelStream(requestId) {
    const stream = activeStreams.get(requestId);
    if (!stream) return false;
    stream.cancelled = true;
    stream.controller.abort();
    return true;
  }

  function cancelSession(sessionId) {
    let cancelled = 0;
    for (const stream of activeStreams.values()) {
      if (stream.sessionId === sessionId && cancelStream(stream.requestId)) cancelled += 1;
    }
    return cancelled;
  }

  function cancelAll() {
    for (const requestId of activeStreams.keys()) cancelStream(requestId);
  }

  return {
    listModels: listProviderModels,
    testConnection,
    startPrompt,
    cancelStream,
    cancelSession,
    cancelAll,
    activeStreams,
  };
}

module.exports = {
  assertLocalOnlyAllowed,
  createAiRouter,
  isLoopbackHost,
  toPublicError,
};
