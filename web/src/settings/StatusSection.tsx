// How the dashboard is doing right now, in words, with the two things one
// may want to do about it: cast it again, restart the player.
import { useState } from 'react';
import { Row, Section } from './fields';
import { act, type Status } from './server';

function duration(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.round(hours / 24)} days`;
}

/** What the Hub is showing: the words, and whether something is amiss. */
export function hubLine(hub: Status['hub']): [string, boolean] {
  switch (hub.state) {
    case 'showing': return ['Showing the dashboard', false];
    case 'idle': return ['Idle; the dashboard is cast in a moment', false];
    case 'other-app': return [`Showing ${hub.app || 'another app'}; the dashboard returns when that ends`, false];
    case 'stale': return ['The page stopped reporting; it is being cast again', true];
    case 'covered': return ['The Hub covered the page; it is being cast again', true];
    case 'starting': return ['Connecting to the Hub…', false];
    // The server reaches the Hub's Cast controls (to cast, and to move music
    // started by voice) on one connection; the page reports on another. So
    // a page that reports is showing, whatever became of the first.
    case 'error': {
      const since = hub.error_age != null ? ` for ${duration(hub.error_age)}` : '';
      return hub.page_alive
        ? [`Showing the dashboard, but the server has not reached the Hub's Cast controls${since}: casting again and moving music started by voice wait for them`, true]
        : [since ? `The Hub has not answered${since}` : 'The Hub is not answering', true];
    }
    case 'disabled': return ['Not connected to one (started with --no-keeper)', false];
    default: return [hub.state, false];
  }
}

function pageLine(hub: Status['hub']): [string, boolean] {
  if (hub.beat_age == null) return ['No report from the page yet', hub.state === 'showing'];
  const late = !hub.page_alive;
  const up = hub.page_up != null ? `, loaded ${duration(hub.page_up)} ago` : '';
  return [`Last report ${duration(hub.beat_age)} ago${up}`, late];
}

function soundLine(sound: Status['sound']): [string, boolean] {
  if (!sound || sound.mode === 'off') return ['Not started on the Hub', false];
  if (sound.state !== 'running') return ['Held back by the Hub until its screen is touched', true];
  if (!sound.connected) return ['Connecting to the server’s sound…', true];
  const trouble = [
    sound.underruns && `${sound.underruns} ${sound.underruns === 1 ? 'gap' : 'gaps'}`,
    sound.drops && `${sound.drops} ${sound.drops === 1 ? 'skip' : 'skips'}`,
    sound.stalls && `${sound.stalls} lost ${sound.stalls === 1 ? 'connection' : 'connections'}`,
  ].filter(Boolean);
  return [trouble.length ? `Running; ${trouble.join(', ')} since the page loaded` : 'Running, nothing lost', false];
}

function playerLine(player: Status['player']): [string, boolean] {
  switch (player.state) {
    case 'ready': return [player.listeners ? 'Ready, and the Hub is listening' : 'Ready; no page is listening', false];
    case 'off': return ['This server has no player of its own', false];
    case 'waiting': return ['Waiting for the Spotify sign-in', true];
    case 'starting': return ['Starting…', false];
    case 'error': return [player.message || 'The player could not start', true];
    default: return [player.state, false];
  }
}

export function StatusSection({ status }: { status: Status | null }) {
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<{ text: string; bad: boolean } | null>(null);

  const run = (action: 'cast_again' | 'restart_player') => {
    setBusy(true);
    setTold(null);
    act(action)
      .then((reply) => setTold({ text: reply.message, bad: !reply.ok }))
      .catch(() => setTold({ text: 'The dashboard server is not answering.', bad: true }))
      .then(() => setBusy(false));
  };

  if (!status) {
    return <Section title="Status"><p className="text-muted">Asking the server…</p></Section>;
  }
  const [hub, hubBad] = hubLine(status.hub), [page, pageBad] = pageLine(status.hub);
  const [sound, soundBad] = soundLine(status.sound), [player, playerBad] = playerLine(status.player);
  const { spotify, fixed } = status;
  const playing = spotify.active && spotify.title
    ? `${spotify.playing ? 'Playing' : 'Paused'}: ${spotify.title}${spotify.artist ? ' · ' + spotify.artist : ''}`
      + (spotify.device ? ` (on ${spotify.device})` : '')
    : 'Nothing';

  return (
    <Section title="Status">
      <dl className="-my-3">
        <Row label="Hub" bad={hubBad}>{hub}</Row>
        <Row label="Page on the Hub" bad={pageBad}>{page}</Row>
        <Row label="Sound on the Hub" bad={soundBad}>{sound}</Row>
        <Row label="Player" bad={playerBad}>{player}</Row>
        <Row label="Music">{playing}</Row>
        <Row label="Version">{status.version}</Row>
      </dl>

      <div>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="button" disabled={busy} onClick={() => run('cast_again')}>
            Cast the dashboard again
          </button>
          <button type="button" className="button" disabled={busy} onClick={() => run('restart_player')}>
            Restart the player
          </button>
        </div>
        <p className="mt-2 text-[0.9375rem] text-muted">
          Casting again reloads the page on the Hub. Restarting the player stops music playing on the
          dashboard for about ten seconds.
        </p>
        <p role="status" className={told?.bad ? 'mt-2 text-warm' : 'mt-2'}>{told?.text}</p>
      </div>

      <div>
        <h3 className="font-medium">Set in .env</h3>
        <p className="mt-0.5 text-[0.9375rem] text-muted">
          The service needs these to start, so they are changed there, followed by a restart.
        </p>
        <dl className="mt-1">
          <Row label="Hub’s address">{fixed.hub_host}</Row>
          <Row label="Dashboard’s address">{fixed.public_url}</Row>
          <Row label="Cast app">{fixed.cast_app_id || 'DashCast (the public one)'}</Row>
        </dl>
      </div>

      <details>
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Recent events, newest first</summary>
        <ol className="mt-2 flex flex-col gap-1.5 font-mono text-[0.8125rem] leading-snug text-muted">
          {status.events.length
            ? [...status.events].reverse().map((event, index) => <li key={index} className="[overflow-wrap:anywhere]">{event}</li>)
            : <li>Nothing yet.</li>}
        </ol>
      </details>
    </Section>
  );
}
