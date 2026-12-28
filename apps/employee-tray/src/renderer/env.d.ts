import type { TrayApi } from '../main/api-types';
declare global { interface Window { tray: TrayApi } }
export {};
