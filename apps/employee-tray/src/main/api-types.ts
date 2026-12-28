import type { EmployeeMessage, EmployeeTicket } from '@it-eyes/shared';

export type CollectorState = 'unconfigured' | 'enrolling' | 'pending' | 'rejected' | 'connecting' | 'connected' | 'disconnected' | 'no_collector';

export interface TrayInfo {
  lang: string; adminName: string; hostname: string; state: CollectorState; fingerprint: string | null; acknowledged: boolean;
  linked: boolean; linkError: string | null; account: string;
}

export interface ChatState {
  tickets: EmployeeTicket[];
  messages: EmployeeMessage[];
  announcements: Array<{ id: number; body: string; author: string; createdAt: number }>;
  focusTicket: number | 'new' | null;
}

export interface Banner { kind: string; adminName: string; unattended: boolean; reason: string | null }

export interface Shot { name: string; mime: 'image/jpeg'; dataB64: string; preview: string }

export interface TrayApi {
  info(): Promise<TrayInfo>;
  chatState(): Promise<ChatState>;
  accept(lang: string): Promise<void>;
  setLang(lang: string): Promise<void>;
  close(): Promise<void>;
  seen(upToId: number): Promise<void>;
  send(ticketId: number | null, body: string, attachment: { name: string; mime: string; dataB64: string } | null): Promise<{ ok: boolean; error: string | null }>;
  screenshot(): Promise<Shot | null>;
  onInfo(cb: (i: TrayInfo) => void): () => void;
  onChat(cb: (c: ChatState) => void): () => void;
  onView(cb: (view: string, focus: number | 'new' | null) => void): () => void;
  onBanner(cb: (b: Banner[]) => void): () => void;
}
