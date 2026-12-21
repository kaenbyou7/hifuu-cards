import type { IconName } from '@hifuu/shared';
import { RARITIES, type PackDefinitionDTO, type ShelfTier } from '@hifuu/shared';
import { M3eCard } from '@m3e/react/card';
import { M3eHeading } from '@m3e/react/heading';
import { useId, type CSSProperties } from 'react';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { formats, t } from '../i18n/index.js';
import { kindName, rarityName } from '../i18n/presentation.js';
import { StillPrint } from '../prints/Print.js';

const SHELF_LABEL: Record<ShelfTier, string> = {
  gold: t('market.shelf.gold'),
  purple: t('market.shelf.purple'),
  blue: t('market.shelf.blue'),
  normal: t('market.shelf.normal'),
  special: t('market.shelf.special'),
  base: t('market.shelf.base'),
};

export function formatPackSpec(pack: PackDefinitionDTO): string {
  const base = t('pack.cardsPerPack', { count: pack.cardsPerPack });
  const { filter } = pack;
  const tiers = RARITIES.filter((_, tier) => (pack.weights[tier] ?? 0) > 0);
  if (tiers.length && tiers.length < RARITIES.length) {
    const rarities = formats.list(
      tiers.map((code) => rarityName(code)),
      'disjunction',
    );
    return t('market.packGuaranteed', { base, rarities });
  }
  if (filter.onlyBots) return t('market.packBot', { base });
  if (filter.bondWeighted) return t('market.packBond', { base });
  if (filter.keywordSearch) return t('market.packKeyword', { base });
  if (filter.kinds?.length) {
    const labels = formats.list(filter.kinds.map(kindName), 'disjunction');
    return t('market.packKinds', { base, kinds: labels });
  }
  return base;
}

export function MarketPackCard({
  pack,
  spec,
  action,
  icon,
  busy,
  disabled,
  claimed,
  selected,
  quota,
  onSelect,
}: {
  pack: PackDefinitionDTO;
  spec: string;
  action: string;
  icon: IconName;
  busy: boolean;
  disabled: boolean;
  claimed: boolean;
  selected?: boolean;
  quota?: string;
  onSelect?: (id: string, event: Event) => void;
}) {
  const craft = quota !== undefined;
  const specId = useId();
  const descriptionId = useId();
  const color = claimed
    ? 'var(--md-sys-color-surface-container-low)'
    : craft
      ? 'var(--md-sys-color-surface-container-high)'
      : 'var(--md-sys-color-surface-container)';
  return (
    <M3eCard
      variant="filled"
      actionable={Boolean(onSelect)}
      role={onSelect ? 'button' : undefined}
      aria-pressed={onSelect && !craft ? (selected ? 'true' : 'false') : undefined}
      aria-busy={busy ? 'true' : undefined}
      aria-disabled={onSelect && disabled ? 'true' : undefined}
      aria-describedby={onSelect ? `${specId} ${descriptionId}` : undefined}
      onClick={onSelect && !disabled ? (event) => onSelect(pack.id, event) : undefined}
      className="market-pack-card"
      data-selected={selected || undefined}
      data-shelf={pack.shelf}
      data-claimed={claimed ? 'true' : 'false'}
      style={
        {
          '--m3e-card-shape': 'var(--md-sys-shape-corner-large-increased, 20px)',
          '--m3e-filled-card-container-color': 'transparent',
          backgroundColor: color,
        } as CSSProperties
      }
    >
      <div slot="content" className="market-pack-body">
        <span className="market-sample" data-pack-sample={pack.id}>
          <StillPrint subject={{ kind: 'pack', pack }} />
        </span>
        <div className="space-y-2 min-w-0">
          <M3eHeading variant="title" size="medium" emphasized level={3}>
            {pack.name}
          </M3eHeading>
          <div
            id={specId}
            aria-hidden={onSelect ? 'true' : undefined}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
          >
            <span className="market-shelf-tag">
              <span className="market-shelf-dot" aria-hidden="true" />
              {SHELF_LABEL[pack.shelf]}
            </span>
            <span className="market-pack-spec font-display">{quota ?? spec}</span>
          </div>
          <div id={descriptionId} aria-hidden={onSelect ? 'true' : undefined} className="space-y-1">
            <p className="market-pack-desc">{pack.description}</p>
            {craft && <p className="market-pack-spec">{spec}</p>}
          </div>
        </div>
        <div className="flex items-center justify-end pt-1">
          <span
            className="market-pack-status-pill"
            data-unavailable={!claimed && (!onSelect || (disabled && !busy && !selected)) ? 'true' : undefined}
          >
            <M3Icon name={icon} aria-hidden="true" />
            <span>{action}</span>
          </span>
        </div>
      </div>
    </M3eCard>
  );
}
