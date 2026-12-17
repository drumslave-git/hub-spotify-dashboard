// What the settings page asks of the server (settings.py, server.py).

/** The settings, with the type of each one's value. */
export interface Values {
  hour12: boolean;
  timezone: string;
  night_on: boolean;
  night_from: string;
  night_to: string;
  weather_name: string;
  weather_latitude: number;
  weather_longitude: number;
  visualizer: boolean;
  motion: boolean;
  player_name: string;
  voice_takeover: boolean;
  sound_opus: boolean;
}
export type SettingName = keyof Values;

/** A setting as the server holds it: its value now, and the one from .env. */
export interface Kept<Value> { value: Value; starting: Value; changed: boolean }
export type KeptSettings = { [Name in SettingName]: Kept<Values[Name]> };

/** What is wrong, by setting; "" is the request as a whole. */
export type Faults = Partial<Record<SettingName | '', string>>;

export interface Place { name: string; region: string; latitude: number; longitude: number; timezone: string }

export interface Status {
  version: string;
  hub: {
    state: string; app: string | null; casts: number;
    beat_age: number | null; page_up: number | null; visible: string | null;
    /** The page on the Hub has reported lately (the server decides how lately). */
    page_alive: boolean;
    /** Seconds since the server lost the Hub's Cast controls (state "error"). */
    error_age: number | null;
  };
  sound: {
    mode: string; state: string; connected: boolean;
    underruns: number; drops: number; stalls: number; ahead: number | null;
  } | null;
  player: { state: string; listeners: number; message?: string; restarts?: number };
  spotify: {
    configured?: boolean; connected?: boolean; needs_login?: boolean; error?: string | null;
    active?: boolean; playing?: boolean; title?: string; artist?: string; device?: string; on_dashboard?: boolean;
  };
  fixed: { hub_host: string; public_url: string; cast_app_id: string };
  store_error: string;
  events: string[];
}

async function answer<Reply>(request: Promise<Response>): Promise<Reply> {
  const reply = await request;
  return (await reply.json()) as Reply;   // read in full, also when it is a refusal
}

export const loadSettings = () =>
  answer<{ settings: KeptSettings }>(fetch('/api/settings', { cache: 'no-store' })).then((reply) => reply.settings);

export const saveSettings = (changes: Partial<Values>) =>
  answer<{ ok: boolean; settings?: KeptSettings; faults?: Faults; store_error?: string }>(
    fetch('/api/settings', { method: 'POST', body: JSON.stringify(changes) }));

export const findPlaces = (name: string) =>
  answer<{ places: Place[]; message?: string }>(
    fetch('/api/places?name=' + encodeURIComponent(name), { cache: 'no-store' }));

export const loadStatus = () => answer<Status>(fetch('/api/status', { cache: 'no-store' }));

export const act = (action: 'cast_again' | 'restart_player') =>
  answer<{ ok: boolean; message: string }>(fetch('/api/action', { method: 'POST', body: JSON.stringify({ action }) }));
