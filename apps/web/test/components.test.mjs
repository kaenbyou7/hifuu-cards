import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let vite;
let PendingReceipt;
let LevelChestButton;

before(async () => {
  vite = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ PendingReceipt } = await vite.ssrLoadModule('/src/components/PendingReceipt.tsx'));
  ({ LevelChestButton } = await vite.ssrLoadModule('/src/components/LevelChestButton.tsx'));
});
after(async () => vite?.close());

const renderReceipt = (operation, startedAt = Date.now()) =>
  renderToStaticMarkup(
    createElement(PendingReceipt, {
      summary: '<星图>',
      operation,
      startedAt,
      busy: false,
    }),
  );
test('pending results only offer a lookup until checked and only dismissal after expiry', () => {
  const draw = { kind: 'draw', count: 3 };
  const active = renderReceipt(draw);
  assert.match(active, /&lt;星图&gt;/);
  assert.match(active, /查询上次抽卡结果/);
  const gift = renderReceipt({ kind: 'gift', hasActiveCode: true });
  assert.match(gift, /已有待领取的赠卡码/);
  assert.match(gift, /查询赠卡码是否已生成/);
  const expired = renderReceipt(draw, 0);
  assert.match(expired, /已超过查询时限/);
  assert.match(expired, /已核对，关闭提示/);
  for (const html of [active, gift, expired]) assert.equal(html.match(/<m3e-button\b/g)?.length, 1);
});

const renderChest = (count, busy = false) => renderToStaticMarkup(createElement(LevelChestButton, { count, busy }));

test('the reward button stays mounted but inert when empty and caps only its visual count', () => {
  assert.match(renderChest(0), /data-visible="false" inert=""/);
  assert.match(renderChest(0, true), /data-visible="true"/);
  const many = renderChest(101);
  assert.doesNotMatch(many, /\binert=/);
  assert.match(many, /领奖 ×99\+/);
  assert.match(many, /领取全部 101 份升级奖励/);
});
