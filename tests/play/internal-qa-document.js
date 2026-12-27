import { expect } from '@playwright/test';
import fs from 'node:fs';

// Only the test page can serve this private document. The public query never opts into QA.
const internalQaDocument = fs.readFileSync(new URL('../../play-v2.html', import.meta.url), 'utf8');
export async function openInternalQa(page) {
  await page.route('**/play?simplified=1', route => {
    const request = route.request();
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return route.fallback();
    expect(new URL(request.url()).hostname).toMatch(/^(?:127\.0\.0\.1|localhost|\[::1\])$/);
    return route.fulfill({ status: 200, contentType: 'text/html', body: internalQaDocument });
  }, { times: 1 });
  await page.goto('/play?simplified=1');
  await expect(page.locator('body[data-caissa-play-v2-entry="qa-only"]')).toHaveCount(1);
}
