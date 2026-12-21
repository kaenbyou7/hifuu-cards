import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { CARD_CODE_ALPHABET, CARD_INSTANCE_CODE_LENGTH, formatCardInstanceCode } from '@hifuu/shared';
import {
  buildSyntheticSeedBundle,
  type CatalogFixture,
  createIsolatedTestContext,
  writeSyntheticMedia,
} from '../helpers/harness.js';

const scales = {
  small: { members: 120, cards: 1200, players: 100, unique: 360, concurrent: 20 },
  large: { members: 1000, cards: 10000, players: 500, unique: 1000, concurrent: 100 },
  xl: { members: 2000, cards: 40000, players: 1000, unique: 2500, concurrent: 100 },
};
export const flag = { type: 'boolean', default: false } as const;
export const scaleOptions = { large: flag, xl: flag, varied: flag };

export function benchmarkScale({ large, xl, varied }: { large: boolean; xl: boolean; varied: boolean }) {
  assert(!(large && xl), 'Choose either --large or --xl');
  return { ...(xl ? scales.xl : large ? scales.large : scales.small), varied };
}
export type Scale = ReturnType<typeof benchmarkScale> & { goal?: 'members' | 'album' };
export const completionGoalId = 'benchmark_completion';

// A control with consecutive IDs compresses unusually well. This second
// corpus keeps the same cardinalities but mixes reproducible opaque IDs,
// longer text, sparse hints, CJK, emoji and nonidentical dialogue.
function opaqueId(prefix: string, n: number) {
  return prefix + createHash('sha256').update(prefix).update(String(n)).digest('base64url').slice(0, 22);
}
function verse(n: number) {
  const symbols =
    '月雾钟石书叶塘云渡列茶果影塔海虹橘桥绳路砚冰落草蒲月见炉台舟幕花衣溪岬梅川梅羽环城木汤灯水雪兔鹿笛星枝钥蝶樱色雨庭纸门砂天屏镜夜风巷船';
  return Array.from(createHash('sha256').update(String(n)).digest(), (byte) =>
    symbols.charAt(byte % symbols.length),
  ).join('');
}

export function makeCatalog(scale: Scale) {
  const seed = buildSyntheticSeedBundle();
  seed.groupCode = 'synthetic-scale';
  const initialMembers = seed.members.length;
  for (let i = initialMembers; i < scale.members; i++) {
    const uin = scale.varied ? opaqueId('m-', i) : `member-${i}`;
    seed.members.push({
      uin,
      displayName: scale.varied ? verse(i).slice(0, 3 + (i % 9)) : `观测员 ${i}`,
      role: 'member',
      isBot: i % 37 === 0,
      ...(scale.varied ? { avatarPath: `${uin}.webp` } : {}),
    });
    for (let j = 1; j <= 5; j++) {
      const peer = seed.members[i - j];
      assert(peer);
      seed.bonds.push({
        uinA: uin,
        uinB: peer.uin,
        weight: (i * j) % 500,
      });
    }
  }
  // Keep the original examples intact. Spread one character per added
  // member among the spells so progress never measures a five-person roster
  // on a 40,000-card varied catalog.
  const firstGenerated = seed.cards.length;
  const added = scale.members - initialMembers;
  assert(added >= 0 && scale.cards - firstGenerated >= added);
  const step = Math.floor((scale.cards - firstGenerated) / Math.max(1, added));
  let nextMember = initialMembers;
  while (seed.cards.length < scale.cards) {
    const n = seed.cards.length;
    const template = seed.cards[6 + (n % 16)];
    const character = scale.varied && nextMember < scale.members && (n + 1 - firstGenerated) % step === 0;
    const member = seed.members[character ? nextMember++ : n % seed.members.length];
    assert(template && member);
    const id = scale.varied ? opaqueId('c-', n) : `card-${n}`;
    const record = `合成记录 ${n} · ${member.displayName}`;
    const caption = scale.varied ? verse(n) : '';
    seed.cards.push({
      ...template,
      ...(character ? { kind: 'character' as const, isMemberCard: true, mediaPath: null } : {}),
      id,
      serial: n + 1,
      name: scale.varied ? caption.slice(0, 2 + (n % 12)) : record,
      ...(scale.varied
        ? {
            subtitle: `「${caption.slice(10, 20)}」 #${n}`,
            summary: `${record} · ${caption}，${verse(-n)}。🍊`,
            unlockHint: n % 4 === 0 ? `「${caption.slice(4, 20)}」` : undefined,
          }
        : {}),
      memberUin: member.uin,
      coOwnerUins: [],
      archive: {
        dialogue: scale.varied
          ? [0, 1, 2, 3].map((turn) => ({
              sender: member.displayName,
              text: `${turn} · ${verse(n + turn * scale.cards)}。${turn === 2 ? '🌙' : ''}`,
            }))
          : [{ sender: member.displayName, text: record.repeat(12) }],
      },
    });
    seed.keywords.push({ keyword: `标签${n % 97}`, cardId: id });
  }
  if (scale.varied) assert.equal(nextMember, scale.members);
  // The default fixture's two goals can both unlock on the first draw.
  // Exercise accounts that still need progress on every subsequent draw.
  if (scale.goal) {
    const reward = seed.achievements[0];
    assert(reward);
    const album = scale.goal === 'album';
    const count = album
      ? seed.cards.length
      : new Set(seed.cards.filter((card) => card.isMemberCard).map((card) => card.memberUin)).size;
    seed.achievements.push({
      ...reward,
      id: completionGoalId,
      title: album ? '图鉴集齐' : '全员到齐',
      description: album ? '点亮全部编号。' : '收集每位成员的角色卡。',
      rule: { type: album ? 'unique_cards_gte' : 'unique_members_gte', count },
    });
  }
  return seed;
}

// A reversible shuffle on the 30-bit code space avoids unrealistically
// compressible sequential codes without keeping five million keys in a Set.
// Each xor-shift and odd multiplication permutes the power-of-two range.
const capacity = CARD_CODE_ALPHABET.length ** CARD_INSTANCE_CODE_LENGTH;
function shuffled(n: number) {
  const mask = capacity - 1;
  const a = Math.imul(n ^ (n >>> 12), 0x45d9f3b) & mask;
  const b = Math.imul(a ^ (a >>> 11), 0x119de1f3) & mask;
  return b ^ (b >>> 13);
}

function code(n: number) {
  let body = '';
  for (let j = 0; j < CARD_INSTANCE_CODE_LENGTH; j++) {
    body = CARD_CODE_ALPHABET.charAt(n % CARD_CODE_ALPHABET.length) + body;
    n = Math.floor(n / CARD_CODE_ALPHABET.length);
  }
  assert.equal(n, 0);
  return formatCardInstanceCode(body);
}

export const startingPacks = 300;

async function createScaleFixture(scale: Scale, cardsPerPack: number, catalog?: CatalogFixture) {
  assert.equal(capacity, 2 ** 30);
  const plannedCopies = scale.players * scale.unique * 2;
  assert.ok(plannedCopies <= capacity);
  const seed = catalog?.seed ?? makeCatalog(scale);
  const base = seed.packs.find((pack) => pack.id === 'base');
  assert(base);
  base.cardsPerPack = cardsPerPack;
  const start = performance.now();
  const ctx = await createIsolatedTestContext({
    catalog: catalog ?? { seed, writeMedia: (dir) => writeSyntheticMedia(dir, seed) },
  });
  const { sqlite } = ctx;
  const { sessionDigest } = await import('../../src/middleware/auth.js');
  try {
    assert.equal(sqlite.prepare('SELECT count(*) FROM card_templates').pluck().get(), scale.cards);
    const loaded = performance.now();
    const player = sqlite.prepare(
      'INSERT INTO users (uin, display_name, pin_hash, created_at, base_regen_at) VALUES (?, ?, ?, ?, ?)',
    );
    const session = sqlite.prepare('INSERT INTO sessions (id, user_uin, created_at, expires_at) VALUES (?, ?, ?, ?)');
    const pack = sqlite.prepare('INSERT INTO user_packs (user_uin,pack_id,quantity) VALUES (?,?,?)');
    const unlock = sqlite.prepare('INSERT INTO user_cards (user_uin,card_id,first_obtained_at) VALUES (?,?,?)');
    const instance = sqlite.prepare(
      'INSERT INTO card_instances (code, card_id, owner_uin, created_at) VALUES (?, ?, ?, ?)',
    );
    const now = Math.floor(Date.now() / 1000);
    let copies = 0;
    // Bulk synthetic setup shuffles the primary key across millions of rows.
    // Keep more of that index in this generator only. The actual server uses
    // a separate process and its unchanged production page cache.
    const pageCache = sqlite.pragma('cache_size', { simple: true });
    if (scale.varied) sqlite.pragma('cache_size = -196608'); // 192 MiB
    const players = sqlite
      .transaction(() => {
        const accounts = Array.from({ length: scale.players }, (_, index) => {
          const uin = `synthetic-${index}`;
          const token = randomBytes(32).toString('hex');
          player.run(uin, uin, 'disabled', now, now);
          session.run(sessionDigest(token), uin, now, now + 3600);
          for (const id of ['base', 'special_keyword', 'special_bond']) pack.run(uin, id, startingPacks);
          for (let k = 0; k < scale.unique; k++) {
            const card = seed.cards[(index * 41 + k * 13) % scale.cards];
            assert(card);
            // Stable batches mimic a history of pulls over time. The original
            // ordered fixture remains available for historical comparisons.
            const obtainedAt = now - 2 - (scale.varied ? Math.floor((scale.unique - k - 1) / 5) * 73 : 0);
            for (let delta = 0; delta < 2; delta++) {
              const copy = copies++;
              instance.run(code(scale.varied ? shuffled(copy) : copy), card.id, uin, obtainedAt + delta);
            }
            unlock.run(uin, card.id, obtainedAt);
          }
          return { uin, cookie: `hifuu_session=${token}` };
        });
        sqlite.exec(`INSERT INTO pull_logs(user_uin, pack_id, card_id, rarity, created_at)
        SELECT i.owner_uin, 'base', i.card_id, c.rarity, i.created_at
        FROM card_instances i JOIN card_templates c ON c.id=i.card_id`);
        return accounts;
      })
      .immediate();
    assert.equal(copies, plannedCopies);
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    if (scale.varied) {
      sqlite.pragma(`cache_size = ${String(pageCache)}`);
      sqlite.pragma('shrink_memory');
    }
    console.log(
      JSON.stringify({
        ...scale,
        cardsPerPack,
        copies,
        catalogMs: Math.round(loaded - start),
        inventoryMs: Math.round(performance.now() - loaded),
        fixturePeakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
      }),
    );
    return { ...ctx, players, copies };
  } catch (error) {
    await ctx.cleanup();
    throw error;
  }
}

export async function serveScaleFixture(scale: Scale, cardsPerPack = 5, catalog?: CatalogFixture) {
  const fixture = await createScaleFixture(scale, cardsPerPack, catalog);
  const host = fork(new URL('./scale-host.mjs', import.meta.url), { execArgv: ['--max-old-space-size=512'] });
  const closed = once(host, 'exit');
  async function close() {
    if (host.connected) host.disconnect();
    try {
      const [status] = await closed;
      assert.equal(status, 0);
    } finally {
      await fixture.cleanup();
    }
  }
  try {
    const [port] = await Promise.race([once(host, 'message'), closed.then(() => [])]);
    assert(typeof port === 'number' && port > 0);
    return { ...fixture, origin: `http://127.0.0.1:${port}`, close };
  } catch (error) {
    await close();
    throw error;
  }
}
