const image = document.getElementById('snapshot')
const selection = document.getElementById('selection')
const dimensions = document.getElementById('dimensions')
const message = document.getElementById('message')
let captureToken
let dragStart

function showMessage(text) {
  message.textContent = text
  message.classList.add('visible')
  window.setTimeout(() => message.classList.remove('visible'), 2600)
}

function boundedPoint(event) {
  return {
    x: Math.max(0, Math.min(window.innerWidth, event.clientX)),
    y: Math.max(0, Math.min(window.innerHeight, event.clientY)),
  }
}

function updateSelection(point) {
  const left = Math.min(dragStart.x, point.x)
  const top = Math.min(dragStart.y, point.y)
  const width = Math.abs(point.x - dragStart.x)
  const height = Math.abs(point.y - dragStart.y)
  selection.style.left = `${left}px`
  selection.style.top = `${top}px`
  selection.style.width = `${width}px`
  selection.style.height = `${height}px`
  selection.classList.add('visible')
  dimensions.textContent = `${Math.round(width)} × ${Math.round(height)}`
  dimensions.style.left = `${Math.min(window.innerWidth - 90, left + width + 8)}px`
  dimensions.style.top = `${Math.min(window.innerHeight - 26, top + height + 8)}px`
  dimensions.style.display = 'block'
}

window.captureOverlay.onInitialize((payload) => {
  captureToken = payload.token
  image.onload = () => window.captureOverlay.ready(captureToken)
  image.onerror = () => window.captureOverlay.fail(captureToken, 'Could not display the captured screen image.')
  image.src = payload.imageDataUrl
})

window.captureOverlay.onError((payload) => {
  if (payload.token === captureToken) showMessage(payload.message)
})

document.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !captureToken) return
  dragStart = boundedPoint(event)
  document.body.setPointerCapture(event.pointerId)
  updateSelection(dragStart)
})

document.addEventListener('pointermove', (event) => {
  if (dragStart) updateSelection(boundedPoint(event))
})

document.addEventListener('pointerup', (event) => {
  if (!dragStart) return
  const end = boundedPoint(event)
  const rect = {
    x: Math.min(dragStart.x, end.x),
    y: Math.min(dragStart.y, end.y),
    width: Math.abs(end.x - dragStart.x),
    height: Math.abs(end.y - dragStart.y),
  }
  dragStart = undefined
  if (rect.width === 0 || rect.height === 0) {
    showMessage('Drag a rectangle larger than zero pixels.')
    return
  }
  window.captureOverlay.select(captureToken, rect)
})

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && captureToken) {
    event.preventDefault()
    window.captureOverlay.cancel(captureToken)
  }
})

document.addEventListener('contextmenu', (event) => event.preventDefault())
