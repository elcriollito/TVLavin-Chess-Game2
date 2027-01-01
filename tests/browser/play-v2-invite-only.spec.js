import { test, expect } from '@playwright/test';
import { openInternalQa } from '../play/internal-qa-document.js';

test('superseded invite landing and direct invite document fail closed',async({page})=>{
  for(const path of ['/play/beta/invite','/play-v2-invite.html']){await page.goto(path);await expect(page).toHaveTitle(/Play Beta Unavailable/);await expect(page.locator('script')).toHaveCount(0);await expect(page.getByRole('button',{name:'Report an issue'})).toHaveCount(0);}
});

test('internal QA never mounts public or invite feedback UI', async ({ page }) => {
  await openInternalQa(page);
  await expect(page.locator('body[data-caissa-play-v2-entry="qa-only"]')).toHaveCount(1);
  await expect(page.locator('#chessboard .board-b72b1')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Report an issue' })).toHaveCount(0);
  await expect(page.getByText('Public Beta', { exact: true })).toHaveCount(0);
});

test('a simplified query never exposes internal QA through the official route', async ({ page }) => {
  const calls = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/play-beta/')) calls.push(request.method());
  });
  await page.goto('/play?simplified=1');
  await expect(page.locator('body[data-caissa-play-v2-entry="official"]')).toHaveCount(1);
  await expect(page.locator('#chessboard .board-b72b1')).toHaveCount(1);
  await expect(page.locator('[data-caissa-play-v2-entry="qa-only"], .caissa-manual-qa-launcher')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Report an issue' })).toHaveCount(0);
  await expect(page.getByText('Public Beta', { exact: true })).toHaveCount(0);
  expect(calls).toEqual([]);
});
