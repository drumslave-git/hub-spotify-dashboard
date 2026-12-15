// Settings for trying things out on the Hub itself, where no debugger
// reaches. They are set on the server (POST /api/tuning, see tuning.py) and
// come along with every answer to the player poll. They take effect as the
// page loads, so when they change the page keeps the new ones for its next
// load and loads afresh. One that is not set has its default.
//
//   sound: "element"      play through an <audio> element instead of Web Audio
//   latency: "interactive" | "balanced" | "playback" | seconds
//                         the sound buffer asked of the device ("playback")
//   lead: ms              how far ahead of the clock sound is queued after a silence (250)
//   piece: ms             the shortest piece of sound queued on its own (50)
//   ahead: ms             the most sound kept queued; more than that is skipped (1500)
//   visualizer: "off"     no spectrum, glow or breathing cover while music plays
//   motion: "off"         no moving sky and weather icon
import { demo } from './environment';

export type Tuning = Record<string, string | number>;

const KEY = 'hubdash.tuning';
// As the server sent them, to tell when they change.
let asSent = '{}';
try { asSent = sessionStorage.getItem(KEY) || '{}'; } catch { /* no storage: the defaults */ }

/** The settings this load of the page runs with; goes out with the heartbeat. */
export const tuning: Tuning = (() => {
  try {
    const kept: unknown = JSON.parse(asSent);
    return kept && typeof kept === 'object' && !Array.isArray(kept) ? (kept as Tuning) : {};
  } catch { return {}; }
})();

/** Why settings from the server could not be taken up; goes out with the heartbeat. */
export const tuningFault = { text: '' };

export function tunedNumber(name: string, fallback: number, lowest: number, highest: number): number {
  const value = name in tuning ? Number(tuning[name]) : NaN;
  return Number.isFinite(value) ? Math.max(lowest, Math.min(highest, value)) : fallback;
}
export const tunedText = (name: string, fallback: string) => (name in tuning ? String(tuning[name]) : fallback);
export const switchedOff = (name: string) => tunedText(name, 'on') === 'off';

let reloading = false;
/** Called with the settings in each answer from the server. */
export function followTuning(fromServer: Tuning | undefined) {
  if (demo || reloading) return;
  const sent = JSON.stringify(fromServer ?? {});
  if (sent === asSent) return;
  // Kept first: a page that cannot keep them would load afresh for ever.
  try { sessionStorage.setItem(KEY, sent); } catch (error) {
    tuningFault.text = 'cannot keep the settings: ' + String((error as Error)?.message ?? error);
    return;
  }
  reloading = true;
  setTimeout(() => location.reload(), 300);
}
