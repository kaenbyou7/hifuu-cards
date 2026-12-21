import { enUS } from './locales/en-US.js';
import { jaJP } from './locales/ja-JP.js';
import { zhCN } from './locales/zh-CN.js';
import { zhTW } from './locales/zh-TW.js';

export const defaultLocale = 'zh-CN';
export type MessageKey = keyof typeof zhCN;
export type Placeholders<Text extends string> = Text extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Placeholders<Rest>
  : never;

export type PluralMessage<Key extends MessageKey> = {
  by: Placeholders<(typeof zhCN)[Key]>;
  forms: { other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;
};
export type MessageCatalog = { [Key in MessageKey]: string | PluralMessage<Key> };
export const catalogs = {
  [defaultLocale]: zhCN,
  'zh-TW': zhTW,
  'en-US': enUS,
  'ja-JP': jaJP,
} satisfies Record<string, MessageCatalog & { 'language.name': string }>;

export type SupportedLocale = keyof typeof catalogs;
export const supportedLocales = Object.keys(catalogs) as SupportedLocale[];
