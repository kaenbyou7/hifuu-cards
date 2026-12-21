import { SCHEMA_VERSION } from '../../src/db/version.js';
// Local, synthetic exhibition only. Load the real server after setting all paths.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAdaptorServer } from '@hono/node-server';
import { writeDemoArt } from './art.js';
import { DEMO_GROUP, demoBundle } from './catalog.js';

const root = resolve(
  process.env.HIFUU_DEMO_ROOT ||
    join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'hifuu-cards-demo'),
  `tsukiwatari-v${SCHEMA_VERSION}`,
);
const marker = join(root, '.local-demo');
const database = join(root, 'gacha.sqlite');
const nickname = '测试';
const pin = '1234';
const port = Number(process.env.HIFUU_DEMO_PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('HIFUU_DEMO_PORT 无效');
if (!existsSync(new URL('../../../web/dist/index.html', import.meta.url))) throw new Error('请先运行 pnpm build');
if (!existsSync(root)) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileSync(marker, DEMO_GROUP, { flag: 'wx' });
}
if (!existsSync(marker) || readFileSync(marker, 'utf8') !== DEMO_GROUP) {
  throw new Error('此目录并非演示目录，请为 HIFUU_DEMO_ROOT 指定独立位置。');
}
const origin = `http://127.0.0.1:${port}`;
Object.assign(process.env, {
  NODE_ENV: 'test',
  GROUP_PASSCODE: '',
  APP_ORIGIN: origin,
  PORT: String(port),
  DATABASE_PATH: database,
  AVATARS_DIR: join(root, 'avatars'),
  MEMES_DIR: join(root, 'memes'),
});
const { sqlite, ensureSchema } = await import('../../src/db/client.js');
const { importSeedBundle } = await import('../../src/db/import-bundle.js');
const { createApp } = await import('../../src/app.js');
const { createMintBatchTx } = await import('../../src/services/card-inventory.js');
const { addPacksTx } = await import('../../src/db/pack-supply.js');
ensureSchema();
const catalog = sqlite.prepare('SELECT group_code, generated_at FROM catalog WHERE id = 1').get() as
  | { group_code: string; generated_at: string }
  | undefined;
if (catalog && catalog.group_code !== DEMO_GROUP) throw new Error('请将演示库和其他数据集分开。');
const bundle = demoBundle();
// Only the marked synthetic exhibition follows new demo editions. Republishing
// a snapshot keeps the player's inventory, favorite flags and original codes.
if (!catalog || Date.parse(catalog.generated_at) < Date.parse(bundle.generatedAt)) {
  if (!catalog) writeDemoArt(root);
  await importSeedBundle(bundle, { check: true });
  await importSeedBundle(bundle);
}

const app = await createApp();
const ready = await app.request('/api/ready');
if (!ready.ok) throw new Error(`演示库预检失败 ${await ready.text()}`);
const login = await app.request('/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ nickname, pin, allowCreate: true }),
});
if (!login.ok) throw new Error('演示账号登录失败');
const {
  data: { user },
} = await login.json();
const cookie = login.headers.getSetCookie()[0]!.split(';')[0]!;
await app.request('/api/auth/logout', { method: 'POST', headers: { cookie } });

// The player always keeps a last copy, so this sentinel also survives gifts and salvage.
sqlite
  .transaction(() => {
    if (sqlite.prepare('SELECT 1 FROM user_cards WHERE user_uin = ? LIMIT 1').get(user.uin)) return;
    const now = Math.floor(Date.now() / 1000);
    const mint = createMintBatchTx(user.uin);
    for (const card of bundle.cards) {
      const copies = card.serial === 123456 ? 15 : card.serial <= 6 ? 2 : 1;
      for (let i = 0; i < copies; i++) mint(card.id, now - copies + i);
    }
    for (const pack of bundle.packs) {
      const target = pack.isFreeBase ? 12 : 1;
      addPacksTx(user.uin, pack.id, target - (user.packs[pack.id] ?? 0));
    }
    sqlite.prepare('UPDATE users SET shards = 1200, chests = 2, level = 25, xp_cells = 18 WHERE uin = ?').run(user.uin);
  })
  .immediate();

const server = createAdaptorServer({ fetch: app.fetch });
server.listen(port, '127.0.0.1', () => {
  console.log(
    `[demo] ${origin} · ${nickname} / ${pin} · ${bundle.cards.length} 种卡牌 · ${bundle.packs.length} 款卡包`,
  );
  console.log(`[demo] ${root}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    const drained = app.dispose();
    server.close(async () => {
      await drained;
      sqlite.close();
    });
  });
}
