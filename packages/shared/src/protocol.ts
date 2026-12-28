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

export const HealthReportSchema = z.object({
  ts: z.number().int(),
  smart: z.array(z.object({ disk: z.string().max(200), status: z.enum(['ok', 'warning', 'failed', 'unknown']), detail: z.string().max(300).nullable() })).max(32),
  events: z.array(z.object({ ts: z.number().int(), log: z.string().max(64), source: z.string().max(200), eventId: z.number().int(), level: z.number().int().min(0).max(5), message: z.string().max(2000) })).max(100),
  services: z.array(z.object({ name: z.string().max(128), displayName: z.string().max(256), status: z.string().max(32), startType: z.string().max(32) })).max(100),
  updates: z.object({ failedCount7d: z.number().int().min(0), lastFailureTs: z.number().int().nullable(), lastFailureTitle: z.string().max(500).nullable(), lastSuccessTs: z.number().int().nullable(), rebootPending: z.boolean().nullable() }).nullable(),
  av: z.object({ products: z.array(z.object({ name: z.string().max(200), enabled: z.boolean(), upToDate: z.boolean().nullable() })).max(10), defenderRealtime: z.boolean().nullable() }).nullable(),
  firewall: z.object({ domain: z.boolean().nullable(), private: z.boolean().nullable(), public: z.boolean().nullable() }).nullable(),
  network: z.object({ gatewayOk: z.boolean().nullable(), dnsOk: z.boolean().nullable(), serverLatencyMs: z.number().nullable() }).nullable(),
  temperatureC: z.number().min(-50).max(200).nullable(),
});
export type HealthReport = z.infer<typeof HealthReportSchema>;

export const AttachmentUploadSchema = z.object({
  name: z.string().max(200),
  mime: z.enum(['image/png', 'image/jpeg']),
  dataB64: z.string().max(4_000_000),
});
export type AttachmentUpload = z.infer<typeof AttachmentUploadSchema>;

/** Messages a device (collector) sends to the server. */
export const DeviceToServerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), protocol: z.number().int(), system: SystemInfoSchema }),
  z.object({ type: z.literal('metrics'), metrics: MetricsSchema }),
  z.object({ type: z.literal('system'), system: SystemInfoSchema }),
  z.object({ type: z.literal('software'), items: z.array(SoftwareItemSchema).max(5000) }),
  z.object({ type: z.literal('health'), report: HealthReportSchema }),
  // Employee actions, relayed by the Collector for the tray user it authenticated (see pipe auth).
  z.object({ type: z.literal('chatSend'), userName: z.string().min(1).max(256), ticketId: z.number().int().nullable(), body: z.string().max(4000), attachment: AttachmentUploadSchema.nullable(), lang: z.string().max(8) }),
  z.object({ type: z.literal('chatSync'), userName: z.string().min(1).max(256), sinceId: z.number().int().min(0) }),
  z.object({ type: z.literal('chatRead'), userName: z.string().min(1).max(256), ticketId: z.number().int(), upToId: z.number().int() }),
  z.object({ type: z.literal('meshStatus'), installed: z.boolean(), error: z.string().max(500).nullable() }),
  z.object({ type: z.literal('updateStatus'), version: z.string().max(32), status: z.enum(['downloading', 'installing', 'failed']), error: z.string().max(500).nullable() }),
  z.object({
    type: z.literal('privacyAck'),
    userName: z.string().min(1).max(256),
    noticeVersion: z.number().int(),
    lang: z.string().max(8),
  }),
]);
export type DeviceToServer = z.infer<typeof DeviceToServerSchema>;

export const EmployeeMessageSchema = z.object({
  id: z.number().int(),
  ticketId: z.number().int(),
  sender: z.enum(['admin', 'employee', 'system']),
  author: z.string(),
  body: z.string(),
  attachmentId: z.string().nullable(),
  createdAt: z.number().int(),
});
export type EmployeeMessage = z.infer<typeof EmployeeMessageSchema>;

export const EmployeeTicketSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  state: z.enum(['new', 'in_progress', 'resolved']),
  updatedAt: z.number().int(),
});
export type EmployeeTicket = z.infer<typeof EmployeeTicketSchema>;

export const ServerToDeviceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('welcome'), deviceId: z.string(), metricsIntervalSec: z.number().int(), adminName: z.string(), healthIntervalSec: z.number().int(), watchedServices: z.array(z.string()) }),
  // For one employee on this PC: the Collector forwards it only to that user's authenticated tray.
  z.object({ type: z.literal('notify'), userName: z.string(), ticketId: z.number().int(), title: z.string(), body: z.string() }),
  z.object({ type: z.literal('chat'), userName: z.string(), tickets: z.array(EmployeeTicketSchema), messages: z.array(EmployeeMessageSchema) }),
  // For every user of this PC
  z.object({ type: z.literal('announcement'), id: z.number().int(), body: z.string(), author: z.string(), createdAt: z.number().int() }),
  z.object({ type: z.literal('session'), active: z.boolean(), kind: z.enum(['view', 'control', 'terminal', 'files']), adminName: z.string(), unattended: z.boolean(), reason: z.string().nullable() }),
  z.object({ type: z.literal('meshInstall') }),
  z.object({ type: z.literal('update'), version: z.string(), sha256: z.string(), size: z.number().int() }),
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

export type TicketState = 'new' | 'in_progress' | 'resolved';

export interface TicketSummary {
  id: number;
  deviceId: string;
  hostname: string;
  employee: string | null;
  origin: 'detector' | 'user';
  kind: string;
  severity: 'low' | 'medium' | 'high';
  state: TicketState;
  title: string;
  occurrences: number;
  openedAt: number;
  updatedAt: number;
  resolvedAt: number | null;
  resolvedBy: string | null;
  unread: number;
}

export interface TicketMessage { id: number; sender: 'admin' | 'employee' | 'system'; author: string; body: string; attachmentId: string | null; createdAt: number; readAt: number | null }

export interface TicketDetail extends TicketSummary {
  params: Record<string, string | number>;
  messages: TicketMessage[];
  history: Array<{ ts: number; actor: string; fromState: string | null; toState: string; note: string | null }>;
}

/** Push events on the admin WebSocket. */
export type AdminPush =
  | { type: 'deviceUpdate'; device: DeviceSummary }
  | { type: 'pendingChanged' }
  | { type: 'ticketUpdate'; ticket: TicketSummary }
  | { type: 'message'; ticketId: number; message: TicketMessage }
  | { type: 'remoteSession'; deviceId: string; active: boolean; kind: string }
  | { type: 'commandResult'; runId: number; status: string; output: string | null };
