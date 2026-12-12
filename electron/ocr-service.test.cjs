const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createOcrService, validatePng } = require('./ocr-service.cjs')
const { createWorkspaceStore } = require('./store.cjs')

const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII=',
  'base64',
)

async function createFixture(t, createWorker) {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'solved-ai-ocr-'))
  t.after(() => fs.rm(workspace, { recursive: true, force: true }))
  const store = createWorkspaceStore(workspace)
  const session = await store.createSession('OCR service test')
  const updated = await store.addCapture(session.id, onePixelPng, { width: 1, height: 1 })
  const capture = updated.captures[0]
  const service = createOcrService({ store, createWorker })
  return { capture, service, session, store }
}

test('extracts local OCR text, reports confidence, and persists the result', async (t) => {
  let workerOptions
  let terminateCalls = 0
  const fixture = await createFixture(t, async (_language, _oem, options) => {
    workerOptions = options
    return {
      recognize: async () => ({ data: { text: 'int main() {\n  return 0;\n}', confidence: 91.25 } }),
      terminate: async () => { terminateCalls += 1 },
    }
  })

  const result = await fixture.service.extractCapture(
    fixture.session.id,
    fixture.capture.id,
    'ocr-success-1',
  )

  assert.equal(result.status, 'done')
  assert.equal(result.text, 'int main() {\n  return 0;\n}')
  assert.equal(result.confidence, 91.25)
  assert.equal(result.capture.ocrEngine, 'Tesseract.js (English)')
  assert.equal(result.capture.ocrStatus, 'done')
  assert.ok(result.capture.ocrUpdatedAt)
  assert.equal(workerOptions.gzip, true)
  assert.equal(workerOptions.cacheMethod, 'none')
  assert.match(workerOptions.langPath, /@tesseract\.js-data[\\/]eng[\\/]4\.0\.0$/)
  assert.equal(terminateCalls, 1)
  assert.equal((await fixture.store.listSessions())[0].captures[0].ocrText, result.text)
})

test('persists no-text OCR results with an explicit empty status', async (t) => {
  const fixture = await createFixture(t, async () => ({
    recognize: async () => ({ data: { text: ' \n ', confidence: 0 } }),
    terminate: async () => {},
  }))

  const result = await fixture.service.extractCapture(
    fixture.session.id,
    fixture.capture.id,
    'ocr-empty-1',
  )

  assert.equal(result.status, 'empty')
  assert.equal(result.capture.ocrText, ' \n ')
  assert.equal(result.capture.ocrStatus, 'empty')
  assert.equal(result.capture.ocrConfidence, 0)
})

test('rejects missing, corrupt, zero-size, and oversized PNG captures before starting OCR', async (t) => {
  let workerCalls = 0
  const fixture = await createFixture(t, async () => {
    workerCalls += 1
    return { recognize: async () => ({ data: { text: '' } }), terminate: async () => {} }
  })

  await assert.rejects(
    fixture.service.extractCapture(fixture.session.id, 'missing-capture', 'ocr-missing-1'),
    /not attached to this session/,
  )
  assert.throws(() => validatePng(Buffer.alloc(0)), /empty/)
  assert.throws(() => validatePng(Buffer.from('not a PNG')), /not a valid PNG/)
  const zeroSizePng = Buffer.from(onePixelPng)
  zeroSizePng.writeUInt32BE(0, 16)
  assert.throws(() => validatePng(zeroSizePng), /zero dimensions/)
  const tooLarge = Buffer.alloc(25 * 1024 * 1024 + 1)
  assert.throws(() => validatePng(tooLarge), /25 MB/)
  const tooManyPixels = Buffer.from(onePixelPng)
  tooManyPixels.writeUInt32BE(10_000, 16)
  tooManyPixels.writeUInt32BE(5_000, 20)
  assert.throws(() => validatePng(tooManyPixels), /40-megapixel/)
  assert.equal(workerCalls, 0)
})

test('cancels a running OCR job and terminates its worker', async (t) => {
  let resolveRecognition
  let terminateCalls = 0
  let workerStarted
  const started = new Promise((resolve) => { workerStarted = resolve })
  const fixture = await createFixture(t, async () => ({
    recognize: () => {
      workerStarted()
      return new Promise((resolve) => { resolveRecognition = resolve })
    },
    terminate: async () => { terminateCalls += 1 },
  }))
  const request = fixture.service.extractCapture(
    fixture.session.id,
    fixture.capture.id,
    'ocr-cancel-1',
  )

  await started
  assert.equal(fixture.service.cancel('ocr-cancel-1'), true)
  await assert.rejects(request, /cancelled/)
  assert.equal(terminateCalls, 1)
  assert.equal(fixture.service.cancel('ocr-cancel-1'), false)
  resolveRecognition({ data: { text: 'late result' } })
})

test('rejects OCR worker failures rather than returning a success-shaped empty result', async (t) => {
  const fixture = await createFixture(t, async () => ({
    recognize: async () => { throw new Error('corrupt image data') },
    terminate: async () => {},
  }))

  await assert.rejects(
    fixture.service.extractCapture(fixture.session.id, fixture.capture.id, 'ocr-error-1'),
    /corrupt image data/,
  )
  assert.equal((await fixture.store.listSessions())[0].captures[0].ocrUpdatedAt, '')
})

test('normalizes non-Error worker failures to an actionable OCR error', async (t) => {
  const fixture = await createFixture(t, async () => ({
    recognize: async () => { throw undefined },
    terminate: async () => {},
  }))

  await assert.rejects(
    fixture.service.extractCapture(fixture.session.id, fixture.capture.id, 'ocr-unknown-error-1'),
    /could not read or process this PNG/,
  )
})
