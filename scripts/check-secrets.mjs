// Fails if a file that is (or is about to be) in git looks like a secret.
//   node scripts/check-secrets.mjs            tracked + new files that .gitignore does not exclude
//   node scripts/check-secrets.mjs --history  every file in every commit of the repository
// Reviewed false positives (fake values in tests) are listed in scripts/secret-allowlist.json by commit and path.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const badName = /(\.(key|pem|crt|cer|p12|pfx|secret|db|db-wal|db-shm|sqlite|log)$)|(^|\/)\.env(\.|$)|enroll[^/]*\.json$|bundle\.json$|(^|\/)(data|logs|secrets)\//i;
const badText = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /-----BEGIN CERTIFICATE-----/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bAKIA[0-9A-Z]{16}\b/,
  /ITEYES1:(dpapi|plain):[A-Za-z0-9+/=]{40,}/, /"enrollToken"\s*:\s*"[A-Za-z0-9_-]{20,}"/, /"cookieKeyHex"\s*:\s*"[0-9a-f]{40,}"/, /"keyPem"\s*:\s*"-----/,
];
const SELF = 'scripts/check-secrets.mjs';
const allow = JSON.parse(readFileSync(new URL('./secret-allowlist.json', import.meta.url), 'utf8'));
const allowed = (commit, f) => allow.some((a) => a.path === f && (a.commit === '*' || commit.startsWith(a.commit)));
const problems = [];
const check = (where, f, text) => {
  if (f === SELF) return;
  if (badName.test(f)) { problems.push(`${where}${f}: forbidden file type`); return; }
  if (text === null) return;
  for (const re of badText) if (re.test(text)) problems.push(`${where}${f}: matches ${re}`);
};

if (process.argv.includes('--history')) {
  const commits = git('rev-list', '--all').split('\n').filter(Boolean);
  const seen = new Set();
  for (const c of commits) {
    for (const line of git('ls-tree', '-r', c).split('\n').filter(Boolean)) {
      const [meta, f] = line.split('\t');
      const blob = meta.split(' ')[2];
      if (seen.has(blob + f)) continue;
      seen.add(blob + f);
      if (allowed(c, f)) continue;
      const text = execFileSync('git', ['cat-file', 'blob', blob], { maxBuffer: 1 << 28 });
      check(`${c.slice(0, 7)}:`, f, text.includes(0) ? null : text.toString('utf8'));
    }
  }
  if (problems.length) { console.error('Possible secrets in git history:\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log(`check-secrets --history: ${commits.length} commits, ${seen.size} file versions, no secrets found.`);
} else {
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
  for (const f of files) {
    let text = null;
    try { text = readFileSync(f, 'utf8'); } catch { /* deleted */ }
    if (!allowed('*', f)) check('', f, text);
  }
  if (problems.length) { console.error('Possible secrets in git:\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log(`check-secrets: ${files.length} files (tracked and new), no secrets found.`);
}
