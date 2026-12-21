import { formatCardNumber, normalizeSearchTerm } from '@hifuu/shared';
import { M3eButton } from '@m3e/react/button';
import { M3eInputChip, M3eInputChipSet } from '@m3e/react/chips';
import { M3eListOption, M3eSelectionList } from '@m3e/react/list';
import { M3eSearchBar } from '@m3e/react/search';
import { type ComponentRef, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import type { indexMembers } from '../lib/collection-facets.js';
import { M3Icon } from './m3/ExpressivePrimitives.js';

export type Directory = ReturnType<typeof indexMembers>;

export function memberLabel(people: Directory, id: string) {
  const person = people.get(id);
  if (!person) return t('collection.unknownMember');
  return person.serial
    ? t('collection.memberReference', {
        name: person.name,
        serial: formatCardNumber({ serial: person.serial, extraNumber: person.extraNumber }),
      })
    : person.name;
}

export function AppliedFilter({ label, remove }: { label: string; remove: () => void }) {
  return (
    <M3eInputChip
      removable
      removeLabel={t('collection.removeFilter', { value: label })}
      onRemove={remove}
      onClick={remove}
    >
      {label}
    </M3eInputChip>
  );
}

const PREVIEW_SIZE = 3;

export function CollectionMembers({
  people,
  query,
  setQuery,
  available,
  selected,
  onChange,
}: {
  people: Directory;
  query: string;
  setQuery: (query: string) => void;
  available: ReadonlyMap<string, number>;
  selected: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const term = normalizeSearchTerm(query);
  const options = [];
  for (const [id, person] of people) {
    const count = available.get(id);
    if (!count) continue;
    const match = person.aliases.find(({ term: alias }) => alias.includes(term));
    if (match) options.push({ id, count, alias: person.name !== match.name ? match.name : undefined });
  }
  const [expanded, setExpanded] = useState(false);
  const list = useRef<ComponentRef<typeof M3eSelectionList>>(null);
  const filter = (next: string) => {
    if (list.current) list.current.scrollTop = 0;
    setQuery(next);
  };
  const ranked = options.toSorted((a, b) => b.count - a.count);
  const items = expanded ? ranked : ranked.slice(0, PREVIEW_SIZE);
  const remove = (id: string) => onChange(selected.filter((item) => item !== id));
  return (
    <section className="album-members" aria-labelledby="album-members-title">
      <div className="album-members-heading">
        <h3 id="album-members-title" className="m3-title-medium">
          {t('collection.credits')}
        </h3>
        {ranked.length > PREVIEW_SIZE && (
          <M3eButton
            variant="text"
            className="album-browse"
            aria-expanded={expanded ? 'true' : 'false'}
            aria-controls="album-people"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t('collection.fewerMembers') : t('collection.browseMembers', { count: ranked.length })}
            <M3Icon slot="trailing-icon" name="chevron_right" aria-hidden="true" />
          </M3eButton>
        )}
      </div>
      <p className="collection-muted m3-body-small">{t('collection.memberHelp')}</p>
      <M3eSearchBar clearable clearLabel={t('collection.clearSearch')} onClear={() => filter('')}>
        <M3Icon slot="leading" name="search" />
        <input
          slot="input"
          value={query}
          aria-label={t('collection.memberSearch')}
          placeholder={t('collection.memberSearch')}
          onChange={(e) => filter(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.key !== 'ArrowDown') return;
            e.preventDefault();
            list.current?.options[0]?.focus();
          }}
        />
      </M3eSearchBar>
      {!!selected.length && (
        <M3eInputChipSet aria-label={t('collection.credits')}>
          {selected.map((id) => (
            <AppliedFilter key={id} label={memberLabel(people, id)} remove={() => remove(id)} />
          ))}
        </M3eInputChipSet>
      )}
      {items.length ? (
        <M3eSelectionList
          ref={list}
          multi
          variant="segmented"
          aria-label={t('collection.credits')}
          id="album-people"
          className="album-people ui-arrive"
        >
          {items.map(({ id, count, alias }) => {
            const checked = selected.includes(id);
            return (
              <M3eListOption
                key={id}
                value={id}
                selected={checked}
                onBeforeInput={(event) => {
                  event.preventDefault();
                  if (checked) remove(id);
                  else {
                    onChange([...selected, id]);
                    filter('');
                  }
                }}
              >
                {t('collection.withCount', { name: memberLabel(people, id), count })}
                {alias && <span slot="supporting-text">{t('collection.memberAlias', { name: alias })}</span>}
              </M3eListOption>
            );
          })}
        </M3eSelectionList>
      ) : (
        <output className="block m3-body-medium py-3">{t('collection.noMembers')}</output>
      )}
    </section>
  );
}
