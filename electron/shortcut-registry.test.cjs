const assert = require('node:assert/strict')
const test = require('node:test')
const { createShortcutRegistry } = require('./shortcut-registry.cjs')

function createFakeApi(rejectedAccelerators = []) {
  const registrations = new Map()
  const unregistered = []
  return {
    registrations,
    unregistered,
    register(accelerator, callback) {
      if (rejectedAccelerators.includes(accelerator)) return false
      registrations.set(accelerator, callback)
      return true
    },
    unregister(accelerator) {
      unregistered.push(accelerator)
      registrations.delete(accelerator)
    },
    unregisterAll() {
      registrations.clear()
    },
  }
}

test('keeps the previous shortcut active when a replacement is rejected', () => {
  const api = createFakeApi(['Alt+Shift+S'])
  const registry = createShortcutRegistry(api)
  const callback = () => {}

  assert.equal(registry.register('capture', 'CommandOrControl+Shift+S', callback), null)
  const warning = registry.register('capture', 'Alt+Shift+S', () => {})

  assert.match(warning, /previous shortcut remains active/)
  assert.equal(registry.get('capture'), 'CommandOrControl+Shift+S')
  assert.equal(api.registrations.has('CommandOrControl+Shift+S'), true)
  assert.deepEqual(api.unregistered, [])
})

test('unregisters the old shortcut only after a new accelerator registers', () => {
  const api = createFakeApi()
  const registry = createShortcutRegistry(api)
  const callback = () => {}

  registry.register('toggle', 'CommandOrControl+Shift+Space', callback)
  assert.equal(registry.register('toggle', 'Alt+Shift+Space', callback), null)
  assert.equal(registry.get('toggle'), 'Alt+Shift+Space')
  assert.equal(api.registrations.has('CommandOrControl+Shift+Space'), false)
  assert.deepEqual(api.unregistered, ['CommandOrControl+Shift+Space'])
})
