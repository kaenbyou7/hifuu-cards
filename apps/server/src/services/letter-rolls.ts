import {
  applyXpGain,
  getRaritySpec,
  getRarityTier,
  NOVELTY_RATE,
  type Anomaly,
  type OpenPackResponse,
  type UserSummaryDTO,
} from '@hifuu/shared';
import type { LetterIndex } from '../db/enclosures.js';
import { DomainError } from '../errors.js';
import type { RolledCard } from './draw-rolls.js';

type Entry = { id: string; rarity: string };
type Reveal = NonNullable<OpenPackResponse['reveals']>[number];

function pick<T>(list: readonly T[] | undefined): T {
  const value = list?.[Math.floor(Math.random() * list.length)];
  if (value === undefined) throw new DomainError('EMPTY_CARD_POOL');
  return value;
}

// Partial Fisher-Yates. Never reorder the shared catalog.
function sample<T>(list: readonly T[], count: number) {
  const pool = list.slice();
  const selected: T[] = [];
  for (let i = 0; i < count; i++) {
    const j = Math.floor(Math.random() * pool.length);
    const value = pool[j];
    const last = pool.pop();
    if (value === undefined || last === undefined) throw new DomainError('EMPTY_CARD_POOL');
    if (j < pool.length) pool[j] = last;
    selected.push(value);
  }
  return selected;
}

function arrange(index: LetterIndex, anomaly: Anomaly, lucky: boolean): { cards: Entry[]; reveal: Reveal } {
  switch (anomaly) {
    case 'gathering': {
      const scene = pick(index.gatherings);
      const actors = sample(scene.owners, 5).map((id) => pick(index.characters.get(id)));
      return { cards: [...actors, scene], reveal: { anomaly } };
    }
    case 'testimony': {
      const events = sample(index.pairs, 3).map((group) => pick(group));
      return {
        cards: [...events.map((pair) => pair.single), ...events.map((pair) => pair.multi)],
        reveal: { anomaly },
      };
    }
    case 'doubles': {
      const front: Entry[] = [];
      const back: Entry[] = [];
      for (const group of sample(index.doubles, 3)) {
        const [a, b] = sample(group, 2);
        if (!a || !b) throw new DomainError('EMPTY_CARD_POOL');
        front.push(a);
        back.unshift(b);
      }
      return { cards: [...front, ...back], reveal: { anomaly } };
    }
    case 'oneDay': {
      const day = pick(index.days);
      const cards = sample(day, 6).toSorted((a, b) => (a.instant ?? 0) - (b.instant ?? 0));
      const date = cards[0]?.date;
      if (!date) throw new DomainError('EMPTY_CARD_POOL');
      return { cards, reveal: { anomaly, date } };
    }
    case 'fortune': {
      const cards = [...sample(index.good, lucky ? 5 : 1), ...sample(index.bad, lucky ? 1 : 5)];
      return { cards: sample(cards, 6), reveal: { anomaly, lucky } };
    }
    case 'nine':
      return { cards: sample(index.nines, 9), reveal: { anomaly } };
  }
}

// Reroll the whole story, never one of its parts. In particular the coin
// toss stays fixed while looking for new cards. Neither pity meter moves.
export function rollLetters(
  user: Pick<UserSummaryDTO, 'level' | 'xpCells' | 'pitySoft' | 'pityHard'>,
  index: LetterIndex,
  anomaly: Anomaly,
  count: number,
  owned: Set<string>,
) {
  const packs: RolledCard[][] = [];
  const reveals: Reveal[] = [];
  let xp = 0;
  for (let i = 0; i < count; i++) {
    const lucky = anomaly === 'fortune' && Math.random() < 0.5;
    let best: ReturnType<typeof arrange> | undefined;
    let score = -1;
    for (let attempt = 0; attempt < 3; attempt++) {
      const story = arrange(index, anomaly, lucky);
      const fresh = story.cards.filter((r) => !owned.has(r.id)).length;
      if (fresh > score) {
        best = story;
        score = fresh;
      }
      if (fresh >= Math.ceil(story.cards.length * NOVELTY_RATE)) break;
    }
    if (!best) throw new DomainError('EMPTY_CARD_POOL');
    reveals.push(best.reveal);
    packs.push(
      best.cards.map(({ id, rarity }) => {
        owned.add(id);
        const spec = getRaritySpec(getRarityTier(rarity));
        xp += spec.xpCharge;
        return { id, spec };
      }),
    );
  }
  const { level, xpCells } = applyXpGain(user.level, user.xpCells, xp);
  return { packs, reveals, progress: { level, xpCells, pitySoft: user.pitySoft, pityHard: user.pityHard } };
}
