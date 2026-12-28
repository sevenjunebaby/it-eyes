# IT EYES: install guide

IT EYES has three installers. None of them needs Node.js, an internet connection or a command line.

| Installer | Install it on | What it installs |
|---|---|---|
| `IT-EYES-Server-Setup-<version>.exe` | One Windows PC that stays on (the server) | The IT EYES server and MeshCentral (remote support), as the Windows service **IT EYES Server** |
| `IT-EYES-Admin-Setup-<version>.exe` | Your own PC | The **IT EYES Admin** app |
| `IT-EYES-Employee-Setup-<version>.exe` | Every employee PC | The **IT EYES Collector** service and the **IT EYES** tray app |

Download them from the GitHub Release. `SHA256SUMS.txt` lists their checksums. You can check one with:
`Get-FileHash .\IT-EYES-Server-Setup-1.0.0.exe` (in PowerShell).

> The installers are not code-signed, so Windows SmartScreen may show "Windows protected your PC". Click **More info**, then **Run anyway**. Signing needs a paid certificate, which this project does not use.

## Before you start

- **Server PC:** Windows 10 or 11 (64-bit), always on, with a **fixed IP address**. Set a DHCP reservation in your router.
- **Network:** set the server's network to **Private** or **Domain**, not Public (Settings › Network › Properties). The firewall rule only opens IT EYES on Private and Domain networks, and only to the local subnet.
- **Ports used:** TCP **8443** (IT EYES) and **4430** (remote support). Nothing is open to the internet.
- **Phone:** an authenticator app (Aegis, Microsoft Authenticator, Google Authenticator, 2FAS…).

## 1. Install the server

1. On the server PC, run `IT-EYES-Server-Setup-<version>.exe` as an administrator.
2. **Server address:** check the IP address it suggests (it is this PC's address on the company network).
3. **Administrator account:** enter your user name, your name (employees see it when you help them), and a strong password: at least 14 characters, using 3 of lowercase, uppercase, digit and symbol.
4. Click **Install**. At the end, keep **Open the setup sheet** ticked.
5. On the setup sheet:
   - **Scan the QR code** with your authenticator app.
   - **Write down or print the recovery codes.** Each one replaces a 6-digit code once if you lose your phone.
6. Setup puts a folder called **IT EYES setup** on your desktop. It holds:
   - `admin-bundle.json`: your admin certificate. **Secret.**
   - `enroll.json`: lets PCs ask to join. It stays valid for 30 days and works for 40 PCs.
   - `IT EYES first setup.html`: the setup sheet. **Secret.**

When you have copied what you need (steps 2 and 3), **delete this folder**.

Running the installer again later (for example a newer version) keeps all data, keys and the admin account.

## 2. Install the Admin app on your PC

1. Run `IT-EYES-Admin-Setup-<version>.exe`.
2. Copy `admin-bundle.json` to your PC (USB key), open **IT EYES Admin** and click **Import admin file**. Then delete the copy.
3. Sign in with your password and the 6-digit code from your phone.

## 3. Install the Employee app on each PC

**One PC by hand:** put `enroll.json` next to `IT-EYES-Employee-Setup-<version>.exe` and run the installer. It finds the file by itself.

**Many PCs, silent install:** put both files on a share that only administrators can read, then run this on each PC as an administrator (for example with a GPO startup script, PDQ Deploy, or by hand):

```
\\server\share\IT-EYES-Employee-Setup-1.0.0.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /ENROLL="\\server\share\enroll.json"
```

The installer exits with code 0 when it succeeds. Without an enrollment file, a silent install on a new PC stops with an error and changes nothing.

**Then approve each PC.** In IT EYES Admin, every new PC appears under **New PCs**. Check its name, and compare the fingerprint if you want, then click **Approve**. Unknown PCs are always refused.

The first time an employee signs in, the tray app explains what is collected and who can see their screen.

About one minute after you approve a PC, the remote support agent (MeshCentral) installs itself on it from your server, never from the internet.

**More enrollment files** (more than 40 PCs, or after 30 days): in IT EYES Admin, go to **Settings › Add PCs › Create enrollment file**.

## 4. Optional: the AI assistant (Ollama)

1. Install Ollama on the server PC from ollama.com. This is the only step that needs the internet, and it happens once.
2. Download a model, for example: `ollama pull qwen2.5:7b-instruct`. Use a smaller model, such as `qwen2.5:3b-instruct`, if the server has less than 16 GB of RAM.
3. In **Settings › AI assistant**, enter the model name.

Everything else works without Ollama. The AI only suggests. It never sends a message or runs a command by itself.

## Backups

The server makes a backup every night (02:00 by default) and keeps the last 14. Change the folder in **Settings › Backup**: another disk or a NAS share is better. Use **Back up now** before big changes.

**Restore on the same server PC:**

1. Stop the service: `services.msc` › **IT EYES Server** › Stop.
2. Copy the `server` folder from the backup over `C:\ProgramData\IT EYES\server`.
3. Copy `it-eyes.db` from the backup into that folder.
4. Start the service.

The keys in a backup are protected by Windows for **this PC** (DPAPI). To move the server to a new PC, keep the old PC until the new one is set up, then ask for the migration steps in the project issues.

## Updates

1. Install the new `IT-EYES-Server-Setup-<version>.exe` over the old one. Your data is kept.
2. The new server holds the new Employee and Admin installers.
3. **PCs update themselves silently**, at most 5 at a time, checked with SHA-256. You can turn this off in **Settings**.
4. IT EYES Admin shows an **Install admin <version>** button in **Settings › Updates**.

## Uninstall

Use **Settings › Apps** in Windows.

- **Employee app:** uninstalling removes the Collector service, the tray app, the PC's identity and the MeshCentral agent.
- **Server:** uninstalling keeps `C:\ProgramData\IT EYES\server`. Delete it by hand if you want everything gone.

## Where things are

| What | Where |
|---|---|
| Server data, keys, database | `C:\ProgramData\IT EYES\server` (only SYSTEM and Administrators can read it) |
| Logs | `C:\ProgramData\IT EYES\logs` |
| Backups | `C:\ProgramData\IT EYES\backups`, or the folder you chose |
| PC identity | `C:\ProgramData\IT EYES\collector` |

## Privacy rules built into IT EYES

- No keylogging, no webcam, no microphone, no screen recording.
- When you view or control a screen, the employee sees a banner with your name.
- Full control, terminal and file transfer ask the employee first. "Nobody at the PC" mode needs a written reason, still shows a notice, and is logged.
- Every view, control session, terminal and file-transfer session (start, end, duration) and every command is written to the audit log.
- Old metrics and logs are deleted automatically. You can change how long they are kept in **Settings**.
