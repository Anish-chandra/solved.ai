const { contextBridge, ipcRenderer } = require('electron')

let warningListener
let captureListener
let aiStreamListener
const pendingWarnings = []
const pendingCapturePreviews = []
const pendingAiStreamEvents = []

ipcRenderer.on('app:warning', (_event, message) => {
  if (warningListener) warningListener(message)
  else pendingWarnings.push(message)
})

ipcRenderer.on('capture:ready', (_event, preview) => {
  if (captureListener) captureListener(preview)
  else pendingCapturePreviews.push(preview)
})

ipcRenderer.on('ai:stream-event', (_event, payload) => {
  if (aiStreamListener) aiStreamListener(payload)
  else pendingAiStreamEvents.push(payload)
})

contextBridge.exposeInMainWorld('solvedAI', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (settings) => ipcRenderer.invoke('settings:update', settings),
  setCaptureExclusion: (enabled) => ipcRenderer.invoke('settings:set-capture-exclusion', enabled),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  createSession: (title) => ipcRenderer.invoke('sessions:create', title),
  deleteSession: (sessionId) => ipcRenderer.invoke('sessions:delete', sessionId),
  deleteMessage: (sessionId, messageId) => ipcRenderer.invoke('sessions:message-delete', sessionId, messageId),
  deleteTurn: (sessionId, messageId) => ipcRenderer.invoke('sessions:turn-delete', sessionId, messageId),
  getWorkspacePath: () => ipcRenderer.invoke('workspace:path'),
  getAiConfiguration: () => ipcRenderer.invoke('ai:get-config'),
  saveProviderProfile: (profile) => ipcRenderer.invoke('ai:save-profile', profile),
  setProviderApiKey: (providerId, apiKey) => ipcRenderer.invoke('ai:set-api-key', providerId, apiKey),
  clearProviderApiKey: (providerId) => ipcRenderer.invoke('ai:clear-api-key', providerId),
  listProviderModels: (providerId) => ipcRenderer.invoke('ai:list-models', providerId),
  testProviderConnection: (providerId) => ipcRenderer.invoke('ai:test-connection', providerId),
  sendPrompt: (request) => ipcRenderer.invoke('ai:send-prompt', request),
  cancelAiStream: (requestId) => ipcRenderer.invoke('ai:cancel-stream', requestId),
  extractOcrText: (sessionId, captureId, requestId) => (
    ipcRenderer.invoke('ocr:extract-text', sessionId, captureId, requestId)
  ),
  cancelOcr: (requestId) => ipcRenderer.invoke('ocr:cancel', requestId),
  saveCaptureOcr: (sessionId, captureId, text) => (
    ipcRenderer.invoke('ocr:save-text', sessionId, captureId, text)
  ),
  startRegionCapture: () => ipcRenderer.invoke('capture:start'),
  attachCapture: (sessionId, captureId) => ipcRenderer.invoke('capture:attach', sessionId, captureId),
  copyCapture: (captureId) => ipcRenderer.invoke('capture:copy', captureId),
  discardCapture: (captureId) => ipcRenderer.invoke('capture:discard', captureId),
  getCaptureImage: (sessionId, captureId) => ipcRenderer.invoke('capture:image', sessionId, captureId),
  removeCapture: (sessionId, captureId) => ipcRenderer.invoke('capture:remove', sessionId, captureId),
  onCaptureReady: (listener) => {
    captureListener = listener
    while (pendingCapturePreviews.length > 0) captureListener(pendingCapturePreviews.shift())
    return () => {
      if (captureListener === listener) captureListener = undefined
    }
  },
  onWarning: (listener) => {
    warningListener = listener
    while (pendingWarnings.length > 0) warningListener(pendingWarnings.shift())
    return () => {
      if (warningListener === listener) warningListener = undefined
    }
  },
  onAiStreamEvent: (listener) => {
    aiStreamListener = listener
    while (pendingAiStreamEvents.length > 0) aiStreamListener(pendingAiStreamEvents.shift())
    return () => {
      if (aiStreamListener === listener) aiStreamListener = undefined
    }
  },
})
