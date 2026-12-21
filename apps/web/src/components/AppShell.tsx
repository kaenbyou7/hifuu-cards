import { HIFUU_BRAND_NAME, HIFUU_SEAL_GLYPH } from '../assets/brand.js';
import { showEnglishBrand, t } from '../i18n/index.js';
import type { IconName } from '@hifuu/shared';
import { M3eAppBar } from '@m3e/react/app-bar';
import { M3eBottomSheet, M3eBottomSheetAction, M3eBottomSheetTrigger } from '@m3e/react/bottom-sheet';
import { M3eButton } from '@m3e/react/button';
import { M3eDivider } from '@m3e/react/divider';
import { M3eHeading } from '@m3e/react/heading';
import { M3eIconButton } from '@m3e/react/icon-button';
import { M3eActionList, M3eListAction, type M3eExpandableListItem } from '@m3e/react/list';
import { M3eNavBar, M3eNavItem } from '@m3e/react/nav-bar';
import { M3eNavRail, M3eNavRailToggle } from '@m3e/react/nav-rail';
import { M3eShape } from '@m3e/react/shape';
import { M3eTooltip } from '@m3e/react/tooltip';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ComponentRef,
  type CSSProperties,
} from 'react';
import { NAV_ITEMS, type NavTab, type useNavigation } from '../lib/use-navigation.js';
import { usePlayerSession } from '../lib/player-session.js';
import { isRendered } from '../lib/visibility.js';
import { LanguageMenu, type LanguageTrigger, MobileLanguageItem, languageAction } from './LanguageMenu.js';
import { ResultHistory } from './ResultHistory.js';
import { DelayedProgress, M3Icon, useSlowRead } from './m3/ExpressivePrimitives.js';
import { printLayout } from '../prints/spec.js';
import { soundEngine } from '../lib/audio.js';
import { useTheme } from '../lib/theme-context.js';

interface UtilityAction {
  id: string;
  icon: IconName;
  label: string;
  tooltip?: string;
  supportingText?: string;
  ariaLabel?: string;
  onClick?: () => void;
}

function AppNavItem({
  item,
  current,
  onSelect,
}: {
  item: (typeof NAV_ITEMS)[number];
  current: boolean;
  onSelect: (id: NavTab) => void;
}) {
  const ref = useRef<ComponentRef<typeof M3eNavItem>>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // M3e sets aria-current from its selected boolean during a Lit update.
    let cancelled = false;
    void (async () => {
      await element.updateComplete;
      if (!cancelled) element.ariaCurrent = current ? 'page' : null;
    })();
    return () => {
      cancelled = true;
    };
  }, [current]);

  return (
    <M3eNavItem
      ref={ref}
      selected={current}
      onBeforeInput={(event) => {
        event.preventDefault();
        onSelect(item.id);
      }}
    >
      <M3Icon slot="icon" name={item.icon} filled={current} />
      <span className="app-nav-label">{item.label}</span>
    </M3eNavItem>
  );
}

interface ShellProps {
  navigation: ReturnType<typeof useNavigation>;
  greeting: string | null;
  handleLogout: () => Promise<void>;
  children: ReactNode;
}

// Keep short switches quiet. On a long read the old content is still
// painted but inert. Offer a way back that keeps the download warm.
function PendingNavigation({ navigation }: Pick<ShellProps, 'navigation'>) {
  const slow = useSlowRead(900);
  const target = NAV_ITEMS.find((item) => item.id === navigation.tab);
  function stay() {
    navigation.selectTab(navigation.displayed.tab);
    requestAnimationFrame(() => {
      const items = document.querySelectorAll<HTMLElement>('m3e-nav-item[aria-current="page"]');
      for (const item of items) if (isRendered(item)) item.focus({ preventScroll: true });
    });
  }
  return (
    <div className="app-nav-pending">
      <DelayedProgress label={t('app.loadingScreen')} />
      {slow && target && (
        <div className="app-nav-wait ui-arrive">
          <output className="m3-body-medium">{t('app.loading', { name: target.title })}</output>
          <M3eButton variant="text" onClick={stay}>
            {t('app.stayHere')}
          </M3eButton>
        </div>
      )}
    </div>
  );
}

export function AppShell({ navigation, greeting, handleLogout, children }: ShellProps) {
  const { tab, displayed, selectTab, scrollRegionRef } = navigation;
  const session = usePlayerSession();
  const { theme, paletteName, toggleTheme, cyclePalette } = useTheme();
  const [railExpanded, setRailExpanded] = useState(false);
  const navRailRef = useRef<ComponentRef<typeof M3eNavRail>>(null);
  const settingsRef = useRef<ComponentRef<typeof M3eBottomSheet>>(null);
  const languageItemRef = useRef<ComponentRef<typeof M3eExpandableListItem>>(null);
  const [muted, setMuted] = useState(() => soundEngine.isMuted());

  useEffect(() => {
    const rail = navRailRef.current;
    if (!rail) return;
    const syncMode = () => {
      setRailExpanded(rail.currentMode === 'expanded');
    };
    rail.addEventListener('mode-change', syncMode);
    // Follow the active CSS layout, including foldables and short landscape windows.
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) settingsRef.current?.hide();
    });
    observer.observe(rail);
    return () => {
      rail.removeEventListener('mode-change', syncMode);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const dismiss = () => settingsRef.current?.hide();
    window.addEventListener('popstate', dismiss);
    return () => window.removeEventListener('popstate', dismiss);
  }, []);

  const activeNav = NAV_ITEMS.find((item) => item.id === displayed.tab) ?? NAV_ITEMS[0];
  const announcement = displayed.tab === 'home' ? greeting : null;
  const subtitle = announcement ?? activeNav?.subtitle;

  const utilityActions: UtilityAction[] = [
    {
      id: 'sound',
      icon: muted ? 'volume_off' : 'volume_up',
      label: muted ? t('audio.unmute') : t('audio.mute'),
      onClick: () => setMuted(soundEngine.toggleMute()),
    },
    {
      id: 'palette',
      icon: 'palette',
      label: t('theme.changeColor'),
      tooltip: t('theme.currentColor', { color: paletteName }),
      supportingText: paletteName,
      ariaLabel: t('theme.colorAria', { color: paletteName }),
      onClick: cyclePalette,
    },
    {
      id: 'theme',
      icon: theme === 'dark' ? 'light_mode' : 'dark_mode',
      label: theme === 'dark' ? t('theme.lightShort') : t('theme.darkShort'),
      tooltip: theme === 'dark' ? t('theme.light') : t('theme.dark'),
      onClick: toggleTheme,
    },
    languageAction,
    {
      id: 'logout',
      icon: 'logout',
      label: t('auth.signOut'),
      onClick: handleLogout,
    },
  ];

  return (
    <div className="app-shell" style={printLayout as CSSProperties}>
      <aside className="app-nav-rail" data-expanded={railExpanded}>
        <M3eNavRail
          ref={navRailRef}
          id="desktop-nav-rail"
          aria-label={t('nav.primary')}
          mode={railExpanded ? 'expanded' : 'compact'}
        >
          <M3eIconButton id="rail-toggle-btn" toggle aria-label={railExpanded ? t('nav.collapse') : t('nav.expand')}>
            <M3Icon name="menu" />
            <M3Icon slot="selected" name="menu_open" />
            <M3eNavRailToggle htmlFor="desktop-nav-rail" />
          </M3eIconButton>
          <M3eTooltip htmlFor="rail-toggle-btn" position="after">
            {railExpanded ? t('nav.collapse') : t('nav.expand')}
          </M3eTooltip>

          <div className="rail-brand">
            <M3eShape name="12-sided-cookie">
              <span
                className="font-display flex h-full w-full items-center justify-center text-base font-bold"
                style={{ color: 'var(--md-sys-color-on-primary-container)' }}
              >
                {HIFUU_SEAL_GLYPH}
              </span>
            </M3eShape>
            {railExpanded && (
              <div className="ui-arrive min-w-0">
                <div className="truncate text-sm font-medium leading-tight">{t('brand.name')}</div>
                {showEnglishBrand && (
                  <div
                    className="font-display truncate text-xs"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {HIFUU_BRAND_NAME}
                  </div>
                )}
              </div>
            )}
          </div>

          {NAV_ITEMS.map((item) => (
            <AppNavItem key={item.id} item={item} current={tab === item.id} onSelect={selectTab} />
          ))}
        </M3eNavRail>

        <div className="rail-divider">
          <M3eDivider />
        </div>
        <div className="rail-preferences">
          {utilityActions.map((act) => {
            const btnId = `rail-utility-${act.id}`;
            const content = railExpanded ? act.label : <M3Icon key={act.icon} className="ui-arrive" name={act.icon} />;
            const button = (trigger?: LanguageTrigger) =>
              railExpanded ? (
                <M3eButton
                  id={btnId}
                  aria-label={act.ariaLabel}
                  variant="text"
                  size="small"
                  onClick={act.onClick}
                  {...trigger}
                >
                  <M3Icon slot="icon" key={act.icon} className="ui-arrive" name={act.icon} />
                  {content}
                </M3eButton>
              ) : (
                <M3eIconButton
                  id={btnId}
                  variant="standard"
                  aria-label={act.ariaLabel ?? act.label}
                  onClick={act.onClick}
                  {...trigger}
                >
                  {content}
                </M3eIconButton>
              );
            return (
              <div key={act.id} className="flex min-h-[40px] shrink-0 items-center">
                {act.id === languageAction.id ? (
                  <LanguageMenu id="rail-language-menu" fromRail>
                    {button}
                  </LanguageMenu>
                ) : (
                  button()
                )}
                <M3eTooltip htmlFor={btnId} position="after" disabled={railExpanded && !act.supportingText}>
                  {act.tooltip ?? act.label}
                </M3eTooltip>
              </div>
            );
          })}
        </div>
      </aside>

      <div ref={scrollRegionRef} id="app-scroll-region" className="app-scroll-region">
        <M3eAppBar className="app-top-bar" htmlFor="app-scroll-region" scrollBehavior="elevate">
          <M3eHeading slot="title" variant="title" size="large" emphasized level={1}>
            <span className="ui-arrive" key={displayed.tab}>
              {activeNav?.title ?? t('brand.name')}
            </span>
          </M3eHeading>
          {subtitle && (
            <span slot="subtitle" className="block min-w-0 truncate" aria-live={announcement ? 'polite' : 'off'}>
              <span className="ui-arrive" key={subtitle}>
                {subtitle}
              </span>
            </span>
          )}

          <ResultHistory results={session.results} />
          <div slot="trailing" className="app-mobile-only items-center gap-1">
            <M3eIconButton
              id="mobile-theme-btn"
              variant="standard"
              aria-label={theme === 'dark' ? t('theme.lightShort') : t('theme.darkShort')}
              onClick={toggleTheme}
            >
              <M3Icon name={theme === 'dark' ? 'light_mode' : 'dark_mode'} />
            </M3eIconButton>
            <M3eTooltip htmlFor="mobile-theme-btn">{theme === 'dark' ? t('theme.light') : t('theme.dark')}</M3eTooltip>
            <M3eIconButton variant="standard" aria-label={t('app.moreActions')}>
              <M3eBottomSheetTrigger htmlFor="mobile-settings">
                <M3Icon name="more_vert" />
              </M3eBottomSheetTrigger>
            </M3eIconButton>
          </div>
        </M3eAppBar>

        {navigation.changingTab && <PendingNavigation navigation={navigation} />}
        {children}
      </div>

      <M3eBottomSheet
        ref={settingsRef}
        id="mobile-settings"
        onClosing={(event) => {
          const sheet = settingsRef.current;
          if (!sheet || event.target !== sheet) return;
          // M3e 2.14.1 starts a snap even on tap. Finish it before hide() cancels its pending promise.
          for (const animation of sheet.getAnimations()) {
            if (!(animation instanceof CSSTransition)) animation.finish();
          }
          if (languageItemRef.current) languageItemRef.current.open = false;
        }}
        modal
        handle
        hideable
        detents={['fit']}
        handleLabel={t('common.close')}
        aria-label={t('app.moreActions')}
      >
        <M3eHeading slot="header" variant="title" size="large" emphasized level={2}>
          {t('app.moreActions')}
        </M3eHeading>
        <M3eActionList variant="segmented">
          {utilityActions
            .filter((act) => act.id !== 'theme')
            .map((act) =>
              act.id === languageAction.id ? (
                <MobileLanguageItem key={act.id} ref={languageItemRef} />
              ) : (
                <M3eListAction key={act.id} onClick={act.onClick}>
                  <M3Icon slot="leading" name={act.icon} />
                  <M3eBottomSheetAction>{act.label}</M3eBottomSheetAction>
                  {act.supportingText && <span slot="supporting-text">{act.supportingText}</span>}
                </M3eListAction>
              ),
            )}
        </M3eActionList>
      </M3eBottomSheet>

      <div className="app-mobile-nav z-40">
        <M3eNavBar mode="compact" aria-label={t('nav.primary')}>
          {NAV_ITEMS.map((item) => (
            <AppNavItem key={item.id} item={item} current={tab === item.id} onSelect={selectTab} />
          ))}
        </M3eNavBar>
      </div>
    </div>
  );
}
