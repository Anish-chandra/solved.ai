function createShortcutRegistry(api) {
  const active = new Map()

  function register(name, accelerator, callback) {
    const previous = active.get(name)
    if (accelerator === previous) return null

    try {
      if (!api.register(accelerator, callback)) {
        return `Could not register "${accelerator}". It may be invalid or already in use; the previous shortcut remains active.`
      }
    } catch (error) {
      return `Could not register "${accelerator}": ${error.message}. The previous shortcut remains active.`
    }

    active.set(name, accelerator)
    if (previous) api.unregister(previous)
    return null
  }

  function unregister(name) {
    const accelerator = active.get(name)
    if (!accelerator) return
    api.unregister(accelerator)
    active.delete(name)
  }

  function unregisterAll() {
    api.unregisterAll()
    active.clear()
  }

  return {
    register,
    unregister,
    unregisterAll,
    get: (name) => active.get(name),
  }
}

module.exports = { createShortcutRegistry }
