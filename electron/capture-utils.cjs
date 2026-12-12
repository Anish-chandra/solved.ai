function clampCropRect(selection, viewport, image) {
  const values = [
    selection?.x,
    selection?.y,
    selection?.width,
    selection?.height,
    viewport?.width,
    viewport?.height,
    image?.width,
    image?.height,
  ]
  if (!values.every(Number.isFinite) || viewport.width <= 0 || viewport.height <= 0 || image.width <= 0 || image.height <= 0) {
    throw new TypeError('Selection, viewport, and image dimensions must be finite and positive.')
  }
  if (selection.width <= 0 || selection.height <= 0) return null

  const left = Math.max(0, Math.min(viewport.width, selection.x))
  const top = Math.max(0, Math.min(viewport.height, selection.y))
  const right = Math.max(0, Math.min(viewport.width, selection.x + selection.width))
  const bottom = Math.max(0, Math.min(viewport.height, selection.y + selection.height))
  if (right <= left || bottom <= top) return null

  const x = Math.max(0, Math.floor((left / viewport.width) * image.width))
  const y = Math.max(0, Math.floor((top / viewport.height) * image.height))
  const farX = Math.min(image.width, Math.ceil((right / viewport.width) * image.width))
  const farY = Math.min(image.height, Math.ceil((bottom / viewport.height) * image.height))
  if (farX <= x || farY <= y) return null

  return { x, y, width: farX - x, height: farY - y }
}

function captureSourcesForDisplays(sources, displays) {
  if (displays.length === 0) throw new Error('No display is available for region capture.')
  if (sources.length === 0) {
    throw new Error('No screen capture source is available. Check system screen-recording permissions and try again.')
  }
  return displays.map((display) => {
    let source = sources.find((candidate) => candidate.display_id === String(display.id))
    if (!source && displays.length === 1 && sources.length === 1) source = sources[0]
    if (!source) {
      throw new Error(`Could not match a capture source to display ${display.id}. No image was captured.`)
    }
    if (!source.thumbnail || source.thumbnail.isEmpty()) {
      throw new Error(`Display ${display.id} did not provide an image. Check screen-capture permission and try again.`)
    }
    return { display, image: source.thumbnail }
  })
}

module.exports = { captureSourcesForDisplays, clampCropRect }
