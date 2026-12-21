import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE_REGEN_INTERVAL_SEC, formatCardSerial } from '@hifuu/shared';
import type { Locator, Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { nav, player } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

// Pad only the test DOM. Keep the real last item so the tap exercises the preference handler.
async function addLanguageOptions(list: Locator) {
  await list.evaluate((el) => {
    const last = el.lastElementChild!;
    for (let i = 1; i <= 100; i++) {
      const item = document.createElement(last.localName);
      item.textContent = String(i);
      last.before(item);
    }
  });
}

test('a long language menu keeps its trigger in place and its last option reachable', async (t) => {
  const { page } = await player(t, '长语言列表', { hasTouch: true });
  for (const login of [false, true]) {
    if (login) {
      await page.context().clearCookies();
      await page.evaluate(() => localStorage.removeItem('hifuu_locale'));
      await page.setViewportSize({ width: 640, height: 280 });
      await page.reload();
      await page.locator('#login-nickname').waitFor();
    }
    const trigger = page.getByRole('button', { name: tr('language.switch'), exact: true });
    const menu = page.locator(login ? '#login-language-menu' : '#rail-language-menu');
    await addLanguageOptions(menu);
    const before = await trigger.boundingBox();
    await trigger.tap();
    await menu.locator('[role="menuitemradio"]:focus').waitFor();
    assert.deepEqual(await trigger.boundingBox(), before);
    assert.ok(await menu.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
    await page.keyboard.press('End');
    const last = menu.getByRole('menuitemradio').last();
    const tag = await last.locator('[lang]').getAttribute('lang');
    assert.ok(tag);
    await last.tap();
    await page.locator(`html[lang="${tag}"] #root > *`).first().waitFor({ state: 'attached' });
    assert.equal(await page.evaluate(() => localStorage.getItem('hifuu_locale')), tag);
  }
});

test('the mobile language list expands and collapses without bouncing or pushing choices off screen', async (t) => {
  const { page } = await player(t, '语言列表动效', { hasTouch: true });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const more = page.getByRole('button', { name: tr('app.moreActions') });
  const sheet = page.getByRole('dialog', { name: tr('app.moreActions') });
  const toggle = sheet.getByRole('button', { name: tr('language.switch') });
  const list = sheet.locator('m3e-selection-list');
  await more.tap();
  await addLanguageOptions(list);
  await page.evaluate(() => document.fonts.ready);

  for (const end of ['opened', 'closed']) {
    const motion = await sheet.locator('m3e-expandable-list-item').evaluateHandle((el, event) => {
      const state = { heights: [el.clientHeight], done: false };
      const observer = new ResizeObserver(() => state.heights.push(el.clientHeight));
      observer.observe(el);
      el.addEventListener(
        event,
        () => {
          observer.disconnect();
          state.heights.push(el.clientHeight);
          state.done = true;
        },
        { once: true },
      );
      return state;
    }, end);
    await toggle.tap();
    await page.waitForFunction((state) => state.done, motion);
    const { heights } = await motion.jsonValue();
    if (end === 'closed') heights.reverse();
    assert.ok(heights[0]! < heights.at(-1)!);
    assert.deepEqual(
      heights,
      heights.toSorted((a, b) => a - b),
    );
  }

  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 640, height: 320 });
  await more.tap();
  await toggle.tap();
  assert.ok(
    await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.getBoundingClientRect().bottom <= innerHeight),
  );
  const last = list.getByRole('option').last();
  const tag = await last.locator('[lang]').getAttribute('lang');
  assert.ok(tag);
  await last.tap();
  await page.locator(`html[lang="${tag}"] .home-layout`).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('hifuu_locale')), tag);
});

test('the rail and the mobile drawer share the same language preference across layout changes', async (t) => {
  const { page } = await player(t, '偏好布局');
  const rail = page.locator('.app-nav-rail');
  const bar = page.locator('.app-top-bar');
  const language = { name: tr('language.switch') };
  const railButton = rail.getByRole('button', language);
  const more = bar.getByRole('button', { name: tr('app.moreActions') });
  const sheet = page.getByRole('dialog', { name: tr('app.moreActions') });
  const saved = () => page.evaluate(() => localStorage.getItem('hifuu_locale'));
  assert.equal(await bar.getByRole('button', language).count(), 0);
  assert.ok(await railButton.isVisible());
  await rail.getByRole('button', { name: tr('nav.expand') }).click();
  await railButton.getByText(tr('language.switch')).waitFor();
  await railButton.click();
  await page.getByRole('menuitemradio', { name: tr('language.name'), exact: true }).click();
  assert.equal(await saved(), 'zh-CN');

  await page.setViewportSize({ width: 320, height: 640 });
  assert.equal(await page.getByRole('button', language).count(), 0);
  await more.click();
  await sheet.getByRole('button', language).click();
  await sheet.getByRole('option', { name: tr('language.name'), exact: true, selected: true }).waitFor();
  await sheet.getByRole('option', { name: tr('language.automatic') }).click();
  await sheet.getByRole('option', { name: tr('language.automatic'), selected: true }).waitFor();
  assert.equal(await saved(), null);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  assert.ok(await more.evaluate((el) => el.matches(':focus-within')));

  await page.setViewportSize({ width: 640, height: 500 });
  await railButton.click();
  await page.getByRole('menuitemradio', { name: tr('language.automatic'), checked: true }).waitFor();
  await page.setViewportSize({ width: 360, height: 740 });
  await more.click();
  await sheet.getByRole('button', { ...language, expanded: false }).waitFor();
  await page.setViewportSize({ width: 1024, height: 768 });
  await sheet.waitFor({ state: 'hidden' });
  await railButton.click();
  await page.getByRole('menuitemradio', { name: tr('language.automatic'), checked: true }).waitFor();
});

test('the more actions drawer dismisses on outside clicks and keeps other settings reachable', async (t) => {
  const { page } = await player(t, '更多操作');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  const more = page.getByRole('button', { name: tr('app.moreActions') });
  const sheet = page.getByRole('dialog', { name: tr('app.moreActions') });
  await more.click();
  await sheet.getByRole('button', { name: tr('language.switch') }).click();
  await sheet.getByRole('option', { name: tr('language.automatic'), selected: true }).waitFor();
  assert.ok(await sheet.evaluate((el) => el.getBoundingClientRect().width <= innerWidth));
  await page.mouse.click(4, 6);
  await sheet.waitFor({ state: 'hidden' });
  await more.click();
  await sheet.getByRole('button', { name: tr('audio.mute') }).click();
  await sheet.waitFor({ state: 'hidden' });
  await more.click();
  await sheet.getByRole('button', { name: tr('audio.unmute') }).waitFor();
  await sheet.getByRole('button', { name: tr('theme.changeColor') }).click();
  await sheet.waitFor({ state: 'hidden' });
  await more.click();
  await sheet.getByRole('button', { name: tr('auth.signOut') }).click();
  await page.locator('#login-nickname').fill('已退出');
});

test('tapping the drawer handle closes it without aborting a pending snap animation', async (t) => {
  const { page } = await player(t, '触摸抽屉', { hasTouch: true });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const more = page.getByRole('button', { name: tr('app.moreActions') });
  const sheet = page.getByRole('dialog', { name: tr('app.moreActions') });
  await more.tap();
  await sheet.getByRole('button', { name: tr('common.close'), exact: true }).tap();
  await sheet.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-haspopup') === 'dialog');
  assert.ok(await more.evaluate((el) => el.matches(':focus-within')));
});

test('language selection persists across the app and login without reloading for the same locale', async (t) => {
  const { page } = await player(t, '界面语言');
  const trigger = page.getByRole('button', { name: tr('language.switch') });
  const menu = page.getByRole('menu', { name: tr('language.switch') });
  const auto = menu.getByRole('menuitemradio', {
    name: tr('language.automaticName', { preference: tr('language.automatic'), language: tr('language.name') }),
    checked: true,
  });
  const saved = () => page.evaluate(() => localStorage.getItem('hifuu_locale'));
  await page.evaluate(() => localStorage.setItem('hifuu_locale', 'unsupported'));
  await page.reload();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await auto.waitFor();
  await menu.getByRole('menuitemradio', { name: tr('language.name'), exact: true }).press('Enter');
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await saved(), 'zh-CN');
  assert.ok(await trigger.evaluate((el) => el.matches(':focus-within')));

  await page.context().clearCookies();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  const nickname = page.locator('#login-nickname');
  await nickname.fill('未保存的昵称');
  await trigger.click();
  await menu.getByRole('menuitemradio', { name: tr('language.name'), exact: true, checked: true }).waitFor();
  await menu.getByRole('menuitemradio', { name: tr('language.automatic') }).click();
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await saved(), null);
  assert.equal(await nickname.inputValue(), '未保存的昵称');
  await trigger.click();
  await auto.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
});

test('language activation does not race a rapid keyboard choice or reopen on trigger dismissal', async (t) => {
  const { page } = await player(t, '连续切换');
  const trigger = page.getByRole('button', { name: tr('language.switch') });
  const menu = page.getByRole('menu', { name: tr('language.switch') });
  for (const reducedMotion of ['reduce', 'no-preference'] as const) {
    await page.emulateMedia({ reducedMotion });
    await trigger.click();
    await menu.waitFor();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    await trigger.click();
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    await trigger.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => localStorage.getItem('hifuu_locale')), 'zh-CN');
    await page.keyboard.press('ArrowUp');
    await menu.getByRole('menuitemradio').last().and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => localStorage.getItem('hifuu_locale')), null);
    await trigger.click();
    await menu.waitFor();
    await page.mouse.click(450, 70);
    await menu.waitFor({ state: 'hidden' });
  }
});

test('blocked language storage reports the failure and keeps the previous choice', async (t) => {
  const { page } = await player(t, '偏好存储');
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { value: undefined });
  });
  await page.reload();
  await page.getByRole('button', { name: tr('language.switch') }).click();
  await page.getByRole('menuitemradio', { name: tr('language.name'), exact: true }).click();
  await page
    .locator('m3e-snackbar:popover-open')
    .filter({ hasText: tr('language.saveFailed') })
    .waitFor();
  await page.getByRole('menuitemradio', { name: tr('language.automatic'), checked: true }).waitFor();
});

async function checkLabel(page: Page, fieldSelector: string, expected: boolean) {
  await page.waitForFunction(
    ({ selector, floating }) => {
      const field = document.querySelector(selector)?.closest('m3e-form-field');
      const label = field?.shadowRoot?.querySelector('.label');
      const control = field?.querySelector('input');
      if (!label || !control) return false;
      const a = label.getBoundingClientRect();
      const b = control.getBoundingClientRect();
      return a.height > 0 && b.height > 0 && a.y + a.height / 2 < b.y === floating;
    },
    { selector: fieldSelector, floating: expected },
  );
}

test('login keeps labels clear through typing, clearing, saved names and native replacement events', async (t) => {
  const nickname = 'LoginFields';
  const { page } = await player(t, nickname);
  await page.context().clearCookies();
  await page.evaluate((name) => localStorage.setItem('hifuu_last_nickname', name), nickname);
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({
      json: { ok: true, data: { user: null, passcodeRequired: true } },
    }),
  );
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await page.goto('/?key=ignored&keep=1');
  const passcode = page.locator('#login-group-passcode');
  assert.equal(await passcode.inputValue(), '');
  assert.equal(new URL(page.url()).search, '?keep=1');
  await page.goto('/?keep=2#key=synthetic');
  assert.equal(await passcode.inputValue(), 'synthetic');
  assert.equal(new URL(page.url()).hash, '');
  await page.unroute('**/api/auth/session');
  assert.ok(requested.every((url) => !url.includes('check-nickname')));
  await page.locator('#root').getByText(tr('auth.prefilledPasscode'), { exact: true }).waitFor();
  await checkLabel(page, '#login-group-passcode', true);
  await passcode.clear();
  await passcode.blur();
  await page.locator('#root').getByText(tr('auth.passcodePlaceholder'), { exact: true }).waitFor();
  await checkLabel(page, '#login-group-passcode', false);
  await passcode.fill('synthetic-edit');
  await passcode.blur();
  await checkLabel(page, '#login-group-passcode', true);
  const login = page.locator('#login-nickname');
  await login.waitFor();
  assert.equal(await login.inputValue(), nickname);
  await checkLabel(page, '#login-nickname', true);
  await login.clear();
  await login.blur();
  await checkLabel(page, '#login-nickname', false);
  await login.pressSequentially(nickname);
  await login.blur();
  await checkLabel(page, '#login-nickname', true);
  const pin = page.locator('#login-pin');
  await pin.fill('２468');
  assert.equal(await pin.inputValue(), '2468');
  await pin.clear();
  await pin.blur();
  await checkLabel(page, '#login-pin', false);
  // Simulate a password manager replacing an unfocused input via the native setter.
  await pin.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '2468');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await checkLabel(page, '#login-pin', true);
  const request = page.waitForRequest('**/api/auth/login');
  await page.locator('#login-submit-btn').click();
  assert.equal((await request).postDataJSON().groupPasscode, 'synthetic-edit');
  await page.locator('.home-layout').waitFor();
  assert.equal(new URL(page.url()).searchParams.has('key'), false);
});

async function expectExposedPackActions(page: Page) {
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  for (const id of ['draw-single', 'draw-batch']) {
    assert.ok(
      await page.locator(`#${id}`).evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return !!hit && element.contains(hit);
      }),
      id,
    );
  }
}

test('signing in on a phone leaves the two pack actions exposed immediately', async (t) => {
  const nickname = '小屏玩家';
  const { page } = await player(t, nickname, { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().clearCookies();
  await page.goto('/');
  await page.locator('#login-nickname').fill(nickname);
  await page.locator('#login-pin').fill('2468');
  await page.locator('#login-submit-btn').click();
  await expectExposedPackActions(page);
  await page
    .locator('.app-top-bar [slot="subtitle"]')
    .filter({ hasText: tr('auth.welcomeBack', { name: nickname }) })
    .waitFor();
  await page.locator('#draw-single').tap();
  await page.locator('.draw-stack').waitFor();
});

test('a day away restores six base packs without a separate sign-in grant', async (t) => {
  const { page, ctx, userUin } = await player(t, '离线补给', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const id = ctx.seed.packs.find((pack) => pack.isFreeBase)!.id;
  ctx.sqlite.prepare('UPDATE user_packs SET quantity = 0 WHERE user_uin = ? AND pack_id = ?').run(userUin, id);
  ctx.sqlite
    .prepare('UPDATE users SET base_regen_at = ? WHERE uin = ?')
    .run(Math.floor(Date.now() / 1000) - 6 * BASE_REGEN_INTERVAL_SEC, userUin);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expectExposedPackActions(page);
    await page
      .locator('.app-top-bar [slot="subtitle"]')
      .filter({ hasText: tr('nav.drawDescription') })
      .waitFor();
    assert.equal(
      ctx.sqlite.prepare('SELECT quantity FROM user_packs WHERE user_uin = ? AND pack_id = ?').pluck().get(userUin, id),
      6,
    );
  }
});

test('gift entry clears its label and both pickers render, open, choose and return focus', async (t) => {
  const { page, ctx, userUin } = await player(t, 'GiftFields');
  const { id, serial } = ctx.seed.cards[0]!;
  const [code] = await ctx.mintCopies(userUin, id, 2);
  await nav(page, tr('nav.gifts')).click();
  const input = page.locator('#gift-redeem-input');
  const clear = page.locator('#gift-redeem-clear-btn');
  const width = await input.evaluate((el) => el.clientWidth);
  assert.equal(await clear.isVisible(), false);
  await input.fill('TEST');
  await input.blur();
  await checkLabel(page, '#gift-redeem-input', true);
  assert.equal(await input.evaluate((el) => el.clientWidth), width);
  await clear.click();
  assert.ok(await input.evaluate((el) => el.matches(':focus')));
  assert.equal(await clear.isVisible(), false);
  assert.equal(await input.inputValue(), '');
  await input.blur();
  await checkLabel(page, '#gift-redeem-input', false);
  for (const [selector, value] of [
    ['#gift-pack-card', id],
    ['#gift-pack-instance', code],
  ] as const) {
    const field = page.locator(selector);
    await field.click();
    const panel = page.locator('.gift-picker-dialog[open]');
    const option = panel.locator(`button[value="${value}"]`);
    if (selector === '#gift-pack-card') {
      assert.ok((await option.locator('.gift-option-detail').innerText()).includes(formatCardSerial(serial)));
      assert.equal(await option.locator('m3e-shape').count(), 1);
    }
    await option.click();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await field.evaluate((el) => Reflect.get(el, 'value')), value);
    await field.focus();
    await page.keyboard.press('Enter');
    await panel.waitFor();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.ok(await field.evaluate((el) => el.matches(':focus-within')));
  }
});

test('market cards expose focus and selection through the public controls and respect reduced motion', async (t) => {
  const { page } = await player(t, 'MarketFocus');
  const market = nav(page, tr('nav.market'));
  await market.click();
  const card = page.locator('.market-showcase .market-pack-card[aria-pressed=false]:not([aria-disabled=true])').first();
  await card.focus();
  const heading = card.locator('m3e-heading[variant=title][size=medium]');
  assert.equal(
    await heading.evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.lineHeight) / parseFloat(style.fontSize);
    }),
    1.5,
  );
  assert.ok(await card.evaluate((el) => el.matches(':focus-within')));
  assert.equal(await card.evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.keyboard.press('Space');
  const selected = page.locator('.market-showcase .market-pack-card[aria-pressed=true]').first();
  await selected.waitFor();
  assert.match(await selected.evaluate((el) => getComputedStyle(el).transitionProperty), /background-color/);
  const tooltip = page.locator('m3e-tooltip').filter({ hasText: tr('nav.expand') });
  await page.locator('#rail-toggle-btn').hover();
  await tooltip.locator(':popover-open').waitFor();
  await page.keyboard.press('Escape');
  await tooltip.locator(':popover-open').waitFor({ state: 'hidden' });
});

test('gift pickers page large inventories and filter names and instance codes with a keyboard or touch', async (t) => {
  const { page, ctx, userUin } = await player(t, 'GiftPicker', { hasTouch: true });
  const choices = ctx.seed.cards.toSorted((a, b) => a.serial - b.serial);
  const target = choices.at(-1)!;
  for (const { id } of choices) await ctx.mintCopies(userUin, id, 2);
  const [code] = await ctx.mintCopies(userUin, target.id, 24);
  assert.ok(code);
  await nav(page, tr('nav.gifts')).click();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('#gift-pack-card').tap();
  const dialog = page.locator('.gift-picker-dialog[open]');
  const list = dialog.locator('.gift-picker-options button');
  const search = dialog.locator('input');
  await list.last().waitFor();
  assert.equal(await list.count(), 20);
  await list.last().tap();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('#gift-pack-card').tap();
  const current = dialog.locator('button[aria-current]');
  await current.waitFor();
  assert.equal(await current.getAttribute('value'), choices[19]!.id);
  const position = await current.evaluate((item) => {
    const row = item.getBoundingClientRect();
    const listBox = item.closest('ol')!.getBoundingClientRect();
    return { above: row.top - listBox.top, below: listBox.bottom - row.bottom };
  });
  assert.ok(position.above >= -1 && position.below >= -1, `restore the current choice ${JSON.stringify(position)}`);
  await dialog.getByRole('button', { name: tr('common.nextPage') }).tap();
  await dialog.locator(`button[value="${target.id}"]`).waitFor();
  assert.equal(await list.count(), choices.length - 20);
  await search.fill('unavailable test name');
  await dialog.getByText(tr('gifts.noResults')).waitFor();
  await search.fill(formatCardSerial(target.serial));
  await list.first().waitFor();
  assert.equal(await list.count(), 1);
  await search.press('ArrowDown');
  assert.equal(await list.first().evaluate((el) => el.matches(':focus')), true);
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 640, height: 280 });
  await page.locator('#gift-pack-instance').tap();
  await search.fill(code.toLowerCase());
  await list.first().waitFor();
  assert.equal(await list.count(), 1);
  const box = await list.first().boundingBox();
  assert.ok(box && box.height >= 48 && box.x >= 0 && box.y >= 0 && box.y + box.height <= 280, JSON.stringify(box));
  await list.first().tap();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#gift-pack-instance').getAttribute('value'), code);
  await page.getByText(tr('gifts.currentInstance', { code })).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 640);
});
