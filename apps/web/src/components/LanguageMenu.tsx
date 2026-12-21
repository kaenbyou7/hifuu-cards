import { M3eExpandableListItem, M3eListOption, M3eSelectionList } from '@m3e/react/list';
import { prefersReducedMotion } from '@m3e/web/core';
import {
  useEffect,
  useState,
  useRef,
  useSyncExternalStore,
  type ComponentRef,
  type Ref,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { catalogs, supportedLocales } from '../i18n/catalog.js';
import {
  effectiveLocale,
  readLocalePreference,
  saveLocalePreference,
  subscribeLocalePreference,
  t,
  type LocalePreference,
} from '../i18n/index.js';
import { showSnackbar } from '../lib/snackbar.js';
import { M3Icon } from './m3/ExpressivePrimitives.js';

export const languageAction = { id: 'language', icon: 'translate', label: t('language.switch') } as const;
const choices = [null, ...supportedLocales];

function languageName(tag: LocalePreference) {
  if (tag !== null) return <span lang={tag}>{catalogs[tag]['language.name']}</span>;
  return t('language.automaticName', {
    preference: t('language.automatic'),
    language: catalogs[effectiveLocale(null)]['language.name'],
  });
}

function choose(tag: LocalePreference, event: { preventDefault(): void }) {
  if (saveLocalePreference(tag)) return true;
  event.preventDefault();
  showSnackbar(t('language.saveFailed'));
  return false;
}

export interface LanguageTrigger {
  'aria-haspopup': 'menu';
  'aria-expanded': 'true' | 'false';
  'aria-controls': string;
  onClick: (event: Event) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

function moveInMenu(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  if (event.ctrlKey || event.metaKey || event.altKey || !items.length || !(event.target instanceof HTMLButtonElement))
    return;
  const index = items.indexOf(event.target);
  let next: HTMLButtonElement | undefined;
  switch (event.key) {
    case 'Home':
      next = items[0];
      break;
    case 'End':
      next = items.at(-1);
      break;
    case 'ArrowDown':
      next = items[(index + 1) % items.length];
      break;
    case 'ArrowUp':
      next = items[(index + items.length - 1) % items.length];
      break;
    default:
      if (event.key.length !== 1 || event.key === ' ') return;
      next = [...items.slice(index + 1), ...items.slice(0, index + 1)].find((item) =>
        item.textContent.trim().toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()),
      );
  }
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

function toggleMenu(trigger: HTMLElement, setAnchor: (element: HTMLElement) => void, last = false) {
  const panel = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  if (!panel) return;
  if (panel.matches(':popover-open')) {
    panel.hidePopover();
    return;
  }
  const bounds = trigger.getBoundingClientRect();
  panel.style.setProperty('--trigger-x', `${bounds.right}px`);
  panel.style.setProperty('--trigger-y', `${bounds.bottom}px`);
  setAnchor(trigger);
  panel.showPopover();
  const item = last ? panel.lastElementChild : panel.firstElementChild;
  if (item instanceof HTMLElement) item.focus();
}

// Own the initial focus synchronously. A delayed reset to the first radio can
// land between a player's ArrowDown and Enter, changing the selected language.
export function LanguageMenu({
  id,
  fromRail,
  children,
}: {
  id: string;
  fromRail?: boolean;
  children: (props: LanguageTrigger) => ReactNode;
}) {
  const preference = useSyncExternalStore(subscribeLocalePreference, readLocalePreference);
  const menu = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  function close() {
    menu.current?.hidePopover();
    anchor?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!anchor) return;
    const dismiss = () => menu.current?.hidePopover();
    function outside(event: Event) {
      const panel = menu.current;
      const path = event.composedPath();
      if (panel && anchor && !path.includes(anchor) && !path.includes(panel)) dismiss();
    }
    // Both the trigger and panel count as inside. Otherwise the browser's
    // light-dismiss runs before a second trigger click, which reopens the menu.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('resize', dismiss);
    window.addEventListener('popstate', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('popstate', dismiss);
    };
  }, [anchor]);
  return (
    <>
      {children({
        'aria-haspopup': 'menu',
        'aria-controls': id,
        'aria-expanded': anchor ? 'true' : 'false',
        onClick: (event) => {
          if (event.currentTarget instanceof HTMLElement) toggleMenu(event.currentTarget, setAnchor);
        },
        onKeyDown: (event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            toggleMenu(event.currentTarget, setAnchor, event.key === 'ArrowUp');
          }
        },
      })}
      <div
        ref={menu}
        popover="manual"
        id={id}
        className="language-menu m3-label-large"
        data-placement={fromRail ? 'rail' : 'login'}
        role="menu"
        tabIndex={-1}
        aria-label={languageAction.label}
        onBeforeToggle={(e) => {
          if (e.newState === 'closed') setAnchor(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Tab') {
            if (e.key === 'Escape') e.preventDefault();
            close();
          } else moveInMenu(e);
        }}
      >
        {choices.map((tag) => (
          <button
            key={tag ?? 'auto'}
            type="button"
            role="menuitemradio"
            aria-checked={preference === tag}
            tabIndex={-1}
            onClick={(event) => {
              if (choose(tag, event)) close();
            }}
          >
            <span className="language-menu-label">{languageName(tag)}</span>
            {preference === tag && <M3Icon name="check" aria-hidden="true" />}
          </button>
        ))}
      </div>
    </>
  );
}

export function MobileLanguageItem({ ref }: { ref: Ref<ComponentRef<typeof M3eExpandableListItem>> }) {
  const preference = useSyncExternalStore(subscribeLocalePreference, readLocalePreference);
  const list = useRef<ComponentRef<typeof M3eSelectionList>>(null);
  return (
    <M3eExpandableListItem
      ref={ref}
      onOpened={() => {
        // On short screens the drawer can reach its maximum height before the first option appears.
        list.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
      }}
    >
      <M3Icon slot="leading" name={languageAction.icon} />
      {languageAction.label}
      <span slot="supporting-text">{languageName(preference)}</span>
      <M3eSelectionList ref={list} slot="items" aria-label={languageAction.label}>
        {choices.map((tag) => (
          <M3eListOption
            key={tag ?? 'auto'}
            selected={preference === tag}
            onBeforeInput={(event) => choose(tag, event)}
          >
            {languageName(tag)}
          </M3eListOption>
        ))}
      </M3eSelectionList>
    </M3eExpandableListItem>
  );
}
