export const TURN_DURATION_MS = 510;
export const TILT_RADIANS = 0.38;

export type Unwrap = 'sealed' | 'pulling' | 'open';
export type Pose = {
  yaw: number;
  pitch: number;
  flex: number;
  turnArc: number;
  lightX: number;
  lightY: number;
  tear: number;
  direction: number;
  slip: number;
};

export interface ViewState {
  back: boolean;
  lit: boolean;
  wrap: Unwrap;
  reduced: boolean;
}

interface MotionState {
  x: number;
  y: number;
  pressure: number;
  turn: number;
  lift: number;
  tear: number;
  slip: number;
}

type TweenKey = 'turn' | 'lift' | 'tear' | 'slip';
const axes = ['x', 'y', 'pressure'] as const;

type Tween = {
  start: number;
  from: number;
  to: number;
  ms: number;
  easeIn: boolean;
};

function clamp(value: number) {
  return Math.max(-1, Math.min(value, 1));
}

export interface Touch {
  tilt: (x: number, y: number, pressure?: number) => void;
  peel: (amount: number, direction: number) => void;
}

// No idle animation loop. Each channel can be reversed without snapping the
// others (for example, toggling the reading light during a turn).
export class Movement implements Touch {
  private frame = 0;
  private state: MotionState;
  private pending = new Map<TweenKey, Tween>();
  private target = { x: 0, y: 0, pressure: 0 };
  private lastTrackingFrame: number | undefined;
  private mode: ViewState;
  private direction = 1;

  constructor(
    initial: ViewState,
    private readonly draw: (pose: Pose, moving: boolean) => void,
  ) {
    this.mode = initial;
    this.state = {
      x: 0,
      y: 0,
      pressure: 0,
      turn: Number(initial.back),
      lift: Number(initial.lit),
      tear: Number(initial.wrap !== 'sealed'),
      slip: Number(initial.wrap === 'open'),
    };
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.pending.clear();
  }

  private animate(key: TweenKey, to: number, ms: number, easeIn = false) {
    if (this.mode.reduced || ms === 0) {
      this.pending.delete(key);
      this.state[key] = to;
    } else if (this.pending.get(key)?.to !== to) {
      const from = this.state[key];
      if (from === to) this.pending.delete(key);
      else this.pending.set(key, { from, to, start: performance.now(), ms, easeIn });
    }
  }

  // Pointer events may arrive *after* the timestamp of the frame that
  // consumes them. Follow the latest target using the elapsed frame time,
  // never a new tween whose clock restarts on every input sample.
  private follow(time: number) {
    const dt = this.lastTrackingFrame === undefined ? 1000 / 60 : Math.max(0, time - this.lastTrackingFrame);
    const resting = this.target.x === 0 && this.target.y === 0 && this.target.pressure === 0;
    const decay = Math.exp(-dt / (resting ? 60 : 32));
    let tracking = false;
    for (const axis of axes) {
      const destination = this.target[axis];
      const delta = (this.state[axis] - destination) * decay;
      if (Math.abs(delta) < 0.0005) this.state[axis] = destination;
      else {
        this.state[axis] = destination + delta;
        tracking = true;
      }
    }
    this.lastTrackingFrame = tracking ? time : undefined;
    return tracking;
  }

  private readonly update = (time: number) => {
    this.frame = 0;
    for (const [key, t] of this.pending) {
      const elapsed = Math.max(0, Math.min(1, (time - t.start) / t.ms));
      const ratio = t.easeIn ? elapsed * elapsed * (3 - 2 * elapsed) : 1 - (1 - elapsed) ** 3;
      this.state[key] = t.from + (t.to - t.from) * ratio;
      if (elapsed === 1) {
        this.state[key] = t.to;
        this.pending.delete(key);
      }
    }
    const moving = this.follow(time) || this.pending.size > 0;
    if (moving) this.invalidate();
    this.paint(moving);
  };

  // Losing the shared GPU must reveal a complete paper layer in the same
  // task, without advancing the clock or sampling the pointer twice.
  paint(moving = false) {
    const { x, y, turn, pressure, lift, tear, slip } = this.state;
    const damp = this.mode.reduced ? 0 : 1;
    const tilt = (TILT_RADIANS + lift * 0.27) * damp;
    const arc = Math.sin(turn * Math.PI);
    this.draw(
      {
        yaw: Math.PI * turn + x * tilt + lift * 0.245 * damp,
        pitch: -y * tilt * 0.74 - (lift * 0.12 + arc * 0.08) * damp,
        turnArc: arc,
        flex: (pressure * (x * x + 0.24) + arc * 0.5) * damp,
        lightX: -0.24 * x + lift * 0.47,
        lightY: 0.34 * lift - y * 0.16,
        direction: this.direction,
        tear,
        slip,
      },
      moving,
    );
  }

  resetCard(view: ViewState) {
    this.stop();
    this.mode = view;
    for (const axis of axes) this.target[axis] = this.state[axis] = 0;
    this.lastTrackingFrame = undefined;
    this.state.turn = Number(view.back);
    this.state.lift = Number(view.lit);
  }

  invalidate() {
    if (!this.frame) this.frame = requestAnimationFrame(this.update);
  }

  set(view: ViewState) {
    const prev = this.mode;
    this.mode = view;
    if (view.reduced && !prev.reduced) {
      for (const [key, t] of this.pending) this.state[key] = t.to;
      this.stop();
      for (const axis of axes) this.target[axis] = this.state[axis] = 0;
      this.lastTrackingFrame = undefined;
    }
    this.animate('turn', Number(view.back), TURN_DURATION_MS, true);
    this.animate('lift', Number(view.lit), 370, true);
    if (prev.wrap !== view.wrap) {
      this.animate('tear', Number(view.wrap !== 'sealed'), view.wrap === 'sealed' ? 196 : 258, true);
      this.animate('slip', Number(view.wrap === 'open'), view.wrap === 'sealed' ? 0 : 412, true);
      if (view.wrap !== 'sealed') this.tilt(0, 0);
    }
    this.invalidate();
  }

  tilt(x: number, y: number, pressure = 0) {
    if (this.mode.reduced) return;
    this.target.x = clamp(x);
    this.target.y = clamp(y);
    this.target.pressure = clamp(pressure);
    this.invalidate();
  }

  peel(amount: number, direction: number) {
    if (this.mode.wrap !== 'sealed') return;
    if (amount > 0) this.direction = direction < 0 ? -1 : 1;
    this.animate('tear', Math.max(0, Math.min(1, amount)), amount === 0 ? 215 : 0);
    this.invalidate();
  }

  resetSeal() {
    if (this.mode.wrap !== 'sealed') return;
    this.direction = 1;
    this.animate('tear', 0, 0);
    this.invalidate();
  }
}
