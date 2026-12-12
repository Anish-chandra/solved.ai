# ✨ solved.ai

### Your AI-powered desktop workspace.

A desktop application built with Electron, React and TypeScript, bringing AI provider integration, intelligent capture, OCR and productivity workflows into one application.

<p align="center">
  <a href="https://github.com/Anish-chandra/SolvedAI">
    <img src="https://img.shields.io/badge/GitHub-SolvedAI-181717?style=for-the-badge&logo=github" alt="GitHub Repository">
  </a>
  <img src="https://img.shields.io/badge/Release-v1.0.0-blue?style=for-the-badge" alt="Version 1.0.0">
  <img src="https://img.shields.io/badge/Platform-Windows-0078D4?style=for-the-badge&logo=windows" alt="Windows">
  <img src="https://img.shields.io/badge/License-MIT-green?style=for-the-badge" alt="MIT License">
</p>

<p align="center">
  <b>One desktop application. AI integration. Intelligent capture. A focused workflow.</b>
</p>

<p align="center">
  <a href="#-features">Features</a> •
  <a href="#-screenshots">Screenshots</a> •
  <a href="#-installation">Installation</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-roadmap">Roadmap</a> •
  <a href="#-contributing">Contributing</a>
</p>

---

## 📌 Table of Contents

- [About](#-about)
- [Features](#-features)
- [Screenshots](#-screenshots)
- [Technology Stack](#-technology-stack)
- [Architecture](#-architecture)
- [Installation](#-installation)
- [Development](#-development)
- [Testing](#-testing)
- [Project Structure](#-project-structure)
- [Roadmap](#-roadmap)
- [Contributing](#-contributing)
- [Security](#-security)
- [License](#-license)
- [Contact](#-contact)

## 🚀 About

**solved.ai** is a desktop AI application designed to bring AI-powered workflows into a dedicated desktop environment.

The project combines an Electron desktop runtime with a React-based interface and dedicated backend modules for AI provider integration, request routing, screen capture, OCR processing, keyboard shortcuts and application data management.

The goal is to create a focused desktop experience that makes working with AI more accessible and convenient.

## ✨ Features

<details open>
<summary><b>🤖 AI Integration</b></summary>

- AI provider integration architecture.
- Centralized AI request routing.
- Dedicated provider and router modules.
- Structured provider handling and response management.

</details>

<details open>
<summary><b>📸 Intelligent Capture</b></summary>

- Dedicated capture workflow.
- Capture renderer and preload modules.
- Capture utility functions.
- OCR processing service.
- Separate capture interface.

</details>

<details>
<summary><b>⌨️ Desktop Productivity</b></summary>

- Electron desktop application.
- Keyboard shortcut registry.
- Dedicated window management policies.
- Preload-based communication architecture.
- Persistent application data management.

</details>

<details>
<summary><b>🧪 Testing and Reliability</b></summary>

- Dedicated tests for AI providers.
- AI router tests.
- Capture utility tests.
- OCR service tests.
- Storage and window-policy tests.
- Shortcut registry tests.

</details>

## 🖥️ Screenshots

Add actual application screenshots here to showcase the interface.

<!-- Replace these placeholders with screenshots committed to your repository. -->

<p align="center">
  <i>Application screenshots coming soon.</i>
</p>

Suggested screenshots:

| Screenshot | Description |
|---|---|
| Main Interface | Main application window |
| AI Workspace | AI interaction experience |
| Capture Interface | Screen capture workflow |
| Settings | Application configuration |

## 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| Electron | Desktop application runtime |
| React | User interface |
| TypeScript | Frontend development |
| JavaScript | Electron backend modules |
| Vite | Development and build tooling |
| Node.js | Application runtime |
| CSS | Interface styling |

## 🏗️ Architecture

solved.ai follows a modular desktop application architecture.

```text
solved.ai/
│
├── electron/
│   ├── main.cjs
│   ├── preload.cjs
│   ├── ai-providers.cjs
│   ├── ai-router.cjs
│   ├── capture-preload.cjs
│   ├── capture-renderer.js
│   ├── capture-utils.cjs
│   ├── capture.html
│   ├── ocr-service.cjs
│   ├── shortcut-registry.cjs
│   ├── store.cjs
│   └── window-policy.cjs
│
├── public/
│
├── src/
│   ├── assets/
│   ├── components/
│   ├── App.tsx
│   ├── App.css
│   ├── index.css
│   └── main.tsx
│
├── package.json
├── package-lock.json
├── electron-builder.json
├── vite.config.ts
├── tsconfig.json
├── README.md
└── LICENSE
```

### Application architecture overview

```mermaid
flowchart TD
    A[solved.ai Desktop Application]
    A --> B[React User Interface]
    A --> C[Electron Main Process]
    C --> D[AI Provider Integration]
    C --> E[AI Request Router]
    C --> F[Capture System]
    F --> G[OCR Service]
    C --> H[Shortcut Registry]
    C --> I[Persistent Storage]
    C --> J[Window Management]
```

## 📥 Installation

### Option 1: Download from GitHub

Visit the repository:

**[Anish-chandra/SolvedAI](https://github.com/Anish-chandra/SolvedAI)**

Check the Releases section for available application installers.

### Option 2: Run from source

**Prerequisites**

- Windows
- Node.js
- npm
- Git

**1. Clone the repository**

```bash
git clone https://github.com/Anish-chandra/SolvedAI.git
```

**2. Open the project directory**

```bash
cd SolvedAI
```

**3. Install dependencies**

```bash
npm install
```

**4. Check available development commands**

```bash
npm run
```

Use the development script listed in `package.json` to start the application.

## 💻 Development

The application uses Electron and Vite.

For development:

1. Clone the repository.
2. Install dependencies.
3. Review the available npm scripts.
4. Configure any required AI provider credentials using local environment configuration.
5. Start the application using the configured development script.

Never commit API keys, access tokens or private credentials.

## 🧪 Testing

The repository includes dedicated test files for important application modules.

Test coverage areas include:

- AI provider integration.
- AI request routing.
- Capture utilities.
- Capture renderer.
- OCR processing.
- Electron main process.
- Preload functionality.
- Shortcut registry.
- Persistent storage.
- Window policies.

To discover the configured test command:

```bash
npm run
```

Run the test script defined in `package.json`.

## 🗺️ Roadmap

The following is a development roadmap, not a claim that these features are already implemented.

- [x] Initial Electron application architecture
- [x] React user interface
- [x] AI provider and routing modules
- [x] Screen capture modules
- [x] OCR service
- [x] Persistent storage module
- [x] Keyboard shortcut registry
- [x] Initial automated test suite
- [x] Initial GitHub source release (v1.0.0)
- [ ] Publish documented installation packages
- [ ] Add application screenshots and demo
- [ ] Expand automated test coverage
- [ ] Improve documentation
- [ ] Establish automated CI/CD workflows

Have an idea? Open a [GitHub Issue](https://github.com/Anish-chandra/SolvedAI/issues).

## 🤝 Contributing

Contributions, suggestions and bug reports are welcome.

1. Fork the repository.
2. Create a feature branch.

```bash
git checkout -b feature/your-feature-name
```

3. Make your changes.
4. Test your changes.
5. Commit your work.

```bash
git commit -m "feat: describe your feature"
```

6. Push your branch.

```bash
git push origin feature/your-feature-name
```

7. Open a Pull Request.

Please keep contributions focused, documented and tested.

## 🔐 Security

Security is important.

- Never commit API keys or private tokens.
- Keep local environment files out of Git.
- Do not upload personal session data.
- Report security vulnerabilities privately rather than publishing sensitive exploit details in public issues.

## 📄 License

This project is distributed under the MIT License.

See the [LICENSE](LICENSE) file for details.

## 📬 Contact

**Project:** solved.ai

**Developer:** Anish Chandra

- GitHub: [@Anish-chandra](https://github.com/Anish-chandra)
- Repository: [SolvedAI](https://github.com/Anish-chandra/SolvedAI)

---

<p align="center">
  <b>Built with ❤️ and a vision for better AI-powered desktop workflows.</b>
  <br>
  <a href="https://github.com/Anish-chandra/SolvedAI">Explore solved.ai on GitHub</a>
</p>
