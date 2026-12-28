# IT EYES

Internal IT support system for a small company LAN (about 40 Windows PCs, one IT admin). It runs entirely offline after installation.

- **Server** (Windows service): Node/TypeScript, HTTPS + WebSocket over TLS 1.3 with mutual certificates, SQLite, and an embedded self-hosted **MeshCentral** for remote support.
- **Collector** (Windows service on each PC): health metrics, problem probes, self-update.
- **Employee tray app** (Electron, no admin rights): notifications, chat with IT, a visible banner during remote sessions.
- **Admin app** (Electron): dashboard, tickets, chat, remote support, AI suggestions, audit log, settings.
- **AI**: local **Ollama**, optional. It only suggests; the admin approves every message and command.

Install it with the three Windows installers from the GitHub Release.

| Guide | English | Français |
|---|---|---|
| Install | [docs/INSTALL.en.md](docs/INSTALL.en.md) | [docs/INSTALL.fr.md](docs/INSTALL.fr.md) |
| Test checklist | [docs/TEST-CHECKLIST.en.md](docs/TEST-CHECKLIST.en.md) | [docs/TEST-CHECKLIST.fr.md](docs/TEST-CHECKLIST.fr.md) |

## Repository

| Folder | What |
|---|---|
| `packages/shared` | Protocol schemas (zod), problem texts and UI translations (en/fr/ar), version |
| `packages/node-common` | Internal CA and certificates, DPAPI secret storage, authenticated tray pipe |
| `apps/server` | Server: auth (Argon2id + TOTP + lockout), enrollment, detection and tickets, chat, MeshCentral integration, AI assistant, backup, updates, audit, retention |
| `apps/collector` | PC agent: enrollment, metrics, health probes, tray pipe, MeshCentral agent install, self-update |
| `apps/admin` | Admin desktop app |
| `apps/employee-tray` | Employee tray app |
| `installer/` | Inno Setup scripts (Server, Admin, Employee) |
| `scripts/package.mjs` | Builds the Windows packages: bundles, Node runtime, pinned WinSW and MeshCentral agents, Electron with fuses |
| `ci/installed-e2e.mjs` | End-to-end check of the installed product (used by CI) |
| `.github/workflows/windows.yml` | CI on windows-latest: tests, installers, silent install, enrollment, release |

## Develop

```
npm ci
npm run build
npm test
npm run check-secrets
```

`npm run package` builds the Windows packages. Run it on Windows with Node 24. The `windows.yml` workflow does it on every push. A tag `v*` publishes a GitHub Release with the installers.
