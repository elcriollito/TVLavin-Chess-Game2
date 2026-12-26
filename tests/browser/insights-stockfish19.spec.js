import { test, expect } from '@playwright/test';
import { validateSnapshot } from '../../api/_lib/insights-validation.js';

for (const width of [1366, 390]) {
    test(`Insights runs one real Stockfish 19 worker and validates the report at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        const workers = [];
        page.on('worker', worker => workers.push(worker.url()));
        await page.goto('/tests/fixtures/insights-engine-smoke.html');
        await page.locator('#run').click();
        await expect(page.locator('#status')).toHaveText('PASS', { timeout: 30000 });
        expect(workers).toHaveLength(1);
        expect(workers[0]).toContain('/stockfish/19.0.0/stockfish-19-lite-single.js');
        const result = await page.evaluate(async () => {
            const pgn = '[Event "Synthetic"]\n[White "Alex"]\n[Black "Fixture"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
            const dataset = CaissaInsightsCore.parse(pgn, { provider: 'local', username: 'Alex' }, Chess);
            const report = await CaissaInsightsAnalysis.generate(dataset, 1, 'both', { Chess });
            const exported = JSON.parse(JSON.stringify(report));
            return { dataset, exported };
        });
        expect(workers).toHaveLength(2);
        const saved = validateSnapshot(result.exported, result.dataset);
        expect(saved.engine.providerId).toBe('stockfish-19-lite');
        expect(saved.moments.some(move => move.moveSAN === 'g4')).toBe(true);
        expect(saved.analyses[0].evaluations[2]).toMatchObject({ multiPv: 3, depth: 14 });
        console.log(width, saved.engine.reportedUciName, result.exported.elapsedMs, 'ms');
        const cancelled = await page.evaluate(async () => {
            const controller = new AbortController();
            const session = CaissaInsightsAnalysis.createSession({ signal: controller.signal });
            try {
                const search = session.evaluate(CaissaInsightsCore.START_FEN);
                controller.abort();
                await search;
                return false;
            } catch (error) {
                return error.name === 'AbortError';
            } finally {
                session.dispose();
            }
        });
        expect(cancelled).toBe(true);
    });
}
