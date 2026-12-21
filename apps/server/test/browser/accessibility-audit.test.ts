import assert from 'node:assert/strict';
import { test } from 'node:test';
import axe from 'axe-core';
import type { Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, player } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

// Include shadow roots. Keep the test runner outside the delivered application and its CSP.
async function audit(page: Page, label: string) {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe.source);
  const failures = await page.evaluate(async () => {
    await document.fonts.ready;
    const api = (window as typeof window & { axe: typeof axe }).axe;
    const { violations } = await api.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
      resultTypes: ['violations'],
    });
    return violations.flatMap((rule) =>
      rule.nodes.map((node) => ({
        rule: rule.id,
        target: node.target,
        failure: node.failureSummary,
      })),
    );
  });
  assert.deepEqual(failures, [], `${label} ${JSON.stringify(failures)}`);
}

function navigate(page: Page, title: string) {
  return page.locator('m3e-nav-item:visible').filter({ hasText: title }).click();
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  const size = String(viewport.width);
  test(`accessibility of sign-in, player controls, notifications, odds and market at ${size}`, async (t) => {
    const { page, ctx, userUin } = await player(t, `领奖${size}`);
    await page.setViewportSize(viewport);
    ctx.sqlite.prepare('UPDATE users SET level=25, chests=2 WHERE uin=?').run(userUin);
    await ctx.mintCopies(userUin, ctx.seed.cards.find(({ rarity }) => rarity === 'E')!.id, 2);
    await page.reload();
    await page.locator('.level-chest[data-visible=true]').waitFor();
    await audit(page, 'home');
    await page.getByRole('button', { name: tr('results.title') }).click();
    await page.locator('dialog.result-history').waitFor();
    await audit(page, 'history');
    await page.keyboard.press('Escape');
    await button(page, tr('draw.showOdds')).click();
    await page.locator('.home-odds-grid').waitFor();
    await audit(page, 'odds');
    await page.keyboard.press('Escape');
    await navigate(page, tr('nav.market'));
    const salvage = button(page, tr('market.salvageAction'));
    await salvage.waitFor();
    await audit(page, 'market');
    await salvage.click();
    await page.locator('dialog.market-salvage-dialog').waitFor();
    await audit(page, 'salvage');
    await page.context().clearCookies();
    await page.reload();
    await page.locator('#login-nickname').waitFor();
    await audit(page, 'login');
  });

  test(`accessibility of collection, detail, rankings, gifts and searchable choices at ${size}`, async (t) => {
    const { page, ctx, userUin } = await player(t, `图鉴${size}`);
    await page.setViewportSize(viewport);
    for (const card of ctx.seed.cards) await ctx.mintCopies(userUin, card.id, 2);
    await page.reload();
    await navigate(page, tr('nav.collection'));
    const summary = page.locator('button.collection-summary').first();
    await summary.waitFor();
    await audit(page, 'collection');
    const refine = page.locator('.collection-refine');
    if (await refine.isVisible()) await refine.click();
    await page.locator('.album-refine-trigger').click();
    await page.locator('.album-people m3e-list-option').first().click();
    await audit(page, 'collection filters');
    await page.keyboard.press('Escape');
    await page.locator('.album-refinement:modal').waitFor({ state: 'hidden' });
    if (await refine.isVisible()) await refine.click();
    await summary.click();
    await page.locator('.collection-record').first().waitFor();
    await audit(page, 'detail');
    await page.keyboard.press('Escape');
    await navigate(page, tr('nav.rank'));
    await page.locator('.rank-page .segmented-list > li').first().waitFor();
    await audit(page, 'rank');
    await navigate(page, tr('nav.gifts'));
    await page.locator('#gift-pack-card').waitFor();
    await audit(page, 'gifts');
    await page.locator('#gift-pack-card').click();
    await page.locator('.gift-picker-dialog[open] input').waitFor();
    await audit(page, 'gift picker');
  });
}
