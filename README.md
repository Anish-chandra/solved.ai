# solved.ai

**Your AI-powered productivity and problem-solving desktop assistant.**

[![GitHub Repository](https://img.shields.io/badge/GitHub-solved.ai-black?logo=github)](https://github.com/Anish-chandra/solved.ai)
[![Version](https://img.shields.io/badge/version-1.0.0-blue)](https://github.com/Anish-chandra/solved.ai/releases/tag/v1.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows)](https://github.com/Anish-chandra/solved.ai)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**solved.ai** is a desktop application designed to bring AI-powered assistance and productivity tools into one place. It combines a modern desktop interface with AI integration, screen capture, OCR, keyboard shortcuts, and local application services.

---

## Contents

- [Overview](#-overview)
- [Features](#-features)
- [Screenshots](#-screenshots)
- [Technology Stack](#-technology-stack)
- [Architecture](#-architecture)
- [Project Structure](#-project-structure)
- [Installation](#-installation)
- [Development](#-development)
- [Roadmap](#-roadmap)
- [Contributing](#-contributing)
- [Security](#-security)
- [License](#-license)

## 🚀 Overview

The goal of **solved.ai** is to make AI assistance more accessible through a dedicated desktop experience.

Instead of switching between multiple tools, users can work with an application that brings together AI-related functionality, screen interaction capabilities, and productivity-focused features.

## ✨ Features

<details>
<summary><strong>🤖 AI Integration</strong></summary>

- AI provider and routing modules.
- Centralized AI-related application functionality.
- Extensible architecture for AI capabilities.

</details>

<details>
<summary><strong>📸 Screen Capture and OCR</strong></summary>

- Screen capture functionality.
- OCR-related processing modules.
- Foundation for screen-based workflows.

</details>

<details>
<summary><strong>⌨️ Productivity and Shortcuts</strong></summary>

- Keyboard shortcut registry.
- Window management policies.
- Desktop-focused interaction workflows.

</details>

<details>
<summary><strong>⚙️ Application Architecture</strong></summary>

- Electron desktop application.
- React-based user interface.
- Dedicated storage and application service modules.

</details>

## 🖼️ Screenshots

<!-- Add your application screenshots here -->

| Main Interface | AI Assistant |
|---|---|
| Add screenshot here | Add screenshot here |

## 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| Electron | Desktop application |
| React | User interface |
| JavaScript / TypeScript | Application development |
| AI modules | AI integration and routing |
| OCR | Text recognition workflows |
| Git | Version control |

## 🏗️ Architecture

The following diagram illustrates the high-level application structure.

```mermaid
flowchart TD
    A["User"] --> B["solved.ai Desktop App"]
    B --> C["Electron Main Process"]
    B --> D["React User Interface"]
    C --> E["Application Services"]
    C --> F["Window Management"]
    C --> G["Shortcut Registry"]
    D --> H["AI Integration"]
    D --> I["Screen Capture"]
    I --> J["OCR Processing"]
    H --> K["AI Provider / Router"]
    E --> L["Storage"]
```

## 📁 Project Structure

```text
solved.ai/
├── src/
│   ├── components/
│   ├── modules/
│   │   ├── ai/
│   │   ├── capture/
│   │   ├── ocr/
│   │   └── storage/
│   └── ...
├── public/
├── package.json
├── README.md
└── ...
```

*The structure above is illustrative; refer to the repository for the actual directory layout.*

## 📥 Installation

### Download

1. Visit the [solved.ai Releases](https://github.com/Anish-chandra/solved.ai/releases) page.
2. Download the latest Windows installer when available.
3. Run the installer and follow the setup instructions.

### Run from Source

```bash
git clone https://github.com/Anish-chandra/solved.ai.git
cd solved.ai
npm install
```

Check `package.json` for the available start and build scripts.

## 💻 Development

1. Clone the repository.
2. Install dependencies.
3. Configure any required environment variables using the provided example configuration.
4. Run the development script listed in `package.json`.

Please do not commit API keys, passwords, tokens, or private configuration files.

## 🗺️ Roadmap

- [x] Initial public repository
- [x] Version 1.0.0 source release
- [ ] Improve documentation and screenshots
- [ ] Expand AI capabilities
- [ ] Improve user experience
- [ ] Add more productivity workflows
- [ ] Expand automated testing

## 🤝 Contributing

Contributions, ideas, and feedback are welcome!

1. Fork the repository.
2. Create a feature branch.
3. Make your changes.
4. Test your changes.
5. Submit a pull request.

## 🔐 Security

Please do not publish API keys, access tokens, passwords, or other sensitive information.

If you discover a security vulnerability, report it privately to the repository owner rather than publishing exploit details.

## 📄 License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.

## 👨‍💻 Author

**Anish Chandra**

- GitHub: [@Anish-chandra](https://github.com/Anish-chandra)
- Project: [solved.ai](https://github.com/Anish-chandra/solved.ai)

---

<p align="center">
  <strong>solved.ai — Make problem-solving simpler.</strong>
  <br/>
  If you find this project useful, consider giving it a ⭐ on GitHub!
</p>
