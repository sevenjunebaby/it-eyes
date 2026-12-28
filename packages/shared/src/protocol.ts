import * as z from 'zod';

/** Bump when the device <-> server message format changes incompatibly. */
export const PROTOCOL_VERSION = 1;
/** Bump when the employee privacy notice text changes; employees must re-acknowledge. */
export const PRIVACY_NOTICE_VERSION = 1;

export const DiskSchema = z.object({
  drive: z.string().max(8),
  totalBytes: z.number().nonnegative(),
  freeBytes: z.number().nonnegative(),
});
export type Disk = z.infer<typeof DiskSchema>;

export const MetricsSchema = z.object({
  ts: z.number().int(),
  cpuPct: z.number().min(0).max(100),
  ramUsedBytes: z.number().nonnegative(),
  ramTotalBytes: z.number().nonnegative(),
  disks: z.array(DiskSchema).max(26),
});
export type Metrics = z.infer<typeof MetricsSchema>;

export const SystemInfoSchema = z.object({
  hostname: z.string().min(1).max(255),
  osName: z.string().max(200),
  osVersion: z.string().max(100),
  lastBootTs: z.number().int(),
  ips: z.array(z.string().max(64)).max(32),
  currentUser: z.string().max(256).nullable(),
  agentVersion: z.string().max(32),
});
export type SystemInfo = z.infer<typeof SystemInfoSchema>;

export const SoftwareItemSchema = z.object({
  name: z.string().max(300),
  version: z.string().max(100).nullable(),
  publisher: z.string().max(300).nullable(),
  installedOn: z.string().max(20).nullable(),
});
export type SoftwareItem = z.infer<typeof SoftwareItemSchema>;

/** Messages a device (collector) sends to the server. */
export const DeviceToServerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), protocol: z.number().int(), system: SystemInfoSchema }),
  z.object({ type: z.literal('metrics'), metrics: MetricsSchema }),
  z.object({ type: z.literal('system'), system: SystemInfoSchema }),
  z.object({ type: z.literal('software'), items: z.array(SoftwareItemSchema).max(5000) }),
  z.object({
    type: z.literal('privacyAck'),
    userName: z.string().min(1).max(256),
    noticeVersion: z.number().int(),
    lang: z.string().max(8),
  }),
]);
export type DeviceToServer = z.infer<typeof DeviceToServerSchema>;

export const ServerToDeviceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('welcome'), deviceId: z.string(), metricsIntervalSec: z.number().int(), adminName: z.string() }),
  z.object({ type: z.literal('error'), code: z.string(), message: z.string() }),
]);
export type ServerToDevice = z.infer<typeof ServerToDeviceSchema>;

/** Enrollment (HTTPS, no client cert yet). */
export const EnrollRequestSchema = z.object({
  enrollToken: z.string().min(16).max(200),
  csrPem: z.string().min(100).max(10000),
  hostname: z.string().min(1).max(255),
});
export const EnrollPollSchema = z.object({
  requestId: z.string().min(8).max(100),
  pollSecret: z.string().min(16).max(200),
});
export type EnrollResponse =
  | { status: 'pending'; requestId: string; pollSecret: string }
  | { status: 'approved'; certPem: string; deviceId: string }
  | { status: 'rejected' };

/** Admin API */
export const AdminLoginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(512),
  totp: z.string().regex(/^\d{6}$|^[A-Za-z0-9-]{8,20}$/), // 6-digit code or recovery code
});

export type DeviceHealth = 'green' | 'orange' | 'red';

export interface DeviceSummary {
  id: string;
  hostname: string;
  status: 'pending' | 'approved' | 'revoked';
  online: boolean;
  lastSeen: number | null;
  currentUser: string | null;
  ips: string[];
  osName: string | null;
  osVersion: string | null;
  lastBootTs: number | null;
  cpuPct: number | null;
  ramPct: number | null;
  disks: Disk[];
  openProblems: number;
  health: DeviceHealth;
  healthReasons: string[];
}

export interface PendingEnrollment {
  requestId: string;
  hostname: string;
  ip: string;
  createdAt: number;
  certFingerprint: string; // sha256 of the CSR public key, to compare on screen
}

export interface MetricPoint {
  ts: number;
  cpuPct: number;
  ramPct: number;
  diskMinFreePct: number | null;
}

export interface DeviceDetail extends DeviceSummary {
  history: MetricPoint[];
  software: SoftwareItem[];
  enrolledAt: number;
}

export interface AuditEntry {
  id: number;
  ts: number;
  actor: string;
  action: string;
  target: string | null;
  details: unknown;
}

/** Push events on the admin WebSocket. */
export type AdminPush =
  | { type: 'deviceUpdate'; device: DeviceSummary }
  | { type: 'pendingChanged' };
