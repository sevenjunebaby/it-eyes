# Phase 1: how to try it

Phase 1 has no installers yet (those come in Phase 5). You run things with Node.js.
You need **Node.js 22.12 or newer (Node 24 LTS recommended)** on the server PC, on each test PC and on your admin PC.

## 1. Build (once, on any PC with internet)

```powershell
cd it-eyes
npm install
npm run build
npm test
```

Copy the whole `it-eyes` folder (including `node_modules`) to the server, the test PCs and your PC.
After this step no internet is needed.

## 2. Server PC (PowerShell as Administrator)

```powershell
cd it-eyes
# Use the name and/or fixed IP that the PCs will use to reach the server:
npm run server:cli -- init --name itserver --ip 192.168.1.10
npm run server:cli -- create-admin --username saif --display-name "Saif" --out C:\Users\Public\admin-bundle.json
#   -> asks for a password (14+ chars, 3 of: lower/upper/digit/symbol)
#   -> prints the 2FA secret: add it to your authenticator app (Aegis, Microsoft/Google Authenticator)
#   -> prints 10 recovery codes: write them down and keep them offline
npm run server:cli -- enroll-token --uses 3 --days 7 --out C:\Users\Public\enroll.json
powershell -ExecutionPolicy Bypass -File deploy\firewall\server-firewall.ps1
npm run server
```

Data, keys and the database go to `C:\ProgramData\IT EYES\server` (locked to SYSTEM + Administrators;
private keys encrypted with Windows DPAPI).

## 3. Each test PC (PowerShell as Administrator)

```powershell
mkdir "C:\ProgramData\IT EYES\collector" -Force
copy \\itserver\...\enroll.json "C:\ProgramData\IT EYES\collector\enroll.json"
cd it-eyes
npm run collector
```

It prints a key fingerprint and waits for your approval. The `enroll.json` file is deleted automatically once it has been used.

Then, as the normal (non-admin) employee user:

```powershell
cd it-eyes\apps\employee-tray
npx electron .
```

The privacy screen opens the first time. The tray icon is grey when there is no connection, orange while waiting for approval, and green when connected.

## 4. Your admin PC

```powershell
cd it-eyes\apps\admin
npx electron . --import-bundle C:\path\to\admin-bundle.json
```

(or start it without the option and click **Import admin bundle…**). **Delete the bundle file after importing.**
Sign in with your password and the 6-digit code.

## What to check

1. **New PCs**: the test PC appears with a fingerprint. Compare it with the one printed on the PC, then click **Approve**.
2. **Dashboard**: within about 30 s the PC shows as green with CPU, RAM, disk, Windows version, last boot, user and IP.
3. Fill a test PC's disk to below 15% free (orange) or below 10% / 10 GB free (red). The colour changes within a minute.
4. Unplug a PC's network cable. After about 3 minutes it turns red ("offline").
5. Click a PC: you get its 7-day chart and installed programs.
6. Switch the language to Arabic: the whole layout flips right-to-left.
7. Enter a wrong password 5 times: the account locks for 15 minutes (`npm run server:cli -- unlock --username saif` clears it).
8. **Audit log**: every step above is listed. Run `npm run server:cli -- verify-audit` to check that nobody edited it.

## Known limits of Phase 1

- The Collector runs in a console window. It becomes a Windows service, and the tray app gets a proper installer, in Phase 5.
- Problem detection, tickets, notifications and chat come in Phase 2; the "Problems" column is always empty for now.
