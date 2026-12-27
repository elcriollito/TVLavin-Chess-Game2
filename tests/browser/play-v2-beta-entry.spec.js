import { test, expect } from '@playwright/test';
import { openInternalQa } from '../play/internal-qa-document.js';

test('retired public aliases redirect only to their official equivalents without credentials', async ({ request }) => {
  for (const suffix of ['', '/games', '/bots', '/coach']) {
    for (const method of ['GET', 'HEAD']) {
      const response = await request.fetch('/play/beta' + suffix + '?token=fabricated', { method, maxRedirects: 0 });
      expect(response.status()).toBe(308);
      expect(response.headers().location).toBe('/play' + suffix);
    }
  }
});

test('retired private beta entries remain unavailable without a runtime', async ({ page }) => {
  for (const path of ['/play/beta/invite', '/play/beta/players']) {
    await page.goto(path);
    await expect(page).toHaveTitle(/Play Beta Unavailable/);
    await expect(page.locator('script')).toHaveCount(0);
  }
});

test('direct Play v2 documents and variants are runtime-free and fail closed',async({page})=>{
  const documents=['/play-v2.html','/play-v2-public-beta.html','/play-v2-invite.html','/play-v2-promotion-qa.html','/play-v2-ipad-analyze-diagnostic.html'];
  for(const document of documents)for(const path of [document,`${document}?token=fabricated#authorize`,`${document}/descendant`,document.replace('.html','%2Ehtml')]){
    const response=await page.goto(path);expect([200,404],path).toContain(response.status());if(response.status()===200)await expect(page).toHaveTitle(/Play Beta Unavailable/);await expect(page.locator('script')).toHaveCount(0);await expect(page.locator('body[data-caissa-play-v2-entry]')).toHaveCount(0);expect(new URL(page.url()).pathname.toLowerCase()).not.toBe('/play/beta');
  }
});

test('internal local QA is explicit and cannot follow a user onto public routes', async ({ page }) => {
  await openInternalQa(page);
  await expect(page.locator('#chessboard .board-b72b1')).toHaveCount(1);
  for (const path of ['/', '/play', '/yahoo-classic']) {
    await page.goto(path);
    await expect(page.locator('body[data-caissa-play-v2-entry="qa-only"]')).toHaveCount(0);
    await expect(page.locator('body[data-caissa-play-v2-entry]')).toHaveCount(path === '/play' ? 1 : 0);
    if (path === '/play') await expect(page.locator('body[data-caissa-play-v2-entry="official"]')).toHaveCount(1);
  }
});
