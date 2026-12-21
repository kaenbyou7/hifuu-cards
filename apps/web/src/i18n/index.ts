import { HIFUU_BRAND_NAME } from '../assets/brand.js';
import {
  catalogs,
  defaultLocale,
  supportedLocales,
  type MessageCatalog,
  type MessageKey,
  type Placeholders,
  type SupportedLocale,
} from './catalog.js';
import { createValueFormatters } from './formatters.js';
import { zhCN } from './locales/zh-CN.js';

// A plural selector must be numeric in every language, including catalogs
// that translate this message with a single string.
type PluralSelector<Key extends MessageKey> = Extract<(typeof catalogs)[SupportedLocale][Key], { by: string }>['by'];
type MessageArgs<Key extends MessageKey> = [Placeholders<(typeof zhCN)[Key]>] extends [never]
  ? []
  : [
      values: {
        [Name in Placeholders<(typeof zhCN)[Key]>]: Name extends PluralSelector<Key> ? number : string | number;
      },
    ];

// Vite also inlines this self-contained matcher into the pre-module loading screen.
export function matchLocale<T extends string>(preferences: readonly string[], supported: readonly T[]): T | undefined {
  for (const tag of preferences) {
    let preferred: Intl.Locale;
    try {
      preferred = new Intl.Locale(tag);
    } catch {
      continue;
    }
    const exact = supported.find((locale) => locale.toLowerCase() === preferred.baseName.toLowerCase());
    if (exact) return exact;
    const regional = supported.filter((locale) => new Intl.Locale(locale).language === preferred.language);
    if (!regional.length) continue;
    // Respect explicit scripts, then infer them from regions such as HK or SG.
    const script = preferred.maximize().script;
    return regional.find((locale) => new Intl.Locale(locale).maximize().script === script) ?? regional[0];
  }
  return undefined;
}

export function resolveLocale<T extends string>(
  preferences: readonly string[],
  supported: readonly T[],
): T | typeof defaultLocale {
  return matchLocale(preferences, supported) ?? defaultLocale;
}

export function createTranslator(locale: string, catalog: Partial<MessageCatalog>) {
  const number = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 20 });
  let plurals: Intl.PluralRules | undefined;
  return function translate<Key extends MessageKey>(key: Key, ...[values]: MessageArgs<Key>): string {
    const entry = catalog[key] ?? zhCN[key];
    const parameters = values as Record<string, string | number> | undefined;
    let template: string;
    if (typeof entry === 'string') {
      template = entry;
    } else {
      const count = parameters?.[entry.by];
      if (typeof count !== 'number') throw new Error(`Missing numeric plural argument "${entry.by}" for "${key}"`);
      plurals ??= new Intl.PluralRules(locale);
      const category = plurals.select(count);
      template = entry.forms[category] ?? entry.forms.other;
    }
    return template.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = parameters?.[name];
      if (value === undefined) throw new Error(`Missing localization argument "${name}" for "${key}"`);
      return typeof value === 'number' ? number.format(value) : value;
    });
  };
}

export const LOCALE_KEY = 'hifuu_locale';
export type LocalePreference = SupportedLocale | null;

// The navigation rail and mobile drawer stay mounted while the layout changes.
const preferenceChanges = new EventTarget();

export function subscribeLocalePreference(listener: () => void) {
  preferenceChanges.addEventListener('change', listener);
  return () => preferenceChanges.removeEventListener('change', listener);
}

export function readLocalePreference(): LocalePreference {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(LOCALE_KEY);
    return supportedLocales.find((tag) => tag === saved) ?? null;
  } catch {
    return null;
  }
}

export function effectiveLocale(preference: LocalePreference): SupportedLocale {
  return preference ?? resolveLocale(typeof window === 'undefined' ? [] : window.navigator.languages, supportedLocales);
}

export const locale = effectiveLocale(readLocalePreference());
export const t = createTranslator(locale, catalogs[locale]);
export const formats = createValueFormatters(locale);
export const showEnglishBrand = t('brand.name') !== HIFUU_BRAND_NAME;

export function saveLocalePreference(preference: LocalePreference): boolean {
  try {
    if (preference === null) window.localStorage.removeItem(LOCALE_KEY);
    else window.localStorage.setItem(LOCALE_KEY, preference);
  } catch {
    return false;
  }
  // Navigation labels and printed cards bind to the locale at startup.
  if (effectiveLocale(preference) !== locale) window.location.reload();
  else preferenceChanges.dispatchEvent(new Event('change'));
  return true;
}

export function documentTitle(translate: typeof t = t): string {
  const name = translate('brand.name');
  return name === HIFUU_BRAND_NAME ? name : translate('app.documentTitle', { name, english: HIFUU_BRAND_NAME });
}
