const DEFAULT_ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 4096;

const MODE_PROMPTS = Object.freeze({
  hint: 'Act as a technical interview study coach. Identify the key pattern or invariant and ask one or two guiding questions. Give progressive hints without revealing a complete working solution or full code unless the learner explicitly asks to escalate.',
  solution: 'Teach the solution clearly: summarize the intuition, provide a clean implementation, walk through a representative example, and state time and space complexity.',
  debug: 'Act as a careful debugging partner. Identify the likely root cause, explain the failing edge cases, and offer the smallest useful correction. Distinguish evidence from assumptions.',
  chat: 'Act as a helpful technical study assistant. Answer clearly, accurately, and in context.',
});

class AIProviderError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'AIProviderError';
    this.code = code;
    this.retryable = Boolean(options.retryable);
    this.status = options.status;
  }
}

function providerType(profile) {
  if (!profile || !['ollama', 'openai-compatible', 'anthropic', 'gemini'].includes(profile.type)) {
    throw new AIProviderError('PROVIDER_UNSUPPORTED', 'This provider type is not supported.');
  }
  return profile.type;
}

function trimSlash(value) {
  return value.replace(/\/+$/, '');
}

function openAiEndpoint(baseUrl, resource) {
  const base = trimSlash(baseUrl);
  return base.endsWith('/v1') ? `${base}${resource}` : `${base}/v1${resource}`;
}

function assertApiKey(profile, apiKey) {
  if (profile.requiresApiKey && !apiKey) {
    throw new AIProviderError('AUTH_MISSING', `Add an API key for ${profile.label || profile.id} in Settings.`);
  }
}

function jsonHeaders(extra = {}) {
  return { Accept: 'application/json', ...extra };
}

function mapRequestMessage(message, type) {
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  if (type === 'ollama') {
    return {
      role: message.role,
      content: message.content,
      ...(attachments.length ? { images: attachments.map((attachment) => attachment.base64) } : {}),
    };
  }
  if (type === 'openai-compatible') {
    if (!attachments.length) return { role: message.role, content: message.content };
    return {
      role: message.role,
      content: [
        { type: 'text', text: message.content },
        ...attachments.map((attachment) => ({
          type: 'image_url',
          image_url: { url: `data:${attachment.mimeType || 'image/png'};base64,${attachment.base64}` },
        })),
      ],
    };
  }
  if (type === 'anthropic') {
    if (!attachments.length) return { role: message.role, content: message.content };
    return {
      role: message.role,
      content: [
        { type: 'text', text: message.content },
        ...attachments.map((attachment) => ({
          type: 'image',
          source: {
            type: 'base64',
            media_type: attachment.mimeType || 'image/png',
            data: attachment.base64,
          },
        })),
      ],
    };
  }
  return {
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [
      { text: message.content },
      ...attachments.map((attachment) => ({
        inlineData: {
          mimeType: attachment.mimeType || 'image/png',
          data: attachment.base64,
        },
      })),
    ],
  };
}

function buildChatRequest(profile, options, apiKey = '') {
  const type = providerType(profile);
  const model = typeof options.model === 'string' ? options.model.trim() : '';
  if (!model) {
    throw new AIProviderError('MODEL_REQUIRED', 'Choose a model before sending a prompt.');
  }
  assertApiKey(profile, apiKey);

  const messages = Array.isArray(options.messages) ? options.messages : [];
  const systemPrompt = typeof options.systemPrompt === 'string' ? options.systemPrompt : '';
  const temperature = Number.isFinite(options.temperature)
    ? Math.min(2, Math.max(0, options.temperature))
    : 0.2;
  const commonHeaders = { 'Content-Type': 'application/json' };

  if (type === 'ollama') {
    const requestMessages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...messages.map((message) => mapRequestMessage(message, type)),
    ];
    return {
      url: `${trimSlash(profile.baseUrl)}/api/chat`,
      init: {
        method: 'POST',
        headers: jsonHeaders(commonHeaders),
        signal: options.signal,
        body: JSON.stringify({
          model,
          messages: requestMessages,
          stream: true,
          options: { temperature },
        }),
      },
    };
  }

  if (type === 'openai-compatible') {
    const requestMessages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...messages.map((message) => mapRequestMessage(message, type)),
    ];
    return {
      url: openAiEndpoint(profile.baseUrl, '/chat/completions'),
      init: {
        method: 'POST',
        headers: jsonHeaders(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        signal: options.signal,
        body: JSON.stringify({
          model,
          messages: requestMessages,
          stream: true,
          stream_options: { include_usage: true },
          temperature,
        }),
      },
    };
  }

  if (type === 'anthropic') {
    const requestMessages = messages
      .filter((message) => message.role !== 'system')
      .map((message) => mapRequestMessage(message, type));
    return {
      url: `${trimSlash(profile.baseUrl)}/v1/messages`,
      init: {
        method: 'POST',
        headers: jsonHeaders({
          'anthropic-version': DEFAULT_ANTHROPIC_VERSION,
          'x-api-key': apiKey,
          ...commonHeaders,
        }),
        signal: options.signal,
        body: JSON.stringify({
          model,
          max_tokens: DEFAULT_MAX_TOKENS,
          stream: true,
          ...(systemPrompt ? { system: systemPrompt } : {}),
          messages: requestMessages,
          temperature,
        }),
      },
    };
  }

  const geminiModel = model.replace(/^models\//, '');
  const url = new URL(
    `${trimSlash(profile.baseUrl)}/v1beta/models/${encodeURIComponent(geminiModel)}:streamGenerateContent`,
  );
  url.searchParams.set('alt', 'sse');
  url.searchParams.set('key', apiKey);
  return {
    url: url.toString(),
    init: {
      method: 'POST',
      headers: jsonHeaders(commonHeaders),
      signal: options.signal,
      body: JSON.stringify({
        ...(systemPrompt
          ? { systemInstruction: { parts: [{ text: systemPrompt }] } }
          : {}),
        contents: messages.map((message) => mapRequestMessage(message, type)),
        generationConfig: { temperature },
      }),
    },
  };
}

function modelSupportsVision(type, model, modelInfo) {
  if (modelInfo?.supportsVision === true) return true;
  if (modelInfo?.supportsVision === false) return false;
  const name = String(model || '');
  if (type === 'ollama') {
    return /llava|vision|qwen[0-9.]*-vl|llama3\.2-vision|moondream|bakllava|granite.*vision/i.test(name);
  }
  if (type === 'anthropic') return /claude-(3|4)|claude-(haiku|sonnet|opus)/i.test(name);
  if (type === 'gemini') return /gemini-(1\.5|2|2\.5|3).*(flash|pro)/i.test(name);
  return /gpt-(4o|4\.1|4-turbo)|o[1-9](?:-|$)|vision/i.test(name);
}

function mapModel(type, model) {
  if (type === 'ollama') {
    const details = model.details || {};
    const families = Array.isArray(details.families) ? details.families.join(' ') : '';
    const name = model.name || model.model;
    return {
      id: name,
      name,
      parameterSize: details.parameter_size || '',
      quantization: details.quantization_level || '',
      supportsVision: modelSupportsVision(type, name)
        || /llava|clip|vision/i.test(families),
    };
  }
  if (type === 'openai-compatible') {
    const id = model.id;
    return {
      id,
      name: model.name || id,
      supportsVision: modelSupportsVision(type, id),
    };
  }
  if (type === 'anthropic') {
    const id = model.id;
    return {
      id,
      name: model.display_name || id,
      supportsVision: modelSupportsVision(type, id),
    };
  }
  const id = String(model.name || '').replace(/^models\//, '');
  return {
    id,
    name: id,
    supportsVision: modelSupportsVision(type, id),
  };
}

async function readJsonResponse(response) {
  try {
    return await response.json();
  } catch {
    throw new AIProviderError('INVALID_RESPONSE', 'The provider returned an invalid response.');
  }
}

function createHttpError(response) {
  if (response.status === 401 || response.status === 403) {
    return new AIProviderError('AUTH_INVALID', 'The provider rejected the API key.', {
      status: response.status,
    });
  }
  if (response.status === 404) {
    return new AIProviderError('NOT_FOUND', 'The provider endpoint or model was not found.', {
      status: response.status,
    });
  }
  const retryable = response.status === 429 || response.status >= 500;
  return new AIProviderError(
    response.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_HTTP_ERROR',
    `The provider returned HTTP ${response.status}.`,
    { retryable, status: response.status },
  );
}

function networkError(error, type, signal) {
  if (signal?.aborted) {
    throw new AIProviderError('REQUEST_ABORTED', 'The request was cancelled.');
  }
  const causeCode = error?.cause?.code || error?.code;
  if (type === 'ollama' && causeCode === 'ECONNREFUSED') {
    throw new AIProviderError('OLLAMA_OFFLINE', 'Ollama is not running or is unreachable.', {
      retryable: true,
    });
  }
  if (error?.name === 'TimeoutError' || causeCode === 'ETIMEDOUT') {
    throw new AIProviderError('TIMEOUT', 'The provider request timed out.', { retryable: true });
  }
  throw new AIProviderError(
    type === 'ollama' ? 'OLLAMA_OFFLINE' : 'NETWORK_ERROR',
    type === 'ollama'
      ? 'Ollama is not running or is unreachable.'
      : 'Could not reach the provider. Check the URL and network connection.',
    { retryable: true },
  );
}

function endpointForModels(profile, apiKey) {
  const type = providerType(profile);
  assertApiKey(profile, apiKey);
  if (type === 'ollama') {
    return {
      url: `${trimSlash(profile.baseUrl)}/api/tags`,
      init: { method: 'GET', headers: jsonHeaders() },
    };
  }
  if (type === 'openai-compatible') {
    return {
      url: openAiEndpoint(profile.baseUrl, '/models'),
      init: {
        method: 'GET',
        headers: jsonHeaders(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
    };
  }
  if (type === 'anthropic') {
    return {
      url: `${trimSlash(profile.baseUrl)}/v1/models`,
      init: {
        method: 'GET',
        headers: jsonHeaders({
          'anthropic-version': DEFAULT_ANTHROPIC_VERSION,
          'x-api-key': apiKey,
        }),
      },
    };
  }
  const url = new URL(`${trimSlash(profile.baseUrl)}/v1beta/models`);
  url.searchParams.set('key', apiKey);
  return { url: url.toString(), init: { method: 'GET', headers: jsonHeaders() } };
}

async function listModels(profile, options = {}) {
  const type = providerType(profile);
  const apiKey = options.apiKey || '';
  const request = endpointForModels(profile, apiKey);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  let response;
  try {
    response = await fetchImpl(request.url, {
      ...request.init,
      signal: options.signal,
      redirect: 'error',
    });
  } catch (error) {
    networkError(error, type, options.signal);
  }
  if (!response.ok) throw createHttpError(response);
  const data = await readJsonResponse(response);
  const rawModels = type === 'ollama'
    ? data.models
    : type === 'gemini'
      ? data.models
      : data.data;
  if (!Array.isArray(rawModels)) {
    throw new AIProviderError('INVALID_RESPONSE', 'The provider returned an unexpected model list.');
  }
  return rawModels.map((model) => mapModel(type, model)).filter((model) => model.id);
}

async function* parseStream(response, type, signal) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new AIProviderError('INVALID_STREAM', 'The provider did not return a readable response stream.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let eventData = [];

  function parseJsonLine(line) {
    if (!line.trim() || line.trim() === '[DONE]') return undefined;
    try {
      return JSON.parse(line);
    } catch {
      throw new AIProviderError('STREAM_PARSE_ERROR', 'The provider sent malformed streaming data.');
    }
  }

  function* parseSseLine(line) {
    if (line === '') {
      if (eventData.length > 0) {
        const data = eventData.join('\n');
        eventData = [];
        const parsed = parseJsonLine(data);
        if (parsed) yield parsed;
      }
      return;
    }
    if (!line.startsWith('data:')) return;
    let data = line.slice(5);
    if (data.startsWith(' ')) data = data.slice(1);
    eventData.push(data);
  }

  try {
    while (true) {
      if (signal?.aborted) {
        throw new AIProviderError('REQUEST_ABORTED', 'The request was cancelled.');
      }
      const { value, done } = await reader.read();
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = `${pending}${text}`.split(/\r?\n/);
      pending = lines.pop() || '';
      for (const line of lines) {
        if (type === 'ollama') {
          const parsed = parseJsonLine(line);
          if (parsed) yield parsed;
        } else {
          yield* parseSseLine(line);
        }
      }
      if (done) break;
    }
    if (pending) {
      if (type === 'ollama') {
        const parsed = parseJsonLine(pending);
        if (parsed) yield parsed;
      } else {
        yield* parseSseLine(pending);
      }
    }
    if (type !== 'ollama' && eventData.length > 0) {
      const parsed = parseJsonLine(eventData.join('\n'));
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

function normalizeUsage(type, payload) {
  if (type === 'ollama' && (payload.prompt_eval_count || payload.eval_count)) {
    return {
      inputTokens: payload.prompt_eval_count || 0,
      outputTokens: payload.eval_count || 0,
    };
  }
  if (type === 'openai-compatible' && payload.usage) {
    return {
      inputTokens: payload.usage.prompt_tokens || 0,
      outputTokens: payload.usage.completion_tokens || 0,
    };
  }
  if (type === 'anthropic') {
    const usage = payload.usage || payload.message?.usage;
    if (usage) {
      return {
        inputTokens: usage.input_tokens || 0,
        outputTokens: usage.output_tokens || 0,
      };
    }
  }
  if (type === 'gemini' && payload.usageMetadata) {
    return {
      inputTokens: payload.usageMetadata.promptTokenCount || 0,
      outputTokens: payload.usageMetadata.candidatesTokenCount || 0,
    };
  }
  return undefined;
}

function extractDelta(type, payload) {
  if (type === 'ollama') return payload.message?.content || '';
  if (type === 'openai-compatible') {
    const content = payload.choices?.[0]?.delta?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.filter((part) => typeof part.text === 'string').map((part) => part.text).join('');
    }
    return '';
  }
  if (type === 'anthropic') {
    return payload.type === 'content_block_delta' && payload.delta?.type === 'text_delta'
      ? payload.delta.text || ''
      : '';
  }
  return payload.candidates?.[0]?.content?.parts
    ?.filter((part) => typeof part.text === 'string')
    .map((part) => part.text)
    .join('') || '';
}

async function* streamChat(profile, options = {}) {
  const type = providerType(profile);
  const apiKey = options.apiKey || '';
  let request;
  try {
    request = buildChatRequest(profile, options, apiKey);
  } catch (error) {
    if (error instanceof AIProviderError) throw error;
    throw new AIProviderError('INVALID_REQUEST', 'The provider request is invalid.');
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  let response;
  try {
    response = await fetchImpl(request.url, {
      ...request.init,
      redirect: 'error',
    });
  } catch (error) {
    networkError(error, type, options.signal);
  }
  if (!response.ok) throw createHttpError(response);

  for await (const payload of parseStream(response, type, options.signal)) {
    const deltaText = extractDelta(type, payload);
    const usage = normalizeUsage(type, payload);
    if (deltaText || usage) yield { deltaText, usage };
  }
}

module.exports = {
  AIProviderError,
  MODE_PROMPTS,
  buildChatRequest,
  listModels,
  modelSupportsVision,
  parseStream,
  streamChat,
};
