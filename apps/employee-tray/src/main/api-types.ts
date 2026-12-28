export type CollectorState = 'unconfigured' | 'enrolling' | 'pending' | 'rejected' | 'connecting' | 'connected' | 'disconnected' | 'no_collector';

export interface TrayInfo { lang: string; adminName: string; hostname: string; state: CollectorState; fingerprint: string | null; acknowledged: boolean }

export interface TrayApi {
  info(): Promise<TrayInfo>;
  accept(lang: string): Promise<void>;
  setLang(lang: string): Promise<void>;
  close(): Promise<void>;
  onInfo(cb: (i: TrayInfo) => void): () => void;
}
