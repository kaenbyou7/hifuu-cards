import { CompositionSchema, RARITIES, type SeedBundle } from '@hifuu/shared';
import { chronicleAchievements, chroniclePacks } from '../../src/db/chronicle.js';

export function letterSeed(source: SeedBundle): SeedBundle {
  const owners = source.members.map((row) => row.uin);
  const plates = CompositionSchema.options;
  const cards = Array.from({ length: 126 }, (_, i): SeedBundle['cards'][number] => {
    const character = i < 10;
    const group = i % 3;
    const memberUin = owners[Math.floor(i / 3) % 5]!;
    const others = owners.filter((id) => id !== memberUin);
    return {
      id: `fixture-${i}`,
      serial: i + 1,
      kind: character ? 'character' : 'spell',
      memberUin,
      coOwnerUins: character || group === 0 ? [] : group === 1 ? others.slice(0, 1) : others,
      eventId: character ? undefined : `scene-${Math.floor(i / 3)}`,
      name: `Print ${i}`,
      summary: '',
      score: 1,
      tags: [],
      rarity: RARITIES[i % RARITIES.length]!,
      appearance: { composition: plates[i % plates.length] },
      archive: {
        occurredAt:
          i === 11
            ? '2022-12-31T15:59:59Z'
            : i === 12
              ? '2022-12-31T16:00:00Z'
              : i === 13
                ? '2022-12-31T20:00:00Z'
                : new Date(Date.parse('2023-01-02T01:00:00Z') + i * 60000).toISOString(),
        dialogue: i === 20 ? Array.from({ length: 10 }, () => ({ sender: 'A', text: 'hello' })) : undefined,
        commentaries: { omikuji: 'fixture', omikujiFortune: ['吉', '大凶', '平', '特殊'][i % 4] },
      },
    };
  });
  // Give all five members exactly two distinct portraits.
  for (const [i, card] of cards.slice(0, 10).entries()) card.memberUin = owners[i % 5]!;
  return { ...source, cards, packs: chroniclePacks, achievements: chronicleAchievements, keywords: [] };
}
