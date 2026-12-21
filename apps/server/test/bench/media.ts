import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { mediaPreviewBound, mediaPreviewUrl } from '@hifuu/shared';
import { chromium, type Browser, type Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { picture } from '../helpers/pictures.js';
import { flag, makeCatalog, serveScaleFixture } from './scale-fixture.js';
import { throttleNetwork } from './network.js';
import { visibleFrame } from './visible-frame.js';
import { times, wave, type Player } from './scale-http.js';

const tr = createTranslator('zh-CN', zhCN);
const readerTarget = 8;
const scale = { members: 120, cards: 1200, players: 100, unique: 1200, concurrent: 100, varied: true };
const {
  values: { weak },
} = parseArgs({ options: { weak: flag } });
const link = weak
  ? { latency: 400, downloadThroughput: 50_000, uploadThroughput: 25_000 }
  : { latency: 150, downloadThroughput: 200_000, uploadThroughput: 80_000 };
const cpu = weak ? 6 : 4;
const seed = makeCatalog(scale);
const pictures = 32;
const file = (i: number) => `art-${i % pictures}.webp`;
const log = (data: object) => console.log(JSON.stringify(data));

async function photos() {
  const faces: Buffer[] = [],
    art: Buffer[] = [];
  for (let i = 0; i < pictures; i++) {
    // oxlint-disable-next-line no-await-in-loop -- Avoid holding all the raw pixel buffers in the generator.
    const [small, large] = await Promise.all([picture(320, 320, i), picture(1280, 960, i)]);
    faces.push(small);
    art.push(large);
  }
  for (const [i, card] of seed.cards.entries()) card.mediaPath = i % 3 === 1 ? file(Math.floor(i / 3)) : null;
  log({ pictures, portraitBytes: faces[0]!.length, illustrationBytes: art[0]!.length });
  return (dir: string) => {
    for (const [i, member] of seed.members.entries()) {
      assert(member.avatarPath);
      writeFileSync(join(dir, 'avatars', member.avatarPath), faces[i % pictures]!);
    }
    for (const [i, image] of art.entries()) writeFileSync(join(dir, 'memes', file(i)), image);
  };
}

const { players, origin, close } = await serveScaleFixture(scale, 5, { seed, writeMedia: await photos() });
async function server() {
  const etags = new Map<string, string>();
  for (const label of ['first', 'warm', 'conditional']) {
    const conditional = label === 'conditional';
    let bytes = 0;
    const elapsed: number[] = [];
    await wave(label, players, async (p, index) => {
      await Promise.all(
        Array.from({ length: 6 }, async (_, n) => {
          const id = (index * 7 + n) % pictures;
          const url = mediaPreviewUrl(n % 2 ? `/memes/${file(id)}` : `/avatars/${seed.members[id]!.avatarPath}`);
          const known = etags.get(url);
          if (conditional) assert(known);
          const start = performance.now();
          const response = await fetch(origin + url, {
            headers: { cookie: p.cookie, ...(conditional ? { 'If-None-Match': known! } : {}) },
            signal: AbortSignal.timeout(30000),
          });
          assert.equal(response.status, conditional ? 304 : 200);
          assert.equal(response.headers.get('Cache-Control'), 'private, no-cache');
          const body = await response.bytes();
          elapsed.push(performance.now() - start);
          bytes += body.length;
          const tag = response.headers.get('ETag');
          assert(tag);
          if (conditional) assert.equal(body.length, 0);
          else {
            assert(body.length > 0);
            assert.equal(tag, `"${createHash('sha256').update(body).digest('hex')}"`);
          }
          if (etags.has(url)) assert.equal(tag, etags.get(url));
          etags.set(url, tag);
        }),
      );
    });
    log({ label, bytes, perFile: times(elapsed), files: etags.size });
  }
}

async function flingTo(page: Page, id: string) {
  const tile = page.locator(`#collection-card-${id}`);
  const region = page.locator('#app-scroll-region');
  // Measured rows can differ with label length and font metrics. Stop
  // when the target enters the virtual window, before scrolling past it.
  while (!(await tile.count())) {
    const moved = await region.evaluate((el) => {
      const start = el.scrollTop;
      el.scrollBy({ top: el.clientHeight, behavior: 'instant' });
      return el.scrollTop > start;
    });
    assert(moved, 'The requested summary is missing from the album');
    await page.waitForTimeout(160);
  }
  await tile.scrollIntoViewIfNeeded();
  return tile;
}

async function advanceReader(page: Page) {
  await page.locator('button.collection-summary').first().click();
  const dialog = page.locator('.collection-dialog:modal');
  const next = dialog.locator(`m3e-icon-button[aria-label="${tr('card.next')}"]`);
  for (let serial = 2; serial < readerTarget; serial++) {
    await next.click();
    const card = seed.cards.find((row) => row.serial === serial)!;
    await dialog.locator('h2').filter({ hasText: card.name }).waitFor();
  }
  await dialog.locator('.collection-record').waitFor();
  return next;
}

async function browse(browser: Browser, p: Player, serial: number) {
  const page = await browser.newPage({
    baseURL: origin,
    locale: 'zh-CN',
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  try {
    page.setDefaultTimeout(60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page
      .context()
      .addCookies([{ name: 'hifuu_session', value: p.cookie.split('=')[1]!, url: origin, httpOnly: true }]);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.locator('.home-layout .physical-print[data-renderer]').first().waitFor();
    // Only constrain gallery access. The main browser suite times cold startup.
    const reading = serial === readerTarget;
    if (!reading) await throttleNetwork(session, link);
    const card = seed.cards.find((row) => row.serial === serial)!;
    const filename = card.mediaPath ?? seed.members.find((row) => row.uin === card.memberUin)!.avatarPath!;
    const probe = await page.evaluateHandle((name) => {
      const events: { time: number; edge: number }[] = [];
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = new Proxy(draw, {
        apply(fn, brush, args) {
          const image = args[0];
          if (
            brush.canvas.width >= 480 &&
            image instanceof HTMLImageElement &&
            new URL(image.src).pathname.endsWith(`/${name}`)
          ) {
            events.push({ time: performance.now(), edge: Math.max(image.naturalWidth, image.naturalHeight) });
          }
          return Reflect.apply(fn, brush, args);
        },
      });
      return { events, selected: 0 };
    }, filename);
    await page
      .locator('m3e-nav-item:visible')
      .filter({ hasText: tr('nav.collection') })
      .first()
      .click();
    await page.locator('button.collection-summary').first().waitFor();
    assert.equal(await page.locator('.collection-summary :is(canvas, .still-print)').count(), 0);
    const target = reading ? await advanceReader(page) : await flingTo(page, card.id);
    if (reading) await throttleNetwork(session, link);
    assert.deepEqual(await probe.evaluate((state) => state.events), []);
    await target.evaluate((el, state) => {
      if (!(el instanceof HTMLElement)) throw new Error('Expected an interactive control');
      state.events.length = 0;
      state.selected = performance.now();
      el.click();
    }, probe);
    const archiveAt = await visibleFrame(page, '.collection-dialog:modal:has(.collection-record) h2', card.name);
    const edge = card.mediaPath ? 1280 : 320;
    await page.waitForFunction(({ state, expected }) => state.events.some((e) => e.edge === expected), {
      state: probe,
      expected: edge,
    });
    const { events, selected } = await probe.jsonValue();
    const archiveMs = Math.round(archiveAt - selected);
    assert(archiveMs >= 0);
    assert(events.length);
    const first = events[0]!;
    const final = events.find((e) => e.edge === edge)!;
    const preview = mediaPreviewBound(edge, card.mediaPath ? 960 : edge);
    assert(first.edge === preview || first.edge === edge);
    assert.equal(events.at(-1)!.edge, edge);
    assert.deepEqual(errors, []);
    const measurement = {
      serial,
      archiveMs,
      firstPhotoMs: Math.round(first.time - selected),
      originalMs: Math.round(final.time - selected),
      firstEdge: first.edge,
    };
    log(measurement);
    return measurement;
  } finally {
    await page.close();
  }
}

try {
  await server();
  const browser = await chromium.launch();
  try {
    log({ engine: browser.version(), cpu, link });
    for (const serial of [41, 39, readerTarget]) {
      const readings = [];
      for (let i = 0; i < 3; i++) readings.push(await browse(browser, players[0]!, serial));
      log({
        serial,
        first: times(readings.map((r) => r.firstPhotoMs)),
        original: times(readings.map((r) => r.originalMs)),
        archive: times(readings.map((r) => r.archiveMs)),
      });
    }
  } finally {
    await browser.close();
  }
} finally {
  await close();
}
