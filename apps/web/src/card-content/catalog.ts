import type { ShapeName } from '@m3e/react/shape';
import type { MessageKey } from '../i18n/catalog.js';

interface RarityAppearance {
  message: Extract<MessageKey, `card.rarity.${string}`>;
  token: string;
  shape: ShapeName;
}

const touhouRarities = new Map<string, RarityAppearance>([
  ['E', { message: 'card.rarity.E', token: 'e', shape: 'pill' }],
  ['N', { message: 'card.rarity.N', token: 'n', shape: 'square' }],
  ['H', { message: 'card.rarity.H', token: 'h', shape: 'sunny' }],
  ['L', { message: 'card.rarity.L', token: 'l', shape: '12-sided-cookie' }],
]);

const touhouKinds = new Map<string, Extract<MessageKey, `card.kind.${string}`>>([
  ['character', 'card.kind.character'],
  ['spell', 'card.kind.spell'],
]);

export function rarityAppearance(rarity: string) {
  const appearance = touhouRarities.get(rarity);
  if (!appearance) throw new RangeError(`Unregistered rarity ${rarity}`);
  return appearance;
}

export function kindMessage(kind: string) {
  const message = touhouKinds.get(kind);
  if (!message) throw new RangeError(`Unregistered card kind ${kind}`);
  return message;
}
