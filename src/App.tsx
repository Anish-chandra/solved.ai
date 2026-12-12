import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import MarkdownMessage from './components/MarkdownMessage'

type Page = 'workspace' | 'settings'

function App() {
  const [page, setPage] = useState<Page>('workspace')
  const [settings, setSettings] = useState<SolvedAISettings | null>(null)
  const [sessions, setSessions] = useState<StudySession[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [workspacePath, setWorkspacePath] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [capturePreview, setCapturePreview] = useState<CapturePreview | null>(null)
  const [captureImages, setCaptureImages] = useState<Record<string, string>>({})
  const [captureOcrDrafts, setCaptureOcrDrafts] = useState<Record<string, string>>({})
  const [captureOcrErrors, setCaptureOcrErrors] = useState<Record<string, string>>({})
  const [ocrIncludedCaptureIds, setOcrIncludedCaptureIds] = useState<string[]>([])
  const [activeOcrRequests, setActiveOcrRequests] = useState<Record<string, string>>({})
  const [captureMessage, setCaptureMessage] = useState('')
  const [isCapturing, setIsCapturing] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [aiConfiguration, setAiConfiguration] = useState<AiConfiguration | null>(null)
  const [providerModels, setProviderModels] = useState<AIModel[]>([])
  const [modelState, setModelState] = useState<ProviderModelsResult | null>(null)
  const [providerTestResult, setProviderTestResult] = useState<ProviderModelsResult | null>(null)
  const [modelsLoading, setModelsLoading] = useState(false)
  const [editingProviderId, setEditingProviderId] = useState('ollama')
  const [profileLabel, setProfileLabel] = useState('')
  const [profileBaseUrl, setProfileBaseUrl] = useState('')
  const [profileRequiresApiKey, setProfileRequiresApiKey] = useState(false)
  const [isSavingProvider, setIsSavingProvider] = useState(false)
  const apiKeyInput = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<StudyMode>('hint')
  const [draft, setDraft] = useState('')
  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<string[]>([])
  const [activeRequest, setActiveRequest] = useState<{ requestId: string; sessionId: string } | null>(null)
  const [streamDraft, setStreamDraft] = useState('')
  const [aiError, setAiError] = useState('')

  useEffect(() => {
    let active = true
    const removeWarningListener = window.solvedAI.onWarning((message) => {
      if (active) setWarning(message)
    })
    const removeCaptureListener = window.solvedAI.onCaptureReady((preview) => {
      if (!active) return
      setCapturePreview(preview)
      setCaptureMessage('')
      setPage('workspace')
    })
    const removeAiStreamListener = window.solvedAI.onAiStreamEvent((event) => {
      if (event.type === 'start') {
        setActiveRequest({ requestId: event.requestId, sessionId: event.sessionId })
        setStreamDraft('')
        setAiError('')
      } else if (event.type === 'chunk') {
        setStreamDraft((current) => current + (event.deltaText || ''))
      } else {
        setActiveRequest((current) => (
          current?.requestId === event.requestId ? null : current
        ))
        setStreamDraft('')
        if (event.type === 'error') setAiError(event.message || 'The AI request failed.')
        void refreshSessions()
      }
    })

    Promise.all([
      window.solvedAI.getSettings(),
      window.solvedAI.listSessions(),
      window.solvedAI.getWorkspacePath(),
      window.solvedAI.getAiConfiguration(),
    ])
      .then(([nextSettings, nextSessions, path, nextAiConfiguration]) => {
        if (!active) return
        setSettings(nextSettings)
        setSessions(nextSessions)
        setWorkspacePath(path)
        setAiConfiguration(nextAiConfiguration)
        setEditingProviderId(nextSettings.activeProviderId)
        const firstSession = nextSessions[0]
        setSelectedId(firstSession?.id ?? null)
        setSelectedAttachmentIds(firstSession?.captures.map((capture) => capture.id) || [])
        const provider = nextAiConfiguration.profiles.find(
          (profile) => profile.id === nextSettings.activeProviderId,
        )
        if (provider) {
          setProfileLabel(provider.label)
          setProfileBaseUrl(provider.baseUrl)
          setProfileRequiresApiKey(provider.requiresApiKey)
        }
        if (nextAiConfiguration.warning) setWarning(nextAiConfiguration.warning)
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause))
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      removeWarningListener()
      removeCaptureListener()
      removeAiStreamListener()
    }
  }, [])

  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.theme
  }, [settings])

  const visibleSessions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) return sessions
    return sessions.filter((session) => session.title.toLocaleLowerCase().includes(query))
  }, [search, sessions])

  const selectedSession = sessions.find((session) => session.id === selectedId)
  const activeProfile = aiConfiguration?.profiles.find(
    (profile) => profile.id === settings?.activeProviderId,
  )
  const editingProfile = aiConfiguration?.profiles.find(
    (profile) => profile.id === editingProviderId,
  )
  const selectedModelInfo = providerModels.find((model) => model.id === settings?.activeModel)
  const activeProviderId = settings?.activeProviderId
  const localOnlyMode = settings?.localOnlyMode

  useEffect(() => {
    if (!activeProviderId || !aiConfiguration) return
    let active = true
    window.solvedAI.listProviderModels(activeProviderId)
      .then((result) => {
        if (!active) return
        setModelState(result)
        setProviderModels(result.models)
      })
      .catch((cause: unknown) => {
        if (active) setAiError(errorMessage(cause))
      })
      .finally(() => {
        if (active) setModelsLoading(false)
      })
    return () => {
      active = false
    }
  }, [activeProviderId, localOnlyMode, aiConfiguration])

  useEffect(() => {
    if (!activeRequest) return
    const cancelOnKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key === '.')) {
        event.preventDefault()
        void window.solvedAI.cancelAiStream(activeRequest.requestId)
          .catch((cause: unknown) => setAiError(errorMessage(cause)))
      }
    }
    window.addEventListener('keydown', cancelOnKey)
    return () => window.removeEventListener('keydown', cancelOnKey)
  }, [activeRequest])

  useEffect(() => {
    let active = true
    if (!selectedSession || selectedSession.captures.length === 0) {
      return () => {
        active = false
      }
    }

    Promise.all(selectedSession.captures.map(async (capture) => [
      capture.id,
      await window.solvedAI.getCaptureImage(selectedSession.id, capture.id),
    ] as const))
      .then((images) => {
        if (active) setCaptureImages(Object.fromEntries(images))
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause))
      })

    return () => {
      active = false
    }
  }, [selectedSession])

  async function refreshSessions() {
    try {
      const nextSessions = await window.solvedAI.listSessions()
      setSessions(nextSessions)
      setSelectedId((current) => (
        current && nextSessions.some((session) => session.id === current)
          ? current
          : nextSessions[0]?.id ?? null
      ))
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function refreshProviderModels(providerId = settings?.activeProviderId) {
    if (!providerId) return
    setModelsLoading(true)
    try {
      const result = await window.solvedAI.listProviderModels(providerId)
      setModelState(result)
      setProviderModels(result.models)
    } catch (cause) {
      setAiError(errorMessage(cause))
    } finally {
      setModelsLoading(false)
    }
  }

  async function saveInferenceSettings(nextSettings: SolvedAISettings) {
    const previousSettings = settings
    setSettings(nextSettings)
    try {
      const result = await window.solvedAI.updateSettings(nextSettings)
      setSettings(result.settings)
      setWarning(result.warnings.join(' '))
      setError('')
    } catch (cause) {
      if (previousSettings) setSettings(previousSettings)
      setError(errorMessage(cause))
    }
  }

  async function changeProvider(providerId: string) {
    if (!settings || providerId === settings.activeProviderId) return
    setProviderModels([])
    setModelState(null)
    await saveInferenceSettings({ ...settings, activeProviderId: providerId, activeModel: '' })
  }

  async function changeModel(model: string) {
    if (!settings || model === settings.activeModel) return
    await saveInferenceSettings({ ...settings, activeModel: model })
  }

  async function testProviderConnection(providerId = settings?.activeProviderId) {
    if (!providerId) return
    setModelsLoading(true)
    setAiError('')
    try {
      const result = await window.solvedAI.testProviderConnection(providerId)
      setProviderTestResult(result)
      if (providerId === settings?.activeProviderId) {
        setModelState(result)
        setProviderModels(result.models)
      }
      if (result.error) setAiError(result.error.message)
      else setAiError('')
    } catch (cause) {
      setAiError(errorMessage(cause))
    } finally {
      setModelsLoading(false)
    }
  }

  async function saveProviderProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingProfile) return
    setIsSavingProvider(true)
    try {
      const profile = await window.solvedAI.saveProviderProfile({
        id: editingProfile.id,
        type: editingProfile.type,
        label: profileLabel,
        baseUrl: profileBaseUrl,
        requiresApiKey: profileRequiresApiKey,
      })
      setAiConfiguration((current) => current
        ? {
          ...current,
          profiles: current.profiles.map((item) => item.id === profile.id ? profile : item),
        }
        : current)
      setWarning('')
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setIsSavingProvider(false)
    }
  }

  async function saveProviderApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingProfile || !apiKeyInput.current?.value) return
    setIsSavingProvider(true)
    try {
      const profile = await window.solvedAI.setProviderApiKey(
        editingProfile.id,
        apiKeyInput.current.value,
      )
      apiKeyInput.current.value = ''
      const config = await window.solvedAI.getAiConfiguration()
      if (!config.profiles.some((item) => item.id === profile.id)) {
        throw new Error('The saved provider profile could not be reloaded.')
      }
      setAiConfiguration(config)
      setWarning(config.warning)
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setIsSavingProvider(false)
    }
  }

  async function clearProviderApiKey() {
    if (!editingProfile) return
    setIsSavingProvider(true)
    try {
      const profile = await window.solvedAI.clearProviderApiKey(editingProfile.id)
      if (profile) {
        setAiConfiguration((current) => current
          ? {
            ...current,
            profiles: current.profiles.map((item) => item.id === profile.id ? profile : item),
          }
          : current)
      }
      setWarning('')
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setIsSavingProvider(false)
    }
  }

  async function sendPrompt(
    promptText: string,
    promptMode: StudyMode = mode,
    regenerateUserMessageId?: string,
    attachmentIds = selectedAttachmentIds,
  ) {
    if (!selectedSession || !settings || activeRequest || !promptText.trim()) return
    setAiError('')
    try {
      let composedPrompt = promptText.trim()
      const alreadyHasOcr = composedPrompt.includes('[OCR text from capture ')
      const textOnlyModel = selectedModelInfo?.supportsVision === false
      const ocrContext: string[] = []
      if (!alreadyHasOcr) {
        for (const [index, attachmentId] of attachmentIds.entries()) {
          const capture = selectedSession.captures.find((item) => item.id === attachmentId)
          if (!capture || (!textOnlyModel && !ocrIncludedCaptureIds.includes(attachmentId))) continue

          let text = captureOcrDrafts[attachmentId]
          if (text === undefined && !capture.ocrUpdatedAt) {
            text = (await extractCaptureOcr(capture)).text
          } else {
            text = text ?? capture.ocrText
            if (text !== capture.ocrText) {
              const updatedSession = await window.solvedAI.saveCaptureOcr(
                selectedSession.id,
                attachmentId,
                text,
              )
              setSessions((current) => current.map((session) => (
                session.id === updatedSession.id ? updatedSession : session
              )))
            }
          }
          if (text.trim()) {
            ocrContext.push(`[OCR text from capture ${index + 1}]\n${text.trim()}`)
          }
        }
      }
      if (ocrContext.length > 0) {
        composedPrompt += `\n\n${ocrContext.join('\n\n')}`
      } else if (textOnlyModel && attachmentIds.length > 0 && !alreadyHasOcr) {
        setWarning('No readable text was found in the selected snippets. Review the local OCR text or add context before sending.')
      }

      const requestId = await window.solvedAI.sendPrompt({
        sessionId: selectedSession.id,
        promptText: composedPrompt,
        mode: promptMode,
        attachmentIds,
        providerId: settings.activeProviderId,
        model: settings.activeModel,
        regenerateUserMessageId,
      })
      setActiveRequest({ requestId, sessionId: selectedSession.id })
      setStreamDraft('')
      setDraft('')
    } catch (cause) {
      setAiError(errorMessage(cause))
    }
  }

  async function stopStream() {
    if (!activeRequest) return
    try {
      await window.solvedAI.cancelAiStream(activeRequest.requestId)
    } catch (cause) {
      setAiError(errorMessage(cause))
    }
  }

  function cancelStreamWithoutWaiting(requestId: string) {
    void window.solvedAI.cancelAiStream(requestId)
      .catch((cause: unknown) => setAiError(errorMessage(cause)))
  }

  async function deleteTurn(message: StudyMessage) {
    if (!selectedSession) return
    try {
      const updatedSession = await window.solvedAI.deleteTurn(selectedSession.id, message.id)
      setSessions((current) => current.map((session) => (
        session.id === updatedSession.id ? updatedSession : session
      )))
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function regenerate(message: StudyMessage) {
    if (!selectedSession) return
    const messageIndex = selectedSession.messages.findIndex((item) => item.id === message.id)
    const userMessage = selectedSession.messages
      .slice(0, messageIndex)
      .reverse()
      .find((item) => item.role === 'user')
    if (!userMessage) return
    setMode(userMessage.mode)
    setSelectedAttachmentIds(userMessage.attachmentIds)
    await sendPrompt(userMessage.content, userMessage.mode, userMessage.id, userMessage.attachmentIds)
  }

  async function escalateHint(message: StudyMessage) {
    if (!selectedSession) return
    const messageIndex = selectedSession.messages.findIndex((item) => item.id === message.id)
    const userMessage = selectedSession.messages
      .slice(0, messageIndex)
      .reverse()
      .find((item) => item.role === 'user')
    if (!userMessage) return
    setMode('solution')
    setSelectedAttachmentIds(userMessage.attachmentIds)
    await sendPrompt(userMessage.content, 'solution', undefined, userMessage.attachmentIds)
  }

  function selectSession(sessionId: string) {
    if (activeRequest && activeRequest.sessionId !== sessionId) {
      cancelStreamWithoutWaiting(activeRequest.requestId)
    }
    setSelectedId(sessionId)
    const session = sessions.find((item) => item.id === sessionId)
    setSelectedAttachmentIds(session?.captures.map((capture) => capture.id) || [])
    setPage('workspace')
  }

  async function createSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const title = newTitle.trim()
    if (!title) return

    try {
      const session = await window.solvedAI.createSession(title)
      setSessions((current) => [session, ...current])
      if (activeRequest) cancelStreamWithoutWaiting(activeRequest.requestId)
      setSelectedId(session.id)
      setSelectedAttachmentIds([])
      setNewTitle('')
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function deleteSession(session: StudySession) {
    if (!window.confirm(`Delete "${session.title}" and its local notes?`)) return

    try {
      if (activeRequest?.sessionId === session.id) {
        await window.solvedAI.cancelAiStream(activeRequest.requestId)
      }
      await window.solvedAI.deleteSession(session.id)
      const nextSessions = sessions.filter((item) => item.id !== session.id)
      setSessions(nextSessions)
      if (selectedId === session.id) {
        const nextSelected = nextSessions[0]
        setSelectedId(nextSelected?.id ?? null)
        setSelectedAttachmentIds(nextSelected?.captures.map((capture) => capture.id) || [])
      }
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!settings) return

    try {
      const result = await window.solvedAI.updateSettings(settings)
      setSettings(result.settings)
      setError('')
      setWarning(result.warnings.join(' '))
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function setCaptureExclusion(enabled: boolean) {
    if (!settings) return
    const previousSettings = settings
    setSettings({ ...settings, excludeFromCapture: enabled })

    try {
      const result = await window.solvedAI.setCaptureExclusion(enabled)
      setSettings(result.settings)
      setError('')
      setWarning(result.warnings.join(' '))
    } catch (cause) {
      setSettings((current) => current
        ? { ...current, excludeFromCapture: previousSettings.excludeFromCapture }
        : previousSettings)
      setError(errorMessage(cause))
    }
  }

  async function startRegionCapture() {
    setIsCapturing(true)
    setError('')
    setCaptureMessage('')
    try {
      const preview = await window.solvedAI.startRegionCapture()
      if (preview) setCapturePreview(preview)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setIsCapturing(false)
    }
  }

  async function retakeCapture() {
    if (!capturePreview) return
    try {
      await window.solvedAI.discardCapture(capturePreview.id)
      setCapturePreview(null)
      await startRegionCapture()
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function copyPreview() {
    if (!capturePreview) return
    try {
      await window.solvedAI.copyCapture(capturePreview.id)
      setCaptureMessage('Snippet copied to the clipboard.')
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function discardPreview() {
    if (!capturePreview) return
    try {
      await window.solvedAI.discardCapture(capturePreview.id)
      setCapturePreview(null)
      setCaptureMessage('')
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function attachPreview() {
    if (!capturePreview || !selectedSession) return
    try {
      const updatedSession = await window.solvedAI.attachCapture(selectedSession.id, capturePreview.id)
      const attachedCapture = updatedSession.captures[updatedSession.captures.length - 1]
      setSessions((current) => current.map((session) => (
        session.id === updatedSession.id ? updatedSession : session
      )))
      if (attachedCapture) {
        setSelectedAttachmentIds((current) => [...new Set([...current, attachedCapture.id])])
      }
      setCapturePreview(null)
      setCaptureMessage('Snippet attached to this session.')
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function extractCaptureOcr(capture: CaptureReference): Promise<OcrResult> {
    if (!selectedSession) throw new Error('Select a session before extracting OCR text.')
    const requestId = crypto.randomUUID()
    setActiveOcrRequests((current) => ({ ...current, [capture.id]: requestId }))
    try {
      const result = await window.solvedAI.extractOcrText(
        selectedSession.id,
        capture.id,
        requestId,
      )
      setSessions((current) => current.map((session) => (
        session.id === result.session.id ? result.session : session
      )))
      setCaptureOcrDrafts((current) => ({ ...current, [capture.id]: result.text }))
      setCaptureOcrErrors((current) => {
        const next = { ...current }
        delete next[capture.id]
        return next
      })
      setError('')
      if (result.status === 'empty') {
        setCaptureMessage('No readable text was found. You can still enter OCR text manually.')
      }
      return result
    } catch (cause) {
      if (!/cancelled/i.test(errorMessage(cause))) {
        setCaptureOcrErrors((current) => ({
          ...current,
          [capture.id]: errorMessage(cause),
        }))
      }
      throw cause
    } finally {
      setActiveOcrRequests((current) => {
        const next = { ...current }
        delete next[capture.id]
        return next
      })
    }
  }

  async function cancelCaptureOcr(captureId: string) {
    const requestId = activeOcrRequests[captureId]
    if (!requestId) return
    try {
      await window.solvedAI.cancelOcr(requestId)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function saveCaptureOcr(capture: CaptureReference) {
    if (!selectedSession) return
    const text = captureOcrDrafts[capture.id] ?? capture.ocrText
    try {
      const updatedSession = await window.solvedAI.saveCaptureOcr(
        selectedSession.id,
        capture.id,
        text,
      )
      setSessions((current) => current.map((session) => (
        session.id === updatedSession.id ? updatedSession : session
      )))
      setCaptureOcrDrafts((current) => ({ ...current, [capture.id]: text }))
      setError('')
      setCaptureMessage('OCR text saved with this capture.')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function removeAttachedCapture(capture: CaptureReference) {
    if (!selectedSession || !window.confirm('Remove this image from the session and delete its local file?')) return
    try {
      const updatedSession = await window.solvedAI.removeCapture(selectedSession.id, capture.id)
      setSessions((current) => current.map((session) => (
        session.id === updatedSession.id ? updatedSession : session
      )))
      setSelectedAttachmentIds((current) => current.filter((id) => id !== capture.id))
      setError('')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  if (isLoading) {
    return <main className="loading-screen"><span className="brand-mark">s</span><p>Opening your workspace...</p></main>
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">s</span>
          <span className="brand-name">solved<span>.ai</span></span>
        </div>

        <div className="sidebar-label">YOUR SPACE</div>
        <button
          className={`nav-item ${page === 'workspace' ? 'active' : ''}`}
          onClick={() => setPage('workspace')}
          type="button"
        >
          <span className="nav-icon">⌂</span> Workspace
        </button>
        <button
          className={`nav-item ${page === 'settings' ? 'active' : ''}`}
          onClick={() => setPage('settings')}
          type="button"
        >
          <span className="nav-icon">⚙</span> Settings
        </button>

        <div className="sessions-heading">
          <span className="sidebar-label">STUDY SESSIONS</span>
          <span className="session-count">{sessions.length}</span>
        </div>
        <label className="search-box">
          <span aria-hidden="true">⌕</span>
          <input
            aria-label="Search sessions"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a session"
            value={search}
          />
        </label>

        <div className="session-list">
          {visibleSessions.map((session) => (
            <div className={`session-row ${session.id === selectedId ? 'selected' : ''}`} key={session.id}>
              <button
                className="session-select"
                onClick={() => selectSession(session.id)}
                type="button"
              >
                <span className="session-dot" />
                <span className="session-title">{session.title}</span>
              </button>
              <button
                aria-label={`Delete ${session.title}`}
                className="delete-session"
                onClick={() => void deleteSession(session)}
                title="Delete session"
                type="button"
              >
                ×
              </button>
            </div>
          ))}
          {visibleSessions.length === 0 && search && <p className="empty-search">No matching sessions</p>}
        </div>

        <div className="sidebar-bottom">
          <div className="local-indicator"><span /> Stored on this device</div>
          <div className="workspace-short-path" title={workspacePath}>{workspacePath}</div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Workspace</span>
            {page === 'settings' && <><span className="breadcrumb-divider">/</span><strong>Settings</strong></>}
            {page === 'workspace' && selectedSession && <><span className="breadcrumb-divider">/</span><strong>{selectedSession.title}</strong></>}
          </div>
          <div className="topbar-right">
            <span
              className={`capture-status ${settings?.excludeFromCapture ? 'enabled' : ''}`}
              title="Best-effort OS privacy setting. Capture behavior depends on your operating system, compositor, and the recording or screen-sharing API."
            >
              Capture Exclusion: {settings?.excludeFromCapture ? 'ON' : 'OFF'}
            </span>
            <button
              className="capture-button"
              disabled={isCapturing || Boolean(capturePreview)}
              onClick={() => void startRegionCapture()}
              title={capturePreview ? 'Attach or discard the current snippet before starting another capture' : 'Select a screen region'}
              type="button"
            >
              <span aria-hidden="true">⌖</span> {isCapturing ? 'Selecting…' : 'Capture region'}
            </button>
            <span className="phase-badge"><span /> LOCAL WORKSPACE</span>
            <button className="avatar" onClick={() => setPage('settings')} title="Open settings" type="button">S</button>
          </div>
        </header>

        {page === 'workspace' && selectedSession && settings && (
          <div className="inference-bar">
            <label>
              <span>Provider</span>
              <select
                onChange={(event) => void changeProvider(event.target.value)}
                value={settings.activeProviderId}
              >
                {(aiConfiguration?.profiles || []).map((profile) => (
                  <option key={profile.id} value={profile.id}>{profile.label}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Model</span>
              <select
                disabled={providerModels.length === 0}
                onChange={(event) => void changeModel(event.target.value)}
                value={settings.activeModel}
              >
                <option value="">Select a model</option>
                {settings.activeModel && !providerModels.some((model) => model.id === settings.activeModel) && (
                  <option value={settings.activeModel}>{settings.activeModel}</option>
                )}
                {providerModels.map((model) => (
                  <option key={model.id} value={model.id}>{model.name}</option>
                ))}
              </select>
            </label>
            <span className={`provider-status ${modelState?.status || 'checking'}`}>
              <span />
              {modelsLoading
                ? 'Checking provider…'
                : modelState?.status === 'ready'
                  ? `${activeProfile?.label || 'Provider'}: Ready (${modelState.models.length} models)`
                  : modelState?.status === 'offline'
                    ? `${activeProfile?.label || 'Provider'}: Offline`
                    : modelState?.error?.message || 'Provider not checked'}
            </span>
            <button
              className="small-action"
              disabled={modelsLoading}
              onClick={() => void refreshProviderModels()}
              type="button"
            >
              Refresh
            </button>
            {settings.localOnlyMode && <span className="local-only-badge">LOCAL-ONLY</span>}
          </div>
        )}

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button aria-label="Dismiss error" onClick={() => setError('')} type="button">×</button>
          </div>
        )}
        {warning && (
          <div className="warning-banner" role="status">
            <span>{warning}</span>
            <button aria-label="Dismiss warning" onClick={() => setWarning('')} type="button">×</button>
          </div>
        )}

        {page === 'settings' && settings ? (
          <section className="content settings-page">
            <div className="page-heading">
              <p className="eyebrow">PREFERENCES</p>
              <h1>Settings</h1>
              <p className="muted">Control your workspace and how solved.ai behaves on this device.</p>
            </div>
            <form className="settings-card" onSubmit={(event) => void saveSettings(event)}>
              <div className="settings-section">
                <div>
                  <h2>Appearance</h2>
                  <p>Choose the look that works best for you.</p>
                </div>
                <label className="field-control">
                  <span className="visually-hidden">Theme</span>
                  <select
                    onChange={(event) => setSettings({ ...settings, theme: event.target.value as SolvedAISettings['theme'] })}
                    value={settings.theme}
                  >
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                  </select>
                </label>
              </div>
              <div className="settings-section">
                <div>
                  <h2>Quick toggle</h2>
                  <p>Show or hide the workspace. Example: CommandOrControl+Shift+Space.</p>
                </div>
                <label className="field-control hotkey-field">
                  <span className="visually-hidden">Global hotkey</span>
                  <input
                    maxLength={64}
                    onChange={(event) => setSettings({ ...settings, hotkey: event.target.value })}
                    value={settings.hotkey}
                  />
                </label>
              </div>
              <div className="settings-section">
                <div>
                  <h2>Region capture hotkey</h2>
                  <p>Start a screen-region selection from any app. Example: CommandOrControl+Shift+S.</p>
                </div>
                <label className="field-control hotkey-field">
                  <span className="visually-hidden">Region capture hotkey</span>
                  <input
                    maxLength={64}
                    onChange={(event) => setSettings({ ...settings, captureHotkey: event.target.value })}
                    value={settings.captureHotkey}
                  />
                </label>
              </div>
              <div className="settings-section">
                <div>
                  <h2>Exclude from screen capture</h2>
                  <p>Best-effort OS privacy control. OS, compositor, or capture-method differences may still expose this window.</p>
                </div>
                <label className="switch" title="Behavior depends on OS, compositor, and capture API; this is not a universal guarantee.">
                  <input
                    checked={settings.excludeFromCapture}
                    onChange={(event) => void setCaptureExclusion(event.target.checked)}
                    type="checkbox"
                  />
                  <span className="switch-track" />
                </label>
              </div>
              <div className="settings-section">
                <div>
                  <h2>Keep on top</h2>
                  <p>Keep the workspace above other windows while it is open.</p>
                </div>
                <label className="switch">
                  <input
                    checked={settings.alwaysOnTop}
                    onChange={(event) => setSettings({ ...settings, alwaysOnTop: event.target.checked })}
                    type="checkbox"
                  />
                  <span className="switch-track" />
                </label>
              </div>
              <div className="settings-section">
                <div>
                  <h2>Local-only AI requests</h2>
                  <p>Block AI model and connection requests to non-local providers.</p>
                </div>
                <label className="switch">
                  <input
                    checked={settings.localOnlyMode}
                    onChange={(event) => void saveInferenceSettings({
                      ...settings,
                      localOnlyMode: event.target.checked,
                    })}
                    type="checkbox"
                  />
                  <span className="switch-track" />
                </label>
              </div>
              <div className="settings-section workspace-setting">
                <div>
                  <h2>Local workspace folder</h2>
                  <p>Sessions and settings are saved locally. No account is required.</p>
                </div>
                <code title={workspacePath}>{workspacePath}</code>
              </div>
              <div className="settings-footer">
                <span className="save-note">Invalid or conflicting shortcuts keep the previous binding active.</span>
                <button className="primary-button" type="submit">Save settings <span>→</span></button>
              </div>
            </form>

            <section className="provider-settings-card">
              <div className="provider-settings-heading">
                <p className="eyebrow">MODEL CONNECTIONS</p>
                <h2>Providers and credentials</h2>
                <p className="muted">API keys are encrypted with OS secure storage when available; otherwise they stay in memory for this run.</p>
                <button
                  className="secondary-button"
                  disabled={modelsLoading || !editingProfile}
                  onClick={() => void testProviderConnection(editingProviderId)}
                  type="button"
                >
                  {modelsLoading ? 'Testing…' : 'Test connection'}
                </button>
                {providerTestResult?.providerId === editingProviderId && (
                  <p className={`provider-test-result ${providerTestResult.status}`}>
                    {providerTestResult.status === 'ready'
                      ? `Connected · ${providerTestResult.modelCount || 0} models available`
                      : providerTestResult.error?.message || 'Connection failed.'}
                  </p>
                )}
              </div>
              {aiConfiguration?.warning && (
                <div className="provider-warning" role="status">{aiConfiguration.warning}</div>
              )}
              <div className="provider-form-row">
                <label className="field-control">
                  <span>Provider profile</span>
                  <select
                    onChange={(event) => {
                      const id = event.target.value
                      const profile = aiConfiguration?.profiles.find((item) => item.id === id)
                      setEditingProviderId(id)
                      if (profile) {
                        setProfileLabel(profile.label)
                        setProfileBaseUrl(profile.baseUrl)
                        setProfileRequiresApiKey(profile.requiresApiKey)
                      }
                    }}
                    value={editingProviderId}
                  >
                    {aiConfiguration?.profiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>{profile.label}</option>
                    ))}
                  </select>
                </label>
                <label className="field-control">
                  <span>Display name</span>
                  <input
                    maxLength={80}
                    onChange={(event) => setProfileLabel(event.target.value)}
                    value={profileLabel}
                  />
                </label>
              </div>
              <form className="provider-profile-form" onSubmit={(event) => void saveProviderProfile(event)}>
                <label className="field-control provider-url-field">
                  <span>Base URL</span>
                  <input
                    autoCapitalize="off"
                    autoCorrect="off"
                    onChange={(event) => setProfileBaseUrl(event.target.value)}
                    spellCheck={false}
                    value={profileBaseUrl}
                  />
                </label>
                <label className="provider-key-requirement">
                  <input
                    checked={profileRequiresApiKey}
                    disabled={editingProfile?.type === 'ollama'}
                    onChange={(event) => setProfileRequiresApiKey(event.target.checked)}
                    type="checkbox"
                  />
                  Requires API key
                </label>
                <button className="secondary-button" disabled={isSavingProvider || !editingProfile} type="submit">
                  Save provider
                </button>
              </form>
              <form className="provider-key-form" onSubmit={(event) => void saveProviderApiKey(event)}>
                <label className="field-control provider-url-field">
                  <span>API key</span>
                  <input
                    autoComplete="new-password"
                    placeholder={editingProfile?.hasApiKey ? editingProfile.keyPreview : 'Enter a provider key'}
                    ref={apiKeyInput}
                    type="password"
                  />
                </label>
                <button className="secondary-button" disabled={isSavingProvider || !editingProfile} type="submit">
                  Save key
                </button>
                {editingProfile?.hasApiKey && (
                  <button
                    className="text-button"
                    disabled={isSavingProvider}
                    onClick={() => void clearProviderApiKey()}
                    type="button"
                  >
                    Forget key
                  </button>
                )}
              </form>
              {editingProfile?.hasApiKey && (
                <p className="provider-key-status">Key configured: {editingProfile.keyPreview}</p>
              )}
            </section>
          </section>
        ) : (
          <section className="content workspace-page">
            <div className="page-heading workspace-heading">
              <div>
                <p className="eyebrow">A QUIETER WAY TO LEARN</p>
                <h1>{selectedSession ? selectedSession.title : 'Your study space'}</h1>
                <p className="muted">
                  {selectedSession
                    ? 'A private place to work through the problem, one step at a time.'
                    : 'Start a session and keep your learning organized, right here on your device.'}
                </p>
              </div>
              <span className="local-pill"><span /> Saved locally</span>
            </div>

            {captureMessage && <div className="capture-message" role="status">{captureMessage}</div>}
            {capturePreview && (
              <div className="snippet-preview-card">
                <div className="snippet-preview-image">
                  <img alt="Selected screen region preview" src={capturePreview.dataUrl} />
                </div>
                <div className="snippet-preview-details">
                  <p className="eyebrow">SNIPPET PREVIEW</p>
                  <h2>Review your selection</h2>
                  <p className="muted">{capturePreview.width} × {capturePreview.height} px · Stored locally only when attached.</p>
                  <div className="snippet-actions">
                    <button className="secondary-button" disabled={isCapturing} onClick={() => void retakeCapture()} type="button">Retake</button>
                    <button className="secondary-button" onClick={() => void copyPreview()} type="button">Copy image</button>
                    <button className="primary-button" disabled={!selectedSession} onClick={() => void attachPreview()} title={selectedSession ? 'Attach this image to the selected session' : 'Create or select a session first'} type="button">
                      Attach to session <span>→</span>
                    </button>
                    <button className="text-button" onClick={() => void discardPreview()} type="button">Discard</button>
                  </div>
                </div>
              </div>
            )}

            {selectedSession ? (
              <>
              {selectedSession.captures.length > 0 && (
                <div className="capture-gallery">
                  <div className="capture-gallery-heading">
                    <div><p className="eyebrow">ATTACHED SNIPPETS</p><h2>Session captures</h2></div>
                    <span>{selectedSession.captures.length}</span>
                  </div>
                  <div className="capture-gallery-grid">
                    {selectedSession.captures.map((capture) => {
                      const textOnlyModel = selectedModelInfo?.supportsVision === false
                      const includeOcr = textOnlyModel || ocrIncludedCaptureIds.includes(capture.id)
                      const activeOcrRequest = activeOcrRequests[capture.id]
                      const ocrText = captureOcrDrafts[capture.id] ?? capture.ocrText
                      const ocrStatus = activeOcrRequest
                        ? 'Running'
                        : captureOcrErrors[capture.id]
                          ? 'Error'
                        : capture.ocrStatus === 'idle'
                          ? 'Not extracted'
                          : capture.ocrStatus === 'empty'
                            ? 'No text found'
                            : 'Ready'
                      return (
                        <article className="saved-capture-card" key={capture.id}>
                          {captureImages[capture.id]
                            ? <img alt={`Captured screen region, ${capture.width} by ${capture.height} pixels`} src={captureImages[capture.id]} />
                            : <div className="saved-capture-placeholder">Loading local image…</div>}
                          <div className="saved-capture-info">
                            <span>{capture.width} × {capture.height} px</span>
                            <button aria-label="Remove attached capture" onClick={() => void removeAttachedCapture(capture)} type="button">Remove</button>
                          </div>
                          <details className="capture-ocr-panel">
                            <summary>Local OCR · {ocrStatus}</summary>
                            <label className="ocr-inclusion">
                              <input
                                checked={includeOcr}
                                disabled={textOnlyModel}
                                onChange={() => setOcrIncludedCaptureIds((current) => (
                                  includeOcr
                                    ? current.filter((id) => id !== capture.id)
                                    : [...current, capture.id]
                                ))}
                                type="checkbox"
                              />
                              Include OCR text in prompt
                              {textOnlyModel && <span> (automatic for text-only models)</span>}
                            </label>
                            {captureOcrErrors[capture.id] && (
                              <p className="ocr-error" role="status">{captureOcrErrors[capture.id]}</p>
                            )}
                            <textarea
                              aria-label={`Editable OCR text for capture ${capture.id}`}
                              onChange={(event) => setCaptureOcrDrafts((current) => ({
                                ...current,
                                [capture.id]: event.target.value,
                              }))}
                              placeholder="Run local OCR or enter text from this snippet…"
                              rows={5}
                              value={ocrText}
                            />
                            {capture.ocrConfidence !== null && capture.ocrUpdatedAt && (
                              <span className="ocr-confidence">Confidence {Math.round(capture.ocrConfidence)}%</span>
                            )}
                            <div className="ocr-actions">
                              {activeOcrRequest
                                ? <button onClick={() => void cancelCaptureOcr(capture.id)} type="button">Cancel OCR</button>
                                : <button onClick={() => void extractCaptureOcr(capture).catch((cause: unknown) => {
                                  if (!/cancelled/i.test(errorMessage(cause))) setError(errorMessage(cause))
                                })} type="button">Extract locally</button>}
                              <button
                                disabled={ocrText === capture.ocrText && Boolean(capture.ocrUpdatedAt)}
                                onClick={() => void saveCaptureOcr(capture)}
                                type="button"
                              >
                                Save text
                              </button>
                            </div>
                          </details>
                        </article>
                      )
                    })}
                  </div>
                </div>
              )}
              <div className="session-workspace">
                <section className="conversation-panel">
                  <div className="conversation-heading">
                    <div>
                      <p className="eyebrow">STUDY CONVERSATION</p>
                      <h2>Work through it together</h2>
                    </div>
                    <span>{selectedSession.messages.length} messages</span>
                  </div>
                  {aiError && <div className="ai-error" role="status">{aiError}</div>}
                  {selectedAttachmentIds.length > 0 && selectedModelInfo && !selectedModelInfo.supportsVision && (
                    <div className="vision-warning" role="status">
                      This text-only model uses locally extracted OCR text for selected snippets. Images are not sent to the model.
                    </div>
                  )}
                  <div aria-live="polite" className="conversation-messages">
                    {selectedSession.messages.length === 0 && !streamDraft && (
                      <div className="conversation-empty">
                        <span className="placeholder-glyph">✳</span>
                        <strong>Your study session is ready.</strong>
                        <span>Ask for a hint, a full explanation, or help debugging an edge case.</span>
                      </div>
                    )}
                    {selectedSession.messages.map((message) => (
                      <article
                        className={`message-card ${message.role} ${message.status}`}
                        key={message.id}
                      >
                        <div className="message-heading">
                          <span>{message.role === 'user' ? 'You' : 'solved.ai'}</span>
                          <span>{message.mode} · {new Date(message.createdAt).toLocaleTimeString()}</span>
                        </div>
                        <MarkdownMessage content={message.content} />
                        {message.attachmentIds.length > 0 && (
                          <div className="message-attachments">
                            {message.attachmentIds.map((attachmentId) => (
                              captureImages[attachmentId]
                                ? <img alt="Attached screen snippet" key={attachmentId} src={captureImages[attachmentId]} />
                                : null
                            ))}
                          </div>
                        )}
                        {message.status === 'cancelled' && <span className="message-status">Stopped</span>}
                        {message.status === 'error' && <span className="message-status error">Request failed</span>}
                        <div className="message-actions">
                          {message.role === 'assistant' && (
                            <>
                              <button disabled={Boolean(activeRequest)} onClick={() => void regenerate(message)} type="button">Regenerate</button>
                              {message.mode === 'hint' && (
                                <button disabled={Boolean(activeRequest)} onClick={() => void escalateHint(message)} type="button">Escalate to solution</button>
                              )}
                            </>
                          )}
                          <button onClick={() => void deleteTurn(message)} type="button">Delete turn</button>
                        </div>
                      </article>
                    ))}
                    {streamDraft && activeRequest?.sessionId === selectedSession.id && (
                      <article className="message-card assistant streaming">
                        <div className="message-heading"><span>solved.ai</span><span>Streaming</span></div>
                        <MarkdownMessage content={streamDraft} />
                      </article>
                    )}
                    {activeRequest?.sessionId === selectedSession.id && (
                      <div className="stream-status" role="status">
                        <span className="pulse-dot" /> Generating response…
                        <button onClick={() => void stopStream()} type="button">Stop</button>
                      </div>
                    )}
                  </div>
                  <div className="message-composer">
                    <div className="composer-toolbar">
                      <label className="mode-selector">
                        <span>Study mode</span>
                        <select onChange={(event) => setMode(event.target.value as StudyMode)} value={mode}>
                          <option value="hint">Progressive hint</option>
                          <option value="solution">Solution + complexity</option>
                          <option value="debug">Debug & edge cases</option>
                          <option value="chat">Freeform chat</option>
                        </select>
                      </label>
                      <button
                        className="text-button"
                        disabled={isCapturing || Boolean(capturePreview)}
                        onClick={() => void startRegionCapture()}
                        type="button"
                      >
                        {isCapturing ? 'Selecting…' : 'Capture & ask'}
                      </button>
                    </div>
                    {selectedSession.captures.length > 0 && (
                      <div className="attachment-pills">
                        {selectedSession.captures.map((capture) => {
                          const included = selectedAttachmentIds.includes(capture.id)
                          return (
                            <button
                              aria-pressed={included}
                              className={included ? 'attachment-pill included' : 'attachment-pill'}
                              key={capture.id}
                              onClick={() => setSelectedAttachmentIds((current) => (
                                included
                                  ? current.filter((id) => id !== capture.id)
                                  : [...current, capture.id]
                              ))}
                              title={included ? 'Remove from this prompt' : 'Include in this prompt'}
                              type="button"
                            >
                              {included ? 'Included' : 'Add'} snippet · {capture.width}×{capture.height}
                            </button>
                          )
                        })}
                      </div>
                    )}
                    <textarea
                      aria-label="Message to solved.ai"
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault()
                          void sendPrompt(draft)
                        }
                      }}
                      placeholder="Ask a question, share your attempt, or describe where you are stuck…"
                      rows={3}
                      value={draft}
                    />
                    <div className="composer-footer">
                      <span>Enter to send · Shift+Enter for a new line · Ctrl/Cmd+. to stop</span>
                      <button
                        className="primary-button"
                        disabled={!draft.trim() || !settings?.activeModel || Boolean(activeRequest)}
                        onClick={() => void sendPrompt(draft)}
                        type="button"
                      >
                        Send prompt <span>→</span>
                      </button>
                    </div>
                  </div>
                </section>
              </div>
              </>
            ) : (
              <div className="welcome-grid">
                <div className="welcome-card">
                  <div className="welcome-orbit"><span className="orbit-center">s</span><span className="orbit-star star-one">✳</span><span className="orbit-star star-two">·</span><span className="orbit-star star-three">+</span></div>
                  <p className="eyebrow">YOUR WORKSPACE, YOUR PACE</p>
                  <h2>Make space for<br />the next breakthrough.</h2>
                  <p className="muted">Start a focused session for a problem, idea, or concept you want to understand.</p>
                  <div className="new-session-form-wrap">
                    <form className="new-session-form" onSubmit={(event) => void createSession(event)}>
                      <input
                        aria-label="New session title"
                        maxLength={80}
                        onChange={(event) => setNewTitle(event.target.value)}
                        placeholder="Give your session a name"
                        value={newTitle}
                      />
                      <button aria-label="Create session" className="create-button" disabled={!newTitle.trim()} type="submit">＋</button>
                    </form>
                    <span className="form-hint">A good name makes it easy to pick up later.</span>
                  </div>
                </div>
                <div className="getting-started-card">
                  <div className="card-kicker"><span className="kicker-icon">✳</span> GETTING STARTED</div>
                  <h2>Built around your learning</h2>
                  <div className="feature-row">
                    <span className="feature-icon peach">⌘</span>
                    <div><strong>Quick access</strong><p>Use your global hotkey to bring solved.ai forward.</p></div>
                  </div>
                  <div className="feature-row">
                    <span className="feature-icon blue">◷</span>
                    <div><strong>Pick up where you left off</strong><p>Your sessions stay saved on this device.</p></div>
                  </div>
                  <div className="feature-row">
                    <span className="feature-icon green">◇</span>
                    <div><strong>Your workspace, your rules</strong><p>Adjust appearance and window behavior in settings.</p></div>
                  </div>
                </div>
              </div>
            )}

            {sessions.length > 0 && (
              <div className="recent-row">
                <div><span className="eyebrow">KEEP GOING</span><h2>Recent sessions</h2></div>
                <div className="recent-cards">
                  {sessions.slice(0, 3).map((session) => (
                    <button className="recent-card" key={session.id} onClick={() => selectSession(session.id)} type="button">
                      <span className="recent-card-icon">✳</span>
                      <span><strong>{session.title}</strong><small>{new Date(session.updatedAt).toLocaleDateString()}</small></span>
                      <span className="recent-arrow">↗</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
        <footer className="app-footer"><span>solved.ai <span className="footer-separator">·</span> Learn at your own pace.</span><span>YOUR WORKSPACE IS LOCAL BY DEFAULT</span></footer>
      </main>
    </div>
  )
}

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : 'Something went wrong while accessing local workspace data.'
}

export default App
