const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs/promises')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const zlib = require('node:zlib')
const { createOcrService } = require('./ocr-service.cjs')

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeAndData = Buffer.concat([Buffer.from(type), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(typeAndData))
  return Buffer.concat([length, typeAndData, checksum])
}

function createPng(width, height) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const scanlines = Buffer.alloc(height * (width * 4 + 1))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function createElectronHarness() {
  const windows = []
  const displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 100, height: 80 }, scaleFactor: 1.25 },
    { id: 2, bounds: { x: -100, y: 0, width: 100, height: 80 }, scaleFactor: 2 },
  ]
  const cropRects = []
  const captureRequests = []
  const clipboardWrites = []
  let nextWindowId = 1

  class FakeWebContents extends EventEmitter {
    constructor(id) {
      super()
      this.id = id
      this.messages = []
    }

    isLoading() {
      return false
    }

    isDestroyed() {
      return false
    }

    setWindowOpenHandler() {}

    send(channel, payload) {
      this.messages.push({ channel, payload })
    }
  }

  class FakeWindow extends EventEmitter {
    constructor(options) {
      super()
      this.options = options
      this.id = nextWindowId
      nextWindowId += 1
      this.webContents = new FakeWebContents(this.id + 1000)
      this.protectionCalls = []
      this.destroyed = false
      this.visible = false
      this.focused = false
      this.alwaysOnTop = false
      windows.push(this)
    }

    isDestroyed() { return this.destroyed }
    isVisible() { return this.visible }
    isFocused() { return this.focused }
    setContentProtection(enabled) { this.protectionCalls.push(enabled) }
    setAlwaysOnTop(enabled) { this.alwaysOnTop = enabled }
    setWindowOpenHandler() {}
    show() { this.visible = true }
    hide() { this.visible = false; this.focused = false }
    focus() { this.focused = true; this.visible = true }

    loadFile() {
      return Promise.resolve().then(() => {
        this.webContents.emit('did-finish-load')
        this.emit('ready-to-show')
      })
    }

    loadURL() {
      return this.loadFile()
    }

    close() {
      if (this.destroyed) return
      this.destroyed = true
      this.visible = false
      this.emit('closed')
    }
  }

  FakeWindow.getAllWindows = () => windows.filter((window) => !window.destroyed)

  class FakeImage {
    constructor(width, height) {
      this.width = width
      this.height = height
    }

    isEmpty() { return false }
    getSize() { return { width: this.width, height: this.height } }
    toDataURL() { return 'data:image/png;base64,AA==' }
    toPNG() { return createPng(this.width, this.height) }

    crop(rect) {
      cropRects.push(rect)
      return new FakeImage(rect.width, rect.height)
    }
  }

  class FakeIpcMain extends EventEmitter {
    constructor() {
      super()
      this.handlers = new Map()
    }

    handle(channel, handler) {
      this.handlers.set(channel, handler)
    }

    async invoke(channel, ...args) {
      const handler = this.handlers.get(channel)
      if (!handler) throw new Error(`No IPC handler registered for ${channel}`)
      const sender = FakeWindow.getAllWindows().find((window) => !window.options.frame)?.webContents
        || FakeWindow.getAllWindows()[0]?.webContents
      return handler({ sender }, ...args)
    }
  }

  const app = new EventEmitter()
  app.whenReady = () => Promise.resolve()
  app.getPath = () => path.join(os.tmpdir(), 'solved-ai-documents')
  app.setAppUserModelId = () => {}
  app.quit = () => { app.didQuit = true }

  const globalShortcut = {
    registrations: new Map(),
    rejected: new Set(),
    invalid: new Set(),
    unregistered: [],
    register(accelerator, callback) {
      if (this.invalid.has(accelerator)) throw new Error('Invalid accelerator syntax')
      if (this.rejected.has(accelerator) || this.registrations.has(accelerator)) return false
      this.registrations.set(accelerator, callback)
      return true
    },
    unregister(accelerator) {
      this.unregistered.push(accelerator)
      return this.registrations.delete(accelerator)
    },
    unregisterAll() { this.registrations.clear() },
  }

  const ipcMain = new FakeIpcMain()
  const electron = {
    app,
    BrowserWindow: FakeWindow,
    clipboard: { writeImage: (image) => clipboardWrites.push(image) },
    desktopCapturer: {
      async getSources(options) {
        captureRequests.push(options)
        return displays.map((display) => ({
          display_id: String(display.id),
          thumbnail: new FakeImage(
            display.bounds.width * display.scaleFactor,
            display.bounds.height * display.scaleFactor,
          ),
        }))
      },
    },
    dialog: { showErrorBox: () => {} },
    globalShortcut,
    ipcMain,
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(`test-encrypted:${value}`),
      decryptString: (value) => value.toString().replace(/^test-encrypted:/, ''),
    },
    screen: { getAllDisplays: () => displays },
  }

  return { app, captureRequests, clipboardWrites, cropRects, displays, electron, globalShortcut, ipcMain, windows }
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(message)
}

test('main IPC coordinates protection, capture, hotkeys, and local PNG persistence', async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-main-'))
  const previousWorkspace = process.env.SOLVED_AI_WORKSPACE
  const previousDevUrl = process.env.VITE_DEV_SERVER_URL
  process.env.SOLVED_AI_WORKSPACE = workspace
  delete process.env.VITE_DEV_SERVER_URL

  const harness = createElectronHarness()
  const mainPath = require.resolve('./main.cjs')
  const originalLoad = Module._load
  const originalFetch = global.fetch
  let capturedAiRequest
  global.fetch = async (url, init) => {
    capturedAiRequest = { url, body: JSON.parse(init.body) }
    return new Response(
      '{"message":{"content":"The diagram suggests a graph."},"done":false}\n'
        + '{"done":true,"prompt_eval_count":4,"eval_count":6}\n',
      { headers: { 'Content-Type': 'application/x-ndjson' } },
    )
  }
  t.after(async () => {
    harness.app.emit('will-quit')
    for (const window of harness.windows) window.close()
    delete require.cache[mainPath]
    global.fetch = originalFetch
    if (previousWorkspace === undefined) delete process.env.SOLVED_AI_WORKSPACE
    else process.env.SOLVED_AI_WORKSPACE = previousWorkspace
    if (previousDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL
    else process.env.VITE_DEV_SERVER_URL = previousDevUrl
    await fs.rm(workspace, { recursive: true, force: true })
  })

  try {
    Module._load = function loadWithElectronMock(request, parent, isMain) {
      if (request === 'electron') return harness.electron
      if (request === './ocr-service.cjs') {
        return {
          createOcrService: (options) => createOcrService({
            ...options,
            createWorker: async () => ({
              recognize: async () => ({
                data: { text: 'function add(a, b) { return a + b; }', confidence: 96 },
              }),
              terminate: async () => {},
            }),
          }),
        }
      }
      return originalLoad.call(this, request, parent, isMain)
    }
    delete require.cache[mainPath]
    require('./main.cjs')
  } finally {
    Module._load = originalLoad
  }

  await waitFor(
    () => harness.windows.length === 1 && harness.globalShortcut.registrations.size === 2,
    'Electron main process did not finish initialization.',
  )
  global.fetch = originalFetch

  let settings = await harness.ipcMain.invoke('settings:get')
  let mainWindow = harness.windows[0]
  assert.equal(settings.excludeFromCapture, false)
  assert.equal(mainWindow.protectionCalls[0], false)
  assert.equal(harness.globalShortcut.registrations.has(settings.captureHotkey), true)
  const providerConfig = await harness.ipcMain.invoke('ai:get-config')
  assert.ok(providerConfig.profiles.some((profile) => profile.id === 'ollama'))
  const configuredProvider = await harness.ipcMain.invoke(
    'ai:set-api-key',
    'openai',
    'sk-private-main-test',
  )
  assert.equal(configuredProvider.hasApiKey, true)
  assert.equal(JSON.stringify(configuredProvider).includes('sk-private-main-test'), false)
  const encryptedCredentials = await fs.readFile(
    path.join(workspace, 'data', 'secrets.enc.json'),
    'utf8',
  )
  assert.equal(encryptedCredentials.includes('sk-private-main-test'), false)
  await harness.ipcMain.invoke('ai:clear-api-key', 'openai')

  async function beginCapture(launch = () => harness.ipcMain.invoke('capture:start')) {
    const result = launch()
    await waitFor(
      () => harness.windows.filter((window) => window.options.frame === false && !window.isDestroyed()).length === 2,
      'Selection overlays were not created for every display.',
    )
    const overlays = harness.windows.filter((window) => window.options.frame === false && !window.isDestroyed())
    await waitFor(
      () => overlays.every((window) => window.webContents.messages.some((item) => item.channel === 'capture:init')),
      'Selection overlays did not receive their display snapshots.',
    )
    const token = overlays[0].webContents.messages.find((item) => item.channel === 'capture:init').payload.token
    for (const overlay of overlays) {
      harness.ipcMain.emit('capture:ready', { sender: overlay.webContents }, { token })
    }
    return { overlays, result, token }
  }

  mainWindow.focus()
  const cancelled = await beginCapture()
  assert.deepEqual(cancelled.overlays.map((window) => window.protectionCalls[0]), [false, false])
  assert.equal(mainWindow.isVisible(), false)
  harness.ipcMain.emit(
    'capture:cancel',
    { sender: cancelled.overlays[0].webContents },
    { token: cancelled.token },
  )
  assert.equal(await cancelled.result, null)
  assert.equal(mainWindow.isVisible(), true)
  assert.equal(mainWindow.isFocused(), true)
  assert.ok(cancelled.overlays.every((window) => window.isDestroyed()))

  let result = await harness.ipcMain.invoke('settings:set-capture-exclusion', true)
  assert.equal(result.settings.excludeFromCapture, true)
  assert.equal(mainWindow.protectionCalls.at(-1), true)
  settings = await harness.ipcMain.invoke('settings:get')
  assert.equal(settings.excludeFromCapture, true)

  mainWindow.close()
  harness.app.emit('activate')
  await waitFor(
    () => harness.windows.filter((window) => !window.isDestroyed() && window.options.frame === false).length === 0
      && harness.windows.filter((window) => !window.isDestroyed()).length === 1,
    'The main window was not recreated.',
  )
  mainWindow = harness.windows.find((window) => !window.isDestroyed())
  assert.equal(mainWindow.protectionCalls[0], true)

  harness.globalShortcut.rejected.add('Alt+Shift+S')
  result = await harness.ipcMain.invoke('settings:update', { captureHotkey: 'Alt+Shift+S' })
  assert.match(result.warnings.join(' '), /previous shortcut remains active/)
  assert.equal(result.settings.captureHotkey, settings.captureHotkey)
  assert.equal(harness.globalShortcut.registrations.has(settings.captureHotkey), true)
  assert.equal(harness.globalShortcut.unregistered.includes(settings.captureHotkey), false)

  harness.globalShortcut.invalid.add('Not+A+Valid+Accelerator')
  result = await harness.ipcMain.invoke('settings:update', { captureHotkey: 'Not+A+Valid+Accelerator' })
  assert.match(result.warnings.join(' '), /Invalid accelerator syntax/)
  assert.equal(result.settings.captureHotkey, settings.captureHotkey)

  result = await harness.ipcMain.invoke('settings:update', { captureHotkey: 'Alt+Shift+C' })
  assert.deepEqual(result.warnings, [])
  assert.equal(result.settings.captureHotkey, 'Alt+Shift+C')
  assert.equal(harness.globalShortcut.registrations.has('Alt+Shift+C'), true)
  assert.equal(harness.globalShortcut.registrations.has(settings.captureHotkey), false)
  assert.ok(harness.globalShortcut.unregistered.includes(settings.captureHotkey))

  const session = await harness.ipcMain.invoke('sessions:create', 'IPC capture test')
  mainWindow.focus()
  const globalCallback = harness.globalShortcut.registrations.get('Alt+Shift+C')
  assert.equal(typeof globalCallback, 'function')
  const captured = await beginCapture(globalCallback)
  assert.equal(mainWindow.isVisible(), false)
  assert.deepEqual(captured.overlays.map((window) => window.protectionCalls[0]), [true, true])
  harness.ipcMain.emit(
    'capture:select',
    { sender: captured.overlays[1].webContents },
    { token: captured.token, rect: { x: 10, y: 15, width: 20, height: 10 } },
  )
  await captured.result
  const preview = mainWindow.webContents.messages
    .filter((item) => item.channel === 'capture:ready')
    .at(-1).payload
  assert.equal(preview.width, 40)
  assert.equal(preview.height, 20)
  assert.deepEqual(harness.cropRects.at(-1), { x: 20, y: 30, width: 40, height: 20 })
  assert.equal(mainWindow.isVisible(), true)
  assert.equal(mainWindow.isFocused(), true)
  assert.equal(await harness.ipcMain.invoke('capture:copy', preview.id), true)
  assert.equal(harness.clipboardWrites.length, 1)

  const attached = await harness.ipcMain.invoke('capture:attach', session.id, preview.id)
  const capture = attached.captures[0]
  assert.equal(capture.width, 40)
  assert.equal(capture.height, 20)
  assert.match(capture.path, new RegExp(`^sessions/${session.id}/`))
  const storedPath = path.join(workspace, 'data', ...capture.path.split('/'))
  const storedPng = await fs.readFile(storedPath)
  assert.equal(storedPng.readUInt32BE(16), 40)
  assert.equal(storedPng.readUInt32BE(20), 20)
  assert.match(
    await harness.ipcMain.invoke('capture:image', session.id, capture.id),
    /^data:image\/png;base64,/,
  )
  const ocrResult = await harness.ipcMain.invoke(
    'ocr:extract-text',
    session.id,
    capture.id,
    'main-ocr-1',
  )
  assert.equal(ocrResult.status, 'done')
  assert.equal(ocrResult.capture.ocrText, 'function add(a, b) { return a + b; }')
  assert.equal(ocrResult.capture.ocrConfidence, 96)
  const editedOcrSession = await harness.ipcMain.invoke(
    'ocr:save-text',
    session.id,
    capture.id,
    'function add(a, b) { return a + 1; }',
  )
  assert.equal(editedOcrSession.captures[0].ocrText, 'function add(a, b) { return a + 1; }')
  assert.equal(editedOcrSession.captures[0].ocrEngine, 'Manual edit')
  const requestId = await harness.ipcMain.invoke('ai:send-prompt', {
    sessionId: session.id,
    promptText: 'Help me understand this picture.',
    mode: 'debug',
    attachmentIds: [capture.id],
    providerId: 'ollama',
    model: 'llava:latest',
  })
  await waitFor(
    () => mainWindow.webContents.messages.some((item) => (
      item.channel === 'ai:stream-event'
      && item.payload.requestId === requestId
      && item.payload.type === 'done'
    )),
    'The AI IPC request did not complete.',
  )
  const aiDoneEvent = mainWindow.webContents.messages.find((item) => (
    item.channel === 'ai:stream-event'
    && item.payload.requestId === requestId
    && item.payload.type === 'done'
  ))
  assert.equal(aiDoneEvent.payload.fullText, 'The diagram suggests a graph.')
  assert.equal(capturedAiRequest.url, 'http://localhost:11434/api/chat')
  assert.equal(capturedAiRequest.body.messages[1].images[0], storedPng.toString('base64'))
  assert.deepEqual(
    (await harness.ipcMain.invoke('sessions:list'))[0].messages.map((message) => message.role),
    ['user', 'assistant'],
  )
  assert.equal(await harness.ipcMain.invoke('capture:copy', preview.id).catch(() => false), false)

  const cancelledAgain = await beginCapture()
  harness.ipcMain.emit(
    'capture:cancel',
    { sender: cancelledAgain.overlays[0].webContents },
    { token: cancelledAgain.token },
  )
  assert.equal(await cancelledAgain.result, null)

  const discarded = await beginCapture()
  harness.ipcMain.emit(
    'capture:select',
    { sender: discarded.overlays[0].webContents },
    { token: discarded.token, rect: { x: 4, y: 5, width: 10, height: 8 } },
  )
  const discardedPreview = await discarded.result
  assert.equal(await harness.ipcMain.invoke('capture:discard', discardedPreview.id), undefined)
  await assert.rejects(
    harness.ipcMain.invoke('capture:attach', session.id, discardedPreview.id),
    /no longer available/,
  )
  assert.equal((await harness.ipcMain.invoke('sessions:list'))[0].captures.length, 1)
  assert.deepEqual(await fs.readdir(path.dirname(storedPath)), [path.basename(storedPath)])

  const removed = await harness.ipcMain.invoke('capture:remove', session.id, capture.id)
  assert.deepEqual(removed.captures, [])
  await assert.rejects(fs.access(storedPath))
  await harness.ipcMain.invoke('sessions:delete', session.id)
  assert.deepEqual(await harness.ipcMain.invoke('sessions:list'), [])
  await assert.rejects(fs.access(path.join(workspace, 'data', 'sessions', session.id)))
  assert.equal((await harness.ipcMain.invoke('settings:set-capture-exclusion', false)).settings.excludeFromCapture, false)
  assert.equal(mainWindow.protectionCalls.at(-1), false)
  assert.ok(harness.captureRequests.every((request) => request.types.includes('screen')))
})
