// The server counts the changes made on the settings page, and the count
// comes along with every answer to the player poll (every two seconds). When
// it moves, the page asks for its settings at once instead of at the next
// minute, so a change shows on the Hub straight away.
let seen: number | undefined;
const listeners = new Set<() => void>();

/** Called with the count in each answer from the server. */
export function settingsRevision(now: number | undefined) {
  if (now === undefined) return;   // an older server
  const moved = seen !== undefined && now !== seen;
  seen = now;
  if (moved) listeners.forEach((fn) => fn());
}

/** Called when the settings have changed on the server. */
export function onSettingsChange(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
