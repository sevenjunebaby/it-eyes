import QRCode from 'qrcode';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** One-page setup sheet written by the server installer: 2FA QR code, recovery codes and the next steps. */
export async function setupSheetHtml(o: { displayName: string; username: string; otpauth: string; secret: string; recoveryCodes: string[]; serverUrl: string; folder: string }): Promise<string> {
  const qr = await QRCode.toString(o.otpauth, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, width: 220 });
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>IT EYES first setup</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>body{font:15px/1.5 Segoe UI,system-ui,sans-serif;max-width:820px;margin:24px auto;padding:0 16px;color:#1b1f24}h1{font-size:22px}h2{font-size:17px;margin-top:28px}
code,.mono{font-family:Consolas,monospace}.box{border:1px solid #ccd;border-radius:8px;padding:12px 16px;margin:10px 0}.warn{background:#fff3cd;border-color:#e6c65c}
.codes{display:grid;grid-template-columns:repeat(2,max-content);gap:4px 32px;font-family:Consolas,monospace;font-size:16px}.fr{color:#445;font-style:italic}</style></head><body>
<h1>IT EYES: first setup for ${esc(o.displayName)}</h1>
<p class="box warn"><b>This page contains secrets.</b> Print it or scan the code now, then <b>delete this folder</b>: <span class="mono">${esc(o.folder)}</span><br>
<span class="fr">Cette page contient des secrets. Imprimez-la ou scannez le code maintenant, puis supprimez ce dossier.</span></p>
<h2>1. Two-factor code / Code à deux facteurs</h2>
<p>Scan with an authenticator app (Aegis, Microsoft Authenticator, Google Authenticator, 2FAS…).<br><span class="fr">Scannez avec une application d'authentification.</span></p>
<div style="display:flex;gap:24px;align-items:center">${qr}<div>Account: <b>${esc(o.username)}</b><br>Or type this key / ou saisissez cette clé:<br><code style="font-size:17px">${esc(o.secret.match(/.{1,4}/g)!.join(' '))}</code></div></div>
<h2>2. Recovery codes / Codes de secours</h2>
<p>Each one works once instead of the 6-digit code if you lose your phone. Keep them offline.<br><span class="fr">Chaque code remplace une fois le code à 6 chiffres si vous perdez votre téléphone. Gardez-les hors ligne.</span></p>
<div class="box codes">${o.recoveryCodes.map((c) => `<span>${esc(c)}</span>`).join('')}</div>
<h2>3. Next steps / Étapes suivantes</h2>
<ol>
<li>Copy <b>admin-bundle.json</b> from this folder to your own PC (USB key). Install <b>IT EYES Admin</b> there, open it, click <i>Import admin file</i>, then delete the copy.<br>
<span class="fr">Copiez admin-bundle.json sur votre PC, installez IT EYES Admin, importez le fichier, puis supprimez la copie.</span></li>
<li>Put <b>enroll.json</b> next to <b>IT-EYES-Employee-Setup.exe</b> (USB key or a share only admins can read) and install it on each PC. Silent install:<br>
<code>IT-EYES-Employee-Setup.exe /VERYSILENT /ENROLL="\\\\server\\share\\enroll.json"</code><br>
<span class="fr">Placez enroll.json à côté de IT-EYES-Employee-Setup.exe et installez-le sur chaque PC.</span></li>
<li>In IT EYES Admin, approve each new PC after checking its name and fingerprint. / <span class="fr">Dans IT EYES Admin, approuvez chaque nouveau PC.</span></li>
</ol>
<p>Server address / Adresse du serveur: <code>${esc(o.serverUrl)}</code></p>
</body></html>`;
}
