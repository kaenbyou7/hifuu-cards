import type { IconName } from '@hifuu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import { prefersReducedMotion } from '../theme/motion.js';
import { collectionQuery, marketQueryOptions } from './queries.js';
import { usePlayerSession } from './player-session.js';

export type NavTab = 'home' | 'market' | 'collection' | 'rank' | 'gift';

export const NAV_ITEMS: Array<{ id: NavTab; label: string; title: string; subtitle?: string; icon: IconName }> = [
  { id: 'home', label: t('nav.draw'), title: t('nav.draw'), subtitle: t('nav.drawDescription'), icon: 'style' },
  { id: 'market', label: t('nav.market'), title: t('nav.marketTitle'), icon: 'storefront' },
  {
    id: 'collection',
    label: t('nav.collection'),
    title: t('nav.collectionTitle'),
    subtitle: t('nav.collectionDescription'),
    icon: 'auto_stories',
  },
  { id: 'rank', label: t('nav.rank'), title: t('nav.rankTitle'), icon: 'trophy' },
  { id: 'gift', label: t('nav.gifts'), title: t('nav.giftsTitle'), icon: 'redeem' },
];
type Navigation = { tab: NavTab; visited: NavTab[]; ready?: Promise<void> };
const INITIAL_NAVIGATION: Navigation = { tab: 'home', visited: ['home'] };

function readTab(state: unknown): NavTab {
  const saved = state && typeof state === 'object' && 'hifuuTab' in state ? state.hifuuTab : null;
  return NAV_ITEMS.find(({ id }) => id === saved)?.id ?? 'home';
}

export function resetNavigation() {
  window.history.replaceState({ hifuuTab: 'home' }, '');
}

// This hook lives inside a keyed player session. Old read barriers, retained
// panels and scroll offsets all disappear together on an account change.
export function useNavigation() {
  const session = usePlayerSession();
  const qc = useQueryClient();
  const [navigation, setNavigation] = useState<Navigation>(() => {
    const tab = readTab(window.history.state);
    return tab === 'home' ? INITIAL_NAVIGATION : { tab, visited: [...INITIAL_NAVIGATION.visited, tab] };
  });
  const displayed = useDeferredValue(navigation);
  const { tab } = navigation;
  const changingTab = displayed.tab !== tab;
  const displayedTabRef = useRef(displayed.tab);
  const pendingEntry = useRef<{ target: NavTab; cancelling?: boolean } | null>(null);
  const scrollRegionRef = useRef<HTMLDivElement>(null);
  const tabScrollTopRef = useRef<Partial<Record<NavTab, number>>>({});

  // Restore each tab's independent scroll offset (defaulting to 0) when displayed tab switches
  useLayoutEffect(() => {
    displayedTabRef.current = displayed.tab;
    if (pendingEntry.current?.target === displayed.tab) pendingEntry.current = null;
    const scroller = scrollRegionRef.current;
    if (!scroller) return;
    scroller.scrollTop = tabScrollTopRef.current[displayed.tab] ?? 0;
  }, [displayed.tab]);

  const changeTab = useCallback(
    (id: NavTab) => {
      const scroller = scrollRegionRef.current;
      if (scroller) tabScrollTopRef.current[displayedTabRef.current] = scroller.scrollTop;
      let ready: Promise<void> | undefined;
      if (id === 'market' && !qc.getQueryData(session.keys.market)) {
        ready = qc.prefetchQuery(marketQueryOptions(session));
      } else if (id === 'collection' && !qc.getQueryData(session.keys.list)) {
        ready = qc.prefetchQuery(collectionQuery(session));
      }
      setNavigation((previous) =>
        previous.tab === id
          ? previous
          : {
              tab: id,
              visited: previous.visited.includes(id) ? previous.visited : [...previous.visited, id],
              ready,
            },
      );
    },
    [qc, session],
  );

  useEffect(() => {
    const restoreTab = (event: PopStateEvent) => {
      pendingEntry.current = null;
      changeTab(readTab(event.state));
    };
    window.addEventListener('popstate', restoreTab);
    return () => window.removeEventListener('popstate', restoreTab);
  }, [changeTab]);

  const selectTab = (id: NavTab) => {
    const pending = pendingEntry.current;
    if (pending?.cancelling) return;
    if (readTab(window.history.state) === id) {
      if (displayedTabRef.current !== id) return;
      scrollRegionRef.current?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
      tabScrollTopRef.current[id] = 0;
      return;
    }
    // Back must cancel a cold navigation. Until its panel actually paints,
    // a different choice replaces that entry instead of stacking unseen pages.
    if (pending && displayedTabRef.current === id) {
      pending.cancelling = true;
      changeTab(id);
      window.history.back();
      return;
    }
    if (pending) window.history.replaceState({ hifuuTab: id }, '');
    else window.history.pushState({ hifuuTab: id }, '');
    pendingEntry.current = id === displayedTabRef.current ? null : { target: id };
    changeTab(id);
  };

  return { tab, displayed, changingTab, scrollRegionRef, selectTab };
}
