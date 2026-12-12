const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('captureOverlay', {
  onInitialize: (listener) => {
    const handler = (_event, payload) => listener(payload)
    ipcRenderer.on('capture:init', handler)
    return () => ipcRenderer.removeListener('capture:init', handler)
  },
  onError: (listener) => {
    const handler = (_event, payload) => listener(payload)
    ipcRenderer.on('capture:error', handler)
    return () => ipcRenderer.removeListener('capture:error', handler)
  },
  ready: (token) => ipcRenderer.send('capture:ready', { token }),
  fail: (token, message) => ipcRenderer.send('capture:fail', { token, message }),
  select: (token, rect) => ipcRenderer.send('capture:select', { token, rect }),
  cancel: (token) => ipcRenderer.send('capture:cancel', { token }),
})
