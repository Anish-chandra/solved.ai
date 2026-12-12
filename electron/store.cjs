const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DEFAULT_SETTINGS = Object.freeze({
  alwaysOnTop: true,
  theme: 'dark',
  opacity: 1,
  hotkey: 'CommandOrControl+Shift+Space',
  captureHotkey: 'CommandOrControl+Shift+S',
  excludeFromCapture: false,
  activeProviderId: 'ollama',
  activeModel: '',
  localOnlyMode: false,
});

const DEFAULT_PROVIDER_PROFILES = Object.freeze([
  {
    id: 'ollama',
    type: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://localhost:11434',
    requiresApiKey: false,
  },
  {
    id: 'openai',
    type: 'openai-compatible',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com',
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    type: 'openai-compatible',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
  },
  {
    id: 'anthropic',
    type: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    requiresApiKey: true,
  },
  {
    id: 'gemini',
    type: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    requiresApiKey: true,
  },
]);

const VALID_PROVIDER_TYPES = new Set([
  'ollama',
  'openai-compatible',
  'anthropic',
  'gemini',
]);
const VALID_MESSAGE_ROLES = new Set(['user', 'assistant']);
const VALID_MESSAGE_STATUSES = new Set(['complete', 'cancelled', 'error']);
const VALID_MODES = new Set(['hint', 'solution', 'debug', 'chat']);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function apiKeyPreview(key) {
  if (key.length <= 8) return '***';
  return `${key.slice(0, 3)}...${key.slice(-4)}`;
}

function isValidMessage(message) {
  return isObject(message)
    && typeof message.id === 'string'
    && VALID_MESSAGE_ROLES.has(message.role)
    && typeof message.content === 'string'
    && typeof message.mode === 'string'
    && VALID_MESSAGE_STATUSES.has(message.status)
    && typeof message.createdAt === 'string'
    && Array.isArray(message.attachmentIds)
    && message.attachmentIds.every((id) => typeof id === 'string');
}

function normalizeProfile(profile) {
  if (!isObject(profile)
      || typeof profile.id !== 'string'
      || !/^[a-z0-9._-]{1,48}$/i.test(profile.id)
      || !VALID_PROVIDER_TYPES.has(profile.type)
      || typeof profile.label !== 'string'
      || !profile.label.trim()
      || typeof profile.baseUrl !== 'string') {
    throw new Error('Invalid provider profile.');
  }

  let url;
  try {
    url = new URL(profile.baseUrl);
  } catch {
    throw new Error('Provider URL must be a valid HTTP or HTTPS URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)
      || url.username
      || url.password
      || url.search
      || url.hash) {
    throw new Error('Provider URL must not contain credentials, query parameters, or a fragment.');
  }

  return {
    id: profile.id,
    type: profile.type,
    label: profile.label.trim().slice(0, 80),
    baseUrl: url.toString().replace(/\/+$/, ''),
    requiresApiKey: profile.type === 'ollama' ? false : Boolean(profile.requiresApiKey),
  };
}

function createWorkspaceStore(workspacePath, options = {}) {
  if (!workspacePath) {
    throw new Error('A workspace path is required.');
  }

  const resolvedWorkspacePath = path.resolve(workspacePath);
  const dataPath = path.join(resolvedWorkspacePath, 'data');
  const settingsPath = path.join(dataPath, 'settings.json');
  const sessionsPath = path.join(dataPath, 'sessions.json');
  const providerProfilesPath = path.join(dataPath, 'provider-profiles.json');
  const encryptedSecretsPath = path.join(dataPath, 'secrets.enc.json');
  const safeStorage = options.safeStorage;
  let sessionWriteQueue = Promise.resolve();
  let secretsLoaded = false;
  let encryptedSecrets = {};
  let credentialWarning = '';
  const apiKeys = new Map();
  const volatileApiKeys = new Set();

  async function ensureDataDirectory() {
    await fs.mkdir(dataPath, { recursive: true });
  }

  function getSessionDataPath(sessionId) {
    if (typeof sessionId !== 'string'
        || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(sessionId)) {
      throw new Error('Invalid session ID.');
    }
    return path.join(dataPath, 'sessions', sessionId);
  }

  async function readJson(filePath, fallback, description) {
    await ensureDataDirectory();
    try {
      const contents = await fs.readFile(filePath, 'utf8');
      return JSON.parse(contents);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return fallback;
      }
      if (error instanceof SyntaxError) {
        throw new Error(`${description} contains invalid JSON.`);
      }
      throw error;
    }
  }

  async function writeJson(filePath, value, description, mode) {
    await ensureDataDirectory();
    const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(
        temporaryPath,
        `${JSON.stringify(value, null, 2)}\n`,
        mode === undefined ? 'utf8' : { encoding: 'utf8', mode },
      );
      await fs.rename(temporaryPath, filePath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true });
      throw new Error(`Could not save ${description}: ${error.message}`);
    }
  }

  async function encryptionAvailable() {
    try {
      if (safeStorage && typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
        return Boolean(await safeStorage.isAsyncEncryptionAvailable());
      }
      return Boolean(
        safeStorage
        && typeof safeStorage.isEncryptionAvailable === 'function'
        && safeStorage.isEncryptionAvailable()
        && typeof safeStorage.encryptString === 'function'
        && typeof safeStorage.decryptString === 'function',
      );
    } catch {
      return false;
    }
  }

  async function loadSecrets() {
    if (secretsLoaded) {
      return;
    }
    const savedSecrets = await readJson(
      encryptedSecretsPath,
      {},
      'encrypted credentials',
    );
    if (!isObject(savedSecrets)
        || Object.values(savedSecrets).some((value) => typeof value !== 'string')) {
      throw new Error('The encrypted credentials file has an invalid format.');
    }
    encryptedSecrets = savedSecrets;
    if (await encryptionAvailable()) {
      for (const [providerId, encodedSecret] of Object.entries(encryptedSecrets)) {
        try {
          const encrypted = Buffer.from(encodedSecret, 'base64');
          const decrypted = typeof safeStorage.decryptStringAsync === 'function'
            ? await safeStorage.decryptStringAsync(encrypted)
            : safeStorage.decryptString(encrypted);
          apiKeys.set(providerId, typeof decrypted === 'string' ? decrypted : decrypted.result);
        } catch {
          throw new Error(
            `Could not decrypt the saved API key for "${providerId}". Re-enter the key in Settings.`,
          );
        }
      }
      credentialWarning = '';
    } else if (Object.keys(encryptedSecrets).length > 0) {
      credentialWarning = 'OS secure storage is unavailable; saved API keys cannot be read.';
    }
    secretsLoaded = true;
  }

  async function readProviderProfiles() {
    const profiles = await readJson(
      providerProfilesPath,
      DEFAULT_PROVIDER_PROFILES,
      'provider profiles',
    );
    if (!Array.isArray(profiles)) {
      throw new Error('The provider profiles file has an invalid format.');
    }
    return profiles.map(normalizeProfile);
  }

  async function mutateSessions(update) {
    const operation = sessionWriteQueue.then(async () => {
      const sessions = await listSessions();
      const { nextSessions, result } = await update(sessions);
      await writeJson(sessionsPath, nextSessions, 'sessions');
      return result;
    });
    sessionWriteQueue = operation.catch(() => undefined);
    return operation;
  }

  async function getSettings() {
    const savedSettings = await readJson(settingsPath, {}, 'Local settings');
    if (!isObject(savedSettings)) {
      throw new Error('The settings file has an invalid format.');
    }
    return {
      ...DEFAULT_SETTINGS,
      ...savedSettings,
      alwaysOnTop: Boolean(savedSettings.alwaysOnTop ?? DEFAULT_SETTINGS.alwaysOnTop),
      theme: ['light', 'dark'].includes(savedSettings.theme)
        ? savedSettings.theme
        : DEFAULT_SETTINGS.theme,
      opacity: isFiniteNumber(savedSettings.opacity)
        ? Math.min(1, Math.max(0.35, savedSettings.opacity))
        : DEFAULT_SETTINGS.opacity,
      hotkey: typeof savedSettings.hotkey === 'string'
        ? savedSettings.hotkey
        : DEFAULT_SETTINGS.hotkey,
      captureHotkey: typeof savedSettings.captureHotkey === 'string'
        ? savedSettings.captureHotkey
        : DEFAULT_SETTINGS.captureHotkey,
      excludeFromCapture: Boolean(savedSettings.excludeFromCapture),
      activeProviderId: typeof savedSettings.activeProviderId === 'string'
        ? savedSettings.activeProviderId
        : DEFAULT_SETTINGS.activeProviderId,
      activeModel: typeof savedSettings.activeModel === 'string'
        ? savedSettings.activeModel
        : DEFAULT_SETTINGS.activeModel,
      localOnlyMode: Boolean(savedSettings.localOnlyMode),
    };
  }

  async function updateSettings(nextSettings) {
    if (!isObject(nextSettings)) {
      throw new Error('Settings must be an object.');
    }
    const currentSettings = await getSettings();
    const settings = { ...currentSettings, ...nextSettings };
    if (typeof settings.alwaysOnTop !== 'boolean'
        || !['light', 'dark'].includes(settings.theme)
        || !isFiniteNumber(settings.opacity)
        || typeof settings.hotkey !== 'string'
        || typeof settings.captureHotkey !== 'string'
        || typeof settings.excludeFromCapture !== 'boolean'
        || typeof settings.activeProviderId !== 'string'
        || typeof settings.activeModel !== 'string'
        || typeof settings.localOnlyMode !== 'boolean') {
      throw new Error('Settings contain invalid values.');
    }
    settings.opacity = Math.min(1, Math.max(0.35, settings.opacity));
    await writeJson(settingsPath, settings, 'settings');
    return settings;
  }

  async function listSessions() {
    const sessions = await readJson(sessionsPath, [], 'Local sessions');
    if (!Array.isArray(sessions)) {
      throw new Error('The sessions file has an invalid format.');
    }
    return sessions.map((session) => {
      if (!isObject(session)
          || typeof session.id !== 'string'
          || typeof session.title !== 'string'
          || typeof session.createdAt !== 'string') {
        throw new Error('A session record has an invalid format.');
      }
      const captures = Array.isArray(session.captures)
        ? session.captures.map((capture) => {
          if (!isObject(capture)
              || typeof capture.id !== 'string'
              || (typeof capture.fileName !== 'string' && typeof capture.path !== 'string')) {
            throw new Error('A session capture record has an invalid format.');
          }
          const fileName = typeof capture.fileName === 'string'
            ? path.basename(capture.fileName)
            : path.basename(capture.path);
          return {
            ...capture,
            fileName,
            path: typeof capture.path === 'string'
              ? capture.path
              : `sessions/${session.id}/captures/${fileName}`,
            width: Number.isInteger(capture.width) ? capture.width : 0,
            height: Number.isInteger(capture.height) ? capture.height : 0,
            createdAt: typeof capture.createdAt === 'string' ? capture.createdAt : session.createdAt,
            ocrText: typeof capture.ocrText === 'string' ? capture.ocrText : '',
            ocrEngine: typeof capture.ocrEngine === 'string' ? capture.ocrEngine : '',
            ocrUpdatedAt: typeof capture.ocrUpdatedAt === 'string' ? capture.ocrUpdatedAt : '',
            ocrStatus: ['done', 'empty'].includes(capture.ocrStatus) ? capture.ocrStatus : 'idle',
            ocrConfidence: isFiniteNumber(capture.ocrConfidence)
              ? Math.min(100, Math.max(0, capture.ocrConfidence))
              : null,
          };
        })
        : [];
      const messages = Array.isArray(session.messages) ? session.messages : [];
      if (!messages.every(isValidMessage)) {
        throw new Error('A session message record has an invalid format.');
      }
      return {
        ...session,
        updatedAt: typeof session.updatedAt === 'string' ? session.updatedAt : session.createdAt,
        notes: typeof session.notes === 'string' ? session.notes : '',
        captures,
        messages,
      };
    });
  }

  async function createSession(title = 'Untitled session') {
    const normalizedTitle = typeof title === 'string' ? title.trim().slice(0, 120) : '';
    const now = new Date().toISOString();
    const session = {
      id: randomUUID(),
      title: normalizedTitle || 'Untitled session',
      createdAt: now,
      updatedAt: now,
      notes: '',
      captures: [],
      messages: [],
    };
    return mutateSessions(async (sessions) => ({
      nextSessions: [session, ...sessions],
      result: session,
    }));
  }

  async function deleteSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) {
      throw new Error('A session ID is required.');
    }
    const sessionPath = getSessionDataPath(sessionId);
    const deleted = await mutateSessions(async (sessions) => {
      const nextSessions = sessions.filter((session) => session.id !== sessionId);
      if (nextSessions.length === sessions.length) {
        throw new Error('Session not found.');
      }
      return { nextSessions, result: true };
    });
    await fs.rm(sessionPath, { recursive: true, force: true });
    return deleted;
  }

  async function addCapture(sessionId, pngBuffer, metadata = {}) {
    const sessionPath = getSessionDataPath(sessionId);
    if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) {
      throw new Error('A non-empty PNG buffer is required.');
    }
    const capture = {
      id: randomUUID(),
      fileName: `${randomUUID()}.png`,
      path: `sessions/${sessionId}/captures/${randomUUID()}.png`,
      createdAt: new Date().toISOString(),
      width: Number.isInteger(metadata.width) ? metadata.width : 0,
      height: Number.isInteger(metadata.height) ? metadata.height : 0,
      ocrText: '',
      ocrEngine: '',
      ocrUpdatedAt: '',
      ocrStatus: 'idle',
      ocrConfidence: null,
    };
    capture.fileName = path.basename(capture.path);
    const captureDirectory = path.join(sessionPath, 'captures');
    const capturePath = path.join(captureDirectory, capture.fileName);
    await fs.mkdir(captureDirectory, { recursive: true });
    try {
      await fs.writeFile(capturePath, pngBuffer, { flag: 'wx' });
      return await mutateSessions(async (sessions) => {
        const index = sessions.findIndex((session) => session.id === sessionId);
        if (index < 0) {
          throw new Error('Session not found.');
        }
        const nextSessions = [...sessions];
        nextSessions[index] = {
          ...sessions[index],
          captures: [...sessions[index].captures, capture],
        };
        const updatedSession = nextSessions[index];
        return { nextSessions, result: updatedSession };
      });
    } catch (error) {
      await fs.rm(capturePath, { force: true });
      throw error;
    }
  }

  async function readCapture(sessionId, captureId) {
    const sessionPath = getSessionDataPath(sessionId);
    const sessions = await listSessions();
    const session = sessions.find((item) => item.id === sessionId);
    const capture = session?.captures.find((item) => item.id === captureId);
    if (!capture) {
      throw new Error('Capture is not attached to this session.');
    }
    const capturePath = path.join(
      sessionPath,
      'captures',
      path.basename(capture.fileName),
    );
    return fs.readFile(capturePath);
  }

  async function saveCaptureOcr(sessionId, captureId, text, metadata = {}) {
    if (typeof text !== 'string' || text.length > 200_000) {
      throw new Error('OCR text must be text of at most 200,000 characters.');
    }
    if (!isObject(metadata)
        || (metadata.engine !== undefined
          && (typeof metadata.engine !== 'string' || metadata.engine.length > 100))
        || (metadata.status !== undefined && !['done', 'empty'].includes(metadata.status))
        || (metadata.confidence !== undefined
          && metadata.confidence !== null
          && (!isFiniteNumber(metadata.confidence)
            || metadata.confidence < 0
            || metadata.confidence > 100))) {
      throw new Error('OCR metadata is invalid.');
    }

    return mutateSessions(async (sessions) => {
      const index = sessions.findIndex((session) => session.id === sessionId);
      if (index < 0) throw new Error('Session not found.');
      const session = sessions[index];
      const captureIndex = session.captures.findIndex((capture) => capture.id === captureId);
      if (captureIndex < 0) throw new Error('Capture is not attached to this session.');

      const previousCapture = session.captures[captureIndex];
      const capture = {
        ...previousCapture,
        ocrText: text,
        ocrEngine: metadata.engine ?? previousCapture.ocrEngine,
        ocrUpdatedAt: new Date().toISOString(),
        ocrStatus: metadata.status ?? (text.trim() ? 'done' : 'empty'),
        ocrConfidence: metadata.confidence === undefined
          ? previousCapture.ocrConfidence
          : metadata.confidence,
      };
      const captures = [...session.captures];
      captures[captureIndex] = capture;
      const nextSessions = [...sessions];
      nextSessions[index] = { ...session, captures };
      return { nextSessions, result: nextSessions[index] };
    });
  }

  async function removeCapture(sessionId, captureId) {
    const sessionPath = getSessionDataPath(sessionId);
    let capturePath;
    const updatedSession = await mutateSessions(async (sessions) => {
      const index = sessions.findIndex((session) => session.id === sessionId);
      if (index < 0) {
        throw new Error('Session not found.');
      }
      const session = sessions[index];
      const capture = session.captures.find((item) => item.id === captureId);
      if (!capture) {
        throw new Error('Capture is not attached to this session.');
      }
      const nextSessions = [...sessions];
      nextSessions[index] = {
        ...session,
        captures: session.captures.filter((item) => item.id !== captureId),
        messages: session.messages.map((message) => ({
          ...message,
          attachmentIds: message.attachmentIds.filter((id) => id !== captureId),
        })),
      };
      capturePath = path.join(
        sessionPath,
        'captures',
        path.basename(capture.fileName),
      );
      return { nextSessions, result: nextSessions[index] };
    });
    await fs.rm(capturePath, { force: true });
    return updatedSession;
  }

  async function appendMessage(sessionId, messageInput) {
    if (!isObject(messageInput)
        || !VALID_MESSAGE_ROLES.has(messageInput.role)
        || typeof messageInput.content !== 'string'
        || messageInput.content.length > 200_000) {
      throw new Error('Invalid session message.');
    }
    const message = {
      id: typeof messageInput.id === 'string' && messageInput.id
        ? messageInput.id
        : randomUUID(),
      role: messageInput.role,
      mode: VALID_MODES.has(messageInput.mode) ? messageInput.mode : 'chat',
      content: messageInput.content,
      attachmentIds: Array.isArray(messageInput.attachmentIds)
        ? [...new Set(messageInput.attachmentIds.filter((id) => typeof id === 'string'))]
        : [],
      providerId: typeof messageInput.providerId === 'string' ? messageInput.providerId : '',
      model: typeof messageInput.model === 'string' ? messageInput.model : '',
      durationMs: isFiniteNumber(messageInput.durationMs)
        ? Math.max(0, Math.round(messageInput.durationMs))
        : null,
      status: VALID_MESSAGE_STATUSES.has(messageInput.status)
        ? messageInput.status
        : 'complete',
      createdAt: typeof messageInput.createdAt === 'string'
        ? messageInput.createdAt
        : new Date().toISOString(),
    };
    if (isObject(messageInput.usage)) {
      message.usage = Object.fromEntries(
        Object.entries(messageInput.usage)
          .filter(([, value]) => isFiniteNumber(value))
          .map(([key, value]) => [key, Math.max(0, Math.round(value))]),
      );
    }

    return mutateSessions(async (sessions) => {
      const index = sessions.findIndex((session) => session.id === sessionId);
      if (index < 0) {
        throw new Error('Session not found.');
      }
      const session = sessions[index];
      const captureIds = new Set(session.captures.map((capture) => capture.id));
      if (!message.attachmentIds.every((id) => captureIds.has(id))) {
        throw new Error('A message references a capture that is not attached to this session.');
      }
      const nextSessions = [...sessions];
      nextSessions[index] = {
        ...session,
        messages: [...session.messages, message],
      };
      return { nextSessions, result: message };
    });
  }

  async function deleteMessage(sessionId, messageId) {
    return mutateSessions(async (sessions) => {
      const index = sessions.findIndex((session) => session.id === sessionId);
      if (index < 0) {
        throw new Error('Session not found.');
      }
      const session = sessions[index];
      const messages = session.messages.filter((message) => message.id !== messageId);
      if (messages.length === session.messages.length) {
        throw new Error('Message not found.');
      }
      const nextSessions = [...sessions];
      nextSessions[index] = { ...session, messages };
      return { nextSessions, result: true };
    });
  }

  async function deleteTurn(sessionId, messageId) {
    return mutateSessions(async (sessions) => {
      const index = sessions.findIndex((session) => session.id === sessionId);
      if (index < 0) {
        throw new Error('Session not found.');
      }
      const session = sessions[index];
      const messageIndex = session.messages.findIndex((message) => message.id === messageId);
      if (messageIndex < 0) {
        throw new Error('Message not found.');
      }
      const message = session.messages[messageIndex];
      let start = messageIndex;
      let end = messageIndex + 1;
      if (message.role === 'assistant'
          && start > 0
          && session.messages[start - 1].role === 'user') {
        start -= 1;
      } else if (message.role === 'user'
          && end < session.messages.length
          && session.messages[end].role === 'assistant') {
        end += 1;
      }
      const messages = [
        ...session.messages.slice(0, start),
        ...session.messages.slice(end),
      ];
      const nextSessions = [...sessions];
      nextSessions[index] = { ...session, messages };
      return { nextSessions, result: nextSessions[index] };
    });
  }

  async function getProviderProfiles() {
    await loadSecrets();
    const profiles = await readProviderProfiles();
    return profiles.map((profile) => {
      const key = apiKeys.get(profile.id);
      const encryptedKeyExists = Object.prototype.hasOwnProperty.call(
        encryptedSecrets,
        profile.id,
      );
      return {
        ...profile,
        hasApiKey: Boolean(key) || encryptedKeyExists,
        keyPreview: key
          ? apiKeyPreview(key)
          : encryptedKeyExists
            ? 'Saved (locked)'
            : '',
      };
    });
  }

  async function getProviderProfile(providerId) {
    if (typeof providerId !== 'string' || !providerId) {
      throw new Error('A provider ID is required.');
    }
    const profile = (await readProviderProfiles())
      .find((item) => item.id === providerId);
    if (!profile) {
      throw new Error(`Provider "${providerId}" is not configured.`);
    }
    return profile;
  }

  async function saveProviderProfile(profileInput) {
    const profile = normalizeProfile(profileInput);
    const profiles = await readProviderProfiles();
    const index = profiles.findIndex((item) => item.id === profile.id);
    if (index < 0) {
      profiles.push(profile);
    } else {
      profiles[index] = profile;
    }
    await writeJson(providerProfilesPath, profiles, 'provider profiles');
    return (await getProviderProfiles()).find((item) => item.id === profile.id);
  }

  async function getApiKey(providerId) {
    await loadSecrets();
    if (apiKeys.has(providerId)) {
      return apiKeys.get(providerId);
    }
    if (Object.prototype.hasOwnProperty.call(encryptedSecrets, providerId)
        && !(await encryptionAvailable())) {
      throw new Error('OS secure storage is unavailable; re-enter this API key for this run.');
    }
    return '';
  }

  async function setApiKey(providerId, apiKey) {
    if (typeof providerId !== 'string'
        || typeof apiKey !== 'string'
        || !apiKey.trim()
        || apiKey.length > 4096) {
      throw new Error('A non-empty API key of at most 4096 characters is required.');
    }
    await getProviderProfile(providerId);
    await loadSecrets();
    const normalizedKey = apiKey.trim();
    if (await encryptionAvailable()) {
      const encrypted = typeof safeStorage.encryptStringAsync === 'function'
        ? await safeStorage.encryptStringAsync(normalizedKey)
        : safeStorage.encryptString(normalizedKey);
      const nextSecrets = {
        ...encryptedSecrets,
        [providerId]: encrypted.toString('base64'),
      };
      await writeJson(encryptedSecretsPath, nextSecrets, 'encrypted credentials', 0o600);
      encryptedSecrets = nextSecrets;
      apiKeys.set(providerId, normalizedKey);
      volatileApiKeys.delete(providerId);
      credentialWarning = '';
    } else {
      apiKeys.set(providerId, normalizedKey);
      volatileApiKeys.add(providerId);
      credentialWarning = 'OS secure storage is unavailable; this API key is kept in memory only.';
    }
    return (await getProviderProfiles()).find((profile) => profile.id === providerId);
  }

  async function clearApiKey(providerId) {
    await loadSecrets();
    apiKeys.delete(providerId);
    volatileApiKeys.delete(providerId);
    const nextSecrets = { ...encryptedSecrets };
    delete nextSecrets[providerId];
    if (Object.keys(nextSecrets).length !== Object.keys(encryptedSecrets).length) {
      await writeJson(encryptedSecretsPath, nextSecrets, 'encrypted credentials', 0o600);
    }
    encryptedSecrets = nextSecrets;
    if (Object.keys(encryptedSecrets).length === 0) {
      credentialWarning = '';
    }
    return (await getProviderProfiles()).find((profile) => profile.id === providerId);
  }

  async function getProviderConfiguration() {
    const profiles = await getProviderProfiles();
    return {
      profiles,
      secureStorageAvailable: await encryptionAvailable(),
      warning: credentialWarning,
    };
  }

  return {
    workspacePath: resolvedWorkspacePath,
    dataPath,
    getSettings,
    updateSettings,
    listSessions,
    createSession,
    deleteSession,
    addCapture,
    readCapture,
    saveCaptureOcr,
    removeCapture,
    appendMessage,
    deleteMessage,
    deleteTurn,
    getProviderProfiles,
    getProviderProfile,
    saveProviderProfile,
    getProviderConfiguration,
    getApiKey,
    setApiKey,
    clearApiKey,
  };
}

module.exports = {
  DEFAULT_PROVIDER_PROFILES,
  DEFAULT_SETTINGS,
  createWorkspaceStore,
};
