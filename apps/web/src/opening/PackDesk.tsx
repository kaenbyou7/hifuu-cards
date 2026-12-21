import {
  BASE_REGEN_CAP,
  CompositionSchema,
  type Composition,
  MAX_PACK_KEYWORD_LENGTH,
  normalizeSearchTerm,
  formatMention,
  MAX_PACKS_PER_OPEN,
  type PackDefinitionDTO,
} from '@hifuu/shared';
import { M3eSuggestionChip } from '@m3e/react/chips';
import { M3eButton } from '@m3e/react/button';
import { M3eFormField } from '@m3e/react/form-field';
import { M3eIconButton } from '@m3e/react/icon-button';
import { M3eMenu, M3eMenuItemRadio, M3eMenuTrigger } from '@m3e/react/menu';
import { M3eSplitButton } from '@m3e/react/split-button';
import { useDeferredValue, useRef, useState, type Ref } from 'react';
import { ExpressiveButton, M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { SelectField } from '../components/m3/SelectField.js';
import { t } from '../i18n/index.js';
import { isPackAvailable } from '../i18n/presentation.js';
import { PackPrint, type Touch } from '../prints/Print.js';
import { usePrintGesture } from '../prints/gesture.js';
import type { Unwrap } from '../prints/motion.js';
import './opening.css';

const COMMIT_DISTANCE = 0.38;
type Props = {
  insertRef: Ref<HTMLSpanElement>;
  pack: PackDefinitionDTO;
  sleeve: PackDefinitionDTO;
  onPaint: (id: string) => void;
  quantity: number;
  progress?: { done: number; total: number };
  alternatives: number;
  onBrowse: () => void;
  disabled: boolean;
  phase: Unwrap;
  onOpen: (count: number, keyword?: string) => void;
  onReplay?: () => void;
  composition: Composition;
  onComposition: (value: Composition) => void;
  keyword: string;
  onKeyword: (value: string) => void;
};

export function PackDesk({
  insertRef,
  pack,
  sleeve,
  onPaint,
  quantity,
  alternatives,
  progress,
  onBrowse,
  disabled,
  phase,
  onOpen,
  onReplay,
  keyword,
  onKeyword,
  composition,
  onComposition,
}: Props) {
  const sheet = useRef<Touch>(null);
  const input = useRef<HTMLInputElement>(null);
  const [pull, setPull] = useState<'idle' | 'short' | 'ready'>('idle');
  const tearing = pull !== 'idle';
  const opening = phase !== 'sealed';
  const switching = sleeve.id !== pack.id;
  const available = isPackAvailable(pack);
  const suggest = (!available || !quantity) && alternatives > 0;
  const ready = !disabled && !switching && !opening && available && quantity > 0;
  const [batch, setBatch] = useState<{ id: string; size: number }>();
  const availableCount = Math.min(quantity, BASE_REGEN_CAP);
  const sizes = Array.from({ length: Math.ceil(availableCount / MAX_PACKS_PER_OPEN) }, (_, i) =>
    Math.min(availableCount, (i + 1) * MAX_PACKS_PER_OPEN),
  );
  const count =
    batch?.id === pack.id && sizes.includes(batch.size) ? batch.size : Math.min(MAX_PACKS_PER_OPEN, quantity);
  const pilgrimage = pack.filter.theme === 'pilgrimage';
  const inscription = useDeferredValue(
    sleeve.filter.keywordSearch
      ? keyword.trim()
      : sleeve.filter.theme === 'pilgrimage'
        ? t(`work.${composition}`)
        : undefined,
  );
  const term = pack.filter.keywordSearch ? keyword.trim() || undefined : undefined;
  const folded = term && normalizeSearchTerm(term);
  const mention =
    folded &&
    pack.mentions?.find(({ name, aliases }) =>
      [name, ...(aliases ?? [])].some((alias) => normalizeSearchTerm(alias) === folded),
    );
  const single = () => {
    if (ready) onOpen(1, term);
  };
  const release = () => {
    setPull('idle');
    sheet.current?.peel(0, 1);
  };
  const binding = usePrintGesture(sheet, {
    disabled: !ready,
    onTap: single,
    onDrag: (distance) => {
      setPull(Math.abs(distance) >= COMMIT_DISTANCE ? 'ready' : 'short');
      sheet.current?.peel(Math.min(0.94, Math.abs(distance) * 1.36), distance);
    },
    onRelease: (distance) => {
      if (Math.abs(distance) < COMMIT_DISTANCE) {
        release();
        return;
      }
      sheet.current?.peel(Math.min(0.94, Math.abs(distance) * 1.36), distance);
      setPull('idle');
      single();
    },
    onCancel: release,
  });
  return (
    <section
      className="opening-desk m3e-surface-panel"
      data-wish={!!pack.filter.keywordSearch || pilgrimage}
      data-phase={phase}
      aria-label={t('pack.openNamed', { pack: pack.name })}
      aria-busy={opening || switching}
    >
      <div className="wrapper-space">
        <button
          type="button"
          className="print-target sealed-pack"
          {...binding}
          aria-label={t('pack.openNamed', { pack: pack.name })}
          disabled={!ready}
          data-wrap={phase}
        >
          <PackPrint
            inscription={inscription}
            ref={sheet}
            pack={sleeve}
            onPaint={onPaint}
            phase={phase}
            insertRef={insertRef}
          />
        </button>
      </div>
      <output className="pack-hint m3-body-medium">
        {opening
          ? progress
            ? t('draw.batchProgress', progress)
            : t('pack.opening')
          : suggest
            ? t('pack.otherAvailable', { count: alternatives })
            : !available
              ? t('errors.emptyCardPool')
              : quantity === 0
                ? t('pack.empty')
                : tearing
                  ? t(pull === 'ready' ? 'pack.releaseHint' : 'pack.pullHint')
                  : t('pack.tearHint')}
      </output>
      <div className="desk-controls">
        {pilgrimage && !suggest && (
          <SelectField
            className="work-picker"
            label={t('pack.composition')}
            value={composition}
            disabled={disabled || opening}
            onChange={(value) => onComposition(CompositionSchema.parse(value))}
            options={CompositionSchema.options.map((work) => ({ value: work, label: t(`work.${work}`) }))}
          />
        )}
        {pack.filter.keywordSearch && !suggest && (
          <M3eFormField className="wish-field" variant="outlined" hideSubscript="never">
            <label slot="label" htmlFor="wish-input">
              {t('pack.keyword')}
            </label>
            <M3Icon name="search" slot="prefix" />
            <input
              ref={input}
              id="wish-input"
              type="text"
              maxLength={MAX_PACK_KEYWORD_LENGTH}
              value={keyword}
              onChange={(event) => onKeyword(event.currentTarget.value)}
              disabled={disabled || opening}
            />
            <span slot="hint">{t('pack.keywordHelp')}</span>
          </M3eFormField>
        )}
        {mention && !suggest && (
          <M3eSuggestionChip
            className="ui-arrive wish-mention"
            disabled={disabled || opening}
            onClick={() => {
              onKeyword(formatMention(mention.name));
              input.current?.focus();
            }}
          >
            {formatMention(mention.name)}
          </M3eSuggestionChip>
        )}
        <div className="desk-actions">
          {suggest ? (
            <ExpressiveButton
              id="browse-packs"
              size="medium"
              iconName="inventory_2"
              disabled={disabled || switching || opening}
              onClick={onBrowse}
            >
              {t('pack.browse')}
            </ExpressiveButton>
          ) : (
            <ExpressiveButton
              id="draw-single"
              size="medium"
              iconName="content_cut"
              disabled={!ready || tearing}
              onClick={single}
            >
              {t('pack.open')}
            </ExpressiveButton>
          )}
          {count > 1 && !suggest && (
            <BatchAction
              count={count}
              sizes={sizes}
              disabled={!ready || tearing}
              onChange={(size) => setBatch({ id: pack.id, size })}
              onOpen={() => onOpen(count, term)}
            />
          )}
        </div>
        {onReplay && (
          <ExpressiveButton
            id="draw-replay"
            variant="text"
            iconName="history"
            disabled={disabled || tearing || opening}
            onClick={onReplay}
          >
            {t('draw.replay')}
          </ExpressiveButton>
        )}
      </div>
    </section>
  );
}

function BatchAction({
  count,
  sizes,
  disabled,
  onChange,
  onOpen,
}: {
  count: number;
  sizes: number[];
  disabled: boolean;
  onChange: (count: number) => void;
  onOpen: () => void;
}) {
  const label = t('pack.openBatch', { count });
  const action = (
    <M3eButton
      id="draw-batch"
      aria-label={label}
      slot={sizes.length > 1 ? 'leading-button' : undefined}
      variant="tonal"
      size="medium"
      disabled={disabled}
      onClick={onOpen}
    >
      <M3Icon slot="icon" name="layers" />
      <span className="batch-label">{label}</span>
      <span className="batch-short">{t('pack.openBatchShort', { count })}</span>
    </M3eButton>
  );
  if (sizes.length < 2) return action;
  return (
    <>
      <M3eSplitButton variant="tonal" size="medium">
        {action}
        <M3eIconButton slot="trailing-button" disabled={disabled} aria-label={t('draw.batchSize')}>
          <M3Icon name="chevron_right" className="batch-chevron" />
          <M3eMenuTrigger htmlFor="batch-sizes" />
        </M3eIconButton>
      </M3eSplitButton>
      <M3eMenu
        id="batch-sizes"
        aria-label={t('draw.batchSize')}
        positionX="before"
        ref={(menu) => {
          if (menu) menu.autofocus = true;
        }}
      >
        {sizes.map((size) => (
          <M3eMenuItemRadio key={size} checked={size === count} onClick={() => onChange(size)}>
            {t('draw.batchOption', { count: size })}
          </M3eMenuItemRadio>
        ))}
      </M3eMenu>
    </>
  );
}
