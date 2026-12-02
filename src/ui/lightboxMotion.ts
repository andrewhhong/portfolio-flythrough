/**
 * Motion helpers for the trip lightbox (#91): a tiny rAF spring, a linear tween (reduced motion), the
 * photo fit, rubber-banding and the velocity-based swipe snap. Pure where possible (lightboxMotion.test.ts).
 */

/** Largest box with the photo's aspect that fits (W × H), never upscaled past `cap`. Whole CSS px. */
export function fitPhoto(w: number, h: number, W: number, H: number, cap = 1.25) {
  const s = Math.max(0, Math.min(W / w, H / h, cap));
  return { w: Math.round(w * s), h: Math.round(h * s) };
}

/** Past an end: follows the finger at ~half speed at first, resistance grows, never more than `max` (slides). */
export function rubber(over: number, max = 0.22) {
  const d = Math.abs(over);
  return Math.sign(over) * max * (1 - 1 / (1 + (d * 0.55) / max));
}

/** Clamp a free position (slides) to [0, n-1] with rubber-banding past both ends. */
export function bandPos(raw: number, n: number) {
  if (raw < 0) return rubber(raw);
  if (raw > n - 1) return n - 1 + rubber(raw - (n - 1));
  return raw;
}

/**
 * Where a released swipe lands. `pos` = current position (slides), `v` = velocity (slides / s, + = toward the
 * next photo), `from` = the slide the drag started on. A flick (fast enough) always moves one; otherwise the
 * momentum-projected position rounds. At most one slide per swipe, never past the ends.
 */
export function snapTarget(pos: number, v: number, from: number, n: number) {
  const FLICK = 0.9; // slides / s (≈ 0.4 px/ms on a 390 px phone)
  let t: number;
  if (Math.abs(v) > FLICK && Math.abs(pos - from) > 0.015) t = from + Math.sign(v);
  else t = Math.round(pos + v * 0.12);
  t = Math.max(from - 1, Math.min(from + 1, t));
  return Math.max(0, Math.min(n - 1, t));
}

/** Velocity (units / ms) from recent samples, over the last `win` ms. */
export function velocity(samples: { t: number; x: number }[], win = 90) {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let first = samples[samples.length - 2];
  for (let i = samples.length - 2; i >= 0; i--) {
    if (last.t - samples[i].t > win) break;
    first = samples[i];
  }
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

export type Spring = {
  /** animate toward `target`, optionally replacing the current velocity (units / s) */
  to(target: number, v?: number, onRest?: () => void): void;
  /** jump (no animation) */
  set(x: number): void;
  stop(): void;
  readonly value: number;
  readonly target: number;
};

/** Damped spring integrated per frame (semi-implicit Euler, 4 substeps). ζ ≈ 0.9 by default: one soft settle. */
export function createSpring(onUpdate: (x: number) => void, opts: { stiffness?: number; damping?: number; rest?: number } = {}): Spring {
  const k = opts.stiffness ?? 300, c = opts.damping ?? 31, rest = opts.rest ?? 0.0006;
  let x = 0, v = 0, target = 0, raf = 0, last = 0;
  let done: (() => void) | undefined;
  const step = (t: number) => {
    const dt = Math.min(0.034, Math.max(0.001, (t - last) / 1000));
    last = t;
    for (let i = 0; i < 4; i++) {
      const h = dt / 4;
      v += (-k * (x - target) - c * v) * h;
      x += v * h;
    }
    if (Math.abs(v) < rest * 10 && Math.abs(x - target) < rest) {
      x = target;
      v = 0;
      raf = 0;
      onUpdate(x);
      const d = done;
      done = undefined;
      d?.();
      return;
    }
    onUpdate(x);
    raf = requestAnimationFrame(step);
  };
  return {
    to(t, vel, onRest) {
      target = t;
      if (vel !== undefined) v = vel;
      done = onRest;
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(step);
      }
    },
    set(nx) {
      cancelAnimationFrame(raf);
      raf = 0;
      x = target = nx;
      v = 0;
      done = undefined;
      onUpdate(x);
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      v = 0;
      done = undefined;
    },
    get value() {
      return x;
    },
    get target() {
      return target;
    },
  };
}

/** Linear-ish tween (ease-out), for the reduced-motion fades. Returns a cancel. */
export function tween(from: number, to: number, ms: number, onUpdate: (x: number) => void, onDone?: () => void) {
  const t0 = performance.now();
  let raf = 0;
  const step = (t: number) => {
    const u = Math.min(1, (t - t0) / ms);
    onUpdate(from + (to - from) * (1 - (1 - u) * (1 - u)));
    if (u < 1) raf = requestAnimationFrame(step);
    else onDone?.();
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
