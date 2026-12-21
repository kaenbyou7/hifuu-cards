import { t } from '../i18n/index.js';
import { M3eThemeElement } from '@m3e/web/theme';
import { springEasing, supportsLinearEasing } from '@m3e/web/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { EFFECTS_STIFFNESS, prefersReducedMotion, subscribeMotion } from '../theme/motion.js';
import { PALETTE_KEY, THEME_KEY, nextPalette, resolvePalette, type Palette } from '../theme/palettes.js';

export type ThemeMode = 'dark' | 'light';

interface Appearance {
  theme: ThemeMode;
  palette: Palette;
}

interface ThemeContextValue extends Appearance {
  toggleTheme: () => void;
  cyclePalette: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function themeRoot() {
  const element = document.getElementById('app-theme');
  if (!(element instanceof M3eThemeElement)) throw new Error('Missing #app-theme');
  return element;
}

function syncDocumentSurface() {
  const surface = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface').trim();
  if (surface) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', surface);
}

function applyThemeHost(el: M3eThemeElement, next: Appearance) {
  el.dataset.palette = next.palette.id;
  el.color = next.palette.seed;
  el.variant = next.palette.variant;
  el.scheme = next.theme;
  el.motion = 'expressive';
}

function loadInitialAppearance(): Appearance {
  return {
    theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    palette: resolvePalette(themeRoot().dataset.palette ?? null),
  };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState<Appearance>(loadInitialAppearance);
  const { theme, palette } = appearance;
  const requestedAppearance = useRef(appearance);
  const activeTransition = useRef<ViewTransition | null>(null);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = appearance.theme;
    root.style.colorScheme = appearance.theme;
    applyThemeHost(themeRoot(), appearance);
  }, [appearance]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
      window.localStorage.setItem(PALETTE_KEY, palette.id);
    } catch {
      // Ignore storage quota or private-browsing errors
    }
    const host = themeRoot();
    let cancelled = false;
    const handleChange = () => {
      if (!cancelled) syncDocumentSurface();
    };
    host.addEventListener('change', handleChange);
    void (async () => {
      await host.updateComplete;
      if (!cancelled) syncDocumentSurface();
    })();
    return () => {
      cancelled = true;
      host.removeEventListener('change', handleChange);
    };
  }, [theme, palette]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (supportsLinearEasing()) {
      root.style.setProperty('--app-theme-easing', springEasing(1, EFFECTS_STIFFNESS, 300));
    }
    const stop = () => activeTransition.current?.skipTransition();
    const unsubscribe = subscribeMotion(stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', stop);
      activeTransition.current?.skipTransition();
      activeTransition.current = null;
      root.classList.remove('theme-crossfade', 'theme-capture', 'theme-colors');
      root.style.removeProperty('--app-theme-easing');
    };
  }, []);

  const changeAppearance = useCallback((change: (current: Appearance) => Appearance) => {
    const previous = requestedAppearance.current;
    const next = change(previous);
    if (previous.theme === next.theme && previous.palette === next.palette) return;
    requestedAppearance.current = next;
    activeTransition.current?.skipTransition();

    const root = document.documentElement;
    root.classList.toggle('theme-colors', !document.startViewTransition);
    if (!document.startViewTransition || document.hidden || prefersReducedMotion()) {
      setAppearance(next);
      return;
    }

    root.classList.add('theme-crossfade', 'theme-capture');
    const transition = document.startViewTransition(async () => {
      if (requestedAppearance.current !== next) return;
      flushSync(() => setAppearance(next));
      // Capture the new frame after Lit has applied its dynamic color tokens to html.
      await themeRoot().updateComplete;
      syncDocumentSurface();
    });
    activeTransition.current = transition;
    const captured = () => {
      if (activeTransition.current === transition) root.classList.remove('theme-capture');
    };
    const finish = () => {
      if (activeTransition.current !== transition) return;
      activeTransition.current = null;
      root.classList.remove('theme-crossfade', 'theme-capture');
    };
    void transition.ready.then(captured, captured);
    void transition.finished.then(finish, finish);
  }, []);

  const toggleTheme = useCallback(() => {
    changeAppearance((current) => ({
      ...current,
      theme: current.theme === 'dark' ? 'light' : 'dark',
    }));
  }, [changeAppearance]);

  const cyclePalette = useCallback(() => {
    changeAppearance((current) => ({ ...current, palette: nextPalette(current.palette) }));
  }, [changeAppearance]);

  const contextValue = useMemo<ThemeContextValue>(
    () => ({ ...appearance, toggleTheme, cyclePalette }),
    [appearance, toggleTheme, cyclePalette],
  );

  return <ThemeContext value={contextValue}>{children}</ThemeContext>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('Missing theme context');
  const { palette, ...controls } = context;
  return { ...controls, paletteName: t(`theme.seeds.${palette.id}`) };
}
