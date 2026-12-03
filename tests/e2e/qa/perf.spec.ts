/**
 * Gate 3b-8 — LAB performance only (never reported as field Core Web Vitals). Emulated mid-range Android: Pixel 7 viewport,
 * CPU slowed 4× and a slow-4G profile via the Chrome DevTools Protocol. Targets from CLAUDE.md §9: LCP ≤ 2.5 s, CLS ≤ 0.1;
 * Total Blocking Time ≤ 200 ms stands in for INP in the lab. Cold (empty cache) and warm loads are both measured; the cold load
 * is asserted. Opt-in project `perf-lab` (QA_PERF=1, `pnpm test:e2e:perf`).
 */
import { expect, test, type Page } from '@playwright/test';
import { A } from '../helpers';

const TARGET = { lcpMs: 2500, cls: 0.1, tbtMs: 200 };

async function throttle(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  return cdp;
}

async function measure(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(2500); // let LCP settle and late shifts/long tasks report
  return page.evaluate(
    () =>
      new Promise<{ lcpMs: number; cls: number; tbtMs: number; jsKb: number }>((resolve) => {
        const pick = (type: string) =>
          new Promise<PerformanceEntry[]>((r) => {
            const o = new PerformanceObserver((l) => r(l.getEntries()));
            o.observe({ type, buffered: true } as PerformanceObserverInit);
            setTimeout(() => r([]), 500);
          });
        Promise.all([pick('largest-contentful-paint'), pick('layout-shift'), pick('longtask')]).then(([lcp, shifts, longs]) => {
          const scripts = performance.getEntriesByType('resource').filter((e) => (e as PerformanceResourceTiming).initiatorType === 'script');
          resolve({
            lcpMs: Math.round(lcp.length ? lcp[lcp.length - 1]!.startTime : NaN),
            cls: Math.round(shifts.filter((s) => !(s as unknown as { hadRecentInput: boolean }).hadRecentInput).reduce((a, s) => a + (s as unknown as { value: number }).value, 0) * 1000) / 1000,
            tbtMs: Math.round(longs.reduce((a, t) => a + Math.max(0, t.duration - 50), 0)),
            jsKb: Math.round(scripts.reduce((a, e) => a + (e as PerformanceResourceTiming).transferSize, 0) / 1024),
          });
        });
      }),
  );
}

for (const path of ['/', '/services']) {
  test(`LAB perf (emulated mid-range Android, slow 4G): tenant A ${path}`, async ({ page }, info) => {
    await throttle(page);
    const cold = await measure(page, `${A}${path}`);
    const warm = await measure(page, `${A}${path}`);
    await info.attach(`lab-perf${path.replace(/\W/g, '_') || '_home'}.json`, {
      body: JSON.stringify({ kind: 'LAB (not field CWV)', path, targets: TARGET, cold, warm }, null, 2),
      contentType: 'application/json',
    });
    console.log(`LAB ${path} cold=${JSON.stringify(cold)} warm=${JSON.stringify(warm)}`);
    expect.soft(cold.lcpMs, 'LCP (cold)').toBeLessThanOrEqual(TARGET.lcpMs);
    expect.soft(cold.cls, 'CLS (cold)').toBeLessThanOrEqual(TARGET.cls);
    expect.soft(cold.tbtMs, 'TBT (cold)').toBeLessThanOrEqual(TARGET.tbtMs);
  });
}
