const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const test = require('node:test')

function createRendererHarness() {
  const documentHandlers = new Map()
  const windowHandlers = new Map()
  const cancelled = []
  const selections = []
  const elements = new Map()
  let initialize

  for (const id of ['snapshot', 'selection', 'dimensions', 'message']) {
    const classes = new Set()
    elements.set(id, {
      style: {},
      classList: {
        add: (value) => classes.add(value),
        remove: (value) => classes.delete(value),
        contains: (value) => classes.has(value),
      },
      textContent: '',
    })
  }

  const document = {
    body: { setPointerCapture() {} },
    getElementById: (id) => elements.get(id),
    addEventListener: (name, handler) => documentHandlers.set(name, handler),
  }
  const window = {
    innerWidth: 100,
    innerHeight: 80,
    addEventListener: (name, handler) => windowHandlers.set(name, handler),
    setTimeout: (callback) => callback(),
    captureOverlay: {
      onInitialize: (listener) => { initialize = listener },
      onError() {},
      cancel: (token) => cancelled.push(token),
      select: (token, rect) => selections.push({ token, rect }),
    },
  }
  const source = fs.readFileSync(path.join(__dirname, 'capture-renderer.js'), 'utf8')
  vm.runInNewContext(source, { document, window, Math })
  initialize({ token: 'capture-token', imageDataUrl: 'data:image/png;base64,AA==' })

  return { cancelled, documentHandlers, elements, selections, windowHandlers }
}

test('Escape sends cancellation for the active capture token', () => {
  const harness = createRendererHarness()
  let prevented = false

  harness.windowHandlers.get('keydown')({
    key: 'Escape',
    preventDefault: () => { prevented = true },
  })

  assert.equal(prevented, true)
  assert.deepEqual(harness.cancelled, ['capture-token'])
})

test('zero-area pointer drags stay local while valid drags send a rectangle', () => {
  const harness = createRendererHarness()
  const pointerDown = harness.documentHandlers.get('pointerdown')
  const pointerUp = harness.documentHandlers.get('pointerup')

  pointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 })
  pointerUp({ clientX: 10, clientY: 10 })
  assert.equal(harness.selections.length, 0)
  assert.match(harness.elements.get('message').textContent, /larger than zero/)

  pointerDown({ button: 0, clientX: 5, clientY: 7, pointerId: 2 })
  pointerUp({ clientX: 25, clientY: 37 })
  assert.deepEqual(JSON.parse(JSON.stringify(harness.selections)), [{
    token: 'capture-token',
    rect: { x: 5, y: 7, width: 20, height: 30 },
  }])
})
