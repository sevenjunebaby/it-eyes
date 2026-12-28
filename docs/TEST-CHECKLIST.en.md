# IT EYES: test checklist (3 real PCs)

You need:
- **S**, the server PC.
- **A**, your admin PC.
- **E1** and **E2**, two employee PCs. Each one is used by a normal (non-admin) Windows user.

Tick each box. If a step fails, note the time and look in `C:\ProgramData\IT EYES\logs`.

## A. Install

- [ ] On **S**, `IT-EYES-Server-Setup` installs. The setup sheet opens, and you scan the QR code.
- [ ] On **S**, `services.msc` shows **IT EYES Server** as *Running*, with startup type *Automatic (Delayed)*.
- [ ] On **A**, IT EYES Admin imports `admin-bundle.json` and you sign in with password and code.
- [ ] Enter a wrong code 5 times. The account locks for 15 minutes. A recovery code still lets you in after the lock ends.
- [ ] On **E1**, a silent install works:
      `IT-EYES-Employee-Setup.exe /VERYSILENT /ENROLL="…\enroll.json"`. It exits with code 0.
- [ ] On **E2**, a normal install works (enroll.json next to the setup file).
- [ ] **E1** and **E2** appear under **New PCs**. Approve them. They turn green on the dashboard within 2 minutes.
- [ ] A PC that is not approved (or is revoked) never shows data.
- [ ] On **E1**, the employee signs in: the privacy screen explains what is collected. Click OK.
- [ ] On **E1**, the employee cannot open other users' or PCs' data. The tray app shows only their own conversations.

## B. Dashboard

- [ ] The dashboard shows, for each PC:
  - [ ] user
  - [ ] PC name
  - [ ] IP
  - [ ] online/offline
  - [ ] CPU, RAM and disk
  - [ ] Windows version
  - [ ] last boot
  - [ ] open problems
- [ ] Search and the filters work.
- [ ] The PC page shows a 7-day history and the installed software.
- [ ] Switch the admin app to Français, then to العربية. Arabic is laid out right to left.

## C. "Done means" scenario (low disk → ticket → chat → consent → fix → closed)

1. [ ] On **E1**, fill drive C: until less than 10% (or less than 10 GB) is free. For example, run as admin:
   `fsutil file createnew C:\fill.bin 50000000000` (adjust the size).
2. [ ] Within about 2 minutes, a **Low disk space** ticket opens for E1, in state **New**.
3. [ ] The employee on **E1** gets **one** Windows notification. Keep the disk full for 30 minutes: no more notifications arrive.
4. [ ] Clicking the notification opens the chat. The **first message** is the problem, in simple language, in the employee's language.
5. [ ] The employee replies and attaches a screenshot (they see a preview before sending).
6. [ ] On **A**, the ticket shows the reply and the screenshot. Answer it. The state becomes **In progress**.
7. [ ] In the ticket, click **Full control**.
   - [ ] **E1** shows a consent question with your name.
   - [ ] After the employee accepts, a banner with your name stays visible during the whole session.
8. [ ] Delete `C:\fill.bin`, then close the remote window. The banner disappears.
9. [ ] Within about 2 minutes, the ticket becomes **Resolved** by itself. The employee sees "The problem is fixed ✓".
10. [ ] The **Audit log** shows, in order:
    - [ ] ticket opened
    - [ ] chat messages
    - [ ] remote requested
    - [ ] session started
    - [ ] session ended
    - [ ] ticket resolved

## D. Remote support

- [ ] **View screen**: E1 sees a notice and the banner. You cannot use the mouse or keyboard.
- [ ] **Terminal** and **Files** both ask the employee first. Each terminal and file session (start, end, duration) is in the IT EYES audit log. MeshCentral keeps the per-file details in its own log.
- [ ] **Nobody is at the PC**:
  - [ ] It cannot start without a reason of 10 characters or more.
  - [ ] The banner shows the reason.
  - [ ] The audit log has it.
- [ ] The employee refuses → no session starts.
- [ ] **Restart PC** asks you to confirm, then restarts E2, and the restart is logged.

## E. Other problems (at least 3)

- [ ] Stop the **Print Spooler** service on E2 → a "service stopped" ticket. Start it again → resolved.
- [ ] Turn off Windows Firewall (or Defender real-time protection) on E2 → ticket. Turn it back on → resolved.
- [ ] Unplug E2's network for more than 5 minutes → E2 shows offline (ticket after 96 h by default).
- [ ] Keep CPU at 100% for more than 10 minutes → a CPU ticket.

## F. Chat and announcements

- [ ] On E2, the employee clicks **I need help** and writes a message → a new ticket appears on A.
- [ ] Send an announcement to everyone → E1 and E2 get it.

## G. AI assistant (optional, needs Ollama on S)

- [ ] With Ollama stopped, the AI panel says it is not running, and everything else works.
- [ ] With Ollama running, **Ask the AI** gives causes, checks, a PowerShell fix, a risk level and a draft reply.
- [ ] Nothing is sent or run until you click. **Run on the PC** asks for confirmation, twice for risky scripts.
- [ ] A chat message containing `password=Test1234` does not reach the model. Check with
      `GET /api/admin/tickets/<id>/ai/input`, or look for `[REDACTED]`.

## H. Backup, update, uninstall

- [ ] **Settings › Backup › Back up now** creates a folder in the backup folder.
- [ ] Install a newer server version over the old one. The data is still there, and the PCs update themselves within 6 hours (check the version on the dashboard).
- [ ] Uninstall the Employee app on E2. The services *IT EYES Collector* and *Mesh Agent* are gone.

## I. Privacy checks

- [ ] No program on E1 uses the webcam or microphone. The camera and microphone lights stay off.
- [ ] The IT EYES programs are not listed under Windows Settings › Privacy › Camera or Microphone.
- [ ] From a PC outside the LAN (or a phone on 4G), the server ports 8443 and 4430 do not answer.

## J. Things only a real PC can show (CI cannot test these)

- Windows notifications from the tray app, and the click that opens the chat.
- The screenshot capture.
- The banner window on a real desktop.
- The MeshCentral consent prompt and privacy bar.
- Real remote desktop, terminal and files.
- Restart of the tray app after a silent update.
- Temperature and SMART readings on real hardware.
