const assert = require('node:assert/strict')
const test = require('node:test')
const { applyContentProtection } = require('./window-policy.cjs')

test('applies the requested capture protection state to a live window', () => {
  const calls = []
  const window = {
    isDestroyed: () => false,
    setContentProtection: (enabled) => calls.push(enabled),
  }

  assert.equal(applyContentProtection(window, true), null)
  assert.equal(applyContentProtection(window, false), null)
  assert.deepEqual(calls, [true, false])
})

test('skips destroyed windows and surfaces native API errors', () => {
  let called = false
  assert.equal(applyContentProtection({ isDestroyed: () => true }, true), null)

  const warning = applyContentProtection({
    isDestroyed: () => false,
    setContentProtection: () => {
      called = true
      throw new Error('unsupported')
    },
  }, true)

  assert.equal(called, true)
  assert.equal(warning, 'Could not apply the capture-exclusion setting: unsupported')
})
