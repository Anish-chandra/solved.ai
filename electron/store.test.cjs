const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { DEFAULT_SETTINGS, createWorkspaceStore } = require('./store.cjs')

test('creates default settings and persists updates in the workspace data folder', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace)

  assert.deepEqual(await store.getSettings(), DEFAULT_SETTINGS)
  const updated = await store.updateSettings({ theme: 'light', alwaysOnTop: false })
  assert.deepEqual(updated, { ...DEFAULT_SETTINGS, theme: 'light', alwaysOnTop: false })
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(workspace, 'data', 'settings.json'), 'utf8')),
    updated,
  )
})

test('creates, lists, and deletes local study sessions', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace)

  const first = await store.createSession('  Arrays practice  ')
  const second = await store.createSession('Graph traversal')
  assert.equal(first.title, 'Arrays practice')
  assert.equal(first.notes, '')
  assert.deepEqual((await store.listSessions()).map((session) => session.id), [second.id, first.id])

  await store.deleteSession(first.id)
  assert.deepEqual(await store.listSessions(), [second])
})

test('reports malformed local data instead of silently replacing it', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  await fs.mkdir(path.join(workspace, 'data'))
  await fs.writeFile(path.join(workspace, 'data', 'sessions.json'), '{ broken json')
  const store = createWorkspaceStore(workspace)

  await assert.rejects(store.listSessions(), /Local sessions contains invalid JSON/)
})

test('migrates Phase 1 settings and sessions with safe Phase 2 defaults', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const dataPath = path.join(workspace, 'data')
  await fs.mkdir(dataPath)
  await fs.writeFile(
    path.join(dataPath, 'settings.json'),
    JSON.stringify({ hotkey: 'CommandOrControl+Shift+Space', theme: 'dark', alwaysOnTop: true }),
  )
  await fs.writeFile(
    path.join(dataPath, 'sessions.json'),
    JSON.stringify([{ id: 'legacy-session', title: 'Old session', createdAt: '2026-01-01', updatedAt: '2026-01-01' }]),
  )
  const store = createWorkspaceStore(workspace)

  assert.equal((await store.getSettings()).excludeFromCapture, false)
  assert.equal((await store.getSettings()).captureHotkey, DEFAULT_SETTINGS.captureHotkey)
  assert.deepEqual((await store.listSessions())[0].captures, [])
  assert.deepEqual((await store.listSessions())[0].messages, [])
})

test('persists capture exclusion and capture hotkey across store restarts', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace)

  await store.updateSettings({ excludeFromCapture: true, captureHotkey: 'Alt+Shift+S' })
  const restartedStore = createWorkspaceStore(workspace)
  assert.equal((await restartedStore.getSettings()).excludeFromCapture, true)
  assert.equal((await restartedStore.getSettings()).captureHotkey, 'Alt+Shift+S')

  await restartedStore.updateSettings({ excludeFromCapture: false })
  assert.equal((await createWorkspaceStore(workspace).getSettings()).excludeFromCapture, false)
})

test('stores a crop reference and PNG inside its session directory', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace)
  const session = await store.createSession('Capture test')
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII=',
    'base64',
  )

  const updated = await store.addCapture(session.id, png, { width: 1, height: 1 })
  const capture = updated.captures[0]
  assert.equal(capture.ocrText, '')
  assert.equal(capture.ocrStatus, 'idle')
  assert.match(capture.path, new RegExp(`^sessions/${session.id}/`))
  assert.deepEqual(await store.readCapture(session.id, capture.id), png)
  const removed = await store.removeCapture(session.id, capture.id)
  assert.deepEqual(removed.captures, [])
  await assert.rejects(store.readCapture(session.id, capture.id), /not attached to this session/)
})

test('persists extracted and manually edited OCR text on its capture reference', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace)
  const session = await store.createSession('OCR persistence')
  const withCapture = await store.addCapture(
    session.id,
    Buffer.from('png fixture'),
    { width: 3, height: 2 },
  )
  const captureId = withCapture.captures[0].id

  const extracted = await store.saveCaptureOcr(session.id, captureId, 'return 0;', {
    engine: 'Tesseract.js (English)',
    confidence: 87,
  })
  assert.equal(extracted.captures[0].ocrText, 'return 0;')
  assert.equal(extracted.captures[0].ocrStatus, 'done')
  assert.equal(extracted.captures[0].ocrConfidence, 87)
  assert.ok(extracted.captures[0].ocrUpdatedAt)

  const edited = await store.saveCaptureOcr(session.id, captureId, 'return O;', {
    engine: 'Manual edit',
  })
  const restartedStore = createWorkspaceStore(workspace)
  const savedCapture = (await restartedStore.listSessions())[0].captures[0]
  assert.equal(savedCapture.ocrText, 'return O;')
  assert.equal(savedCapture.ocrEngine, 'Manual edit')
  assert.ok(savedCapture.ocrUpdatedAt >= extracted.captures[0].ocrUpdatedAt)
  assert.equal(edited.captures[0].ocrStatus, 'done')
  await assert.rejects(
    store.saveCaptureOcr(session.id, captureId, 'x'.repeat(200_001)),
    /200,000 characters/,
  )
})

test('persists backward-compatible messages and removes capture references with their image', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace)
  const session = await store.createSession('Message history')
  const capture = await store.addCapture(
    session.id,
    Buffer.from('png fixture'),
    { width: 3, height: 2 },
  )
  const captureId = capture.captures[0].id
  const userMessage = await store.appendMessage(session.id, {
    role: 'user',
    mode: 'hint',
    content: 'Help me reason about this.',
    attachmentIds: [captureId],
    providerId: 'ollama',
    model: 'llava',
  })
  const assistantMessage = await store.appendMessage(session.id, {
    role: 'assistant',
    mode: 'hint',
    content: 'What invariant can you identify?',
    status: 'complete',
  })

  assert.equal(userMessage.role, 'user')
  assert.equal((await store.listSessions())[0].messages.length, 2)
  await store.removeCapture(session.id, captureId)
  const migrated = (await store.listSessions())[0]
  assert.deepEqual(migrated.captures, [])
  assert.deepEqual(migrated.messages[0].attachmentIds, [])
  await assert.rejects(store.appendMessage(session.id, {
    role: 'user',
    content: 'Bad reference',
    attachmentIds: [captureId],
  }), /not attached to this session/)
  const deletedTurn = await store.deleteTurn(session.id, assistantMessage.id)
  assert.deepEqual(deletedTurn.messages, [])
})

test('encrypts API keys at rest and returns only redacted provider metadata', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`encrypted:${value}`),
    decryptString: (value) => value.toString().replace(/^encrypted:/, ''),
  }
  const store = createWorkspaceStore(workspace, { safeStorage })
  const secret = 'sk-secret-example-4a9f'

  await store.setApiKey('openai', secret)
  const config = await store.getProviderConfiguration()
  const openAi = config.profiles.find((profile) => profile.id === 'openai')
  assert.equal(openAi.hasApiKey, true)
  assert.equal(openAi.keyPreview, 'sk-...4a9f')
  assert.equal(await store.getApiKey('openai'), secret)
  assert.equal(JSON.stringify(config).includes(secret), false)

  const encryptedFile = await fs.readFile(path.join(workspace, 'data', 'secrets.enc.json'), 'utf8')
  assert.equal(encryptedFile.includes(secret), false)
  assert.equal(encryptedFile.includes('encrypted:'), false)
  const restartedStore = createWorkspaceStore(workspace, { safeStorage })
  assert.equal(await restartedStore.getApiKey('openai'), secret)
})

test('keeps API keys memory-only when OS secure storage is unavailable', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace, {
    safeStorage: { isEncryptionAvailable: () => false },
  })

  await store.setApiKey('openai', 'sk-volatile-secret')
  assert.equal(await store.getApiKey('openai'), 'sk-volatile-secret')
  assert.match((await store.getProviderConfiguration()).warning, /memory only/)
  await assert.rejects(
    fs.access(path.join(workspace, 'data', 'secrets.enc.json')),
    { code: 'ENOENT' },
  )
})

test('uses Electron asynchronous safeStorage APIs when available', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-store-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value) => Buffer.from(`async:${value}`),
    decryptStringAsync: async (value) => ({
      shouldReEncrypt: false,
      result: value.toString().replace(/^async:/, ''),
    }),
  }
  const store = createWorkspaceStore(workspace, { safeStorage })

  await store.setApiKey('gemini', 'google-private-key')
  assert.equal(await store.getApiKey('gemini'), 'google-private-key')
  assert.equal((await store.getProviderConfiguration()).secureStorageAvailable, true)
})
