# solved.ai

solved.ai is a free, open-source desktop workspace for learning and working through technical problems. It provides a local Electron/React shell, global shortcuts, screen-region capture, persistent study sessions, and a streaming AI workspace.

## Run locally

Requirements: Node.js 20.19+ (or 22.12+) and npm.

```powershell
cd D:\solved.ai\app
npm install
npm run dev
```

To run the checks:

```powershell
npm test
npm run lint
npm run build
```

To create Windows x64 NSIS and portable packages:

```powershell
npm run package:win
```

Artifacts are written to `release/`. The macOS DMG/ZIP targets are configured but must be built and verified on macOS.

## Local data and credentials

On Windows, the default workspace is `D:\solved.ai`; on macOS, it is `~/Documents/solved.ai`. Override it by setting `SOLVED_AI_WORKSPACE` before launching the app. Settings, provider profiles, session messages, and attached PNGs are kept under the workspace's `data` directory.

Provider API keys are stored separately from sessions and encrypted with Electron `safeStorage` when OS-backed encryption is available. If it is unavailable, newly entered keys remain in memory only and are not written to disk. The renderer receives only a masked key preview and configured/not-configured state.

## AI providers and study modes

The app supports local Ollama model discovery and streaming, plus BYOK OpenAI-compatible endpoints (including OpenRouter and custom base URLs), Anthropic, and Gemini. Configure a provider and optional API key in **Settings → Providers and credentials**, then choose the provider and model in the workspace bar. No solved.ai account or platform API markup is used.

Study modes are **Progressive hint**, **Solution + complexity**, **Debug & edge cases**, and **Freeform chat**. Responses stream into the current session and are persisted locally. Attached PNGs are sent only when selected for the prompt and the selected model is recognized as image-capable. A text-only model receives no image payload; the UI offers a text-only option.

**Local-only AI requests** blocks model discovery, connection checks, and prompt requests unless the configured provider URL uses a loopback host (`localhost`, `127.0.0.0/8`, or `::1`). This is enforced before each network request; it does not prevent other system or application traffic.

When using a cloud provider, prompts and any included captures are sent to that provider under its terms. Review the provider, endpoint, and privacy policy before sending sensitive material. Use Ollama or another loopback endpoint for local inference.

## Capture and privacy behavior

The **Exclude from screen capture** setting is off by default and user-controlled. When enabled, Electron applies `BrowserWindow.setContentProtection` to the main window and selection windows. On Windows and macOS, this requests the corresponding OS window-capture protection. Linux compositor behavior varies, and specialized capture methods or future OS changes may ignore the request. The status badge shows the requested setting, not a guarantee that every recorder will omit the window.

Region capture snapshots available displays locally, then opens a selection overlay over each display snapshot. The app hides its main window during the snapshot, supports Escape to cancel, and maps the selected logical rectangle to the thumbnail's actual pixel dimensions before cropping. On macOS, grant screen-recording permission if requested by the OS. Captures are saved only after attaching them to a session, under `data/sessions/<session-id>/`, and remain on the device.

The global show/hide hotkey defaults to `CommandOrControl+Shift+Space`; region capture defaults to `CommandOrControl+Shift+S`. If the OS rejects a shortcut because it is invalid or already registered, the app keeps the previous working binding and reports a warning.

## Local OCR

Each attached PNG has a **Local OCR** panel. Extract text locally with the bundled Tesseract.js English model, edit it, and save it with the capture. OCR runs offline using the packaged language data; it does not send images to an OCR service. Text-only models automatically extract and include OCR text for selected snippets, and their requests omit image payloads. Vision-capable models continue to receive selected images; OCR text is included only when its per-capture checkbox is selected.

OCR accepts PNG captures up to 25 MB and 40 megapixels. Empty results are shown explicitly; unreadable/corrupt images and OCR failures are reported rather than silently treated as valid text.

## Scope and verification

- Implemented: Electron + React/TypeScript shell, global show/hide and capture shortcuts, best-effort capture exclusion, region selection with preview/copy/attach/discard/retake, local PNG references, Ollama and BYOK provider adapters, streaming/cancellation, local-only request guard, secret-safe credential storage, image context, study modes, message history, local OCR with editable persisted text, and Windows/macOS packaging configuration.
- Automated tests mock Electron, provider HTTP responses, safeStorage, and display/capture APIs. They verify IPC wiring and behavior without sending requests to live AI providers.
- Manual checks still required: run live OCR on representative screenshots, run Ollama with a locally installed model, test real provider credentials, verify live stream/cancel behavior, and test actual OS screen-share pixels, high-DPI, multi-monitor, macOS, and Linux behavior. Capture exclusion is a best-effort OS request, not a universal guarantee.

## License

MIT. See [LICENSE](./LICENSE).
