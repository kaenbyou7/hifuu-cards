import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, chooseGiftCard, holdResponse, nav, player } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
type Context = Awaited<ReturnType<typeof player>>['ctx'];

async function issue(ctx: Context, cookie: string, cardId: string, instanceCode: string) {
  const reply = await ctx.submit('/api/gifts/pack', {
    cookie,
    json: { intent: 'submit', cardId, instanceCode },
  });
  assert.equal(reply.status, 201);
  return reply.read('packGift').code;
}

test('pending and resolved gifts page independently and the newest code is only copied on request', async (t) => {
  const { page, userUin, cookie, ctx } = await player(t, '多页赠卡');
  const cardId = ctx.seed.cards[0]!.id;
  const copies = await ctx.mintCopies(userUin, cardId, 32);
  for (const [i, instanceCode] of copies.slice(0, 28).entries()) {
    const code = await issue(ctx, cookie, cardId, instanceCode);
    if (i < 11) assert.equal((await ctx.submit('/api/gifts/cancel', { cookie, json: { code } })).status, 200);
  }
  const clipboard = await page.evaluateHandle(() => {
    const writes: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(value: string) {
          writes.push(value);
        },
      },
    });
    return writes;
  });
  await nav(page, tr('nav.gifts')).click();
  const pending = page.getByRole('navigation', { name: tr('gifts.pendingTitle') });
  const history = page.getByRole('navigation', { name: tr('gifts.historyTitle') });
  const next = `m3e-icon-button[aria-label="${tr('common.nextPage')}"]`;
  const active = page.locator('.gift-code');
  const resolved = page.locator('.gift-page .segmented-list').getByRole('listitem');
  await pending.waitFor();
  assert.equal(await active.count(), 8);
  assert.equal(await resolved.count(), 10);
  await history.locator(next).click();
  assert.equal(await resolved.count(), 1);
  await pending.locator(next).click();
  await pending.locator(next).click();
  assert.equal(await active.count(), 1);
  const withdrawn = await active.locator('code').textContent();
  await button(page, tr('gifts.retract')).click();
  await active.nth(7).waitFor();
  assert.equal(await active.count(), 8);
  assert.ok(!(await active.locator('code').allTextContents()).includes(withdrawn!));
  assert.equal(await resolved.count(), 2);

  await chooseGiftCard(page, cardId);
  const generate = button(page, tr('gifts.generate'));
  const [reply] = await Promise.all([page.waitForResponse('**/api/gifts/pack'), generate.click()]);
  assert.equal(reply.status(), 201);
  const { code } = (await reply.json()).data;
  await active.first().getByText(tr('gifts.lastGenerated')).waitFor();
  assert.equal(await active.first().locator('code').textContent(), code);
  assert.equal(await active.count(), 8);
  assert.equal(await page.locator('#gift-pack-instance').count(), 0);
  assert.equal(await generate.evaluate((el) => el.hasAttribute('disabled')), true);
  assert.deepEqual(await clipboard.jsonValue(), []);
  await button(page, tr('gifts.copySerial')).first().click();
  await active
    .first()
    .locator('m3e-button')
    .filter({ hasText: tr('common.copied') })
    .waitFor();
  assert.deepEqual(await clipboard.jsonValue(), [code]);

  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await button(page, tr('gifts.copySerial')).last().click();
  await active
    .last()
    .getByRole('alert')
    .filter({ hasText: tr('gifts.copyFailed') })
    .waitFor();
  assert.equal(await active.first().locator('code').textContent(), code);
});

test('redeem ignores composition and key repeat, locks other actions, and preserves the next draft', async (t) => {
  const { page, ctx, userUin } = await player(t, '连续领取');
  const sender = await ctx.createPlayer('连续领取赠送方');
  const cardId = ctx.seed.cards[0]!.id;
  const [copy] = await ctx.mintCopies(sender.userUin, cardId, 2);
  const code = await issue(ctx, sender.cookie, cardId, copy!);
  await ctx.mintCopies(userUin, cardId, 3);
  await nav(page, tr('nav.gifts')).click();
  await chooseGiftCard(page, cardId);
  const input = page.locator('#gift-redeem-input');
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/gifts/'))
      requests.push(new URL(request.url()).pathname);
  });
  const fieldWidth = await input.evaluate((el) => el.clientWidth);
  await input.fill('invalid');
  await input.press('Enter');
  await page.locator('#gift-code-error').waitFor();
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  await input.fill(code.toLowerCase().replaceAll('-', ''));
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await input.dispatchEvent('keydown', { key: 'Enter', repeat: true });
  assert.equal(await input.getAttribute('aria-invalid'), 'false');
  assert.deepEqual(requests, []);
  const held = await holdResponse(page, '**/api/gifts/redeem');
  const next = 'HIFUU-2345-6789-ZZZZ';
  try {
    await input.press('Enter');
    assert.equal(await held.committed, 200);
    await page.locator('#gift-pack-card:disabled').waitFor();
    assert.equal(await input.evaluate((el) => el.clientWidth), fieldWidth);
    const redeem = button(page, tr('gifts.redeeming'));
    assert.ok(!(await redeem.ariaSnapshot()).includes(tr('gifts.redeemAction')));
    await input.fill(next);
    await input.press('Enter');
    await button(page, tr('gifts.generate')).dispatchEvent('click');
    await input.press('Enter');
  } finally {
    held.release();
  }
  await page.locator('.gift-view').waitFor();
  await page.locator('#gift-pack-card:enabled').waitFor();
  assert.deepEqual(requests, ['/api/gifts/redeem']);
  assert.equal(await input.inputValue(), next);
});
