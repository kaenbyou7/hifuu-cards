import { currentBudget } from '../quality.js';
import { grain } from '../stock.js';
import type { Impression } from '../raster.js';
import { CAMERA, CARD, INSERT, PACK, TEAR, cardDistance, packHalfDepth, type Finish, type Stock } from '../spec.js';
import type { Pose } from '../motion.js';
import { COMPONENTS, cardMeshes, type Mesh, wrapperMeshes } from './mesh.js';
import vertex from './paper.vert.glsl?raw';
import fragment from './paper.frag.glsl?raw';

// The DOM reserves this extra space around the die for perspective and the
// lifted strip. The projection uses the same factor on both axes.
export const BORDER = 1.24;
const paperStock: Record<Stock, [number, number, number, number]> = {
  washi: [0.91, 0.62, 0.38, 0.17],
  cotton: [0.78, 0.72, 0.57, 0.41],
  'black-core': [0.68, 0.115, 0.11, 0.15],
  gloss: [0.33, 0.54, 0.43, 0.33],
};
// Metallic response, diffraction, signed relief of the local print plate.
const finishes: Record<Finish, [number, number, number]> = {
  gold: [0.96, 0, 0.75],
  silver: [1, 0, 0.83],
  prism: [1, 1, 0.7],
  varnish: [0.33, 0, 1],
  deboss: [0.08, 0, -1.45],
};
const wrappers = { foil: 1, paper: 2, glassine: 3 };
type GL = WebGL2RenderingContext;

function compile(gl: GL, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('GPU_ALLOCATION_FAILED');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(message ?? 'SHADER_COMPILATION_FAILED');
  }
  return shader;
}

function programFor(gl: GL) {
  const program = gl.createProgram();
  if (!program) throw new Error('GPU_ALLOCATION_FAILED');
  for (const [key, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = compile(gl, key, source);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(message ?? 'SHADER_LINK_FAILED');
  }
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's program binding is a native graphics command.
  gl.useProgram(program);
  return program;
}

function buffer(gl: GL, { vertices, indices }: Mesh) {
  const vao = gl.createVertexArray();
  const points = gl.createBuffer();
  const elements = gl.createBuffer();
  if (!vao || !points || !elements) throw new Error('GPU_ALLOCATION_FAILED');
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, points);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  const stride = COMPONENTS * Float32Array.BYTES_PER_ELEMENT;
  for (const [i, n, offset] of [
    [0, 3, 0],
    [1, 2, 3],
    [2, 3, 5],
  ] as const) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, offset * 4);
  }
  gl.bindVertexArray(null);
  return (copies = 1) => {
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0, copies);
  };
}

function inkPair(gl: GL) {
  let image: Impression | null = null;
  const layers: WebGLTexture[] = [];
  function bind(face: Impression) {
    if (!face.finish) throw new Error('MISSING_COATING_LAYER');
    const changed = face.color !== image?.color || face.finish !== image?.finish;
    for (const [index, source] of [face.color, face.finish].entries()) {
      gl.activeTexture(gl.TEXTURE0 + index);
      const tex = layers[index] ?? gl.createTexture();
      if (!tex) throw new Error('GPU_ALLOCATION_FAILED');
      layers[index] = tex;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (changed) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, index === 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    }
    image = face;
  }
  function release() {
    image = null;
    for (const tex of layers) gl.deleteTexture(tex);
    layers.length = 0;
  }
  return { bind, release };
}

function makeStudio(canvas: HTMLCanvasElement) {
  const modest = currentBudget().modest;
  const context = canvas.getContext('webgl2', {
    alpha: true,
    antialias: !modest,
    depth: true,
    powerPreference: 'low-power',
  });
  if (!context) return null;
  const gl = context;
  const prog = programFor(gl);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const uniform = (name: string) => gl.getUniformLocation(prog, name);
  const u = {
    pose: uniform('pose'),
    lamp: uniform('lamp'),
    size: uniform('size'),
    part: uniform('part'),
    opening: uniform('opening'),
    insert: uniform('insert'),
    seed: uniform('seed'),
    stock: uniform('stock'),
    fibre: uniform('fibre'),
    core: uniform('core'),
    wrap: uniform('wrap'),
  };
  gl.uniform1f(uniform('margin'), BORDER);
  gl.uniform1f(uniform('camera'), CAMERA);
  gl.uniform1i(uniform('artwork'), 0);
  gl.uniform1i(uniform('coatings'), 1);
  gl.uniform1i(uniform('paperTile'), 2);
  gl.uniform3f(uniform('tear'), TEAR.travel, TEAR.bend, TEAR.drop);
  gl.uniform3f(uniform('die'), PACK.seam / PACK.height, PACK.crimp / PACK.height, PACK.margin / PACK.width);
  const card = cardMeshes(modest);
  const pack = wrapperMeshes(modest);
  const mesh = {
    front: buffer(gl, card.front),
    back: buffer(gl, card.back),
    rim: buffer(gl, card.rim),
    sleeve: buffer(gl, pack.sleeve),
    strip: buffer(gl, pack.strip),
  };
  const front = inkPair(gl),
    back = inkPair(gl);
  // The two small, repeatable tiles contain no card data. Keep them for
  // this context, just like the meshes, independent of the active print.
  const tiles = new Map<HTMLCanvasElement, WebGLTexture>();
  let bound: HTMLCanvasElement | undefined;
  function bindTile(tile: HTMLCanvasElement) {
    if (bound === tile) return;
    const cached = tiles.get(tile);
    const tex = cached ?? gl.createTexture();
    if (!tex) throw new Error('GPU_ALLOCATION_FAILED');
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (!cached) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tile);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      tiles.set(tile, tex);
    }
    bound = tile;
  }
  bindTile(grain(false));
  function setStock(surface: Impression) {
    const { finish, stock, wrap } = surface.paper;
    const [roughness, r, g, b] = paperStock[stock];
    gl.uniform4f(u.stock, roughness, ...finishes[finish]);
    gl.uniform3f(u.core, r, g, b);
    gl.uniform1f(u.seed, (surface.seed % 997) / 997);
    gl.uniform1i(u.wrap, wrap ? wrappers[wrap] : 0);
    const layer = surface.grain;
    if (layer) {
      bindTile(layer.tile);
      gl.uniform3f(u.fibre, layer.x, layer.y, layer.strength);
    } else gl.uniform3f(u.fibre, 0, 0, 0);
  }
  let viewportWidth = 0;
  let viewportHeight = 0;
  function frame(size: typeof PACK | typeof CARD, width: number) {
    // A sleeve is taller than its cards. Keep the larger backing store
    // through the handoff and centre the exact die in a smaller viewport.
    // A deliberate quality reduction or a large resize still frees space.
    const requested = Math.ceil(width * BORDER);
    if (!viewportWidth || canvas.width < requested || canvas.width * 0.75 > requested) {
      canvas.width = requested;
      canvas.height = Math.ceil((requested * PACK.height) / PACK.width);
      viewportWidth = 0;
    }
    const x = Math.floor((canvas.width - requested) / 2);
    const y = Math.floor((canvas.height - (requested * size.height) / size.width) / 2);
    const w = canvas.width - 2 * x;
    const h = canvas.height - 2 * y;
    if (w === viewportWidth && h === viewportHeight) return;
    viewportWidth = w;
    viewportHeight = h;
    gl.viewport(x, y, w, h);
    canvas.style.width = `${(BORDER * 100 * canvas.width) / w}%`;
    canvas.style.height = `${(BORDER * 100 * canvas.height) / h}%`;
  }
  function draw(face: Impression, reverse: Impression | null, pose: Pose, width: number, stack: number) {
    const size = face.paper.wrap ? PACK : CARD;
    frame(size, width);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(u.size, size.width, size.height);
    const distance = face.paper.wrap ? 1 : cardDistance(pose.yaw, pose.pitch);
    gl.uniform4f(u.pose, pose.yaw, pose.pitch, pose.flex, distance);
    gl.uniform3f(u.lamp, pose.lightX, pose.lightY, pose.turnArc);
    if (face.paper.wrap) {
      const glass = face.paper.wrap === 'glassine';
      if (reverse && (pose.tear > 0 || glass)) {
        back.bind(reverse);
        setStock(reverse);
        const centre = INSERT.y + CARD.height / 2 - PACK.height / 2;
        const depth = (stack * CARD.thickness) / 2;
        const cant = pose.tear * (1 - pose.slip) * Math.min(0.72, 9 / depth);
        gl.uniform4f(u.insert, centre, CARD.thickness, depth, cant);
        gl.uniform1i(u.part, 4);
        mesh.front();
        gl.uniform1i(u.part, 5);
        mesh.rim(stack);
      }
      if (glass) gl.enable(gl.BLEND);
      front.bind(face);
      setStock(face);
      gl.uniform4f(u.opening, pose.tear, pose.direction, pose.slip, packHalfDepth(stack));
      gl.uniform1i(u.part, 2);
      mesh.sleeve();
      gl.uniform1i(u.part, 3);
      mesh.strip();
      if (glass) gl.disable(gl.BLEND);
    } else {
      const normal = Math.cos(pose.yaw) * Math.cos(pose.pitch);
      gl.uniform1i(u.part, 0);
      if (normal > -0.14 || !reverse) {
        front.bind(face);
        setStock(face);
        mesh.front();
      }
      if (normal < 0.14 && reverse) {
        back.bind(reverse);
        setStock(reverse);
        mesh.back();
      }
      gl.uniform1i(u.part, 1);
      // The core belongs to the physical copy, even when viewing the back.
      setStock(face);
      mesh.rim();
    }
    return !gl.isContextLost();
  }
  return {
    draw,
    release() {
      front.release();
      back.release();
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    },
  };
}

type Studio = NonNullable<ReturnType<typeof makeStudio>>;
type ActiveView = { host: HTMLElement; paint: (draw: Studio['draw'] | null) => void };
let surface: HTMLCanvasElement | undefined;
let studio: Studio | null = null;
let disabled = false;
let lost = false;
let reclaim: number | undefined;
const stack: ActiveView[] = [];

function report(error: unknown) {
  disabled = true;
  if (import.meta.env.DEV) console.warn('Physical print unavailable', error);
}

// Only the foremost visible detail or pack uses WebGL. Everything below it
// retains a static print. Keep the context, release private textures on handoff.
function transfer() {
  window.clearTimeout(reclaim);
  const current = stack.at(-1);
  studio?.release();
  surface?.remove();
  if (!current) {
    if (surface && !lost) {
      // The canvas has already been detached and cleared. Only keep
      // its empty allocation across a short gap between visible views.
      const idle = surface;
      const shrink = () => {
        idle.width = 1;
        idle.height = 1;
      };
      if (document.hidden) shrink();
      else reclaim = window.setTimeout(shrink, 1000);
    }
    return;
  }
  if (!surface) {
    surface = document.createElement('canvas');
    surface.className = 'print-gpu';
    surface.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      lost = true;
      studio = null;
      stack.at(-1)?.paint(null);
      surface?.remove();
    });
    surface.addEventListener('webglcontextrestored', () => {
      lost = false;
      transfer();
    });
  }
  try {
    if (lost) {
      current.paint(null);
      return;
    }
    if (!disabled && !studio) {
      studio = makeStudio(surface);
      if (!studio) disabled = true;
    }
    if (disabled || !studio) {
      current.paint(null);
      return;
    }
    current.host.appendChild(surface);
    current.paint(studio.draw);
  } catch (error) {
    report(error);
    surface.remove();
    current.paint(null);
  }
}

export function mountStudio(view: ActiveView) {
  stack.at(-1)?.paint(null);
  stack.push(view);
  transfer();
  return () => {
    const index = stack.indexOf(view);
    if (index < 0) return;
    stack.splice(index, 1);
    view.paint(null);
    if (index === stack.length) transfer();
  };
}
