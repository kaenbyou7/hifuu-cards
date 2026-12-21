import type { Rarity } from '@hifuu/shared';
import { M3eShape } from '@m3e/react/shape';
import type { CSSProperties } from 'react';
import { rarityName } from '../i18n/presentation.js';
import { rarityAppearance } from './catalog.js';
import './rarity.css';

export function RarityBadge({
  rarity,
  size = 'md',
  showLabel = false,
}: {
  rarity: Rarity;
  size?: 'sm' | 'md';
  showLabel?: boolean;
}) {
  const appearance = rarityAppearance(rarity);
  const label = rarityName(rarity);
  const key = appearance.token;
  const accent = `var(--rarity-${key}-accent)`;
  const onAccent = `var(--rarity-${key}-on-accent)`;
  const badgeBg = `var(--rarity-${key}-badge-bg, ${accent})`;
  const dim = size === 'sm' ? '28px' : '32px';

  return (
    <span className="inline-flex items-center gap-1.5 select-none" title={label}>
      <M3eShape
        name={appearance.shape}
        aria-label={label}
        style={
          {
            '--m3e-shape-size': dim,
            '--m3e-shape-container-color': accent,
          } as CSSProperties
        }
      >
        <span
          className="font-display flex h-full w-full items-center justify-center leading-none tracking-tight"
          style={{
            fontSize: 'var(--md-sys-typescale-emphasized-label-small-font-size, 0.6875rem)',
            fontWeight: 'var(--md-sys-typescale-emphasized-label-small-font-weight, 700)',
            color: onAccent,
            background: badgeBg,
          }}
        >
          {rarity}
        </span>
      </M3eShape>
      {showLabel && <span className="font-display m3-label-medium-emphasized tracking-wide">{label}</span>}
    </span>
  );
}
