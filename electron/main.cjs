const path = require('node:path')
const { randomUUID } = require('node:crypto')
const {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  safeStorage,
  screen,
} = require('electron')
const { captureSourcesForDisplays, clampCropRect } = require('./capture-utils.cjs')
const { createShortcutRegistry } = require('./shortcut-registry.cjs')
const { createWorkspaceStore } = require('./store.cjs')
const { createAiRouter } = require('./ai-router.cjs')
const { createOcrService } = require('./ocr-service.cjs')
const { applyContentProtection } = require('./window-policy.cjs')

const CAPTURE_MAX_BYTES = 25 * 1024 * 1024
const shortcutRegistry = createShortcutRegistry(globalShortcut)
const pendingCaptures = new Map()
const pendingWarnings = []
let workspacePath
let store
let currentSettings
let mainWindow
let activeCapture
let aiRouter
let ocrService

function getWorkspacePath() {
  if (process.env.SOLVED_AI_WORKSPACE) return process.env.SOLVED_AI_WORKSPACE
  return process.platform === 'win32'
    ? path.join('D:\\', 'solved.ai')
    : path.join(app.getPath('documents'), 'solved.ai')
}

function notifyRenderer(channel, message) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send(channel, message)
  } else {
    pendingWarnings.push({ channel, message })
  }
}

function flushPendingWarnings() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  while (pendingWarnings.length > 0) {
    const warning = pendingWarnings.shift()
    mainWindow.webContents.send(warning.channel, warning.message)
  }
}

function toggleWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isVisible()) {
    mainWindow.hide()
  } else {
    mainWindow.show()
    mainWindow.focus()
  }
}

function applyProtectionToOpenWindows(enabled) {
  const warnings = []
  for (const window of BrowserWindow.getAllWindows()) {
    const warning = applyContentProtection(window, enabled)
    if (warning) warnings.push(warning)
  }
  if (enabled && process.platform === 'linux') {
    warnings.push('Capture exclusion is best-effort and may not be supported by this Linux compositor or capture method.')
  }
  return warnings
}

function validateSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('Settings must be an object.')
  }
  const allowedFields = [
    'hotkey',
    'captureHotkey',
    'excludeFromCapture',
    'theme',
    'alwaysOnTop',
    'opacity',
    'activeProviderId',
    'activeModel',
    'localOnlyMode',
  ]
  if (Object.keys(settings).some((key) => !allowedFields.includes(key))) {
    throw new Error('Settings contain an unsupported field.')
  }
  for (const field of ['hotkey', 'captureHotkey']) {
    if (field in settings && (
      typeof settings[field] !== 'string'
      || settings[field].length < 1
      || settings[field].length > 64
    )) {
      throw new Error(`${field} must contain between 1 and 64 characters.`)
    }
  }
  if ('excludeFromCapture' in settings && typeof settings.excludeFromCapture !== 'boolean') {
    throw new Error('Capture exclusion must be enabled or disabled.')
  }
  if ('theme' in settings && !['dark', 'light'].includes(settings.theme)) {
    throw new Error('Theme must be either dark or light.')
  }
  if ('alwaysOnTop' in settings && typeof settings.alwaysOnTop !== 'boolean') {
    throw new Error('Keep on top must be enabled or disabled.')
  }
  if ('opacity' in settings && (
    typeof settings.opacity !== 'number'
    || !Number.isFinite(settings.opacity)
    || settings.opacity < 0.35
    || settings.opacity > 1
  )) {
    throw new Error('Opacity must be between 0.35 and 1.')
  }
  if ('activeProviderId' in settings && (
    typeof settings.activeProviderId !== 'string'
    || settings.activeProviderId.length > 48
  )) {
    throw new Error('Provider ID must be at most 48 characters.')
  }
  if ('activeModel' in settings && (
    typeof settings.activeModel !== 'string'
    || settings.activeModel.length > 200
  )) {
    throw new Error('Model name must be at most 200 characters.')
  }
  if ('localOnlyMode' in settings && typeof settings.localOnlyMode !== 'boolean') {
    throw new Error('Local-only mode must be enabled or disabled.')
  }
}

async function updateSettings(updates) {
  validateSettings(updates)
  const previousSettings = currentSettings
  const next = { ...previousSettings, ...updates }
  const warnings = []
  const changedShortcuts = []
  const shortcutUpdates = [
    { key: 'hotkey', name: 'toggle', callback: toggleWindow },
    { key: 'captureHotkey', name: 'capture', callback: triggerCaptureFromShortcut },
  ]

  for (const shortcut of shortcutUpdates) {
    if (next[shortcut.key] === previousSettings[shortcut.key]) continue
    const warning = shortcutRegistry.register(shortcut.name, next[shortcut.key], shortcut.callback)
    if (warning) {
      warnings.push(warning)
      next[shortcut.key] = previousSettings[shortcut.key]
    } else {
      changedShortcuts.push(shortcut)
    }
  }

  let savedSettings
  try {
    savedSettings = await store.updateSettings(next)
  } catch (error) {
    for (const shortcut of changedShortcuts.reverse()) {
      shortcutRegistry.unregister(shortcut.name)
      const warning = shortcutRegistry.register(
        shortcut.name,
        previousSettings[shortcut.key],
        shortcut.callback,
      )
      if (warning) console.error('Could not restore a previous global shortcut:', warning)
    }
    throw error
  }

  currentSettings = savedSettings
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(savedSettings.alwaysOnTop)
  }
  if (savedSettings.excludeFromCapture !== previousSettings.excludeFromCapture) {
    warnings.push(...applyProtectionToOpenWindows(savedSettings.excludeFromCapture))
  }
  return { settings: savedSettings, warnings }
}

function restoreMainWindow(capture) {
  if (!capture.wasVisible || !mainWindow || mainWindow.isDestroyed()) return
  mainWindow.show()
  if (capture.wasFocused) mainWindow.focus()
}

function finishActiveCapture(capture, result) {
  if (activeCapture !== capture) return
  activeCapture = undefined
  for (const overlay of capture.overlays) {
    if (!overlay.window.isDestroyed()) overlay.window.close()
  }
  restoreMainWindow(capture)
  capture.resolve(result)
}

function failActiveCapture(capture, error) {
  if (activeCapture !== capture) return
  activeCapture = undefined
  for (const overlay of capture.overlays) {
    if (!overlay.window.isDestroyed()) overlay.window.close()
  }
  restoreMainWindow(capture)
  capture.reject(error)
}

function createSelectionWindow(capture, displayCapture) {
  const { display, image } = displayCapture
  const window = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'capture-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  window.setAlwaysOnTop(true, 'screen-saver')
  const protectionWarning = applyContentProtection(window, currentSettings.excludeFromCapture)
  if (protectionWarning) notifyRenderer('app:warning', protectionWarning)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const overlay = { window, display, image }
  capture.overlays.push(overlay)
  window.on('closed', () => {
    if (activeCapture === capture) finishActiveCapture(capture, null)
  })

  return window.loadFile(path.join(__dirname, 'capture.html')).then(() => {
    if (activeCapture !== capture || window.isDestroyed()) return
    const size = image.getSize()
    window.webContents.send('capture:init', {
      token: capture.token,
      imageDataUrl: image.toDataURL(),
      viewport: { width: display.bounds.width, height: display.bounds.height },
      imageSize: size,
    })
  })
}

async function startRegionCapture() {
  if (activeCapture) throw new Error('A region selection is already in progress.')
  if (pendingCaptures.size >= 1) throw new Error('Attach or discard the pending snippet before capturing another.')
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('The solved.ai window is not available.')

  const wasVisible = mainWindow.isVisible()
  const captureWindowState = { wasVisible, wasFocused: wasVisible && mainWindow.isFocused() }
  if (wasVisible) mainWindow.hide()
  await new Promise((resolve) => setTimeout(resolve, 180))

  let capture
  try {
    const displays = screen.getAllDisplays()
    if (displays.length === 0) throw new Error('No display is available for region capture.')

    const maxWidth = Math.max(...displays.map((display) => Math.round(display.bounds.width * display.scaleFactor)))
    const maxHeight = Math.max(...displays.map((display) => Math.round(display.bounds.height * display.scaleFactor)))
    let sources
    try {
      sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: maxWidth, height: maxHeight },
        fetchWindowIcons: false,
      })
    } catch (error) {
      throw new Error(`Could not capture the display. Check screen-recording permission: ${error.message}`, { cause: error })
    }

    const displayCaptures = captureSourcesForDisplays(sources, displays)
    let resolveCapture
    let rejectCapture
    const result = new Promise((resolve, reject) => {
      resolveCapture = resolve
      rejectCapture = reject
    })
    // Keep an early selector failure handled until this setup flow awaits the result below.
    result.catch(() => {})
    capture = {
      token: randomUUID(),
      overlays: [],
      launching: true,
      resolve: resolveCapture,
      reject: rejectCapture,
      ...captureWindowState,
    }
    activeCapture = capture
    for (const displayCapture of displayCaptures) {
      if (activeCapture !== capture) throw new Error('Screen selection ended before every display was ready.')
      await createSelectionWindow(capture, displayCapture)
      if (activeCapture !== capture) throw new Error('Screen selection ended before every display was ready.')
    }
    capture.launching = false
    for (const overlay of capture.overlays) {
      if (overlay.ready && !overlay.window.isDestroyed()) overlay.window.show()
    }
    const focusedOverlay = capture.overlays.find((overlay) => overlay.ready && !overlay.window.isDestroyed())
    if (focusedOverlay) focusedOverlay.window.focus()
    return await result
  } catch (error) {
    if (capture && activeCapture === capture) {
      finishActiveCapture(capture, null)
    } else {
      restoreMainWindow(captureWindowState)
    }
    throw error
  }
}

function sendSelectionError(sender, token, message) {
  if (!sender.isDestroyed()) sender.send('capture:error', { token, message })
}

ipcMain.on('capture:select', (event, request) => {
  const capture = activeCapture
  if (!capture || request?.token !== capture.token) return
  const overlay = capture.overlays.find((item) => item.window.webContents.id === event.sender.id)
  if (!overlay) return

  try {
    const imageSize = overlay.image.getSize()
    const crop = clampCropRect(
      request.rect,
      { width: overlay.display.bounds.width, height: overlay.display.bounds.height },
      imageSize,
    )
    if (!crop) {
      sendSelectionError(event.sender, capture.token, 'Select an area larger than zero pixels.')
      return
    }

    const cropped = overlay.image.crop(crop)
    const png = cropped.toPNG()
    if (png.length === 0 || png.length > CAPTURE_MAX_BYTES) {
      sendSelectionError(event.sender, capture.token, 'The selected image is empty or exceeds the 25 MB preview limit.')
      return
    }

    const preview = {
      id: capture.token,
      dataUrl: cropped.toDataURL(),
      width: crop.width,
      height: crop.height,
    }
    pendingCaptures.set(capture.token, { png, image: cropped, preview })
    finishActiveCapture(capture, preview)
  } catch (error) {
    sendSelectionError(event.sender, capture.token, `Could not crop this selection: ${error.message}`)
  }
})

ipcMain.on('capture:ready', (event, request) => {
  const capture = activeCapture
  if (!capture || request?.token !== capture.token) return
  const overlay = capture.overlays.find((item) => item.window.webContents.id === event.sender.id)
  if (!overlay || overlay.window.isDestroyed()) return
  overlay.ready = true
  if (!capture.launching) {
    overlay.window.show()
    overlay.window.focus()
  }
})

ipcMain.on('capture:fail', (event, request) => {
  const capture = activeCapture
  if (!capture || request?.token !== capture.token) return
  const isSelectionWindow = capture.overlays.some((item) => item.window.webContents.id === event.sender.id)
  if (isSelectionWindow) failActiveCapture(capture, new Error(request.message || 'The screen selector could not be displayed.'))
})

ipcMain.on('capture:cancel', (event, request) => {
  const capture = activeCapture
  if (!capture || request?.token !== capture.token) return
  const isSelectionWindow = capture.overlays.some((item) => item.window.webContents.id === event.sender.id)
  if (isSelectionWindow) finishActiveCapture(capture, null)
})

async function triggerCaptureFromShortcut() {
  try {
    const result = await startRegionCapture()
    if (result && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
      mainWindow.focus()
      mainWindow.webContents.send('capture:ready', result)
    }
  } catch (error) {
    notifyRenderer('app:warning', `Region capture did not start: ${error.message}`)
  }
}

ipcMain.handle('settings:get', () => store.getSettings())
ipcMain.handle('settings:update', (_event, updates) => updateSettings(updates))
ipcMain.handle('settings:set-capture-exclusion', async (_event, enabled) => {
  if (typeof enabled !== 'boolean') throw new Error('Capture exclusion must be enabled or disabled.')
  return updateSettings({ excludeFromCapture: enabled })
})
ipcMain.handle('sessions:list', () => store.listSessions())
ipcMain.handle('sessions:create', (_event, title) => {
  if (typeof title !== 'string') throw new Error('Session title must be text.')
  return store.createSession(title)
})
ipcMain.handle('sessions:delete', async (_event, sessionId) => {
  if (aiRouter) aiRouter.cancelSession(sessionId)
  if (ocrService) ocrService.cancelSession(sessionId)
  return store.deleteSession(sessionId)
})
ipcMain.handle('sessions:message-delete', (_event, sessionId, messageId) => (
  store.deleteMessage(sessionId, messageId)
))
ipcMain.handle('sessions:turn-delete', (_event, sessionId, messageId) => (
  store.deleteTurn(sessionId, messageId)
))
ipcMain.handle('ai:get-config', () => store.getProviderConfiguration())
ipcMain.handle('ai:save-profile', (_event, profile) => store.saveProviderProfile(profile))
ipcMain.handle('ai:set-api-key', (_event, providerId, apiKey) => store.setApiKey(providerId, apiKey))
ipcMain.handle('ai:clear-api-key', (_event, providerId) => store.clearApiKey(providerId))
ipcMain.handle('ai:list-models', (_event, providerId) => aiRouter.listModels(providerId))
ipcMain.handle('ai:test-connection', (_event, providerId) => aiRouter.testConnection(providerId))
ipcMain.handle('ai:send-prompt', (_event, request) => aiRouter.startPrompt(request))
ipcMain.handle('ai:cancel-stream', (_event, requestId) => aiRouter.cancelStream(requestId))
ipcMain.handle('ocr:extract-text', (_event, sessionId, captureId, requestId) => (
  ocrService.extractCapture(sessionId, captureId, requestId)
))
ipcMain.handle('ocr:cancel', (_event, requestId) => ocrService.cancel(requestId))
ipcMain.handle('ocr:save-text', (_event, sessionId, captureId, text) => (
  store.saveCaptureOcr(sessionId, captureId, text, {
    engine: 'Manual edit',
    confidence: null,
  })
))
ipcMain.handle('workspace:path', () => workspacePath)
ipcMain.handle('capture:start', () => startRegionCapture())
ipcMain.handle('capture:attach', async (_event, sessionId, captureId) => {
  const pending = pendingCaptures.get(captureId)
  if (!pending) throw new Error('This snippet is no longer available to attach.')
  const session = await store.addCapture(sessionId, pending.png, {
    width: pending.preview.width,
    height: pending.preview.height,
  })
  pendingCaptures.delete(captureId)
  return session
})
ipcMain.handle('capture:copy', (_event, captureId) => {
  const pending = pendingCaptures.get(captureId)
  if (!pending) throw new Error('This snippet is no longer available to copy.')
  clipboard.writeImage(pending.image)
  return true
})
ipcMain.handle('capture:discard', (_event, captureId) => {
  if (!pendingCaptures.delete(captureId)) throw new Error('This snippet is no longer available to discard.')
})
ipcMain.handle('capture:image', async (_event, sessionId, captureId) => {
  const png = await store.readCapture(sessionId, captureId)
  return `data:image/png;base64,${png.toString('base64')}`
})
ipcMain.handle('capture:remove', (_event, sessionId, captureId) => store.removeCapture(sessionId, captureId))

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 620,
    title: 'solved.ai',
    backgroundColor: '#101015',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  const protectionWarning = applyContentProtection(mainWindow, currentSettings.excludeFromCapture)
  if (protectionWarning) notifyRenderer('app:warning', protectionWarning)
  mainWindow.setAlwaysOnTop(currentSettings.alwaysOnTop)
  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.once('did-finish-load', flushPendingWarnings)

  const devServerUrl = process.env.VITE_DEV_SERVER_URL
  const loadPromise = devServerUrl
    ? mainWindow.loadURL(devServerUrl)
    : mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  loadPromise.catch((error) => {
    console.error('Could not load the application UI:', error)
    dialog.showErrorBox('solved.ai could not open', error.message)
    app.quit()
  })

  mainWindow.on('closed', () => {
    mainWindow = undefined
    if (aiRouter) aiRouter.cancelAll()
    if (activeCapture) finishActiveCapture(activeCapture, null)
  })
}

app.whenReady().then(async () => {
  app.setAppUserModelId('ai.solved.desktop')
  try {
    workspacePath = getWorkspacePath()
    store = createWorkspaceStore(workspacePath, { safeStorage })
    currentSettings = await store.getSettings()
    aiRouter = createAiRouter({
      store,
      emit: (event) => notifyRenderer('ai:stream-event', event),
    })
    ocrService = createOcrService({
      store,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
    })
    createWindow()

    const toggleWarning = shortcutRegistry.register('toggle', currentSettings.hotkey, toggleWindow)
    const captureWarning = shortcutRegistry.register('capture', currentSettings.captureHotkey, triggerCaptureFromShortcut)
    if (toggleWarning) notifyRenderer('app:warning', toggleWarning)
    if (captureWarning) notifyRenderer('app:warning', captureWarning)
    if (currentSettings.excludeFromCapture && process.platform === 'linux') {
      notifyRenderer('app:warning', 'Capture exclusion is best-effort and may not be supported by this Linux compositor or capture method.')
    }
  } catch (error) {
    console.error('Could not initialize solved.ai:', error)
    dialog.showErrorBox('solved.ai could not start', error.message)
    app.quit()
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => {
  shortcutRegistry.unregisterAll()
  if (aiRouter) aiRouter.cancelAll()
  if (ocrService) ocrService.cancelAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
