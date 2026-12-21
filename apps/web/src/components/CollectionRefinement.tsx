import { CompositionSchema, formatCardSerial, sanitizeDisplayText, type CollectionCardItem } from '@hifuu/shared';
import { M3eFormField } from '@m3e/react/form-field';
import { M3eIconButton } from '@m3e/react/icon-button';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formats, t } from '../i18n/index.js';
import { countChoices } from '../lib/collection-facets.js';
import {
  NO_FILTERS,
  setOwnership,
  validSerialRange,
  type AlbumDetails,
  type CollectionFilters,
} from '../lib/collection-view.js';
import { closeDialog, dismissDialog, handleDialogEscape, lightDismiss } from '../lib/dialog.js';
import { CollectionMembers, memberLabel, type Directory } from './CollectionMembers.js';
import { ExpressiveButton, M3Icon } from './m3/ExpressivePrimitives.js';
import { SizeTransition } from './SizeTransition.js';
import { SelectField } from './m3/SelectField.js';
import { ToggleFilterChip } from './m3/ToggleFilterChip.js';

type FilterProps = { hasExtras: boolean; filters: CollectionFilters; update: (next: CollectionFilters) => void };

export function StockFilters({ hasExtras, filters, update }: FilterProps) {
  const { ownership, favorites, duplicates } = filters;
  const unlocked = ownership === 'locked' ? setOwnership(filters, 'all') : filters;
  return (
    <fieldset className="multi-filter-group" aria-label={t('collection.filterOwned')}>
      <ToggleFilterChip
        selected={ownership === 'owned'}
        onSelectionChange={(on) => update(setOwnership(filters, on ? 'owned' : 'all'))}
      >
        {t('collection.ownedOnly')}
      </ToggleFilterChip>
      <ToggleFilterChip
        selected={ownership === 'locked'}
        onSelectionChange={(on) => update(setOwnership(filters, on ? 'locked' : 'all'))}
      >
        {t('collection.lockedOnly')}
      </ToggleFilterChip>
      <ToggleFilterChip selected={favorites} onSelectionChange={(on) => update({ ...unlocked, favorites: on })}>
        <M3Icon slot="icon" name="star" filled={favorites} />
        {t('collection.favorites')}
      </ToggleFilterChip>
      <ToggleFilterChip
        selected={duplicates}
        onSelectionChange={(on) => update({ ...unlocked, duplicates: on, extras: false })}
      >
        {t('collection.duplicates')}
      </ToggleFilterChip>
      {hasExtras && (
        <ToggleFilterChip
          selected={filters.extras}
          onSelectionChange={(on) => update({ ...unlocked, extras: on, duplicates: false })}
        >
          {t('collection.extras')}
        </ToggleFilterChip>
      )}
    </fieldset>
  );
}

type Field = Exclude<keyof AlbumDetails, 'from' | 'to' | 'members'>;
const recordedFields = ['signers', 'work', 'year', 'month', 'fortune'] as const;

function choiceLabel(field: Field, value: string) {
  switch (field) {
    case 'work':
      return t(`work.${CompositionSchema.parse(value)}`);
    case 'year':
      return formats.archiveYear(value);
    case 'month':
      return formats.archiveMonth(value);
    case 'signers':
      return value === 'many' ? t('collection.many') : t('collection.people', { count: Number(value) });
    case 'fortune':
    case 'pack':
      return sanitizeDisplayText(value);
  }
}

function rangeLabel({ from, to }: AlbumDetails) {
  if (!from) return t('collection.rangeMax', { serial: formatCardSerial(Number(to)) });
  if (!to) return t('collection.rangeMin', { serial: formatCardSerial(Number(from)) });
  return t('collection.rangeBoth', { from: formatCardSerial(Number(from)), to: formatCardSerial(Number(to)) });
}

export function detailLabels(d: AlbumDetails, people: Directory) {
  const labels: { key: string; label: string; clear: Partial<AlbumDetails> }[] = [];
  if (d.from || d.to) labels.push({ key: 'range', label: rangeLabel(d), clear: { from: '', to: '' } });
  for (const id of d.members) {
    labels.push({
      key: `member-${id}`,
      label: memberLabel(people, id),
      clear: { members: d.members.filter((other) => other !== id) },
    });
  }
  for (const field of [...recordedFields, 'pack'] as const) {
    if (d[field]) labels.push({ key: field, label: choiceLabel(field, d[field]), clear: { [field]: '' } });
  }
  return labels;
}

function Choice({
  field,
  counts,
  value,
  onChange,
}: {
  field: Field;
  counts: ReadonlyMap<string, number>;
  value: string;
  onChange: (value: string) => void;
}) {
  let values = [...counts.keys()];
  // Keep the selected option removable when another constraint excludes it.
  if (value && !counts.has(value)) values.push(value);
  if (field === 'year') values = values.toSorted((a, b) => Number(b) - Number(a));
  if (field === 'month' || field === 'work') values = values.toSorted();
  if (field === 'signers')
    values = values.toSorted((a, b) => (a === 'many' ? 1.5 : Number(a)) - (b === 'many' ? 1.5 : Number(b)));
  if (field === 'fortune' || field === 'pack')
    values = values.toSorted((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  return (
    <SelectField
      label={field === 'pack' ? t('collection.hintPack') : t(`collection.${field}`)}
      value={value}
      disabled={!values.length}
      onChange={onChange}
      options={[
        { value: '', label: t('collection.any') },
        ...values.map((option) => {
          const label = choiceLabel(field, option);
          return {
            value: option,
            label,
            menuLabel: t('collection.withCount', { name: label, count: counts.get(option) ?? 0 }),
          };
        }),
      ]}
    />
  );
}

export function CollectionRefinement({
  hasExtras,
  cards,
  people,
  filters,
  update,
  matches,
  within,
  pending,
  failed,
  onDismiss,
}: FilterProps & {
  cards: readonly CollectionCardItem[];
  people: Directory;
  matches?: ReadonlyMap<number, string | null>;
  within: string[];
  pending: boolean;
  failed: boolean;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(filters);
  const [query, setQuery] = useState('');
  const d = draft.details;
  const change = (patch: Partial<AlbumDetails>) => setDraft({ ...draft, details: { ...d, ...patch } });
  const choices = useMemo(() => countChoices(cards, draft, matches), [cards, draft, matches]);
  const valid = validSerialRange(d);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => closeDialog(node);
  }, []);

  const close = () => dismissDialog(dialog.current);
  return (
    <dialog
      className="album-refinement"
      ref={dialog}
      aria-labelledby="refine-heading"
      {...lightDismiss}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        const list = event.currentTarget.querySelector('m3e-option-panel');
        if (list?.isOpen) {
          event.preventDefault();
          list.hide();
        } else handleDialogEscape(event);
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClose={(e) => {
        if (!e.currentTarget.open) onDismiss();
      }}
    >
      <header>
        <M3eIconButton variant="standard" aria-label={t('common.close')} onClick={close}>
          <M3Icon name="close" />
        </M3eIconButton>
        <h2 className="m3-title-large" id="refine-heading">
          {t('collection.advanced')}
        </h2>
      </header>
      <div className="album-options">
        {within.length > 0 && (
          <p className="collection-muted m3-body-small">
            {t('collection.refiningWithin', { values: formats.list(within) })}
          </p>
        )}
        <StockFilters
          hasExtras={hasExtras}
          filters={draft}
          update={(next) => {
            if (next.ownership === 'locked') setQuery('');
            setDraft(next);
          }}
        />
        <SizeTransition>
          {draft.ownership === 'locked' ? (
            <section className="ui-arrive">
              <Choice field="pack" counts={choices.pack} value={d.pack} onChange={(pack) => change({ pack })} />
              <p className="collection-muted m3-body-small">{t('collection.hintHelp')}</p>
            </section>
          ) : (
            <div className="album-unlocked ui-arrive">
              <CollectionMembers
                query={query}
                setQuery={setQuery}
                people={people}
                selected={d.members}
                available={choices.members}
                onChange={(members) => change({ members })}
              />
              <section>
                <h3 className="m3-title-medium">{t('collection.unlockedFields')}</h3>
                <p className="collection-muted m3-body-small">{t('collection.privateHelp')}</p>
                <div className="album-fields">
                  {recordedFields.map((field) => (
                    <Choice
                      key={field}
                      field={field}
                      counts={choices[field]}
                      value={d[field]}
                      onChange={(value) => change({ [field]: value })}
                    />
                  ))}
                </div>
              </section>
            </div>
          )}
        </SizeTransition>
        <section>
          <div className="album-fields">
            {(['from', 'to'] as const).map((field) => (
              <M3eFormField key={field} variant="outlined" error={!valid} hideSubscript="always">
                <label slot="label" htmlFor={`album-${field}`}>
                  {t(field === 'from' ? 'collection.serialFrom' : 'collection.serialTo')}
                </label>
                <input
                  id={`album-${field}`}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-invalid={!valid}
                  aria-describedby="album-range-help"
                  value={d[field]}
                  onChange={(e) =>
                    change({ [field]: e.currentTarget.value.normalize('NFKC').trim().replace(/^#/, '') })
                  }
                />
              </M3eFormField>
            ))}
          </div>
          <p id="album-range-help" className="m3-body-small collection-muted" data-error={!valid}>
            {t(valid ? 'collection.rangeHelp' : 'collection.invalidRange')}
          </p>
        </section>
      </div>
      <footer>
        <output className="m3-body-medium collection-muted">
          {failed
            ? t('collection.searchFailed')
            : pending
              ? t('collection.searching')
              : valid && t('collection.matchCount', { count: choices.results })}
        </output>
        <ExpressiveButton
          variant="text"
          onClick={() => {
            setQuery('');
            setDraft({ ...NO_FILTERS, kinds: filters.kinds, rarities: filters.rarities });
          }}
        >
          {t('collection.resetPanel')}
        </ExpressiveButton>
      </footer>
      <ExpressiveButton
        className="album-apply"
        variant="text"
        disabled={!valid || pending || failed}
        onClick={() => dismissDialog(dialog.current, () => update(draft))}
      >
        {t('collection.apply')}
      </ExpressiveButton>
    </dialog>
  );
}
