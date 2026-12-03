import { describe, expect, it } from 'vitest';
import { DenialSampler } from './denial-sampler.js';

describe('Duo MR!1: sampling of unauthenticated host denials before they reach the append-only audit table', () => {
  it('records one row per host per window and carries the number suppressed into the next row', () => {
    const s = new DenialSampler({ windowMs: 60_000, perWindow: 100, maxKeys: 1000 });
    expect(s.take('unknown_host|evil.example', 0)).toEqual({ record: true, suppressed: 0 });
    for (let i = 0; i < 99; i++) expect(s.take('unknown_host|evil.example', 1_000).record).toBe(false);
    expect(s.take('unknown_host|other.example', 1_000).record).toBe(true);
    expect(s.take('unknown_host|evil.example', 60_000)).toEqual({ record: true, suppressed: 99 });
  });

  it('caps rows across all hosts per window, so rotating hostnames cannot grow the table without bound', () => {
    const s = new DenialSampler({ windowMs: 60_000, perWindow: 5, maxKeys: 1000 });
    const recorded = Array.from({ length: 50 }, (_, i) => s.take(`unknown_host|h${i}.example`, 0).record).filter(Boolean);
    expect(recorded.length).toBe(5);
    expect(s.take('unknown_host|fresh.example', 60_000).record).toBe(true); // next window
  });

  it('never tracks more than maxKeys hosts in memory', () => {
    const s = new DenialSampler({ windowMs: 60_000, perWindow: 1_000_000, maxKeys: 100 });
    for (let i = 0; i < 10_000; i++) s.take(`unknown_host|h${i}.example`, i);
    expect(s.size).toBeLessThanOrEqual(100);
  });
});
