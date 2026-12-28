/**
 * Removes secrets before any text is sent to the local model. Conservative: when in doubt, redact.
 * Keeps what helps diagnosis (paths, service names, error codes, IP addresses).
 */
const RULES: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]'],
  [/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g, '[CERTIFICATE]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED TOKEN]'],                  // JWT
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,})\b/g, '[REDACTED TOKEN]'],
  [/\b(Bearer|Basic|Negotiate|NTLM)\s+[A-Za-z0-9+/=._-]{12,}/gi, '$1 [REDACTED]'],
  // key=value / key: value for secret-looking keys (password, pwd, pass, secret, token, api key, connection strings)
  [/\b(password|passwd|pwd|pass|passphrase|secret|client_secret|token|access_token|refresh_token|api[_-]?key|apikey|auth|authorization|private[_-]?key|sas|sig|AccountKey|SharedAccessKey)\b(\s*["']?\s*[:=]\s*["']?)([^\s"';,&]+)/gi, '$1$2[REDACTED]'],
  [/(\bUser ID|\bUid|\bUsername)(\s*=\s*)([^;]+)(;\s*(Password|Pwd)\s*=\s*)([^;]+)/gi, '$1$2$3$4[REDACTED]'],
  [/(-(?:Password|Credential|AsPlainText\s+-Force)\s+)("[^"]*"|'[^']*'|\S+)/gi, '$1[REDACTED]'],                      // PowerShell params
  [/(\/p(?:assword)?:)(\S+)/gi, '$1[REDACTED]'],                                                                      // net use /p:...
  [/(\bnet\s+use\b[^\n]*?\s)(\S+)(\s+\/user:)/gi, '$1[REDACTED]$3'],                                                // net use X: \\s\share PASS /user:
  [/\b[a-f0-9]{32}:[a-f0-9]{32}\b/gi, '[REDACTED HASH]'],                                                             // LM:NT hashes
  [/\b(?:\d[ -]?){13,19}\b/g, (m: string) => (luhn(m.replace(/\D/g, '')) ? '[REDACTED CARD]' : m)] as unknown as [RegExp, string],
  [/\b[A-Za-z0-9+/]{48,}={0,2}(?![A-Za-z0-9+/=])/g, '[REDACTED BLOB]'],                                               // long base64 blobs
  [/\b[a-f0-9]{48,}\b/gi, '[REDACTED HEX]'],
];

function luhn(d: string): boolean {
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

export function redact(text: string): string {
  let out = text;
  for (const [re, rep] of RULES) out = out.replace(re, rep as never);
  return out;
}

/** Remove control characters (except newline/tab) and cap length. */
export function clean(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const s = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '');
  return s.length > max ? `${s.slice(0, max)}…[truncated]` : s;
}
