// The dashboard's settings, in a browser on a phone or PC (/settings).
// Changes are made on a draft and applied together with Save; the server
// checks them, keeps them, and the page on the Hub picks them up within
// seconds.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Back, Field, Section, Switch } from './fields';
import { knownZone } from '../lib/time';
import { PlaceSearch } from './PlaceSearch';
import {
  loadSettings, loadStatus, saveSettings,
  type Faults, type KeptSettings, type Place, type SettingName, type Status, type Values,
} from './server';
import { hubLine, StatusSection } from './StatusSection';

/** The settings as edited: like their values, but the two numbers stay text
 *  while they are being typed ("48." is not a number yet). */
type Draft = Omit<Values, 'weather_latitude' | 'weather_longitude'> & {
  weather_latitude: string; weather_longitude: string;
};

const NAMES: SettingName[] = [
  'hour12', 'timezone', 'night_on', 'night_from', 'night_to', 'weather_name', 'weather_latitude',
  'weather_longitude', 'visualizer', 'motion', 'player_name', 'voice_takeover', 'sound_opus',
];

function valuesOf(kept: KeptSettings, which: 'value' | 'starting'): Values {
  return Object.fromEntries(NAMES.map((name) => [name, kept[name][which]])) as unknown as Values;
}
const draftOf = (values: Values): Draft => ({
  ...values,
  weather_latitude: String(values.weather_latitude),
  weather_longitude: String(values.weather_longitude),
});

/** The draft as values to send, and what is wrong with it before it is sent. */
function valuesWanted(draft: Draft): { values: Values; faults: Faults } {
  const faults: Faults = {};
  const numberIn = (name: 'weather_latitude' | 'weather_longitude', most: number) => {
    const value = draft[name].trim() === '' ? NaN : Number(draft[name].replace(',', '.'));
    if (!Number.isFinite(value) || Math.abs(value) > most) faults[name] = `must be a number between −${most} and ${most}`;
    return value;
  };
  // The server may have no list of timezones to check against; a browser has.
  if (!knownZone(draft.timezone.trim())) faults.timezone = 'is not one that exists (try one like Europe/London)';
  return {
    values: {
      ...draft,
      timezone: draft.timezone.trim(),
      weather_latitude: numberIn('weather_latitude', 90),
      weather_longitude: numberIn('weather_longitude', 180),
    },
    faults,
  };
}

// Every timezone the browser knows, to pick from while typing.
const ZONES: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf(kind: string): string[] }).supportedValuesOf('timeZone');
  } catch { return []; }
})();

const position = (latitude: number | string, longitude: number | string) => `${latitude}, ${longitude}`;

export function SettingsPage() {
  const [kept, setKept] = useState<KeptSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failed, setFailed] = useState(false);
  const [faults, setFaults] = useState<Faults>({});
  const [saving, setSaving] = useState(false);
  const [told, setTold] = useState<{ text: string; bad: boolean } | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  // The timezone of a town just picked, when it is not the clock's.
  const [zoneOffered, setZoneOffered] = useState('');
  // Counts the times the place was settled (saved, put back): the town
  // search starts empty again, its "picked" being old news.
  const [settled, setSettled] = useState(0);
  const settlePlace = () => { setZoneOffered(''); setSettled((count) => count + 1); };

  const load = () => {
    setFailed(false);
    loadSettings()
      .then((settings) => { setKept(settings); setDraft(draftOf(valuesOf(settings, 'value'))); })
      .catch(() => setFailed(true));
  };
  useEffect(load, []);

  // The status, every five seconds while the page is looked at.
  useEffect(() => {
    const ask = () => {
      if (document.visibilityState === 'visible') loadStatus().then(setStatus).catch(() => {});
    };
    ask();
    const timer = setInterval(ask, 5000);
    document.addEventListener('visibilitychange', ask);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', ask); };
  }, []);

  const wanted = useMemo(() => (draft ? valuesWanted(draft) : null), [draft]);
  const unsaved = useMemo(() => {
    if (!kept || !draft || !wanted) return [];
    return NAMES.filter((name) => {
      const now = wanted.values[name];
      // A number still being typed counts as a change, whatever it will be.
      return typeof now === 'number' && Number.isNaN(now) ? true : now !== kept[name].value;
    });
  }, [kept, draft, wanted]);

  // Leaving with changes not saved: the browser asks first.
  useEffect(() => {
    if (!unsaved.length) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved.length > 0]);

  if (failed) {
    return (
      <Page status={status}>
        <Section title="The dashboard server is not answering">
          <p className="text-muted">The settings could not be read. Check that the service is running, then try again.</p>
          <button type="button" className="button self-start" onClick={load}>Try again</button>
        </Section>
      </Page>
    );
  }
  if (!kept || !draft || !wanted) {
    return <Page status={status}><p className="text-muted">Reading the settings…</p></Page>;
  }

  const starting = valuesOf(kept, 'starting');
  function set<Name extends keyof Draft>(name: Name, value: Draft[Name]) {
    setDraft((before) => (before ? { ...before, [name]: value } : before));
    setFaults(({ [name]: _settled, ...rest }) => rest);   // settled until the server says otherwise
    setTold(null);
  }
  /** The way back for a text setting, once it differs from its starting value. */
  const back = (name: 'timezone' | 'night_from' | 'night_to' | 'player_name') =>
    (draft[name] !== starting[name] ? { to: starting[name], go: () => set(name, starting[name]) } : null);

  const showFaults = (found: Faults) => {
    setFaults(found);
    const first = NAMES.find((name) => found[name]);
    if (first) document.getElementById('field-' + first)?.focus();
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (saving || !unsaved.length) return;
    if (Object.keys(wanted.faults).length) {
      showFaults(wanted.faults);
      setTold({ text: 'Not saved: see the marked fields.', bad: true });
      return;
    }
    setSaving(true);
    saveSettings(Object.fromEntries(unsaved.map((name) => [name, wanted.values[name]])))
      .then((reply) => {
        if (reply.ok && reply.settings) {
          setKept(reply.settings);
          setDraft(draftOf(valuesOf(reply.settings, 'value')));
          setFaults({});
          settlePlace();
          setTold(reply.store_error
            ? { text: `In use, but it could not be written to the data folder (${reply.store_error}): it is lost when the service restarts.`, bad: true }
            : { text: 'Saved. The Hub shows it within a few seconds.', bad: false });
          loadStatus().then(setStatus).catch(() => {});
        } else {
          showFaults(reply.faults ?? {});
          setTold({ text: reply.faults?.[''] ?? 'Not saved: see the marked fields.', bad: true });
        }
      })
      .catch(() => setTold({ text: 'The dashboard server is not answering. Nothing was saved.', bad: true }))
      .then(() => setSaving(false));
  };

  const discard = () => {
    setDraft(draftOf(valuesOf(kept, 'value')));
    setFaults({});
    settlePlace();
    setTold(null);
  };

  const pickPlace = (place: Place) => {
    setDraft((before) => before && {
      ...before,
      weather_name: place.name,
      weather_latitude: String(place.latitude),
      weather_longitude: String(place.longitude),
    });
    setFaults(({ weather_name: _name, weather_latitude: _latitude, weather_longitude: _longitude, ...rest }) => rest);
    setTold(null);
    setZoneOffered(place.timezone && place.timezone !== draft.timezone ? place.timezone : '');
  };
  const placeMoved = draft.weather_name !== starting.weather_name
    || wanted.values.weather_latitude !== starting.weather_latitude
    || wanted.values.weather_longitude !== starting.weather_longitude;

  const { spotify } = status ?? { spotify: null };
  const signIn = !spotify ? null
    : !spotify.configured ? { line: 'No Spotify app ID is set (SPOTIFY_CLIENT_ID in .env).', bad: true, ask: '' }
    : !spotify.connected ? { line: 'Not signed in.', bad: true, ask: 'Sign in to Spotify' }
    : spotify.needs_login ? { line: 'Signed in, but playlists and likes need a new sign-in.', bad: true, ask: 'Sign in again' }
    : { line: 'Signed in.', bad: false, ask: 'Sign in again' };

  return (
    <Page status={status}>
      <form id="settings-form" onSubmit={save} aria-label="Settings" className="flex flex-col gap-5">
        <Section title="Clock">
          <fieldset>
            <legend className="font-medium">Hours</legend>
            <div className="mt-2 flex flex-wrap gap-3">
              {([[false, '24-hour', '17:05'], [true, '12-hour', '5:05 pm']] as const).map(([twelve, label, sample]) => (
                <label key={label}
                       className="flex min-h-12 flex-1 basis-44 cursor-pointer items-center gap-3 rounded-xl border border-[#5d6570] px-4 has-checked:border-warm has-checked:bg-raised">
                  <input type="radio" name="hour12" className="size-5 flex-none" checked={draft.hour12 === twelve}
                         onChange={() => set('hour12', twelve)} />
                  <span>{label} <span className="text-muted">{sample}</span></span>
                </label>
              ))}
            </div>
          </fieldset>

          <Field name="timezone" label="Timezone" fault={faults.timezone} back={back('timezone')}
                 hint="Region and city, like Europe/London. The clock and the forecast's days follow it.">
            {(ties) => (
              <input {...ties} name="timezone" className="field-input" list="timezones" required
                     value={draft.timezone} onChange={(event) => set('timezone', event.target.value)}
                     autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} />
            )}
          </Field>
          <datalist id="timezones">{ZONES.map((zone) => <option key={zone} value={zone} />)}</datalist>
        </Section>

        <Section title="Night">
          <Switch name="night_on" label="Dim clock at night" on={draft.night_on} set={(on) => set('night_on', on)}
                  hint="During the night hours the Hub shows only a dim clock while no music plays. A touch brings the dashboard back for a minute." />
          {draft.night_on && (
            <div className="grid grid-cols-2 gap-4">
              <Field name="night_from" label="From" fault={faults.night_from} back={back('night_from')}>
                {(ties) => (
                  <input {...ties} name="night_from" type="time" className="field-input" required
                         value={draft.night_from} onChange={(event) => set('night_from', event.target.value)} />
                )}
              </Field>
              <Field name="night_to" label="Until" fault={faults.night_to} back={back('night_to')}>
                {(ties) => (
                  <input {...ties} name="night_to" type="time" className="field-input" required
                         value={draft.night_to} onChange={(event) => set('night_to', event.target.value)} />
                )}
              </Field>
            </div>
          )}
        </Section>

        <Section title="Weather"
                 about={`Now for ${kept.weather_name.value} (${position(kept.weather_latitude.value, kept.weather_longitude.value)}).`}>
          <PlaceSearch key={settled} choose={pickPlace} />
          {zoneOffered && zoneOffered !== draft.timezone && (
            <div className="flex flex-col items-start gap-4 rounded-xl bg-raised p-4">
              <p>{draft.weather_name} is in the timezone {zoneOffered}; the clock is set to {draft.timezone}.</p>
              <button type="button" className="button" onClick={() => { set('timezone', zoneOffered); setZoneOffered(''); }}>
                Use {zoneOffered}
              </button>
            </div>
          )}
          <Field name="weather_name" label="Name shown on the dashboard" fault={faults.weather_name}>
            {(ties) => (
              <input {...ties} name="weather_name" className="field-input" required maxLength={60}
                     value={draft.weather_name} onChange={(event) => set('weather_name', event.target.value)}
                     autoComplete="off" />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field name="weather_latitude" label="Latitude" fault={faults.weather_latitude}>
              {(ties) => (
                <input {...ties} name="weather_latitude" className="field-input" inputMode="decimal" required
                       value={draft.weather_latitude} onChange={(event) => set('weather_latitude', event.target.value)}
                       autoComplete="off" />
              )}
            </Field>
            <Field name="weather_longitude" label="Longitude" fault={faults.weather_longitude}>
              {(ties) => (
                <input {...ties} name="weather_longitude" className="field-input" inputMode="decimal" required
                       value={draft.weather_longitude} onChange={(event) => set('weather_longitude', event.target.value)}
                       autoComplete="off" />
              )}
            </Field>
          </div>
          {placeMoved && (
            <Back to={`${starting.weather_name} (${position(starting.weather_latitude, starting.weather_longitude)})`}
                  go={() => {
                    set('weather_name', starting.weather_name);
                    set('weather_latitude', String(starting.weather_latitude));
                    set('weather_longitude', String(starting.weather_longitude));
                    settlePlace();
                  }} />
          )}
        </Section>

        <Section title="Look and motion" about="Switching these off also gives the Hub less to do.">
          <Switch name="visualizer" label="Music made visible" on={draft.visualizer} set={(on) => set('visualizer', on)}
                  hint="While music plays on the dashboard: a spectrum behind the controls, a glow, and a cover that breathes with the bass." />
          <Switch name="motion" label="Moving sky and weather icon" on={draft.motion} set={(on) => set('motion', on)}
                  hint="Twinkling stars, falling rain and snow, and the weather icon's small movements." />
        </Section>

        <Section title="Spotify">
          <div>
            <p className={signIn?.bad ? 'text-warm' : undefined}>{signIn ? signIn.line : 'Asking the server…'}</p>
            {signIn?.ask && (
              <a href="/api/spotify/login" target="_blank" rel="noopener" className="button mt-3">
                {signIn.ask}<span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </div>
          <Field name="player_name" label="The dashboard's name in Spotify" fault={faults.player_name} back={back('player_name')}
                 hint="How the dashboard's own player is listed among Spotify's devices. Changing it restarts the player: music playing on the dashboard stops for about ten seconds.">
            {(ties) => (
              <input {...ties} name="player_name" className="field-input" required maxLength={40}
                     value={draft.player_name} onChange={(event) => set('player_name', event.target.value)}
                     autoComplete="off" />
            )}
          </Field>
          <Switch name="voice_takeover" label="Take over music started by voice" on={draft.voice_takeover}
                  set={(on) => set('voice_takeover', on)}
                  hint="When “Hey Google” starts Spotify on the Hub, the music moves into the dashboard and the dashboard returns to the screen." />
          <Switch name="sound_opus" label="Compressed sound" on={draft.sound_opus} set={(on) => set('sound_opus', on)}
                  hint="The music goes to the Hub as Opus, 160 kbit/s, instead of plain samples at 1.4 Mbit/s, so a weak moment of Wi-Fi does not make it stutter. Off is only for comparing." />
        </Section>
      </form>

      <StatusSection status={status} />

      {/* Always there, so a screen reader hears what is put in it. */}
      <p role="status" className="sr-only">{told?.text}</p>
      {(unsaved.length > 0 || told) && (
        <div className="fixed inset-x-0 bottom-0 border-t border-line bg-panel/95 backdrop-blur
                        pt-3 pr-[env(safe-area-inset-right)] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)]">
          <div className="mx-auto flex max-w-[44rem] flex-wrap px-4 sm:px-6 items-center justify-between gap-x-4 gap-y-2">
            <p className={told?.bad ? 'min-w-0 flex-1 basis-48 text-warm' : 'min-w-0 flex-1 basis-48'}>
              {told ? told.text : `${unsaved.length} unsaved ${unsaved.length === 1 ? 'change' : 'changes'}`}
            </p>
            {unsaved.length > 0 && (
              <div className="flex flex-none gap-3">
                <button type="button" className="button" disabled={saving} onClick={discard}>Discard</button>
                <button type="submit" form="settings-form" className="button button-main" disabled={saving}>
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}

/** The page's frame: what this is, how the Hub is doing, then the sections. */
function Page({ status, children }: { status: Status | null; children: ReactNode }) {
  const [line, bad] = status ? hubLine(status.hub) : ['', false];
  return (
    <main className="mx-auto flex max-w-[44rem] flex-col gap-5 px-4 pt-8 pb-36 sm:px-6 sm:pt-12">
      <header className="px-1">
        <p className="text-muted">Nest Hub dashboard</p>
        <h1 className="text-[2.25rem] leading-tight font-semibold tracking-[-0.02em]">Settings</h1>
        <p className={bad ? 'mt-2 min-h-6 text-warm' : 'mt-2 min-h-6 text-muted'}>
          {status && <>Hub: {line}. <a href="/" className="text-cool underline underline-offset-4 hover:text-fg">Open the dashboard</a></>}
        </p>
      </header>
      {children}
    </main>
  );
}
