import type { SeedBundle } from '@hifuu/shared';
import { letterSeed } from './chronicle.js';

export function extraSeed(source: SeedBundle, count = 2): SeedBundle {
  const seed = structuredClone(letterSeed(source));
  seed.packs.find((p) => p.id === 'wish')!.starterQuantity = 32;
  for (let n = 1; n <= count; n++) {
    const uin = `extra-member-${n}`;
    const name = `来客${n}`;
    seed.members.push({ uin, displayName: name, role: 'member', isBot: true });
    seed.cards.push({
      id: `extra-card-${n}`,
      serial: 1_000_000_009 + 10 * n,
      kind: 'character',
      memberUin: uin,
      name,
      summary: `未寄出的回信${n}`,
      rarity: 'L',
      score: 7000,
      tags: ['extra-only'],
      appearance: n === 1 ? { composition: 'th07', plate: 'spring-reply' } : { composition: 'th07' },
      extra: {
        number: n,
        when: { type: 'wish-mention', packId: 'wish', name, aliases: [`/问签${n}`] },
        reply: `信已送达${n}`,
      },
      archive: { commentaries: { omikuji: 'test', omikujiFortune: '吉' } },
    });
  }
  return seed;
}
