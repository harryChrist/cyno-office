<div align="center">

# Cyno

**An office of AI agents you can actually watch work.**

Run Claude Code, Antigravity and other subscription CLIs as background terminals, give them a Maestro that plans and delegates, and follow everything on a live pixel-art map. No paid API keys.

[![CI](https://github.com/harryChrist/cyno-office/actions/workflows/ci.yml/badge.svg)](https://github.com/harryChrist/cyno-office/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A5%2022.12-339933?logo=node.js&logoColor=white)
![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey)

[Install](#installation) · [How it works](#how-it-works) · [Documentation](#documentation) · [Contributing](#contributing) · [Changelog](CHANGELOG.md)

</div>

![Cyno's office: rooms, agents at work and the city around them](docs/img/escritorio.png)

## Table of contents

- [Why Cyno](#why-cyno)
- [Features](#features)
- [How it works](#how-it-works)
- [Installation](#installation)
  - [Windows desktop app](#windows-desktop-app)
  - [From source (Linux, macOS, WSL2)](#from-source-linux-macos-wsl2)
  - [Running in the background with pm2](#running-in-the-background-with-pm2)
- [First access](#first-access)
- [Configuration](#configuration)
- [Development](#development)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Security](#security)
- [License and credits](#license-and-credits)

## Why Cyno

Most agent tools either hide the work behind a chat box or ask you for an API key and a credit card. Cyno takes a different route:

- **Your subscription is the engine.** Every agent is a real CLI session (Claude Code, Antigravity and others) already logged in to *your* account. Cyno never asks for an API key.
- **You can see the work.** Agents walk around a pixel-art office, sit down to work, and ask for approval at the whiteboard. Open any of them and you get its live terminal.
- **You stay in charge.** Anything that leaves the building (an email, a post, a purchase) lands in a "For you" inbox with editable text, and nothing goes out without your OK.
- **It runs on your machine.** Data lives in plain JSON files on disk. No database, no cloud service, no account.

## Features

- **Live office.** A pixel-art map of the workspace's rooms with agents walking, working and waiting for approval, plus the "city" where your other workspaces live.
- **Maestro.** One lead agent per workspace. You ask it for something; it creates the project, splits it into tasks, picks the team and reviews what comes back.
- **Cyno, the platform agent.** One level above the workspaces: ask it to create workspaces, rooms, teams and agents, to change models, or to report on how the week went.
- **Projects, sprints and tasks.** List and board views, deadlines, release pace, task dependencies, and a scheduler that picks the next job without spending any AI.
- **For you (approvals).** Everything that needs your sign-off, with the text editable before it goes out.
- **Routines and calendar.** Recurring work and the workspace agenda.
- **Brain.** Markdown notes per room and global, read and written by the agents.
- **Library.** Apps, connectors (MCP), skills and media.
- **Management.** Weekly dashboard, people, deadline forecasts, reports, activity and goals.
- **Spend.** Usage per agent and per workspace (API-equivalent cost, not what you pay for the subscription).
- **Observable terminals.** Every agent is a terminal you can open and watch.
- **Isolation.** Workspaces share nothing with each other, and access is password protected.

<p>
  <img src="docs/img/gestao.png" alt="Management: weekly dashboard with deliveries, time to deliver, spend and deadlines" width="49%">
  <img src="docs/img/projetos.png" alt="Projects and tasks: project list with progress, agents and deadline" width="49%">
</p>

The screenshots use fabricated data from the lab environment (`npm run lab:up`).

> **Language.** The app interface and the documentation in `docs/` are currently in Brazilian Portuguese. This README is the English entry point.

## How it works

```text
You  →  Web app  ↔  Cyno server  ↔  Agent CLIs (Claude Code, Antigravity…)
                         ↕
                    data/ (JSON files)
```

- **Real agents, no paid API.** Each agent runs in a subscription CLI as a background process. The app uses no API key: it scrubs provider variables from each process's environment and stops the terminal if the CLI tries to use one.
- **A dedicated MCP server.** Agents talk to Cyno through its own MCP server: they pick up tasks, hand in results, request approval, and read and write Brain notes.
- **Maestro.** You ask the Maestro for something; it creates the project, splits it into tasks, chooses the team and reviews the output.
- **Workspaces.** The top level of your organisation (for example "LinkedIn" or "Instagram"). Each has its own office, projects, Brains, queue and Maestro, with nothing shared with the others.
- **Plain files.** State is stored as JSON under `data/` (outside git) with atomic writes. There is no database.

A simulated mode (`AGENT_RUNNER=mock`) exists only for automated tests.

## Installation

Pick the option that fits your machine. In every case you need **at least one agent CLI installed and logged in to your subscription** (for example `claude`). Without it the app opens, but the agents cannot work.

| Option | Best for | Platforms |
|---|---|---|
| [Windows desktop app](#windows-desktop-app) | Using Cyno on a Windows PC, no terminal needed | Windows 11 (x64) |
| [From source](#from-source-linux-macos-wsl2) | Development and trying things out | Linux, macOS, Windows via WSL2 |
| [pm2](#running-in-the-background-with-pm2) | Running from source as a background service | Linux, macOS |

### Windows desktop app

The desktop app is a [Tauri](https://tauri.app/) shell around the same server and web app, with a bundled Node runtime. There is nothing else to install.

1. Download [`CynoOffice-x64-setup.exe`](https://github.com/harryChrist/cyno-office/releases/latest/download/CynoOffice-x64-setup.exe) (the same link always points to the newest version; all files are on the [releases page](https://github.com/harryChrist/cyno-office/releases/latest)).
2. Run it. The installer works for your user only and does **not** ask for administrator rights.
3. Windows may show a blue **SmartScreen** screen ("Windows protected your PC"), because the installer is not signed with a paid code-signing certificate yet. Click **More info**, then **Run anyway**.
4. Open **Cyno Office** from the Start menu. The first start takes a few seconds while the internal server boots.
5. Create your password on the welcome screen and you are in.

What to expect:

- A **tray icon** near the clock. Closing the window with `X` only hides it, so your agents keep working. Use **Sair** ("Quit") in the tray menu to stop everything, and tick **Iniciar com o Windows** ("Start with Windows") there to launch it at boot. The interface is in Portuguese for now.
- **Everything lives in one folder**, `%LOCALAPPDATA%\CynoOffice`: the program at the root, your workspaces, conversations and password in `data`, and automatic backups in `backups`.
- **Automatic updates.** The app checks GitHub Releases, downloads signed updates in the background and applies them when you close and reopen it. It backs up `data` first.
- **Uninstalling** keeps your data by default. When you tick the box to delete app data, the uninstaller also asks, separately, whether to delete `%LOCALAPPDATA%\CynoOffice\data` (the default answer is *No*).
- Claude Code on Windows may require [Git for Windows](https://git-scm.com/download/win). Follow the CLI's own installation instructions.

Building the installer yourself: see [docs/testando-no-windows.md](docs/testando-no-windows.md) and [docs/empacotamento-windows.md](docs/empacotamento-windows.md) (Portuguese).

### From source (Linux, macOS, WSL2)

Requirements: **Node 22.12 or newer** and npm (Vite 8 and Vitest 5 do not run on Node 20).

```bash
git clone https://github.com/harryChrist/cyno-office.git
cd cyno-office
npm install
npm run dev
```

Open `http://localhost:3067`. On the first start the server creates a sample workspace.

> **Windows users:** running `npm run dev` straight in PowerShell or CMD is not supported, because the server opens Linux terminals for the agents. Use the [desktop app](#windows-desktop-app), or run everything inside Ubuntu on WSL2 (`wsl --install -d Ubuntu`, then clone the project *inside* Ubuntu).

### Running in the background with pm2

Linux and macOS only.

```bash
npm install
npm i -g pm2
npm run pm2:start        # starts the server and the web app (builds the web first)
npm run pm2:logs         # follow the logs
npm run pm2:restart      # after pulling new code
npm run pm2:stop
pm2 save && pm2 startup  # optional: start on boot
```

## First access

Cyno is closed until a password exists.

- **On the same computer** (the desktop app, or the browser opened on the machine that runs Cyno): you just create the password on the first screen. No code is needed.
- **From another device on your network:** a one-time code is also required. The server prints it to its log, in a box that starts with `CYNO: falta criar a senha de acesso` ("the password still has to be created"). To see it again:

  ```bash
  npm run auth:code
  ```

Built in from the start: the password is stored in `DATA_DIR/auth.json` with `0600` permissions, five wrong passwords or codes lock out the IP for 15 minutes (doubling on repeat offences), and optional two-factor authentication with recovery codes is available under **Settings > Access**. Voice dictation needs HTTPS or `localhost` (`WEB_HTTPS=1 npm run dev`).

## Configuration

Most setups need no configuration. The common variables (a `.env` file at the repository root is read automatically; see `.env.example`):

| Variable | Default | What it does |
|---|---|---|
| `DATA_DIR` | `./data` | Where state, Brains and the password live |
| `PORT` | `3068` | Server port (loopback only) |
| `WEB_PORT` | `3067` | Port of the web app, the one you open in the browser |
| `WEB_ALLOWED_HOSTS` | (empty) | Extra host names allowed through a tunnel or reverse proxy, for example `app.example.com` |
| `CYNO_AUTH` | (on) | `off` leaves the app **open**; for development and tests only |

The full list, real-agent setup, the lab environment and access over the network are in [docs/como-rodar.md](docs/como-rodar.md).

## Development

```bash
npm install
npm run dev          # server + web with hot reload
npm run lab:up       # isolated test app with fabricated data and no password
```

`npm run lab:up` starts a throw-away instance (ports 3101 and 5273, temporary data, no password) that never touches your `data/`. `Ctrl+C` removes everything.

| Script | What it does |
|---|---|
| `npm run dev` | Server (`tsx watch`, port 3068, loopback only) and web (Vite, port 3067) together |
| `npm start` | Builds the web app and runs without watch mode |
| `npm run build` | Builds every package |
| `npm run typecheck` | `tsc` in every package and at the root |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm test` | Vitest (unit and integration) |
| `npm run test:e2e` | Playwright, with a temporary `DATA_DIR` and its own ports (run `npx playwright install chromium` once) |
| `npm run lab:up` | Isolated test app; `LAB_HISTORY_DAYS=21` seeds fabricated history |
| `npm run seed` | Recreates `data/` with the starter workspace (deletes what exists) |
| `npm run ao-vivo` | Windows only: live-reload the web UI inside the installed desktop app |

## Project structure

```
packages/
  shared/    types, zod schemas, WebSocket events and shared rules
  server/    Fastify 5 + WebSocket: workspaces, Maestro, projects, MCP, agent engines
  web/       Vite + React 19 + Zustand: the interface and the map adapter
  cena/      pixel-art scene engine (Canvas 2D), derived from an MIT project
  site/      presentation website (static, Vite; deployable on Vercel)
  desktop/   Windows desktop app (Tauri 2 shell + bundled Node sidecar)
e2e/         Playwright tests, including accessibility (axe)
scripts/     utilities (lab-up.mjs: isolated test app)
docs/        documentation
data/        runtime state (not versioned)
```

## Documentation

The guides below are written in Brazilian Portuguese.

- [Usando o escritório](docs/usando-o-escritorio.md): the interface, screen by screen.
- [Como rodar](docs/como-rodar.md): requirements, variables, real agents, the lab and network access.
- [Windows](docs/testando-no-windows.md) and [packaging](docs/empacotamento-windows.md): installing, building and shipping the desktop app.
- [Arquitetura](docs/arquitetura.md): server, data, MCP, engines, scene, and the decisions behind each area.
- [Criando agentes e workspaces](docs/como-criar-agentes-e-workspaces.md)
- [Conectar o Gmail](docs/conectar-o-gmail.md): from Google Cloud to an agent reading email.
- [MCP: regras e permissões](docs/mcp-regras-e-permissoes.md)
- [Decisões, limitações e referências](docs/decisoes-e-limitacoes.md): password, performance, early decisions and known limitations.
- [Website](packages/site/README.md): the site's code and how to publish it.
- [CHANGELOG](CHANGELOG.md): what changed in each version.

## Contributing

Contributions are welcome. Pull requests target the `dev` branch; the step-by-step, branch flow and conventions are in [CONTRIBUTING.md](CONTRIBUTING.md) (Portuguese). Before opening a PR, run `npm run typecheck`, `npm run lint` and `npm test`.

## Security

Please do **not** open a public issue for a vulnerability. Use GitHub's private reporting (**Security > Report a vulnerability**); details in [SECURITY.md](SECURITY.md).

## License and credits

Cyno is released under the [MIT License](LICENSE).

The scene engine and the map art come from the open-source project Habblaud by Márcio Junior, also MIT (copied and adapted in `packages/cena/`; origin in [`packages/cena/ORIGEM.md`](packages/cena/ORIGEM.md)). The license notices for every third-party component, including the connector icons (CC0), are in [`THIRD_PARTY/`](THIRD_PARTY/README.md).
