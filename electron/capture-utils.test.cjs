const assert = require('node:assert/strict')
const test = require('node:test')
const { captureSourcesForDisplays, clampCropRect } = require('./capture-utils.cjs')

test('maps logical selection coordinates to the captured image pixel dimensions', () => {
  const crop = clampCropRect(
    { x: 100, y: 80, width: 400, height: 200 },
    { width: 1920, height: 1080 },
    { width: 2880, height: 1620 },
  )

  assert.deepEqual(crop, { x: 150, y: 120, width: 600, height: 300 })
})

test('scales crops correctly for 100%, 125%, 150%, and 200% display captures', () => {
  for (const scale of [1, 1.25, 1.5, 2]) {
    const crop = clampCropRect(
      { x: 40, y: 20, width: 120, height: 60 },
      { width: 1000, height: 800 },
      { width: 1000 * scale, height: 800 * scale },
    )
    assert.deepEqual(crop, {
      x: 40 * scale,
      y: 20 * scale,
      width: 120 * scale,
      height: 60 * scale,
    })
  }
})

test('clamps both selection edges and rejects zero or negative-area drags', () => {
  assert.deepEqual(
    clampCropRect(
      { x: 90, y: 70, width: 30, height: 50 },
      { width: 100, height: 100 },
      { width: 200, height: 200 },
    ),
    { x: 180, y: 140, width: 20, height: 60 },
  )
  assert.equal(
    clampCropRect(
      { x: 10, y: 10, width: 0, height: 20 },
      { width: 100, height: 100 },
      { width: 200, height: 200 },
    ),
    null,
  )
  assert.equal(
    clampCropRect(
      { x: 10, y: 10, width: -2, height: 20 },
      { width: 100, height: 100 },
      { width: 200, height: 200 },
    ),
    null,
  )
  assert.deepEqual(
    clampCropRect(
      { x: -10, y: -10, width: 20, height: 20 },
      { width: 100, height: 100 },
      { width: 200, height: 200 },
    ),
    { x: 0, y: 0, width: 20, height: 20 },
  )
})

test('rejects invalid viewport or image dimensions', () => {
  assert.throws(
    () => clampCropRect(
      { x: 0, y: 0, width: 10, height: 10 },
      { width: 0, height: 100 },
      { width: 100, height: 100 },
    ),
    /must be finite and positive/,
  )
  assert.throws(
    () => clampCropRect(
      { x: 0, y: 0, width: 10, height: 10 },
      { width: 100, height: -1 },
      { width: 100, height: 100 },
    ),
    /must be finite and positive/,
  )
})

test('uses display-local crop coordinates regardless of desktop offsets', () => {
  const displays = [
    { id: 1, bounds: { x: -1280, y: -100, width: 1280, height: 1024 } },
    { id: 2, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
  ]
  const sources = displays.map((display) => ({
    display_id: String(display.id),
    thumbnail: { isEmpty: () => false, getSize: () => ({ width: display.bounds.width * 2, height: display.bounds.height * 2 }) },
  }))
  const matched = captureSourcesForDisplays(sources, displays)

  assert.equal(matched[0].display.bounds.x, -1280)
  assert.deepEqual(
    clampCropRect(
      { x: 15, y: 25, width: 30, height: 40 },
      { width: matched[0].display.bounds.width, height: matched[0].display.bounds.height },
      matched[0].image.getSize(),
    ),
    { x: 30, y: 50, width: 60, height: 80 },
  )
})

test('reports missing screen sources and refuses ambiguous multi-display matches', () => {
  const display = { id: 1 }
  assert.throws(
    () => captureSourcesForDisplays([], [display]),
    /No screen capture source is available/,
  )
  assert.throws(
    () => captureSourcesForDisplays([
      { display_id: 'unknown', thumbnail: { isEmpty: () => false } },
    ], [display, { id: 2 }]),
    /Could not match a capture source/,
  )
})
