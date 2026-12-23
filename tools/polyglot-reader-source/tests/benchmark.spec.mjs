import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';

const cases = [
  ['16MiB', resolve('../corpus/fixtures/large_sorted_16m.bin')],
  ['256MiB', resolve('artifacts/large-sorted-256m.bin')],
];

for (const [label, file] of cases) test(`browser benchmark ${label}`, async ({ page }, testInfo) => {
  await page.goto('/');
  const openingStart = Date.now(); await page.locator('#book-file').setInputFiles(file);
  await expect(page.locator('#ordering-status')).toHaveText('Sorted · verified', { timeout: 120_000 });
  const openAndScanMs = Date.now() - openingStart;
  const coldStart = Date.now(); await page.evaluate(() => window.__caissaStage2.queryPosition()); const coldMs = Date.now() - coldStart;
  const warm = [];
  for (let index = 0; index < 20; index += 1) { const start = performance.now(); await page.evaluate(() => window.__caissaStage2.queryPosition()); warm.push(performance.now() - start); }
  warm.sort((a,b) => a-b);
  const state = await page.evaluate(() => window.__caissaStage2.getState());
  const metrics = { browser: testInfo.project.name, label, bytes: state.structure.fileBytes, openAndScanMs, coldMs, warmP50Ms: warm[10], warmP95Ms: warm[19], coreQuery: state.lastQueryMetrics, memory: await page.evaluate(() => performance.memory ? { usedJSHeapSize: performance.memory.usedJSHeapSize, totalJSHeapSize: performance.memory.totalJSHeapSize } : null) };
  await testInfo.attach(`benchmark-${label}`, { body: JSON.stringify(metrics, null, 2), contentType: 'application/json' });
  console.log(`BENCHMARK ${JSON.stringify(metrics)}`); expect(state.structure.status).toBe('pass');
});
