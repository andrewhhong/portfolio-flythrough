/** Main-thread yielding helpers (keep long synchronous builds from blocking input). */
export const yieldToMain = () =>
  new Promise<void>((r) => {
    const sched = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    if (sched?.yield) sched.yield().then(r);
    else setTimeout(r, 0);
  });

/** Resolve when the browser is idle (or after `timeout` ms). */
export const whenIdle = (timeout = 2000) =>
  new Promise<void>((r) => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(() => r(), { timeout });
    else setTimeout(r, 200);
  });
