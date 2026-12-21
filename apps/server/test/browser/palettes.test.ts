import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { DEFAULT_PALETTE, PALETTES, resolvePalette, type Palette } from '../../../web/src/theme/palettes.js';
import { enterGame, nav, player, retryPendingDraw, seedPendingDraw, setupPlayer } from './fixture.js';

async function expectPalette(page: Page, palette: Palette, mode: string) {
  await page.waitForFunction(
    ({ id, seed, variant, mode: expectedMode }) => {
      const host = document.getElementById('app-theme') as HTMLElement & {
        color: string;
        variant: string;
        scheme: string;
      };
      const root = document.documentElement;
      const surface = getComputedStyle(root).getPropertyValue('--md-sys-color-surface').trim();
      return (
        localStorage.getItem('hifuu_palette') === id &&
        host.color === seed &&
        host.variant === variant &&
        host.scheme === expectedMode &&
        root.dataset.theme === expectedMode &&
        document.querySelector('meta[name="theme-color"]')?.getAttribute('content') === surface
      );
    },
    { ...palette, mode },
  );
}

async function contrast(page: Page, scope: 'home' | 'market' | 'dialogue' | 'rank') {
  return page.evaluate((sample) => {
    const primary = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary');
    const selected = document.querySelector('.app-pack-choice[aria-pressed="true"]')!;
    const controls = [...document.querySelectorAll('.home-pack-info m3e-button[toggle], #draw-single, #draw-batch')];
    // Let the browser convert color-mix() and CSS Color 4 values to sRGB.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const samples = {
      home: [selected, ...controls],
      market: [
        ...document.querySelectorAll(
          '.achievement-description, .achievement-reward, .market-shards, .market-shelf-tag',
        ),
      ],
      dialogue: [...document.querySelectorAll('.archive-dialogue :is(.archive-byline,.archive-avatar, p)')],
      rank: [...document.querySelectorAll('.rank-page .segmented-list :is(.rank-value, .row-ordinal, .row-support)')],
    };
    const ratios = samples[sample].map((el) => {
      const container =
        el.closest('.achievement-row,.archive-avatar,.archive-dialogue li') ??
        el.closest('.segmented-list > li') ??
        el.shadowRoot?.querySelector('.base') ??
        el;
      const fill = getComputedStyle(container).backgroundColor;
      if (getComputedStyle(el).opacity !== '1') return 0;
      const ink = getComputedStyle(el.shadowRoot?.querySelector('.label') ?? el).color;
      const [dark, light] = [fill, ink]
        .map((color) => {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (byte) => {
            const c = byte / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        })
        .toSorted((a, b) => a - b);
      return (light! + 0.05) / (dark! + 0.05);
    });
    return { primary, ratios };
  }, scope);
}

test('each palette keeps both draw actions, the odds control and the selected pack legible in both modes', async (t) => {
  const { page } = await player(t, '抽卡配色');
  await page.locator('.home-pack-info m3e-button[toggle]').waitFor();
  for (const mode of ['dark', 'light']) {
    if (mode === 'light') await page.locator('#rail-utility-theme').click();
    const primaryColors = new Set<string>();
    for (const palette of PALETTES) {
      await expectPalette(page, palette, mode);
      const { primary, ratios } = await contrast(page, 'home');
      primaryColors.add(primary);
      assert.equal(ratios.length, 4);
      assert.ok(
        ratios.every((ratio) => ratio >= 4.5),
        `${mode} ${palette.id} contrast ${ratios}`,
      );
      await page.locator('#rail-utility-palette').click();
    }
    assert.equal(primaryColors.size, PALETTES.length);
    await expectPalette(page, DEFAULT_PALETTE, mode);
  }
});

test('reload, the drawer and the login page share the saved palette id', async (t) => {
  const { page } = await player(t, '配色偏好', { hasTouch: true });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => {
    localStorage.setItem('hifuu_palette', 'rose');
    localStorage.setItem('hifuu_theme', 'light');
  });
  await page.reload();
  await expectPalette(page, resolvePalette('rose'), 'light');
  await page.getByRole('button', { name: zhCN['app.moreActions'] }).tap();
  await page.locator('#mobile-settings m3e-list-action').filter({ hasText: zhCN['theme.seeds.rose'] }).tap();
  await expectPalette(page, resolvePalette('blue'), 'light');

  await page.context().clearCookies();
  await page.reload();
  const button = page.locator('#login-palette-btn');
  await button.waitFor();
  assert.ok((await button.getAttribute('aria-label'))?.includes(zhCN['theme.seeds.blue']));
  await button.tap();
  await expectPalette(page, resolvePalette('gold'), 'light');
  await page.evaluate(() => localStorage.setItem('hifuu_palette', 'unknown'));
  await page.reload();
  await expectPalette(page, DEFAULT_PALETTE, 'light');
});

test('unlocked achievement descriptions and rewards keep normal text contrast across all palettes', async (t) => {
  const { page, userUin } = await player(t, '成就配色');
  await seedPendingDraw(page, userUin, 1);
  await retryPendingDraw(page, 1);
  await page.locator('.app-pack-choice[aria-pressed=true]:enabled').waitFor();
  await nav(page, zhCN['nav.market']).click();
  await page.getByText(zhCN['market.rewarded']).first().waitFor();
  const choice = page.locator('.market-pack-card[role=button]').first();
  const label = await choice.locator('.market-pack-status-pill').innerText();
  const title = await choice.locator('m3e-heading').innerText();
  const snapshot = await choice.ariaSnapshot();
  assert.ok(snapshot.includes(label) && snapshot.includes(title), snapshot);
  for (const mode of ['dark', 'light']) {
    if (mode === 'light') await page.locator('#rail-utility-theme').click();
    let reference: Record<string, string> | undefined;
    for (const palette of PALETTES) {
      await expectPalette(page, palette, mode);
      const colors = await page.evaluate(() => {
        const tiers: Record<string, string> = {};
        for (const tag of document.querySelectorAll('.market-shelf-tag')) {
          const shelf = tag.closest<HTMLElement>('[data-shelf]')!.dataset.shelf!;
          tiers[shelf] = getComputedStyle(tag).backgroundColor;
        }
        const balance = document.querySelector('.market-shards')!;
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(--md-sys-color-surface-container-highest)';
        balance.append(probe);
        const neutral = getComputedStyle(balance).backgroundColor === getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { tiers, neutral };
      });
      const { tiers, neutral } = colors;
      assert.ok(neutral, `${mode} ${palette.id} shard count should use a surface role`);
      assert.deepEqual(Object.keys(tiers).toSorted(), ['blue', 'gold', 'normal', 'purple', 'special']);
      assert.equal(new Set(Object.values(tiers)).size, 5);
      reference ??= tiers;
      assert.deepEqual(tiers, reference, `${mode} ${palette.id} shelf colors`);
      const { ratios } = await contrast(page, 'market');
      assert.ok(
        ratios.length >= 2 && ratios.every((ratio) => ratio >= 4.5),
        `${mode} ${palette.id} contrast ${ratios}`,
      );
      await page.locator('#rail-utility-palette').click();
    }
  }
});

test('the sender, timestamp, monogram, highlighted text and self rank stay legible in all schemes', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '对话配色');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 1);
  await page.route(`**/api/collection/${card.id}/detail`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.card.archive.dialogue = [
      { sender: '甲', text: '第一句', avatarUrl: null },
      { sender: '乙', text: '重点', time: '2026-01-01T10:00:00+08:00', avatarUrl: null, isHighlight: true },
    ];
    await route.fulfill({ response, json });
  });
  await enterGame(page);
  for (const scope of ['rank', 'dialogue'] as const) {
    await nav(page, scope === 'rank' ? zhCN['nav.rank'] : zhCN['nav.collection']).click();
    if (scope === 'rank') await page.locator('.rank-value').first().waitFor();
    for (const mode of ['dark', 'light']) {
      if ((await page.locator('html').getAttribute('data-theme')) !== mode)
        await page.locator('#rail-utility-theme').click();
      for (const palette of PALETTES) {
        await expectPalette(page, palette, mode);
        if (scope === 'dialogue') {
          await page.locator(`#collection-card-${card.id}`).click();
          await page.locator('.archive-byline').nth(1).waitFor();
        }
        const { ratios } = await contrast(page, scope);
        assert.ok(
          ratios.length >= (scope === 'rank' ? 3 : 6) && ratios.every((value) => value >= 4.5),
          `${scope} ${mode} ${palette.id} ${ratios}`,
        );
        if (scope === 'dialogue') {
          await page.keyboard.press('Escape');
          await page.locator('.collection-dialog:modal').waitFor({ state: 'hidden' });
        }
        await page.locator('#rail-utility-palette').click();
      }
    }
  }
});
