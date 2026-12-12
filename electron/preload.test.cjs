const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const test = require('node:test')

function loadPreloads() {
  const exposed = {}
  const calls = []
  const ipcRenderer = new EventEmitter()
  ipcRenderer.invoke = (...args) => {
    calls.push(['invoke', ...args])
    return Promise.resolve(args)
  }
  ipcRenderer.send = (...args) => calls.push(['send', ...args])
  const electron = {
    contextBridge: {
      exposeInMainWorld: (name, api) => { exposed[name] = api },
    },
    ipcRenderer,
  }
  const paths = ['./preload.cjs', './capture-preload.cjs'].map((file) => require.resolve(file))
  const originalLoad = Module._load

  try {
    Module._load = function loadWithElectronMock(request, parent, isMain) {
      if (request === 'electron') return electron
      return originalLoad.call(this, request, parent, isMain)
    }
    for (const preloadPath of paths) {
      delete require.cache[preloadPath]
      require(preloadPath)
    }
  } finally {
    Module._load = originalLoad
  }

  return { calls, exposed, ipcRenderer }
}

test('preload bridges route settings, capture, and hotkey-warning IPC calls', async () => {
  const { calls, exposed, ipcRenderer } = loadPreloads()
  const appBridge = exposed.solvedAI
  await appBridge.setCaptureExclusion(true)
  await appBridge.startRegionCapture()
  await appBridge.attachCapture('session-id', 'capture-id')

  assert.deepEqual(calls, [
    ['invoke', 'settings:set-capture-exclusion', true],
    ['invoke', 'capture:start'],
    ['invoke', 'capture:attach', 'session-id', 'capture-id'],
  ])

  ipcRenderer.emit('app:warning', {}, 'shortcut unavailable')
  const warnings = []
  const removeWarningListener = appBridge.onWarning((message) => warnings.push(message))
  assert.deepEqual(warnings, ['shortcut unavailable'])
  removeWarningListener()
})

test('selection preload sends ready, select, and cancellation messages', () => {
  const { calls, exposed, ipcRenderer } = loadPreloads()
  const overlay = exposed.captureOverlay
  const received = []
  const remove = overlay.onInitialize((payload) => received.push(payload))
  ipcRenderer.emit('capture:init', {}, { token: 'token' })
  overlay.ready('token')
  overlay.select('token', { x: 1, y: 2, width: 3, height: 4 })
  overlay.cancel('token')
  remove()

  assert.deepEqual(received, [{ token: 'token' }])
  assert.deepEqual(calls, [
    ['send', 'capture:ready', { token: 'token' }],
    ['send', 'capture:select', { token: 'token', rect: { x: 1, y: 2, width: 3, height: 4 } }],
    ['send', 'capture:cancel', { token: 'token' }],
  ])
})

test('preload bridges AI settings and streaming IPC without exposing direct Electron APIs', async () => {
  const { calls, exposed, ipcRenderer } = loadPreloads()
  const appBridge = exposed.solvedAI
  await appBridge.getAiConfiguration()
  await appBridge.setProviderApiKey('openai', 'sk-test')
  await appBridge.sendPrompt({ sessionId: 'session', promptText: 'Help', mode: 'hint' })
  await appBridge.cancelAiStream('request-id')
  await appBridge.extractOcrText('session', 'capture', 'ocr-request')
  await appBridge.cancelOcr('ocr-request')
  await appBridge.saveCaptureOcr('session', 'capture', 'edited text')

  assert.deepEqual(calls, [
    ['invoke', 'ai:get-config'],
    ['invoke', 'ai:set-api-key', 'openai', 'sk-test'],
    ['invoke', 'ai:send-prompt', { sessionId: 'session', promptText: 'Help', mode: 'hint' }],
    ['invoke', 'ai:cancel-stream', 'request-id'],
    ['invoke', 'ocr:extract-text', 'session', 'capture', 'ocr-request'],
    ['invoke', 'ocr:cancel', 'ocr-request'],
    ['invoke', 'ocr:save-text', 'session', 'capture', 'edited text'],
  ])
  assert.equal('ipcRenderer' in appBridge, false)

  ipcRenderer.emit('ai:stream-event', {}, { type: 'chunk', requestId: 'request-id' })
  const received = []
  const remove = appBridge.onAiStreamEvent((event) => received.push(event))
  assert.deepEqual(received, [{ type: 'chunk', requestId: 'request-id' }])
  remove()
})
