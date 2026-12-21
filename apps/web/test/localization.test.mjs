import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ACTIVE_CARD_SYSTEM, RARITIES } from '@hifuu/shared';
import { createServer } from 'vite';

let vite;
let localization;
let presentation;
let errors;
let registry;
let formatters;
let catalog;

before(async () => {
  vite = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  localization = await vite.ssrLoadModule('/src/i18n/index.ts');
  presentation = await vite.ssrLoadModule('/src/i18n/presentation.ts');
  errors = await vite.ssrLoadModule('/src/i18n/errors.ts');
  registry = await vite.ssrLoadModule('/src/i18n/catalog.ts');
  catalog = await vite.ssrLoadModule('/src/card-content/catalog.ts');
  formatters = await vite.ssrLoadModule('/src/i18n/formatters.ts');
});

after(async () => {
  await vite?.close();
});

test('matches a supported locale and falls back to the default catalog', () => {
  const { resolveLocale, createTranslator } = localization;
  assert.equal(resolveLocale(['fr-CA', 'en-GB'], ['zh-CN', 'en-GB']), 'en-GB');
  assert.equal(resolveLocale(['en-AU'], ['zh-CN', 'en-US']), 'en-US');
  assert.equal(resolveLocale(['fr-CA'], ['zh-CN', 'en-US']), 'zh-CN');
  const translate = createTranslator('en-US', { 'nav.draw': 'Draw' });
  assert.equal(translate('nav.draw'), 'Draw');
  assert.equal(translate('nav.collection'), '图鉴');
});

test('Simplified Chinese distinguishes protected cards, owned copies and collection points', () => {
  const messages = registry.catalogs['zh-CN'];
  for (const key of ['card.addFavorite', 'card.removeFavorite', 'collection.favorites', 'market.keepCards']) {
    assert.match(messages[key], /星标/, key);
  }
  for (const key of ['card.showCopies', 'card.ownedCodes']) {
    assert.match(messages[key], /持有副本/, key);
    assert.doesNotMatch(messages[key], /收藏|星标/, key);
  }
  assert.doesNotMatch(messages['draw.expired'], /收藏|星标/);
  assert.equal(messages['touhou.score'], '收藏分');
});

test('crafting quotas, filters and failures are distinct from the daily pack trade', () => {
  for (const [locale, craft, trade] of [
    ['zh-CN', /重铸/, /换/],
    ['zh-TW', /重鑄/, /換/],
    ['ja-JP', /作成/, /交換/],
    ['en-US', /craft/i, /trad(e|ing)/i],
  ]) {
    const messages = registry.catalogs[locale];
    assert.match(messages['market.confirm'], trade, locale);
    for (const key of [
      'errors.craftLimit',
      'market.craftFailed',
      'market.dailyRefresh',
      'market.filterCraft',
      'market.sharedCraftQuota',
      'market.craftRemaining',
    ]) {
      assert.match(messages[key], craft, `${locale} ${key}`);
      assert.doesNotMatch(messages[key], trade, `${locale} ${key}`);
    }
  }
});

test('matches Chinese scripts and regional preferences in browser order', () => {
  const { resolveLocale } = localization;
  const { supportedLocales } = registry;
  for (const [preferences, locale] of [
    [['zh-TW'], 'zh-TW'],
    [['zh-Hant'], 'zh-TW'],
    [['zh-Hant-CN'], 'zh-TW'],
    [['zh-HK', 'zh-CN'], 'zh-TW'],
    [['zh-MO'], 'zh-TW'],
    [['zh-Hans-TW'], 'zh-CN'],
    [['zh-SG'], 'zh-CN'],
    [['zh'], 'zh-CN'],
    [['fr', 'en-GB', 'ja-JP'], 'en-US'],
    [['invalid_tag', 'JA-jp-u-ca-japanese'], 'ja-JP'],
    [['ja'], 'ja-JP'],
    [[], 'zh-CN'],
  ]) {
    assert.equal(resolveLocale(preferences, supportedLocales), locale, preferences.join(', '));
  }
});

test('English uses the correct quantity for each noun and only shows the brand once', () => {
  const en = localization.createTranslator('en-US', registry.catalogs['en-US']);
  assert.equal(localization.documentTitle(en), 'Hifuu Archive');
  assert.equal(en('draw.cardCount', { count: 1 }), 'Pulled 1 card');
  assert.equal(en('draw.cardCount', { count: 2 }), 'Pulled 2 cards');
  assert.equal(en('pack.remaining', { count: 0 }), '0 packs left');
  assert.equal(en('pack.brief', { cards: 1, count: 5 }), '1 card each · 5 left');
  assert.equal(en('market.salvageTier', { rarity: 'Easy', count: 3, shards: 1 }), 'Easy ×3 · 1 page scrap each');
  assert.equal(en('units.points', { score: 1 }), '1 point');
});

test('supports reordering named parameters and treats interpolated player data as text', () => {
  const translate = localization.createTranslator('en-US', { 'gifts.sentTo': '{recipient} received the gift' });
  assert.equal(translate('gifts.sentTo', { recipient: '<player>{code}' }), '<player>{code} received the gift');
  assert.throws(() => translate('gifts.sentTo', {}), /Missing localization argument/);
});

test('the web catalog supplies labels and badge styles only for active rarities', () => {
  assert.deepEqual(
    RARITIES.map((code) => presentation.rarityName(code)),
    ['Easy', 'Normal', 'Hard', 'Lunatic'],
  );
  for (const rarity of RARITIES) {
    assert.equal(catalog.rarityAppearance(rarity).token, rarity.toLowerCase());
  }
  for (const { id } of ACTIVE_CARD_SYSTEM.kinds) assert.ok(presentation.kindName(id));
  assert.throws(() => catalog.rarityAppearance('EX'), RangeError);
  assert.throws(() => presentation.kindName('unit'), RangeError);
});

test('formats API errors, archived card dates and feed events from structured data', () => {
  assert.match(errors.formatApiError('INVALID_CODE_FORMAT', '/api/gifts/redeem'), /HIFUU-XXXX-XXXX-XXXX/);
  assert.equal(errors.formatApiError('UNKNOWN', '/api/gacha/open'), localization.t('network.httpError'));
  assert.deepEqual(presentation.formatArchiveDate('2026-12-10T20:05:09Z'), {
    calendar: '2026年12月11日星期五',
    clock: '04:05:09（UTC+8）',
  });
  assert.equal(
    presentation.formatFeedEvent({
      type: 'gift',
      actorName: 'Recipient',
      senderName: 'Sender',
      rarity: 'E',
      cardName: 'Fixture card',
      summary: 'Server prose',
    }),
    'Recipient 领取了 Sender 赠送的 [E] Fixture card！',
  );
});

test('a reward preview names the packs without cutting a quantity or a grapheme', () => {
  const rewards = [
    { pack: { name: '甲' }, quantity: 2 },
    { pack: { name: '乙' }, quantity: 3 },
  ];
  const brief = presentation.formatChestReward(rewards);
  assert.ok(brief.summary.includes(localization.t('chest.summary', { count: 5 })));
  assert.ok(brief.summary.includes(presentation.formatPackQuantities(rewards)));
  const prefix = '长'.repeat(31);
  const long = [{ pack: { name: `${prefix}🌕🌕🌕` }, quantity: 12 }];
  const { summary, history } = presentation.formatChestReward(long);
  assert.ok(summary.endsWith(`${prefix}…`));
  assert.ok(history.includes(presentation.formatPackQuantities(long)));
});

test('explains deferred pity separately from the guarantee for the next pack', () => {
  const odds = {
    odds: ['E', 'N', 'H', 'L'].map((rarity, tier) => ({ rarity, tier })),
    pitySoft: 17,
    pitySoftThreshold: 18,
    pitySoftRarity: 'H',
    pityHard: 62,
    pityHardThreshold: 60,
    pityHardRarity: 'L',
    pityGuaranteedRarity: 'H',
  };
  const pity = presentation.formatPity(odds);
  assert.equal(pity.next, '下一包至少有 1 张 Hard 或更高稀有度的卡。');
  assert.match(pity.soft, /17.*18/);
  assert.match(pity.hard, /62.*顺延/);
  assert.equal(presentation.formatPity({ ...odds, pityGuaranteedRarity: null }).next, null);
});

test('formats odds, ownership, gauges and countdowns using the selected locale', () => {
  const zh = formatters.createValueFormatters('zh-CN');
  const german = formatters.createValueFormatters('de-DE');
  assert.equal(zh.oddsProbability(0.004), '0.40%');
  assert.equal(german.oddsProbability(0.004), '0,40\u00a0%');
  assert.equal(german.oddsProbability(0), '0\u00a0%');
  for (const locale of ['zh-CN', 'zh-TW', 'ja-JP', 'en-US']) {
    assert.equal(formatters.createValueFormatters(locale).oddsProbability(0), '0%');
  }
  assert.equal(zh.oddsProbability(0.00999), '1.00%');
  assert.equal(zh.oddsProbability(0.01), '1.0%');
  assert.equal(german.ownershipRate(0.125), '12,5\u00a0%');
  assert.equal(german.percent(1), '100\u00a0%');
  assert.equal(zh.countdown(65), '01:05');
  assert.equal(zh.countdown(-1), '00:00');
  assert.equal(zh.countdown(59.6), '01:00');
  assert.equal(zh.countdown(3599.6), '01:00:00');
  assert.equal(zh.countdown(3600), '01:00:00');
  assert.equal(zh.countdown(14_399), '03:59:59');
  assert.equal(zh.dailyResetTime(), '00:00');
  assert.equal(formatters.createValueFormatters('ar-EG-u-nu-arab').countdown(65), '٠١:٠٥');
});

test('CJK time labels keep paired punctuation and Chinese level rewards leave room for numbers', () => {
  for (const locale of ['zh-CN', 'zh-TW', 'ja-JP']) {
    const translate = localization.createTranslator(locale, registry.catalogs[locale]);
    assert.equal(translate('date.cardTime', { time: '04:05', zone: 'UTC+8' }), '04:05（UTC+8）');
    if (locale === 'ja-JP') continue;
    const rewards = locale === 'zh-CN' ? '5 残页' : '5 張殘頁';
    assert.equal(
      translate('draw.levels', { levels: 2, rewards }),
      locale === 'zh-CN' ? '升了 2 级，获得 5 残页' : '升了 2 級，獲得 5 張殘頁',
    );
  }
});

test('formats archive calendar parts, preserves date-only content and composes locale-specific lists', () => {
  const english = formatters.createValueFormatters('en-US');
  const german = formatters.createValueFormatters('de-DE');
  assert.deepEqual(english.archiveDate('2026-12-10T20:05:09Z'), {
    calendar: 'Friday, December 11, 2026',
    time: '04:05:09',
  });
  assert.deepEqual(german.archiveDate('2026-12-10'), {
    calendar: 'Donnerstag, 10. Dezember 2026',
  });
  assert.deepEqual(english.archiveDate('04:05'), { calendar: '04:05' });
  assert.deepEqual(german.archiveDate('00:01:04.092'), { calendar: '00:01:04' });
  assert.deepEqual(english.archiveDate('2026-12-11T04:05:09+08:00'), english.archiveDate('2026-12-10T20:05:09Z'));
  assert.deepEqual(english.archiveDate('1970-01-01T00:00:00Z'), {
    calendar: 'Thursday, January 1, 1970',
    time: '08:00:00',
  });
  assert.equal(english.archiveDate(null), null);
  assert.equal(english.list(['Hard', 'Lunatic'], 'disjunction'), 'Hard or Lunatic');
  assert.equal(german.list(['Hard', 'Lunatic'], 'disjunction'), 'Hard oder Lunatic');
  assert.equal(german.list([]), '');
});

test('selects a plural form from the raw count and falls back to other or the default catalog', () => {
  const translate = localization.createTranslator('en-US', {
    'draw.cardCount': {
      by: 'count',
      forms: { one: 'Drew {count} card', other: 'Drew {count} cards' },
    },
    'pack.remaining': { by: 'count', forms: { other: 'Packs left ({count})' } },
  });
  assert.equal(translate('draw.cardCount', { count: 1 }), 'Drew 1 card');
  assert.equal(translate('draw.cardCount', { count: 2 }), 'Drew 2 cards');
  assert.equal(translate('pack.remaining', { count: 1 }), 'Packs left (1)');
  assert.equal(translate('units.cards', { count: 1 }), '1 张');
  assert.throws(() => translate('draw.cardCount', { count: '1' }), /Missing numeric plural argument/);
  assert.equal(
    localization.documentTitle(
      localization.createTranslator('tr-TR', {
        'brand.name': 'Arşiv',
        'app.documentTitle': '{name} | {english}',
      }),
    ),
    'Arşiv | Hifuu Archive',
  );
});

const placeholders = (message) =>
  [...new Set(Array.from(message.matchAll(/\{(\w+)\}/g), ([, name]) => name))].toSorted();

test('registered translations cover every key and retain the parameters of each default message', () => {
  const { catalogs, defaultLocale } = registry;
  for (const [locale, translations] of Object.entries(catalogs)) {
    assert.deepEqual(Object.keys(translations).toSorted(), Object.keys(catalogs[defaultLocale]).toSorted(), locale);
    for (const [key, entry] of Object.entries(translations)) {
      const expected = placeholders(catalogs[defaultLocale][key]);
      if (typeof entry !== 'string') {
        assert.ok(expected.includes(entry.by));
        assert.ok(entry.forms.other);
      }
      const variants = typeof entry === 'string' ? [entry] : Object.values(entry.forms);
      for (const value of variants) {
        assert.ok(value.trim(), `Empty message ${locale}:${key}`);
        assert.deepEqual(placeholders(value), expected, `${locale}:${key}`);
      }
    }
  }
});
