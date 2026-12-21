import { getOddsFractionDigits, ARCHIVE_TIME_ZONE } from '@hifuu/shared';

function lazy<Formatter>(create: () => Formatter): () => Formatter {
  let formatter: Formatter | undefined;
  return () => (formatter ??= create());
}

export function createValueFormatters(locale: string) {
  const number = (options: Intl.NumberFormatOptions) => lazy(() => new Intl.NumberFormat(locale, options));
  const wholePercent = number({ style: 'percent', maximumFractionDigits: 0 });
  const ownershipPercent = number({ style: 'percent', maximumFractionDigits: 2 });
  const oddsPercent = {
    0: wholePercent,
    1: number({ style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    2: number({ style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  };
  const durationDigits = number({ minimumIntegerDigits: 2, maximumFractionDigits: 0, useGrouping: false });
  const lists = {
    conjunction: lazy(() => new Intl.ListFormat(locale, { type: 'conjunction', style: 'narrow' })),
    disjunction: lazy(() => new Intl.ListFormat(locale, { type: 'disjunction' })),
  };
  const date = (options: Intl.DateTimeFormatOptions) =>
    lazy(() => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', calendar: 'gregory', ...options }));
  const localDateTime = lazy(() => new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' }));
  const calendarYear = date({ year: 'numeric' });
  const calendarMonth = date({ month: 'long' });
  const shortDay = date({ dateStyle: 'medium' });
  const localDay = lazy(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }));
  const calendarOnly = date({ dateStyle: 'full' });
  const archiveCalendar = date({ dateStyle: 'full', timeZone: ARCHIVE_TIME_ZONE });
  const archiveClock = date({ timeStyle: 'medium', hourCycle: 'h23', timeZone: ARCHIVE_TIME_ZONE });
  const clockMinutes = date({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const clockSeconds = date({ timeStyle: 'medium', hourCycle: 'h23' });

  return {
    percent: (value: number) => wholePercent().format(value),
    ownershipRate: (value: number) => ownershipPercent().format(value),
    oddsProbability: (value: number) => oddsPercent[getOddsFractionDigits(value)]().format(value),
    countdown(remainingSeconds: number) {
      const seconds = Math.max(0, Math.ceil(remainingSeconds));
      const digits = durationDigits();
      const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
      if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
      return parts.map((part) => digits.format(part)).join(':');
    },
    archiveYear: (year: string) => calendarYear().format(Date.parse(`${year}-01-01`)),
    archiveMonth: (month: string) => calendarMonth().format(Date.parse(`2000-${month}-01`)),
    archiveDay: (day: string) => shortDay().format(Date.parse(day)),
    localDay: (timestamp: number) => localDay().format(timestamp),
    localDateTime: (timestamp: number) => localDateTime().format(timestamp),
    dailyResetTime: () => clockMinutes().format(0),
    list: (values: readonly string[], type: keyof typeof lists = 'conjunction') => lists[type]().format(values),
    // Inputs are validated by the archive schema. A bare date or time
    // represents a wall value. Only an instant needs time-zone conversion.
    archiveDate(raw?: string | null) {
      if (!raw) return null;
      if (raw[2] === ':') {
        const clock = raw.length === 5 ? clockMinutes : clockSeconds;
        return { calendar: clock().format(Date.parse(`1970-01-01T${raw}Z`)) };
      }
      const timestamp = Date.parse(raw);
      if (raw.length === 10) return { calendar: calendarOnly().format(timestamp) };
      return { calendar: archiveCalendar().format(timestamp), time: archiveClock().format(timestamp) };
    },
  };
}
