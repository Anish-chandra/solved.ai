const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { createWorker } = require('tesseract.js')

const ENGINE = 'Tesseract.js (English)'
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
const MAX_IMAGE_PIXELS = 40_000_000
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const dataPackagePath = path.dirname(require.resolve('@tesseract.js-data/eng'))
const tesseractSourcePath = path.dirname(require.resolve('tesseract.js'))
const DEFAULT_WORKER_PATH = path.join(tesseractSourcePath, 'worker-script', 'node', 'index.js')

function validatePng(image) {
  if (!Buffer.isBuffer(image) || image.length === 0) {
    throw new Error('The attached capture is empty.')
  }
  if (image.length > MAX_IMAGE_BYTES) {
    throw new Error('The attached capture exceeds the 25 MB OCR limit.')
  }
  if (image.length < 24 || !image.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('The attached capture is not a valid PNG image.')
  }
  if (image.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('The attached capture has an invalid PNG header.')
  }

  const width = image.readUInt32BE(16)
  const height = image.readUInt32BE(20)
  if (width === 0 || height === 0) {
    throw new Error('The attached capture has zero dimensions.')
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new Error('The attached capture exceeds the 40-megapixel OCR limit.')
  }
}

function raceWithSignal(promise, signal, onLateValue) {
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => {
      settled = true
      cleanup()
      reject(new Error('OCR extraction was cancelled.'))
    }

    if (signal.aborted) {
      reject(new Error('OCR extraction was cancelled.'))
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then((value) => {
      if (settled) {
        if (onLateValue) onLateValue(value)
        return
      }
      settled = true
      cleanup()
      resolve(value)
    }, (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    })
  })
}

function createOcrService(options = {}) {
  if (!options.store) throw new Error('An OCR service requires a workspace store.')
  const store = options.store
  const workerFactory = options.createWorker || createWorker
  const activeRequests = new Map()
  const isPackaged = Boolean(options.isPackaged)
  const langPath = options.langPath || (isPackaged
    ? path.join(options.resourcesPath || '', 'tesseract', 'eng')
    : path.join(dataPackagePath, '4.0.0'))
  const workerPath = options.workerPath || DEFAULT_WORKER_PATH

  function terminateWorker(worker) {
    return Promise.resolve(worker.terminate())
  }

  async function extractCapture(sessionId, captureId, requestId = randomUUID()) {
    if (typeof sessionId !== 'string' || !sessionId
        || typeof captureId !== 'string' || !captureId) {
      throw new Error('A session and capture are required for OCR.')
    }
    if (typeof requestId !== 'string' || !/^[a-z0-9._-]{1,128}$/i.test(requestId)) {
      throw new Error('The OCR request ID is invalid.')
    }
    if (activeRequests.has(requestId)) throw new Error('That OCR request is already running.')

    const controller = new AbortController()
    const request = { controller, sessionId }
    activeRequests.set(requestId, request)
    let worker
    let termination
    const terminate = () => {
      if (!worker) return Promise.resolve()
      if (!termination) termination = terminateWorker(worker)
      return termination
    }
    const onAbort = () => {
      void terminate().catch((error) => {
        console.error('Could not stop the OCR worker:', error)
      })
    }
    controller.signal.addEventListener('abort', onAbort)

    try {
      const sessions = await store.listSessions()
      const session = sessions.find((item) => item.id === sessionId)
      if (!session || !session.captures.some((item) => item.id === captureId)) {
        throw new Error('Capture is not attached to this session.')
      }
      const image = await store.readCapture(sessionId, captureId)
      validatePng(image)

      if (isPackaged && !options.resourcesPath) {
        throw new Error('The packaged local OCR language data path is unavailable.')
      }
      const workerPromise = Promise.resolve(workerFactory('eng', 1, {
        workerPath,
        langPath,
        gzip: true,
        cacheMethod: 'none',
        logger: () => {},
        errorHandler: (error) => options.onWorkerError?.(error),
      }))
      worker = await raceWithSignal(workerPromise, controller.signal, (lateWorker) => {
        void terminateWorker(lateWorker).catch((error) => {
          console.error('Could not stop the cancelled OCR worker:', error)
        })
      })
      const recognition = await raceWithSignal(
        Promise.resolve(worker.recognize(image)),
        controller.signal,
      )
      if (controller.signal.aborted) throw new Error('OCR extraction was cancelled.')

      const text = typeof recognition?.data?.text === 'string'
        ? recognition.data.text
        : ''
      const status = text.trim() ? 'done' : 'empty'
      const confidence = Number.isFinite(recognition?.data?.confidence)
        ? Math.min(100, Math.max(0, recognition.data.confidence))
        : null
      const updatedSession = await store.saveCaptureOcr(sessionId, captureId, text, {
        engine: ENGINE,
        status,
        confidence,
      })
      const capture = updatedSession.captures.find((item) => item.id === captureId)
      return { capture, session: updatedSession, status, text, confidence }
    } catch (error) {
      if (controller.signal.aborted) {
        if (error instanceof Error && error.message === 'OCR extraction was cancelled.') throw error
        throw new Error('OCR extraction was cancelled.', { cause: error })
      }
      if (error instanceof Error) throw error
      if (typeof error === 'string' && error) throw new Error(error)
      throw new Error('The local OCR worker could not read or process this PNG.')
    } finally {
      controller.signal.removeEventListener('abort', onAbort)
      activeRequests.delete(requestId)
      if (worker) await terminate()
    }
  }

  function cancel(requestId) {
    const request = activeRequests.get(requestId)
    if (!request) return false
    request.controller.abort()
    return true
  }

  function cancelSession(sessionId) {
    let cancelled = 0
    for (const [requestId, request] of activeRequests) {
      if (request.sessionId === sessionId && cancel(requestId)) cancelled += 1
    }
    return cancelled
  }

  function cancelAll() {
    for (const requestId of activeRequests.keys()) cancel(requestId)
  }

  return { extractCapture, cancel, cancelSession, cancelAll }
}

module.exports = { createOcrService, validatePng }
