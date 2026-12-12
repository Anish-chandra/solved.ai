const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createAiRouter } = require('./ai-router.cjs')
const { createWorkspaceStore } = require('./store.cjs')

async function createFixture(t, options = {}) {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-router-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace, options.storeOptions)
  const session = await store.createSession('AI router test')
  const events = []
  const router = createAiRouter({
    store,
    fetchImpl: options.fetchImpl,
    emit: (event) => events.push(event),
    timeoutMs: options.timeoutMs || 10_000,
    chunkIntervalMs: options.chunkIntervalMs ?? 0,
  })
  return { events, router, session, store }
}

async function waitForEvent(events, predicate) {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const event = events.find(predicate)
    if (event) return event
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('Timed out waiting for an AI stream event.')
}

test('streams provider chunks and persists user and assistant messages to the session', async (t) => {
  let requestBody
  const fixture = await createFixture(t, {
    fetchImpl: async (_url, init) => {
      requestBody = JSON.parse(init.body)
      return new Response(
        '{"message":{"content":"Look for "},"done":false}\n'
          + '{"message":{"content":"the invariant."},"done":false}\n'
          + '{"done":true,"prompt_eval_count":5,"eval_count":4}\n',
        { headers: { 'Content-Type': 'application/x-ndjson' } },
      )
    },
  })
  const requestId = fixture.router.startPrompt({
    sessionId: fixture.session.id,
    promptText: 'How should I approach this?',
    mode: 'hint',
    attachmentIds: [],
    providerId: 'ollama',
    model: 'qwen2.5:7b',
  })
  const done = await waitForEvent(
    fixture.events,
    (event) => event.requestId === requestId && event.type === 'done',
  )

  assert.equal(done.fullText, 'Look for the invariant.')
  assert.deepEqual(done.usage, { inputTokens: 5, outputTokens: 4 })
  assert.equal(
    fixture.events.filter((event) => event.type === 'chunk')
      .map((event) => event.deltaText).join(''),
    done.fullText,
  )
  assert.match(requestBody.messages[0].content, /without revealing a complete working solution/)
  const saved = (await fixture.store.listSessions())[0]
  assert.deepEqual(saved.messages.map((message) => [message.role, message.status]), [
    ['user', 'complete'],
    ['assistant', 'complete'],
  ])
  assert.equal(saved.messages[1].content, done.fullText)
})

test('blocks external model discovery and prompts at the local-only router boundary', async (t) => {
  let fetchCalls = 0
  const fixture = await createFixture(t, {
    fetchImpl: async () => {
      fetchCalls += 1
      return new Response('{}')
    },
  })
  await fixture.store.updateSettings({ localOnlyMode: true })

  const discovery = await fixture.router.listModels('openai')
  assert.equal(discovery.status, 'error')
  assert.equal(discovery.error.code, 'LOCAL_ONLY_BLOCKED')
  const requestId = fixture.router.startPrompt({
    sessionId: fixture.session.id,
    promptText: 'Keep this local.',
    mode: 'chat',
    attachmentIds: [],
    providerId: 'openai',
    model: 'gpt-4o',
  })
  const error = await waitForEvent(
    fixture.events,
    (event) => event.requestId === requestId && event.type === 'error',
  )
  assert.equal(error.code, 'LOCAL_ONLY_BLOCKED')
  assert.equal(fetchCalls, 0)
  assert.deepEqual((await fixture.store.listSessions())[0].messages, [])
})

test('cancels an active stream and persists the partial response as cancelled', async (t) => {
  const fixture = await createFixture(t, {
    fetchImpl: async (_url, init) => {
      const encoder = new TextEncoder()
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('{"message":{"content":"Partial answer"},"done":false}\n'))
          init.signal.addEventListener('abort', () => controller.error(new Error('aborted')))
        },
      }))
    },
  })
  const requestId = fixture.router.startPrompt({
    sessionId: fixture.session.id,
    promptText: 'Explain this.',
    mode: 'chat',
    attachmentIds: [],
    providerId: 'ollama',
    model: 'llama3.2',
  })
  await waitForEvent(
    fixture.events,
    (event) => event.requestId === requestId && event.type === 'chunk',
  )
  assert.equal(fixture.router.cancelStream(requestId), true)
  const cancelled = await waitForEvent(
    fixture.events,
    (event) => event.requestId === requestId && event.type === 'cancelled',
  )

  assert.equal(cancelled.partialText, 'Partial answer')
  const saved = (await fixture.store.listSessions())[0]
  assert.equal(saved.messages[1].status, 'cancelled')
  assert.match(saved.messages[1].content, /\[Stopped by user\]/)
  assert.equal(fixture.router.cancelStream(requestId), false)
})

test('loads attached PNGs for vision models and omits image payloads for text-only models', async (t) => {
  const png = Buffer.from('local-png')
  let requestBody
  let fetchCalls = 0
  const fixture = await createFixture(t, {
    fetchImpl: async (url, init) => {
      fetchCalls += 1
      requestBody = JSON.parse(init.body)
      return new Response('{"message":{"content":"I can see the diagram."},"done":false}\n')
    },
  })
  const updatedSession = await fixture.store.addCapture(fixture.session.id, png, { width: 10, height: 8 })
  const captureId = updatedSession.captures[0].id
  const requestId = fixture.router.startPrompt({
    sessionId: fixture.session.id,
    promptText: 'What does the diagram show?',
    mode: 'debug',
    attachmentIds: [captureId],
    providerId: 'ollama',
    model: 'llava:latest',
  })
  await waitForEvent(fixture.events, (event) => event.requestId === requestId && event.type === 'done')
  assert.deepEqual(requestBody.messages[1].images, [png.toString('base64')])

  const beforeTextOnly = fetchCalls
  const textOnlyRequestId = fixture.router.startPrompt({
    sessionId: fixture.session.id,
    promptText: 'Inspect the extracted text: function add(a, b) { return a + b; }',
    mode: 'chat',
    attachmentIds: [captureId],
    providerId: 'ollama',
    model: 'qwen2.5:latest',
  })
  const done = await waitForEvent(
    fixture.events,
    (event) => event.requestId === textOnlyRequestId && event.type === 'done',
  )
  assert.equal(done.fullText, 'I can see the diagram.')
  assert.equal(fetchCalls, beforeTextOnly + 1)
  assert.equal(typeof requestBody.messages.at(-1).content, 'string')
  assert.match(requestBody.messages.at(-1).content, /function add/)
  assert.equal(requestBody.messages.some((message) => 'images' in message), false)
})

test('reports Ollama as offline when the local endpoint refuses connections', async (t) => {
  const fixture = await createFixture(t, {
    fetchImpl: async () => {
      const error = new TypeError('fetch failed')
      error.cause = { code: 'ECONNREFUSED' }
      throw error
    },
  })

  const result = await fixture.router.testConnection('ollama')
  assert.equal(result.status, 'offline')
  assert.equal(result.error.code, 'OLLAMA_OFFLINE')
  assert.match(result.error.message, /Ollama is not running/)
})
