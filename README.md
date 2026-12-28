# IT EYES

Internal IT support system: Node/TypeScript server (SQLite, TLS 1.3 with mutual certificates), a Windows Collector on each PC,
an Electron admin app and an Electron employee tray app. It runs fully offline on the LAN.

| Folder | What |
|---|---|
| `packages/shared` | Protocol schemas (zod), health colours, translations (en/fr/ar) |
| `packages/node-common` | Internal CA / certificates (`@peculiar/x509`), DPAPI secret storage |
| `apps/server` | HTTPS + WebSocket server, admin auth (Argon2id + TOTP + lockout), enrollment, audit log, retention, CLI |
| `apps/collector` | PC agent: enrollment, metrics, system info, installed software, local pipe for the tray |
| `apps/admin` | Admin desktop app |
| `apps/employee-tray` | Employee tray app with the first-run privacy notice |
| `deploy/` | Firewall script (later: MeshCentral config, installers) |
| `docs/` | Guides |

`npm install && npm run build && npm test`. See [docs/PHASE1-TRY-IT.md](docs/PHASE1-TRY-IT.md).
