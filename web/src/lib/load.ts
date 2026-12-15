// How hard this device is working, as far as a page can tell. Sound that
// stutters on the Hub while its queue is full means the Hub is not keeping
// up with playing it, and these numbers, sent with the heartbeat, show
// whether the page itself is what keeps it busy. Each covers the time since
// the heartbeat before.

const load = {
  /** A timer set for every 100 ms: the latest it fired (ms late), and how often over 50 ms late. */
  late: { worst: 0, over50: 0 },
  /** Tasks that held the page's own thread for over 50 ms: how many, their total and the longest (ms). */
  long: { tasks: 0, total: 0, worst: 0 },
  /** The music's picture: frames drawn, and the longest wait between two (ms). */
  frames: { drawn: 0, worstGap: 0 },
};

let lastFrameAt = 0;
/** The music's picture has drawn a frame (`at` as requestAnimationFrame gives it). */
export function frameDrawn(at: number) {
  load.frames.drawn++;
  if (lastFrameAt) load.frames.worstGap = Math.max(load.frames.worstGap, Math.round(at - lastFrameAt));
  lastFrameAt = at;
}
/** The picture has stopped: the wait until it starts again is no gap. */
export function framesStopped() { lastFrameAt = 0; }

let watching = false;
export function startLoadWatch() {
  if (watching) return;
  watching = true;
  const EVERY = 100;
  let due = performance.now() + EVERY;
  setInterval(() => {
    const now = performance.now(), late = Math.round(now - due);
    due = now + EVERY;
    if (late > load.late.worst) load.late.worst = late;
    if (late > 50) load.late.over50++;
  }, EVERY);
  try {
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver((list) => {
        for (const task of list.getEntries()) {
          const took = Math.round(task.duration);
          load.long.tasks++;
          load.long.total += took;
          if (took > load.long.worst) load.long.worst = took;
        }
      }).observe({ entryTypes: ['longtask'] });
    }
  } catch { /* a browser that does not report long tasks */ }
}

/** The numbers since the last call, for the heartbeat. */
export function loadReport() {
  const report = { late: { ...load.late }, long: { ...load.long }, frames: { ...load.frames } };
  load.late = { worst: 0, over50: 0 };
  load.long = { tasks: 0, total: 0, worst: 0 };
  load.frames = { drawn: 0, worstGap: 0 };
  return report;
}
