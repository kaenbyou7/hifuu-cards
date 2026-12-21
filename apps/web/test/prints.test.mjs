import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MAX_CARDS_PER_PACK, PLATE_WORKS, CardAppearanceSchema, PackAppearanceSchema } from '@hifuu/shared';
import { createServer } from 'vite';

let vite, spec, mesh, quality, master, layouts, motion;
before(async () => {
  vite = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  spec = await vite.ssrLoadModule('/src/prints/spec.ts');
  mesh = await vite.ssrLoadModule('/src/prints/gl/mesh.ts');
  quality = await vite.ssrLoadModule('/src/prints/quality.ts');
  motion = await vite.ssrLoadModule('/src/prints/motion.ts');
  ({ layouts } = await vite.ssrLoadModule('/src/prints/art/layouts.ts'));
  ({ master } = await vite.ssrLoadModule('/src/prints/art/master.ts'));
});
after(async () => {
  await vite?.close();
});

test('the cutting die has room for a full pack below the jagged seam and above the lower crimp', () => {
  const { PACK, CARD, INSERT } = spec;
  assert.ok(INSERT.x > PACK.margin && INSERT.x + CARD.width < PACK.width - PACK.margin);
  assert.ok(PACK.margin >= (MAX_CARDS_PER_PACK * CARD.thickness) / 2);
  assert.ok(Math.max(...mesh.seam) < INSERT.y);
  assert.ok(INSERT.y + CARD.height < PACK.height - PACK.crimp);
  for (let n = 1; n <= MAX_CARDS_PER_PACK; n++) {
    assert.ok(spec.packHalfDepth(n) * 2 > CARD.thickness * n);
    if (n > 1) assert.ok(spec.packHalfDepth(n) > spec.packHalfDepth(n - 1));
  }
});

test('both pouch skins line up at the tear and are joined by folded sides and crimped ends', () => {
  const { PANEL, COMPONENTS, SEAM_SAMPLES } = mesh;
  for (const modest of [true, false]) {
    const { strip, sleeve } = mesh.wrapperMeshes(modest);
    const cuts = [strip, sleeve].map(({ vertices, indices }) => {
      const edges = new Set();
      const alongCut = [];
      const panels = new Set();
      let folds = 0;
      assert.ok(vertices.every(Number.isFinite));
      assert.ok(indices.every((index) => index * COMPONENTS < vertices.length));
      for (let i = 0; i < vertices.length; i += COMPONENTS) {
        const [x, y, z, u, v, panel, distance, lip] = vertices.slice(i, i + COMPONENTS);
        panels.add(panel);
        assert.ok(Math.abs(z) <= 1 && u >= 0 && u <= 1 && v >= 0 && v <= 1);
        const key = [x, y, z, u, v].join(',');
        if (panel === PANEL.face || panel === PANEL.lining) {
          assert.equal(z, panel === PANEL.face ? 1 : -1);
          edges.add(key);
          if (distance === 0) alongCut.push(key);
        } else if (panel === PANEL.lip) {
          assert.equal(distance, 0);
          assert.ok(edges.has(key) && lip >= 0 && lip <= 1);
        } else if (Math.abs(z) === 1) {
          assert.ok(edges.has(key), 'a side vertex must meet the corresponding skin');
        } else if (panel === PANEL.gusset) {
          folds++;
        }
      }
      assert.deepEqual(panels, new Set(Object.values(PANEL)));
      assert.ok(folds > 0);
      assert.equal(alongCut.length, 2 * (SEAM_SAMPLES + 1));
      return alongCut;
    });
    assert.deepEqual(cuts[0], cuts[1]);
  }
});

test('the tilted die stays in bounds with a single camera distance for both axes', () => {
  const { CARD, CAMERA, cardDistance } = spec;
  assert.equal(cardDistance(0, 0), 1);
  for (const pitch of [-0.68, -0.3, 0, 0.3, 0.68]) {
    for (let yaw = -1; yaw < Math.PI + 1; yaw += 0.04) {
      const distance = cardDistance(yaw, pitch);
      for (const x of [-CARD.width / 2, CARD.width / 2]) {
        for (const y of [-CARD.height / 2, CARD.height / 2]) {
          const height = Math.sin(yaw) * Math.sin(pitch) * x + Math.cos(pitch) * y;
          const z = -Math.sin(yaw) * Math.cos(pitch) * x + Math.sin(pitch) * y;
          const scale = 1 / (distance - z / (CAMERA * CARD.width));
          assert.ok(Math.abs(x * Math.cos(yaw) * scale) <= CARD.width * 0.518);
          assert.ok(Math.abs(height * scale) <= CARD.height * 0.518);
        }
      }
    }
  }
});

test('the face, mirrored reverse and layered rim share coordinates and meet without gaps', () => {
  for (const modest of [true, false]) {
    const { front, back, rim } = mesh.cardMeshes(modest);
    const step = mesh.COMPONENTS;
    for (const { vertices, indices } of [front, back, rim]) {
      assert.equal(vertices.length % step, 0);
      assert.equal(indices.length % 3, 0);
      assert.ok(indices.every((index) => index < vertices.length / step));
      assert.ok(vertices.every(Number.isFinite));
      for (let i = 0; i < vertices.length; i += step) {
        assert.ok(Math.abs(vertices[i]) <= spec.CARD.width / 2);
        assert.ok(Math.abs(vertices[i + 1]) <= spec.CARD.height / 2);
        assert.ok(Math.abs(vertices[i + 2]) <= spec.CARD.thickness / 2);
      }
    }
    const paired = new Set();
    for (let i = 0; i < front.vertices.length; i += step) {
      const a = front.vertices,
        b = back.vertices;
      assert.equal(a[i], b[i]);
      assert.equal(a[i + 1], b[i + 1]);
      assert.equal(a[i + 2], -b[i + 2]);
      assert.ok(Math.abs(a[i + 3] + b[i + 3] - 1) < 1e-6);
      assert.equal(a[i + 4], b[i + 4]);
      paired.add([a[i], a[i + 1]].join(','));
    }
    const edge = rim.vertices;
    for (let i = 0; i < edge.length; i += step) {
      if (Math.abs(edge[i + 2]) === spec.CARD.thickness / 2) assert.ok(paired.has([edge[i], edge[i + 1]].join(',')));
    }
  }
});

const card = (composition, kind = 'character', plate) => ({
  kind: 'card',
  card: { kind, appearance: { composition, plate } },
});
const pack = (illustration, palette) => ({
  kind: 'pack',
  pack: { shelf: 'blue', appearance: { illustration, palette } },
});

test('both kinds use the same 21 illustrated plates and a single circular portrait per work', () => {
  const designs = CardAppearanceSchema.shape.composition.unwrap().options;
  assert.equal(designs.length, 21);
  assert.deepEqual(Object.keys(layouts).toSorted(), [...designs, ...Object.keys(PLATE_WORKS)].toSorted());
  assert.equal(layouts['spring-reply'].portrait, null);
  for (const [plate, composition] of Object.entries(PLATE_WORKS)) {
    const front = card(composition, 'character', plate);
    assert.equal(spec.paperFor(front).illustration, plate);
    const artwork = master(spec.paperFor(front), 600, 810);
    for (const layer of [artwork.color, artwork.finish]) assert.match(layer, /viewBox="0 0 600 810"/);
  }
  assert.equal(spec.paperFor(card(undefined)).illustration, 'th07');
  assert.equal(spec.paperFor(card(undefined, 'spell')).illustration, 'th08');
  for (const design of designs) {
    const face = spec.paperFor(card(design));
    assert.equal(face.illustration, design);
    assert.equal(face.finish, 'varnish');
    assert.deepEqual(face, spec.paperFor(card(design, 'spell')));
    const { x, y, radius } = layouts[design].portrait;
    assert.ok(radius > 0 && radius <= Math.min(x, y, spec.CARD.width - x, 555 - y));
  }
  for (const obsolete of [{ composition: 'portrait' }, { palette: 'jade' }, { ornament: 'stars' }]) {
    assert.equal(CardAppearanceSchema.safeParse(obsolete).success, false);
  }
});

test('all art directions have deterministic, equally scaled colour and finish plates with local references only', () => {
  const designs = CardAppearanceSchema.shape.composition.unwrap().options;
  const wrappers = PackAppearanceSchema.shape.illustration.unwrap().options;
  const palettes = PackAppearanceSchema.shape.palette.unwrap().options;
  for (const paper of [
    spec.BACK,
    { ...spec.BACK, illustration: 'panorama' },
    ...designs.map((id) => spec.paperFor(card(id))),
    ...Object.entries(PLATE_WORKS).map(([plate, work]) => spec.paperFor(card(work, 'character', plate))),
    ...palettes.flatMap((palette) => wrappers.map((id) => spec.paperFor(pack(id, palette)))),
  ]) {
    const size = paper.wrap ? spec.PACK : paper.illustration === 'panorama' ? spec.PANORAMA : spec.CARD;
    for (const request of [60, 201.5, 624, 707.1, 1999]) {
      const { width, height } = quality.rasterSize(paper, request);
      assert.ok(Number.isInteger(width) && Number.isInteger(height));
      assert.equal(width * size.height, height * size.width);
    }
    const plates = master(paper, size.width, size.height);
    assert.deepEqual(plates, master(paper, size.width, size.height));
    if (paper.wrap) {
      const cuts = /<clipPath id="(?:packCut|window|glass)">.*?<\/clipPath>/g;
      assert.match(plates.color, /<clipPath id="packCut">/);
      assert.deepEqual(plates.finish.match(cuts), plates.color.match(cuts), paper.illustration);
      for (const layer of Object.values(plates)) assert.match(layer, /clip-path="url\(#packCut\)"/);
    }
    for (const svg of Object.values(plates)) {
      if (!paper.palette) assert.doesNotMatch(svg, /<text\b/);
      assert.doesNotMatch(svg, /undefined|NaN|Infinity|<foreignObject|<script|href="[^#]|(?:skew[XY]|matrix)\(/);
      assert.match(svg, new RegExp(`^<svg [^>]*width="${size.width}" height="${size.height}"`));
      assert.match(svg, new RegExp(`^<svg [^>]*viewBox="0 0 ${size.width} ${size.height}"`));
      for (const [, args] of svg.matchAll(/scale\(([^)]+)\)/g)) {
        const [x, y = x] = args
          .trim()
          .split(/[,\s]+/)
          .map(Number);
        assert.ok(x && Math.abs(x) === Math.abs(y), args);
      }
      assert.match(svg, /preserveAspectRatio="xMidYMid meet"/);
      const names = Array.from(svg.matchAll(/ id="([^"]+)"/g), ([, id]) => id);
      const ids = new Set(names);
      assert.equal(ids.size, names.length);
      for (const [, target] of svg.matchAll(/(?:href="#|url\(#)([-\w]+)/g)) assert.ok(ids.has(target), target);
    }
  }
});

test('framing a panorama, a tall strip or a square keeps the exact target ratio and clamps focal points', () => {
  for (const [w, h] of [
    [4096, 64],
    [64, 4096],
    [199, 199],
    [1, 1],
  ]) {
    for (const point of [
      [0, 1],
      [0.4, 0.11],
      [1, 0],
    ]) {
      for (const ratio of [1, 470 / 340, 519 / 355]) {
        const crop = spec.pictureCrop(w, h, ratio, point);
        assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.w <= w + 1e-6 && crop.y + crop.h <= h + 1e-6);
        assert.ok(Math.abs(crop.w / crop.h - ratio) < 1e-6);
      }
    }
  }
});

const sequence = (code) => {
  const random = spec.sequence(spec.seedOf(code));
  return Array.from({ length: 10 }, () => random());
};

test('device budgets change the resolution only and paper grain is attached to the instance', () => {
  const desktop = quality.renderingBudget({ concurrency: 16, memory: 8, pixelRatio: 2 });
  for (const hints of [{ concurrency: 2 }, { concurrency: 8, memory: 2 }, { concurrency: 16, saveData: true }]) {
    const budget = quality.renderingBudget({ ...hints, pixelRatio: 3 });
    assert.ok(budget.modest);
    assert.ok(budget.artPixels < desktop.artPixels && budget.cardWidth < desktop.cardWidth);
  }
  assert.deepEqual(sequence('HF-ABCDE2'), sequence('HF-ABCDE2'));
  assert.notDeepEqual(sequence('HF-ABCDE2'), sequence('HF-ABCDE3'));
});

test('resolution reacts to sustained stalls without accumulating idle gaps or degrading a resized card twice', () => {
  const viewport = new quality.PrintViewport();
  const requested = 1320;
  let time = 0;
  const sample = (interval) => {
    time += interval;
    viewport.observe(requested, time);
  };
  for (let i = 0; i < 20; i++) {
    sample(50);
    for (let j = 0; j < 8; j++) sample(16);
  }
  assert.equal(viewport.width(requested), requested);
  for (let i = 0; i < 10; i++) {
    sample(50);
    sample(50);
    sample(50);
    if (i % 2) viewport.observe(requested);
    else sample(500);
  }
  assert.equal(viewport.width(requested), requested);
  for (let i = 0; i < 4; i++) {
    sample(16);
    sample(50);
  }
  assert.ok(viewport.width(requested) < requested);
  assert.equal(viewport.width(580), 580);
  for (let i = 0; i < 50; i++) sample(50);
  assert.equal(viewport.width(requested), 380);
  assert.equal(viewport.width(290), 290);
});

// Drive the real frame scheduler with input sampled slightly after the
// presentation timestamp, as happens with coalesced browser pointer events.
function frames(t) {
  let now = 0,
    id = 0;
  const pending = new Map();
  t.mock.method(performance, 'now', () => now + 2);
  globalThis.requestAnimationFrame = (step) => {
    pending.set(++id, step);
    return id;
  };
  globalThis.cancelAnimationFrame = (key) => pending.delete(key);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const initial = { back: false, lit: false, wrap: 'sealed', reduced: false };
  const samples = [];
  const movement = new motion.Movement(initial, (pose) => samples.push(pose));
  return {
    movement,
    initial,
    pending,
    tick(ms = 1000 / 60) {
      assert.equal(pending.size, 1);
      const [key, callback] = pending.entries().next().value;
      pending.delete(key);
      callback(now);
      now += ms;
      return samples.at(-1);
    },
  };
}

test('paper preparation is cancellable between tiles, tolerates a missing canvas and reuses on-demand work', async (t) => {
  const { preparePaperGrain, grain } = await vite.ssrLoadModule('/src/prints/stock.ts');
  const { pending, tick } = frames(t);
  const warn = t.mock.method(console, 'warn', () => {});
  let brushes = 0;
  const context = {
    createImageData: () => ({ data: new Uint8ClampedArray(4) }),
    putImageData() {},
    beginPath() {},
    moveTo() {},
    quadraticCurveTo() {},
    stroke() {},
  };
  globalThis.document = { createElement: () => ({ getContext: () => (++brushes === 1 ? null : context) }) };
  t.after(() => {
    delete globalThis.document;
  });

  preparePaperGrain();
  tick();
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(pending.size, 0);

  const cancel = preparePaperGrain();
  tick();
  assert.equal(brushes, 2);
  assert.equal(pending.size, 1);
  cancel();
  assert.equal(pending.size, 0);

  preparePaperGrain();
  const urgent = grain(true);
  tick();
  assert.equal(grain(true), urgent);
  assert.equal(preparePaperGrain(), undefined);
  assert.equal(brushes, 3);
  assert.equal(pending.size, 0);
});

test('a continuous pointer sweep advances each frame and settles without an idle loop', (t) => {
  const { movement, tick, pending } = frames(t);
  let prior = 0;
  for (let frame = 0; frame < 60; frame++) {
    for (let sample = 1; sample <= 6; sample++) movement.tilt((frame + sample / 6) / 60, 0.45);
    const pose = tick(1000 / 120);
    assert.ok(pose.yaw > prior && pose.yaw <= motion.TILT_RADIANS);
    assert.ok(pose.pitch < 0);
    prior = pose.yaw;
  }
  assert.ok(prior > motion.TILT_RADIANS * 0.875);
  movement.tilt(0, 0);
  for (let frame = 0; frame < 40 && pending.size; frame++) {
    const pose = tick();
    assert.ok(pose.yaw < prior && pose.yaw >= 0);
    prior = pose.yaw;
  }
  assert.equal(prior, 0);
  assert.equal(pending.size, 0);
});

test('foil softening follows a turn, including reversal and switching to reduced motion', (t) => {
  const { movement, tick, pending, initial } = frames(t);
  const half = motion.TURN_DURATION_MS / 2;
  movement.set({ ...initial, back: true });
  assert.equal(tick(half + 2).turnArc, 0);
  const edge = tick();
  assert.ok(Math.abs(edge.yaw - Math.PI / 2) < 0.001);
  assert.ok(edge.turnArc > 0.999);
  movement.set(initial);
  const reverse = tick(half);
  assert.equal(reverse.turnArc, edge.turnArc);
  assert.ok(tick(half + 2).turnArc < 1);
  assert.equal(tick().turnArc, 0);
  movement.tilt(1, 1);
  movement.set({ ...initial, reduced: true, back: true });
  const final = tick();
  assert.equal(final.yaw, Math.PI);
  assert.ok(final.turnArc < 1e-6);
  movement.tilt(0.7, 0.6);
  assert.equal(pending.size, 0);
});

test('a selected preview and its original can bypass a busy results gallery without leaking slots', async (t) => {
  const { requestImage } = await vite.ssrLoadModule('/src/prints/photo-source.ts');
  const images = new Map();
  const original = globalThis.Image;
  t.after(() => {
    if (original) globalThis.Image = original;
    else delete globalThis.Image;
  });
  globalThis.Image = class {
    gate = Promise.withResolvers();
    removeAttribute(name) {
      delete this[name];
    }
    decode() {
      images.set(this.src, this);
      return this.gate.promise;
    }
  };
  const tile = (name, signal = new AbortController().signal) => requestImage(name, signal, 'tile');
  const left = new AbortController();
  const first = tile('first', left.signal);
  const second = tile('second');
  const discarded = tile('discarded', left.signal);
  const next = tile('next');
  const selected = tile('selected');
  assert.deepEqual([...images.keys()], ['first', 'second']);
  selected.promote();
  const full = requestImage('full', new AbortController().signal, 'print');
  assert.deepEqual([...images.keys()], ['first', 'second', 'selected', 'full']);
  assert.equal(images.get('selected').fetchPriority, 'high');

  left.abort();
  assert.equal(await first.source, undefined);
  assert.equal(await discarded.source, undefined);
  assert.equal(images.get('first').src, undefined);
  images.get('first').gate.reject(new Error('late decode'));
  images.get('second').gate.resolve();
  images.get('selected').gate.resolve();
  assert.equal(await selected.source, images.get('selected'));
  assert.equal(await second.source, images.get('second'));
  assert(!images.has('next'));
  images.get('full').gate.resolve();
  assert.equal(await full.source, images.get('full'));
  await Promise.resolve();
  assert(!images.has('discarded'));
  assert.equal(images.get('next').fetchPriority, 'low');
  images.get('next').gate.resolve();
  assert.equal(await next.source, images.get('next'));
});
