import { ACTIVE_SYSTEM_LOOKUP } from '@hifuu/shared';

function readMutedStorage(): boolean {
  try {
    return window.localStorage.getItem('hifuu_muted') === '1';
  } catch {
    return false;
  }
}

function writeMutedStorage(muted: boolean): void {
  try {
    window.localStorage.setItem('hifuu_muted', muted ? '1' : '0');
  } catch {
    // Ignore storage quota or private-browsing restrictions
  }
}

function reportAudioError(error: unknown) {
  if (import.meta.env.DEV) console.warn('Audio unavailable', error);
}

function hasAudioGesture() {
  try {
    return navigator.userActivation?.hasBeenActive === true;
  } catch {
    // Some embedded browsers expose the property but deny access to it.
    return false;
  }
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean;
  private swishBuffer: AudioBuffer | null = null;

  constructor() {
    this.muted = readMutedStorage();
    if (!('userActivation' in navigator)) return;
    // Opening a pack can await a server response. Prime Web Audio during
    // the first real gesture so asynchronous sounds still have a context.
    const first = new AbortController();
    const prime = () => {
      if (!hasAudioGesture()) return;
      first.abort();
      this.prime();
    };
    for (const name of ['pointerup', 'keydown', 'click']) {
      window.addEventListener(name, prime, { capture: true, passive: true, signal: first.signal });
    }
  }

  private prime(): void {
    this.withAudio((context) => this.getSwishBuffer(context));
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    writeMutedStorage(this.muted);
    if (!this.muted) this.prime();
    else if (this.ctx) {
      // Stop already scheduled chimes and release the device while muted.
      const context = this.ctx;
      this.ctx = null;
      this.swishBuffer = null;
      try {
        void context.close().catch(reportAudioError);
      } catch (error) {
        reportAudioError(error);
      }
    }
    return this.muted;
  }

  // An audio device can disappear after the user gesture, even after a
  // server write has started. A sound must never interrupt its receipt.
  private withAudio(play: (context: AudioContext) => void) {
    if (this.muted || !hasAudioGesture()) return;
    try {
      if (!this.ctx || this.ctx.state === 'closed') this.ctx = new AudioContext();
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(reportAudioError);
      play(this.ctx);
    } catch (error) {
      reportAudioError(error);
    }
  }

  private getSwishBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.swishBuffer) {
      const dur = 0.12;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * (1 - t) ** 1.8 * 0.18;
      }
      this.swishBuffer = buf;
    }
    return this.swishBuffer;
  }

  playSwish(): void {
    this.withAudio((ctx) => {
      const src = ctx.createBufferSource();
      src.buffer = this.getSwishBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 1100;
      src.connect(filter).connect(ctx.destination);
      src.start();
    });
  }

  playUnseal(paper: boolean): void {
    this.withAudio((ctx) => {
      const start = ctx.currentTime;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 0.86;
      filter.frequency.setValueAtTime(paper ? 1300 : 2050, start);
      filter.frequency.exponentialRampToValueAtTime(paper ? 2200 : 4150, start + 0.23);
      filter.connect(ctx.destination);
      // Short, overlapping fibre releases accelerate as the seal parts.
      for (let i = 0; i < 12; i++) {
        const source = ctx.createBufferSource();
        source.buffer = this.getSwishBuffer(ctx);
        source.playbackRate.value = 0.84 + 0.035 * i + Math.random() * 0.19;
        const gain = ctx.createGain();
        gain.gain.value = i === 11 ? 0.73 : 0.35;
        source.connect(gain).connect(filter);
        source.start(start + Math.sqrt(i / 11) * 0.23);
      }
    });
  }

  playRarityChime(tier: number): void {
    this.withAudio((ctx) => {
      const now = ctx.currentTime;
      const chords: number[][] = [
        [392],
        [440, 554.37],
        [523.25, 659.25, 783.99],
        [587.33, 739.99, 880, 1174.66],
        [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98],
      ];
      const normRank = Math.min(
        4,
        Math.max(0, Math.round((Math.max(0, tier) / Math.max(1, ACTIVE_SYSTEM_LOOKUP.maxTier)) * 4)),
      );
      const notes = chords[normRank] ?? [392];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = normRank >= 3 ? 'triangle' : 'sine';
        const t = now + idx * (normRank >= 4 ? 0.05 : 0.055);
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(normRank >= 4 ? 0.13 : 0.085, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + (normRank >= 4 ? 0.95 : 0.42));
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 1.0);
      });
    });
  }

  playChestPop(): void {
    this.playRarityChime(Math.max(0, ACTIVE_SYSTEM_LOOKUP.maxTier - 1));
  }
}

export const soundEngine = new SoundEngine();
