const assert = require('node:assert/strict')
const test = require('node:test')
const {
  buildChatRequest,
  listModels,
  parseStream,
  streamChat,
} = require('./ai-providers.cjs')

function responseWithStream(body) {
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

async function collectStream(profile, streamBody, options = {}) {
  const chunks = []
  for await (const chunk of streamChat(profile, {
    model: options.model || 'test-model',
    messages: [{ role: 'user', content: 'Explain this', attachments: [] }],
    apiKey: options.apiKey || '',
    fetchImpl: async (url, init) => {
      options.request?.({ url, init })
      return responseWithStream(streamBody)
    },
  })) {
    chunks.push(chunk)
  }
  return chunks
}

test('builds Ollama and OpenAI-compatible requests with image payloads and safe headers', () => {
  const ollama = buildChatRequest(
    { id: 'ollama', type: 'ollama', baseUrl: 'http://localhost:11434' },
    {
      model: 'llava',
      systemPrompt: 'Study coach',
      messages: [{
        role: 'user',
        content: 'What is shown?',
        attachments: [{ mimeType: 'image/png', base64: 'cG5n' }],
      }],
    },
  )
  assert.equal(ollama.url, 'http://localhost:11434/api/chat')
  assert.deepEqual(JSON.parse(ollama.init.body).messages[1].images, ['cG5n'])

  const openAi = buildChatRequest(
    { id: 'openai', type: 'openai-compatible', baseUrl: 'https://api.openai.com' },
    {
      model: 'gpt-4o',
      messages: [{
        role: 'user',
        content: 'Describe this',
        attachments: [{ mimeType: 'image/png', base64: 'cG5n' }],
      }],
    },
    'sk-private',
  )
  assert.equal(openAi.url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(openAi.init.headers.Authorization, 'Bearer sk-private')
  assert.deepEqual(JSON.parse(openAi.init.body).messages[0].content[1], {
    type: 'image_url',
    image_url: { url: 'data:image/png;base64,cG5n' },
  })
})

test('builds Anthropic and Gemini vision request formats', () => {
  const messages = [{
    role: 'user',
    content: 'Inspect this',
    attachments: [{ mimeType: 'image/png', base64: 'aW1hZ2U=' }],
  }]
  const anthropic = buildChatRequest(
    { id: 'anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com' },
    { model: 'claude-3-5-sonnet', messages, systemPrompt: 'Be concise' },
    'anthropic-secret',
  )
  assert.equal(anthropic.url, 'https://api.anthropic.com/v1/messages')
  assert.equal(anthropic.init.headers['x-api-key'], 'anthropic-secret')
  assert.deepEqual(JSON.parse(anthropic.init.body).messages[0].content[1], {
    type: 'image',
    source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' },
  })

  const gemini = buildChatRequest(
    { id: 'gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com' },
    { model: 'gemini-2.5-flash', messages },
    'google-secret',
  )
  const geminiUrl = new URL(gemini.url)
  assert.equal(geminiUrl.searchParams.get('key'), 'google-secret')
  assert.deepEqual(JSON.parse(gemini.init.body).contents[0].parts[1], {
    inlineData: { mimeType: 'image/png', data: 'aW1hZ2U=' },
  })
})

test('discovers Ollama models and exposes vision metadata', async () => {
  const models = await listModels(
    { id: 'ollama', type: 'ollama', baseUrl: 'http://localhost:11434' },
    {
      fetchImpl: async () => new Response(JSON.stringify({
        models: [{
          name: 'llava:latest',
          details: { parameter_size: '7B', quantization_level: 'Q4_K_M', families: ['llava'] },
        }],
      })),
    },
  )
  assert.deepEqual(models[0], {
    id: 'llava:latest',
    name: 'llava:latest',
    parameterSize: '7B',
    quantization: 'Q4_K_M',
    supportsVision: true,
  })
})

test('parses SSE and Ollama NDJSON chunks and normalizes usage', async () => {
  const sse = responseWithStream(
    'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'
      + 'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n'
      + 'data: [DONE]\n\n',
  )
  const events = []
  for await (const payload of parseStream(sse, 'openai-compatible')) events.push(payload)
  assert.equal(events.length, 2)

  const openAiChunks = await collectStream(
    { id: 'openai', type: 'openai-compatible', baseUrl: 'https://api.openai.com' },
    'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'
      + 'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n'
      + 'data: [DONE]\n\n',
    { apiKey: 'secret' },
  )
  assert.deepEqual(openAiChunks, [
    { deltaText: 'Hello', usage: undefined },
    { deltaText: '', usage: { inputTokens: 3, outputTokens: 2 } },
  ])

  const ollamaChunks = await collectStream(
    { id: 'ollama', type: 'ollama', baseUrl: 'http://localhost:11434' },
    '{"message":{"content":"Hi"},"done":false}\n'
      + '{"done":true,"prompt_eval_count":4,"eval_count":2}',
  )
  assert.deepEqual(ollamaChunks, [
    { deltaText: 'Hi', usage: undefined },
    { deltaText: '', usage: { inputTokens: 4, outputTokens: 2 } },
  ])
})

test('normalizes Anthropic and Gemini streaming text deltas', async () => {
  const anthropic = await collectStream(
    { id: 'anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com' },
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"A hint"}}\n\n',
    { apiKey: 'secret' },
  )
  const gemini = await collectStream(
    { id: 'gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com' },
    'data: {"candidates":[{"content":{"parts":[{"text":"A solution"}]}}]}\n\n',
    { apiKey: 'secret' },
  )
  assert.equal(anthropic[0].deltaText, 'A hint')
  assert.equal(gemini[0].deltaText, 'A solution')
})
