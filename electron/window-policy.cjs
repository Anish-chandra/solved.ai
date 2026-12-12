function applyContentProtection(window, enabled) {
  if (!window || window.isDestroyed()) return null
  try {
    window.setContentProtection(Boolean(enabled))
    return null
  } catch (error) {
    return `Could not apply the capture-exclusion setting: ${error.message}`
  }
}

module.exports = { applyContentProtection }
