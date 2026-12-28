import { describe, expect, it } from 'vitest';
import { DEFAULT_DETECTION as S, detectFromHealth, detectFromMetrics, detectOffline } from '../src/detect/detectors.js';
import type { HealthReport } from '@it-eyes/shared';

const GB = 1024 ** 3;
const now = Date.now();
const base = { samples: [], lastBootTs: now - 3600_000, now, sampleIntervalSec: 60 };
const disk = (freeGB: number, totalGB = 200) => ({ drive: 'C:', totalBytes: totalGB * GB, freeBytes: freeGB * GB, fs: 'NTFS' });

describe('metric detectors', () => {
  it('low disk opens at <10% or <10 GB and needs clear recovery to resolve (hysteresis)', () => {
    expect(detectFromMetrics({ ...base, disks: [disk(30)] }, S, new Set())).toHaveLength(0);
    expect(detectFromMetrics({ ...base, disks: [disk(9)] }, S, new Set())[0]).toMatchObject({ key: 'disk_low:C:', kind: 'disk_low', notify: true });
    expect(detectFromMetrics({ ...base, disks: [disk(15, 1000)] }, S, new Set())).toHaveLength(1); // 1.5%
    // 22 GB free on 200 GB (11%): not opened fresh, but kept open while below the resolve level (13%)
    expect(detectFromMetrics({ ...base, disks: [disk(22)] }, S, new Set())).toHaveLength(0);
    expect(detectFromMetrics({ ...base, disks: [disk(22)] }, S, new Set(['disk_low:C:']))).toHaveLength(1);
    expect(detectFromMetrics({ ...base, disks: [disk(40)] }, S, new Set(['disk_low:C:']))).toHaveLength(0);
  });

  it('CPU must stay high for the whole window', () => {
    const mk = (n: number, v: number) => Array.from({ length: n }, (_, i) => ({ ts: now - (n - 1 - i) * 60_000, cpuPct: v, ramPct: 20 }));
    expect(detectFromMetrics({ ...base, disks: [], samples: mk(10, 95) }, S, new Set()).map((f) => f.kind)).toEqual(['cpu_high']);
    expect(detectFromMetrics({ ...base, disks: [], samples: mk(3, 95) }, S, new Set())).toHaveLength(0); // not enough minutes yet
    const spiky = mk(10, 95); spiky[4]!.cpuPct = 30;
    expect(detectFromMetrics({ ...base, disks: [], samples: spiky }, S, new Set())).toHaveLength(0);
    // once open, it stays open until the average drops below the resolve level
    expect(detectFromMetrics({ ...base, disks: [], samples: spiky }, S, new Set(['cpu_high']))).toHaveLength(1);
    expect(detectFromMetrics({ ...base, disks: [], samples: mk(10, 20) }, S, new Set(['cpu_high']))).toHaveLength(0);
  });

  it('long uptime and offline', () => {
    expect(detectFromMetrics({ ...base, disks: [], lastBootTs: now - 20 * 86_400_000 }, S, new Set())[0]).toMatchObject({ kind: 'uptime', params: { days: 20 } });
    expect(detectOffline(now - 100 * 3600_000, false, now, S)).toHaveLength(1);
    expect(detectOffline(now - 100 * 3600_000, true, now, S)).toHaveLength(0);
    expect(detectOffline(now - 3600_000, false, now, S)).toHaveLength(0);
  });
});

const report = (p: Partial<HealthReport> = {}): HealthReport => ({
  ts: now, smart: [], events: [], services: [], updates: null, av: null, firewall: null, network: null, temperatureC: null, ...p,
});

describe('health detectors', () => {
  const H = (r: HealthReport, prev: HealthReport | null = null, open = new Set<string>(), recentCritical: Array<{ ts: number; source: string; eventId: number }> = []) =>
    detectFromHealth({ report: r, previous: prev, recentCritical, now }, S, open).map((f) => f.key);

  it('stopped service needs two reports in a row, and only for automatic services', () => {
    const stopped = report({ services: [{ name: 'Spooler', displayName: 'Print Spooler', status: 'Stopped', startType: 'Automatic' }] });
    expect(H(stopped)).toEqual([]);
    expect(H(stopped, stopped)).toEqual(['service_stopped:spooler']);
    const manual = report({ services: [{ name: 'Spooler', displayName: 'Print Spooler', status: 'Stopped', startType: 'Manual' }] });
    expect(H(manual, manual)).toEqual([]);
    const notWatched = report({ services: [{ name: 'Foo', displayName: 'Foo', status: 'Stopped', startType: 'Automatic' }] });
    expect(H(notWatched, notWatched)).toEqual([]);
  });

  it('antivirus, firewall, SMART, updates, events, temperature, network', () => {
    expect(H(report({ av: { products: [{ name: 'Defender', enabled: false, upToDate: true }], defenderRealtime: false } }))).toEqual(['av_off']);
    expect(H(report({ av: { products: [{ name: 'Defender', enabled: true, upToDate: true }], defenderRealtime: true } }))).toEqual([]);
    expect(H(report({ av: { products: [], defenderRealtime: null } }))).toEqual([]); // unknown is not "off"
    expect(H(report({ firewall: { domain: true, private: false, public: true } }))).toEqual(['firewall_off']);
    expect(H(report({ smart: [{ disk: 'Disk0', status: 'warning', detail: null }] }))).toEqual(['smart:Disk0']);
    expect(H(report({ updates: { failedCount7d: 2, lastFailureTs: now - 1000, lastFailureTitle: 'KB1', lastSuccessTs: null, rebootPending: false } }))).toEqual(['update_failed']);
    expect(H(report({ updates: { failedCount7d: 2, lastFailureTs: now - 5000, lastFailureTitle: 'KB1', lastSuccessTs: now - 1000, rebootPending: false } }))).toEqual([]);
    expect(H(report(), null, new Set(), [{ ts: now, source: 'Disk', eventId: 7 }])).toEqual(['event_critical']);
    const hot = report({ temperatureC: 92 });
    expect(H(hot)).toEqual([]);
    expect(H(hot, hot)).toEqual(['temperature']);
    const net = report({ network: { gatewayOk: false, dnsOk: true, serverLatencyMs: 3 } });
    expect(H(net)).toEqual([]);
    expect(H(net, net)).toEqual(['network']);
  });
});
