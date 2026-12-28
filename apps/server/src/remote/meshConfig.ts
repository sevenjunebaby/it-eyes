import { randomBytes } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';

export const MESH_ACCOUNTS = {
  admin: 'iteyes-admin',          // IT EYES server's own control connection (site admin); never used for screen sessions
  view: 'iteyes-view',            // view-only desktop; banner and notification, no consent prompt
  control: 'iteyes-control',      // full control, terminal, files; the employee must accept first
  unattended: 'iteyes-unattended',// control without prompt; only with a logged reason; still notified and banner
} as const;
export type SessionKind = 'view' | 'control' | 'terminal' | 'files';

// MeshCentral device-group rights (meshuser.js MESHRIGHT_*)
const R = { REMOTECONTROL: 8, WAKEDEVICE: 64, REMOTEVIEWONLY: 256, NOTERMINAL: 512, NOFILES: 1024, NOAMT: 2048, RESETOFF: 262144, DEVICEDETAILS: 1048576, NOREGISTRY: 4194304 };
/** No agent console, no remote commands, no TCP relay rights, no guest sharing, no group/user management. */
export const RIGHTS = {
  view: R.REMOTECONTROL | R.REMOTEVIEWONLY | R.NOTERMINAL | R.NOFILES | R.NOAMT | R.DEVICEDETAILS | R.NOREGISTRY,
  control: R.REMOTECONTROL | R.WAKEDEVICE | R.RESETOFF | R.NOAMT | R.DEVICEDETAILS | R.NOREGISTRY,
};
// Consent bits (meshuser.js): 1 desktop notify, 2 terminal notify, 4 files notify, 8 desktop prompt, 16 terminal prompt, 32 files prompt, 64 privacy bar
export const CONSENT = { domain: 1 | 2 | 4 | 64, control: 8 | 16 | 32, view: 0, unattended: 0 };

export interface MeshSecrets { cookieKeyHex: string; loginKey: string; sessionKey: string; adminPass: string }

export interface MeshLayout { meshDir: string; dataPath: string; port: number }

export function meshLayout(dataDir: string, meshDir: string, port: number): MeshLayout {
  return { meshDir, dataPath: path.join(dataDir, 'meshcentral-data'), port };
}

const MESSAGES: Record<string, { consent: Record<string, string>; notify: Record<string, string> }> = {
  en: {
    consent: { title: 'IT EYES — IT support', desktop: '{0} (IT) asks to control your screen. Allow?', terminal: '{0} (IT) asks to open a command terminal on your PC. Allow?', files: '{0} (IT) asks to access files on your PC. Allow?' },
    notify: { title: 'IT EYES — IT support', desktop: '{0} (IT) is viewing your screen.', terminal: '{0} (IT) opened a command terminal on your PC.', files: '{0} (IT) is accessing files on your PC.' },
  },
  fr: {
    consent: { title: 'IT EYES — Support informatique', desktop: '{0} (informatique) demande à contrôler votre écran. Accepter ?', terminal: '{0} (informatique) demande à ouvrir un terminal sur votre PC. Accepter ?', files: '{0} (informatique) demande à accéder aux fichiers de votre PC. Accepter ?' },
    notify: { title: 'IT EYES — Support informatique', desktop: '{0} (informatique) regarde votre écran.', terminal: '{0} (informatique) a ouvert un terminal sur votre PC.', files: '{0} (informatique) accède aux fichiers de votre PC.' },
  },
  ar: {
    consent: { title: 'IT EYES — الدعم المعلوماتي', desktop: 'يطلب {0} (المعلوماتية) التحكم في شاشتك. هل توافق؟', terminal: 'يطلب {0} (المعلوماتية) فتح طرفية أوامر على جهازك. هل توافق؟', files: 'يطلب {0} (المعلوماتية) الوصول إلى ملفات جهازك. هل توافق؟' },
    notify: { title: 'IT EYES — الدعم المعلوماتي', desktop: '{0} (المعلوماتية) يشاهد شاشتك.', terminal: 'فتح {0} (المعلوماتية) طرفية أوامر على جهازك.', files: '{0} (المعلوماتية) يصل إلى ملفات جهازك.' },
  },
};

/** Secrets live in meshcentral-data/iteyes-mesh.json (inside the locked server data folder). Created once. */
export async function loadOrCreateSecrets(l: MeshLayout): Promise<MeshSecrets> {
  const f = path.join(l.dataPath, 'iteyes-mesh.json');
  if (existsSync(f)) return JSON.parse(await fs.readFile(f, 'utf8')) as MeshSecrets;
  await fs.mkdir(l.dataPath, { recursive: true });
  const s: MeshSecrets = {
    cookieKeyHex: randomBytes(80).toString('hex'),
    loginKey: randomBytes(24).toString('hex'),   // alphanumeric: MeshCentral web pages answer 404 without ?key=
    sessionKey: randomBytes(32).toString('hex'),
    // Hex only: it is passed on MeshCentral's command line, where a leading '-' would be read as an option.
    adminPass: `Aa1x${randomBytes(24).toString('hex')}`,
  };
  await fs.writeFile(f, JSON.stringify(s), { mode: 0o600 });
  return s;
}

/**
 * MeshCentral config.json. Only the documented settings we need: LAN server name in the agent certificate, no
 * internet (no self update, no agent downloads, no 2FA modules), no new accounts, URL login key, consent defaults.
 */
export function buildMeshConfig(l: MeshLayout, s: MeshSecrets, serverName: string, lang: string, allowedNetworks: string[] = []): Record<string, unknown> {
  const m = MESSAGES[lang] ?? MESSAGES.en!;
  return {
    $schema: 'https://raw.githubusercontent.com/Ylianst/MeshCentral/master/meshcentral-config-schema.json',
    settings: {
      cert: serverName,
      port: l.port,
      redirPort: 0,
      exactPorts: true,
      selfUpdate: false,
      LoginCookieEncryptionKey: s.cookieKeyHex,
      sessionKey: s.sessionKey,
      mpsPort: 0, // no Intel AMT listener
      noAgentUpdate: 1,
      agentDownloads: { enabled: false, fetchReleases: false },
      autoBackup: false,
      // MeshCentral's own file storage goes into the IT EYES data folder (not next to the program files).
      filesPath: path.join(path.dirname(l.dataPath), 'meshcentral-files'),
      allowFraming: false,
      webRTC: false,
      plugins: { enabled: false },
      // Same LAN-only rule as the IT EYES server, enforced by MeshCentral too (and by the Windows firewall).
      ...(allowedNetworks.length ? { userAllowedIP: allowedNetworks.join(','), agentAllowedIP: allowedNetworks.join(',') } : {}),
    },
    domains: {
      '': {
        title: 'IT EYES',
        title2: 'remote support',
        newAccounts: false,
        loginKey: [s.loginKey],
        userConsentFlags: { desktopnotify: true, terminalnotify: true, filenotify: true, desktopprivacybar: true },
        consentMessages: { title: m.consent.title, desktop: m.consent.desktop, terminal: m.consent.terminal, files: m.consent.files, consentTimeout: 60, autoAcceptOnTimeout: false },
        notificationMessages: { title: m.notify.title, desktop: m.notify.desktop, terminal: m.notify.terminal, files: m.notify.files },
        agentInviteCodes: false,
        guestDeviceSharing: false,
        novnc: false,
        mstsc: false,
        ssh: false,
      },
    },
  };
}

export async function writeMeshConfig(l: MeshLayout, cfg: Record<string, unknown>) {
  await fs.mkdir(l.dataPath, { recursive: true });
  await fs.writeFile(path.join(l.dataPath, 'config.json'), JSON.stringify(cfg, null, 2), { mode: 0o600 });
}
