import { describe, expect, it } from 'vitest';
import { computeHealth, pickLang, isRtl, resources } from '../src/index.js';

const GB = 1024 ** 3;
describe('computeHealth', () => {
  const base = { online: true, cpuPct: 10, ramPct: 40, disks: [{ drive: 'C:', totalBytes: 500 * GB, freeBytes: 200 * GB }], openProblems: 0 };
  it('green when fine', () => expect(computeHealth(base).health).toBe('green'));
  it('red when offline', () => expect(computeHealth({ ...base, online: false })).toMatchObject({ health: 'red', reasons: ['health.offline'] }));
  it('red when disk below 10%', () => expect(computeHealth({ ...base, disks: [{ drive: 'C:', totalBytes: 500 * GB, freeBytes: 40 * GB }] }).health).toBe('red'));
  it('red when disk below 10 GB even if % is ok', () => expect(computeHealth({ ...base, disks: [{ drive: 'C:', totalBytes: 60 * GB, freeBytes: 8 * GB }] }).health).toBe('red'));
  it('orange when disk 10-15%', () => expect(computeHealth({ ...base, disks: [{ drive: 'D:', totalBytes: 500 * GB, freeBytes: 60 * GB }] })).toMatchObject({ health: 'orange', reasons: ['health.diskLow|D:'] }));
  it('orange on high cpu', () => expect(computeHealth({ ...base, cpuPct: 95 }).health).toBe('orange'));
  it('ignores stale cpu when offline', () => expect(computeHealth({ ...base, online: false, cpuPct: 99 }).reasons).toEqual(['health.offline']));
});

describe('i18n', () => {
  it('picks languages', () => { expect(pickLang('fr-FR')).toBe('fr'); expect(pickLang('ar-TN')).toBe('ar'); expect(pickLang('de')).toBe('en'); expect(pickLang(null)).toBe('en'); });
  it('arabic is rtl', () => { expect(isRtl('ar')).toBe(true); expect(isRtl('fr')).toBe(false); });
  it('all languages have the same keys', () => {
    const keys = (o: object, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v as object, `${p}${k}.`) : [`${p}${k}`])).sort();
    const en = keys(resources.en.translation);
    expect(keys(resources.fr.translation)).toEqual(en);
    expect(keys(resources.ar.translation)).toEqual(en);
  });
});
