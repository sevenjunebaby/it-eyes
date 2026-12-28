// Fails if a tracked file looks like a secret. Run in CI and before commits: node scripts/check-secrets.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const badName = /(\.(key|pem|crt|cer|p12|pfx|secret|db|sqlite|log)$)|(^|\/)\.env|enroll[^/]*\.json$|bundle\.json$/i;
const badText = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /-----BEGIN CERTIFICATE-----/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /ITEYES1:(dpapi|plain):[A-Za-z0-9+/=]{40,}/, /"enrollToken"\s*:\s*"[A-Za-z0-9_-]{20,}"/];
const problems = [];
for (const f of files) {
  if (f === 'scripts/check-secrets.mjs') continue;
  if (badName.test(f)) { problems.push(`${f}: forbidden file type`); continue; }
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  for (const re of badText) if (re.test(text)) problems.push(`${f}: matches ${re}`);
}
if (problems.length) { console.error('Possible secrets in git:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log(`check-secrets: ${files.length} tracked files, no secrets found.`);
