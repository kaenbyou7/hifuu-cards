import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, player } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
const mobile = (page: Page, label: string) => page.locator('.app-mobile-nav m3e-nav-item').filter({ hasText: label });

async function clearOfChrome(page: Page, bottom: number) {
  await page.evaluate(() => document.fonts.ready);
  const clipped = await page.evaluate((inset) => {
    const region = document.getElementById('app-scroll-region')!;
    const bar = document.querySelector('.app-top-bar')!.getBoundingClientRect();
    const nav = document.querySelector('.app-mobile-nav')!.getBoundingClientRect();
    const floor = nav.height ? nav.top : innerHeight - inset;
    const visible = document.querySelectorAll('.sealed-pack, .desk-actions m3e-button, .deck-frame, .wish-field');
    const failures = [];
    for (const el of visible) {
      const rect = el.getBoundingClientRect();
      if (!rect.width) continue;
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (rect.top < bar.bottom - 1 || rect.bottom > floor + 1 || !el.contains(hit)) {
        failures.push([el.id || el.className, rect.top, rect.bottom, bar.bottom, floor, hit?.tagName]);
      }
    }
    return { scroll: region.scrollTop, failures };
  }, bottom);
  assert.deepEqual(clipped, { scroll: 0, failures: [] }, JSON.stringify(page.viewportSize()));
}

test('pack, keyword field and deck clear safe areas and the fixed bars on the first screen', async (t) => {
  const { page } = await player(t, '安全区', { hasTouch: true });
  for (const phase of ['pack', 'wish', 'deck']) {
    if (phase === 'wish') {
      await page.locator('.app-pack-choice [data-pack-sample="special_keyword"]').click();
      await page.locator('#wish-input').waitFor();
    }
    if (phase === 'deck') {
      await page.locator('#draw-single').tap();
      await page.locator('.dealt-card[data-top=true] [data-side=back]').waitFor();
    }
    for (const [width, height, top, bottom, side] of [
      [320, 568, 0, 0, 0],
      [375, 812, 47, 34, 0],
      [428, 926, 55, 34, 0],
      [568, 320, 0, 0, 0],
      [812, 375, 0, 22, 56],
      [600, 500, 0, 0, 0],
      [680, 568, 47, 34, 0],
      [1366, 768, 0, 0, 0],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        (insets) => {
          const root = document.getElementById('app-theme')!;
          for (const [edge, value] of Object.entries(insets)) {
            root.style.setProperty(`--app-safe-${edge}`, `${value}px`);
          }
        },
        { top, bottom, left: side, right: side },
      );
      await clearOfChrome(page, bottom);
    }
  }
});

test('only the incoming sleeve changes size when a keyword field appears', async (t) => {
  const { page } = await player(t, '换许愿包');
  await page.setViewportSize({ width: 1366, height: 768 });
  const host = page.locator('.sealed-pack .physical-print[data-renderer]');
  await host.waitFor();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const frames = await host.evaluateHandle((el) => {
    const width = el.clientWidth;
    const samples: number[][] = [];
    const observer = new MutationObserver(() => {
      const old = el.querySelector('.sleeve-away');
      if (!old) return;
      observer.disconnect();
      const resize = new ResizeObserver(() => {
        if (Math.abs(el.clientWidth - width) < 5) return;
        samples.push([width, old.clientWidth]);
        resize.disconnect();
      });
      resize.observe(el);
    });
    observer.observe(el, { childList: true });
    return samples;
  });
  await page.locator('.app-pack-choice [data-pack-sample="special_keyword"]').click();
  await page.locator('#wish-input').waitFor();
  await host.locator('.sleeve-away').waitFor({ state: 'detached' });
  const samples = await frames.jsonValue();
  assert.equal(samples.length, 1);
  assert.equal(samples[0]![0], samples[0]![1]);
  await frames.dispose();
});

test('desktop gutters and reader bounds follow the usable surface after rotating', async (t) => {
  const { page, ctx, userUin } = await player(t, '阅读窗口');
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 1);
  await page.reload();
  await page
    .locator('.app-nav-rail m3e-nav-item')
    .filter({ hasText: tr('nav.collection') })
    .click();
  await page.locator('button.collection-summary').first().click();
  await page.locator('.collection-record').waitFor();
  for (const [width, height, margin] of [
    [1280, 800, 24],
    [390, 844, 16],
    [840, 600, 24],
  ] as const) {
    await page.setViewportSize({ width, height });
    const gutter = await page.locator('.app-content').evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
    assert.equal(gutter, margin);
    const bounds = await page.locator('.collection-dialog[open]').boundingBox();
    assert.ok(bounds);
    if (width >= 840) {
      assert.ok(
        bounds.x >= 16 && bounds.y >= 16 && bounds.width <= width - 32 && bounds.height <= height - 32,
        JSON.stringify(bounds),
      );
    } else {
      assert.deepEqual(bounds, { x: 0, y: 0, width, height });
    }
  }
});

if ((process.env.HIFUU_BROWSER ?? 'chromium') === 'chromium') {
  for (const orientation of ['vertical', 'horizontal'] as const) {
    test(`the shell, settings, gifts, collection and loupe share the first pane beside a ${orientation} hinge`, async (t) => {
      const { page, ctx, userUin } = await player(t, `折叠-${orientation}`, { hasTouch: true });
      await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 2);
      const vertical = orientation === 'vertical';
      const width = vertical ? 910 : 680;
      const height = vertical ? 800 : 1340;
      const offset = ((vertical ? width : height) - 34) / 2;
      const pane = { width: vertical ? offset : width, height: vertical ? height : offset };
      const cdp = await page.context().newCDPSession(page);
      // Chromium 160 accepts a standalone display override but does not expose
      // the second CSS segment unless the feature accompanies the metrics.
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: true,
        screenWidth: width,
        screenHeight: height,
        displayFeature: { orientation, offset, maskLength: 34 },
      });
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
      await page.reload();
      await page.locator('.sealed-pack .physical-print[data-renderer]').waitFor();
      const fits = async (selector: string, full = false) => {
        const node = page.locator(selector);
        await node.waitFor();
        const box = await node.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        });
        if (full) assert.deepEqual(box, { x: 0, y: 0, ...pane }, selector);
        assert.ok(
          box.x >= 0 && box.y >= 0 && box.x + box.width <= pane.width + 1 && box.y + box.height <= pane.height + 1,
          JSON.stringify({ selector, box, pane }),
        );
      };
      await fits('.app-shell', true);
      await fits('.app-scroll-region');
      await fits('.app-mobile-nav');
      await clearOfChrome(page, vertical ? 34 : 0);
      await page.getByRole('button', { name: tr('app.moreActions') }).tap();
      await fits('#mobile-settings:popover-open');
      const sheet = page.locator('#mobile-settings');
      await sheet.getByRole('button', { name: tr('language.switch') }).tap();
      await sheet.getByRole('option', { name: tr('language.automatic') }).waitFor();
      await fits('#mobile-settings:popover-open');
      await page.keyboard.press('Escape');
      await mobile(page, tr('nav.rank')).tap();
      await fits('.rank-page m3e-filter-chip-set');
      await mobile(page, tr('nav.gifts')).tap();
      await page.locator('#gift-pack-card:enabled').tap();
      await fits('.gift-picker-dialog[open]', true);
      await page.keyboard.press('Escape');
      await mobile(page, tr('nav.collection')).tap();
      await page.locator('button.collection-summary').first().tap();
      await fits('.collection-dialog[open]', true);
      await fits('.study-print');
      await button(page, tr('print.zoom')).tap();
      await fits('.print-loupe[open]', true);
      await fits('.print-viewport');
    });
  }
}
