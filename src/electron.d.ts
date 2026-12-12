interface SolvedAISettings {
  hotkey: string
  captureHotkey: string
  excludeFromCapture: boolean
  theme: 'dark' | 'light'
  alwaysOnTop: boolean
  opacity: number
  activeProviderId: string
  activeModel: string
  localOnlyMode: boolean
}

interface CaptureReference {
  id: string
  path: string
  fileName: string
  width: number
  height: number
  createdAt: string
  ocrText: string
  ocrEngine: string
  ocrUpdatedAt: string
  ocrStatus: 'idle' | 'running' | 'done' | 'empty' | 'error'
  ocrConfidence: number | null
}

type StudyMode = 'hint' | 'solution' | 'debug' | 'chat'

interface StudyMessage {
  id: string
  role: 'user' | 'assistant'
  mode: StudyMode
  content: string
  attachmentIds: string[]
  providerId: string
  model: string
  durationMs: number | null
  status: 'complete' | 'cancelled' | 'error'
  createdAt: string
  usage?: { inputTokens?: number; outputTokens?: number }
}

interface CapturePreview {
  id: string
  dataUrl: string
  width: number
  height: number
}

interface OcrResult {
  capture: CaptureReference
  session: StudySession
  text: string
  status: 'done' | 'empty'
  confidence: number | null
}

interface StudySession {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  notes: string
  captures: CaptureReference[]
  messages: StudyMessage[]
}

type ProviderType = 'ollama' | 'openai-compatible' | 'anthropic' | 'gemini'

interface ProviderProfile {
  id: string
  type: ProviderType
  label: string
  baseUrl: string
  requiresApiKey: boolean
  hasApiKey: boolean
  keyPreview: string
}

interface ProviderProfileUpdate {
  id: string
  type: ProviderType
  label: string
  baseUrl: string
  requiresApiKey: boolean
}

interface AIModel {
  id: string
  name: string
  supportsVision: boolean
  parameterSize?: string
  quantization?: string
}

interface ProviderModelsResult {
  providerId: string
  status: 'ready' | 'offline' | 'error'
  models: AIModel[]
  modelCount?: number
  error?: { code: string; message: string; retryable: boolean }
}

interface AiStreamRequest {
  sessionId: string
  promptText: string
  mode: StudyMode
  attachmentIds: string[]
  providerId: string
  model: string
  temperature?: number
  regenerateUserMessageId?: string
}

interface AiStreamEvent {
  type: 'start' | 'chunk' | 'done' | 'cancelled' | 'error'
  requestId: string
  sessionId: string
  providerId?: string
  model?: string
  startedAt?: string
  deltaText?: string
  fullText?: string
  partialText?: string
  usage?: { inputTokens?: number; outputTokens?: number }
  durationMs?: number
  code?: string
  message?: string
  retryable?: boolean
}

interface AiConfiguration {
  profiles: ProviderProfile[]
  secureStorageAvailable: boolean
  warning: string
}

interface SettingsUpdateResult {
  settings: SolvedAISettings
  warnings: string[]
}

interface SolvedAIBridge {
  getSettings(): Promise<SolvedAISettings>
  updateSettings(settings: SolvedAISettings): Promise<SettingsUpdateResult>
  setCaptureExclusion(enabled: boolean): Promise<SettingsUpdateResult>
  listSessions(): Promise<StudySession[]>
  createSession(title: string): Promise<StudySession>
  deleteSession(sessionId: string): Promise<void>
  deleteMessage(sessionId: string, messageId: string): Promise<boolean>
  deleteTurn(sessionId: string, messageId: string): Promise<StudySession>
  getWorkspacePath(): Promise<string>
  getAiConfiguration(): Promise<AiConfiguration>
  saveProviderProfile(profile: ProviderProfileUpdate): Promise<ProviderProfile>
  setProviderApiKey(providerId: string, apiKey: string): Promise<ProviderProfile>
  clearProviderApiKey(providerId: string): Promise<ProviderProfile | undefined>
  listProviderModels(providerId: string): Promise<ProviderModelsResult>
  testProviderConnection(providerId: string): Promise<ProviderModelsResult>
  sendPrompt(request: AiStreamRequest): Promise<string>
  cancelAiStream(requestId: string): Promise<boolean>
  extractOcrText(sessionId: string, captureId: string, requestId: string): Promise<OcrResult>
  cancelOcr(requestId: string): Promise<boolean>
  saveCaptureOcr(sessionId: string, captureId: string, text: string): Promise<StudySession>
  startRegionCapture(): Promise<CapturePreview | null>
  attachCapture(sessionId: string, captureId: string): Promise<StudySession>
  copyCapture(captureId: string): Promise<boolean>
  discardCapture(captureId: string): Promise<void>
  getCaptureImage(sessionId: string, captureId: string): Promise<string>
  removeCapture(sessionId: string, captureId: string): Promise<StudySession>
  onCaptureReady(listener: (preview: CapturePreview) => void): () => void
  onAiStreamEvent(listener: (event: AiStreamEvent) => void): () => void
  onWarning(listener: (message: string) => void): () => void
}

interface Window {
  solvedAI: SolvedAIBridge
}
