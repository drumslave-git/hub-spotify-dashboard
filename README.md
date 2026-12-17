# Nest Hub dashboard

Keeps a custom page on a Google Nest Hub instead of its ambient screen:
time, date, weather and the rain forecast for the next hours on the left, a
Spotify player on the right.

Behind the time and weather is the sky as it is outside: its colours follow
today's sunrise and sunset (dawn, day, golden hour, dusk, night), clouds grey
it, rain or snow falls across it, and stars come out on clear nights. An arc
shows the sun's path today, and after dark the moon's, in its phase, with
moonrise and moonset. While music plays here, a soft spectrum in the
cover's colour moves with it and the cover breathes with the bass. The night
clock shows the moon's phase and the next sunrise.

| | |
|---|---|
| ![Morning: clock, partly cloudy weather, the sun's arc, rain forecast and the last song ready to resume](docs/screenshots/day.png) | ![Golden hour while music plays: weather on the left, the player in the cover's colour on the right](docs/screenshots/playing.png) |
| *Morning, with rain on the way and the last song ready to resume* | *Golden hour, music playing on the dashboard* |
| ![Rain falling across the sky beside a paused song](docs/screenshots/rain.png) | ![Night clock with the moon's phase and the next sunrise](docs/screenshots/night.png) |
| *Rain now; a song paused on another device* | *Night: a dim clock, the moon's phase, the next sunrise* |
| ![Clear evening with stars: the moon's arc, a crescent between moonrise and moonset](docs/screenshots/evening.png) | ![The settings page in a browser: clock, night hours and the weather's place](docs/screenshots/settings.png) |
| *Evening: the moon's way across the sky in place of the sun's* | *The settings page, opened on a phone or PC* |

- `server.py` serves the page, fetches weather (Open-Meteo), and runs the
  keeper: whenever the Hub is idle it casts the page, and re-casts if the page
  stops reporting in. Other Cast apps are left alone; the dashboard returns
  when the Hub goes idle again.
- `spotify.py` handles the one-time Spotify sign-in and talks to the official
  Spotify Web API (what's playing, play/pause, skip, resume). Volume is
  left to the Hub's own buttons.
- `player.py` is the dashboard's own Spotify player: it runs Chrome on the
  server with Spotify's official web player (`web/engine.html`,
  `web/src/engine.ts`), records Chrome's sound and serves it as a stream.
- `web/` is the page on the Hub, in TypeScript with React and Tailwind
  (Vite builds it into `web/dist`, which the server serves). It registers
  itself as a Cast receiver with the idle timeout disabled, which is what
  stops the Hub from closing it, and it plays the server's audio stream.
  While music plays the page takes the colour of the album cover, picked with
  Google's `material-color-utilities`.
- `settings.py` keeps what is changed on the settings page
  (`web/settings.html`, `web/src/settings/`).

## Settings page

Open `https://hub.example.com/settings` (your address) in a browser on a
phone or PC. It is not shown on the Hub. There you can change:

- the clock (12 or 24 hours, timezone) and the hours of the dim night clock;
- the weather's place, found by the town's name;
- what moves: the music's spectrum and glow, the sky and the weather icon;
- the dashboard's name in Spotify, whether it takes over music started
  by voice, and whether the music goes to the Hub compressed; the Spotify
  sign-in is there too.

Below that it shows how the Hub, its sound and the player are doing, with
buttons to cast the dashboard again and to restart the player. The server
reaches the Hub's Cast controls (port 8009, to cast and to move music started
by voice) apart from the page's own reports, so it says so when only those
controls are out of reach while the dashboard is showing; restarting the Hub
brings them back.

Saved changes reach the Hub within seconds, without a restart, and are kept in
`data/settings.json`. They win over `.env`, whose values are the starting
point: each changed setting has a "Back to ..." link, and one put back follows
`.env` again. The page has no password, like the rest of the dashboard: anyone
who can open the dashboard's address can change its settings, so keep that
address inside your home network.

## How music works

The Hub shows one Cast app at a time, so for music to come out of the Hub
while the dashboard stays on screen, the dashboard itself has to make the
sound. The Hub's browser cannot run Spotify's web player, so that player runs
in Chrome inside the container instead. It appears in Spotify as a device
(named by `SPOTIFY_PLAYER_NAME`, default "Dashboard"), and its sound is
streamed to the page, which plays it through the Hub's speaker. The stream is
Opus at 160 kbit/s: plain samples take 1.4 Mbit/s, more than the Hub's Wi-Fi
carries at times. "Compressed sound" on the settings page switches between
the two, for comparing.

- The play button resumes your last Spotify session on that device.
- The list button offers Liked Songs (your 300 most recently liked tracks:
  Spotify's API cannot play the whole collection), your playlists and what you
  played lately; the
  speaker button moves the music to any device Spotify offers.
- Like, shuffle, repeat, tapping the progress bar to jump, and the next track
  are on the card; the album cover fills it while music plays.
- You can also pick "Dashboard" as the device in any Spotify app.
- If Spotify's own app starts on the Hub (for example after "Hey Google,
  play..."), the service notes the track and position, closes that app, re-casts
  the dashboard and continues the music there (`VOICE_TAKEOVER`).
- The Hub holds back the sound of a freshly cast page until the screen is
  touched, but lets a page that reloads itself play at once. So when music
  should come out of the dashboard (after "Hey Google", or picked from a
  phone) and the sound is held, the page reloads itself once, which takes
  about a second, and the music is heard without a tap.
- Pause and skip reach the speaker about half a second later, because the
  sound travels server -> page.
- Spotify Premium is required (a rule of Spotify's web player).

## HTTPS address

Point a hostname with a publicly trusted certificate at the service, e.g. a
reverse-proxy entry `https://hub.example.com` -> `http://<server>:8765`.
Spotify's sign-in only returns to an `https://` address, the Hub must be able
to resolve the name (it may use Google's DNS, not yours) and it only trusts
public certificate authorities. Then set `PUBLIC_URL=https://hub.example.com/`.
The proxy must pass long-lived responses through (`/api/audio.opus` and
`/api/audio` are endless streams).

## Spotify setup (once)

1. At developer.spotify.com/dashboard create an app. Add the redirect URI
   `https://hub.example.com/api/spotify/callback` (your address) and tick
   "Web API" and "Web Playback SDK". Spotify Premium is required.
2. Set `SPOTIFY_CLIENT_ID` to the app's client ID. The redirect address is
   derived from `PUBLIC_URL`; set `SPOTIFY_REDIRECT_URI` only if it differs.
3. Open `https://hub.example.com/api/spotify/login` in a browser and sign in.
   The sign-in is saved in `data/spotify.json`.

When an update needs more permissions from Spotify (likes and playlists came
with 0.3.0), the playlist list shows a "sign in again" line; repeat step 3.

Spotify only allows `https://` redirect addresses, or `http://127.0.0.1` (the
default when the dashboard's address is plain http, for running locally).

## Your own Cast app (optional, for voice-started music)

1. Register at cast.google.com/publish (one-time fee), add a new application
   of type "Custom Receiver" with the dashboard's HTTPS address as the
   receiver URL, and note its app ID.
2. In the same console add the Hub as a test device by serial number, wait
   until it shows as ready, then restart the Hub.
3. Set `CAST_APP_ID` to the app ID.

## Screenshots

The pictures above come from `python tools/screenshots.py`, which builds the
page, serves it with made-up weather for London and captures it in headless
Chrome at the Hub's 1024x600 (the settings page at a PC browser's size). Run it after any change to how the page looks and commit the
new images with that change.

## Releases

The `VERSION` file is the release trigger.

```bash
python tools/release.py patch
```

Commit the bump and push to `main`. The Release workflow then runs the syntax
check and tests, type-checks and builds the page, tags `vX.Y.Z`, and
publishes the image to GitHub's container registry as `ghcr.io/<owner>/<repo>:X.Y.Z` and `:latest`. Pushes that don't
change the version publish nothing. Use `minor` / `major` for bigger changes,
or just edit the file.

The published image is private while the package is private: either make the
package public (GitHub → your profile → Packages → the package → Package
settings), or run `docker login ghcr.io` on the server with a token that has
`read:packages`.

## Deploy on a Linux server

Put `docker-compose.yml` and a `.env` (see `.env.example`) in a folder on the
server, then:

```bash
docker compose pull && docker compose up -d
```

The image is for x86-64 only and is large (about 1.5 GB) because it contains
Chrome; expect a few hundred MB of memory in use.

To update after a release, run that command again. The container starts as
root only to make the mounted `data` folder writable, then runs the service
as an unprivileged user (uid 1000). To build from source
instead of pulling, copy the whole repository and use
`docker compose up -d --build`.

Settings are environment variables, set in `.env`. Compose refuses to start
(and names the variable) while a required one is missing. Those marked * can
be changed later on the [settings page](#settings-page), whose value then wins.

Required:

| Variable | Meaning |
|---|---|
| `HUB_HOST` | The Hub's IP address. Give it a fixed DHCP lease. |
| `PUBLIC_URL` | The dashboard's HTTPS address, which the Hub loads the page from. |
| `TZ` * | Timezone of the clock, e.g. `Europe/London`. |
| `WEATHER_NAME`, `WEATHER_LAT`, `WEATHER_LON` * | Weather location: label and coordinates. |
| `SPOTIFY_CLIENT_ID` | Your Spotify app's client ID. |

Optional:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8765` | Port the page is served on; the reverse proxy points here. |
| `HOUR12` * | `false` | 12-hour clock. |
| `NIGHT_FROM`, `NIGHT_TO` * | `23:00`, `07:00` | Night mode: a dim clock only while nothing plays; a touch brings the dashboard back for a minute. `NIGHT_FROM=off` disables it. |
| `SPOTIFY_REDIRECT_URI` | `PUBLIC_URL` + `api/spotify/callback` | Where Spotify returns after sign-in. |
| `SPOTIFY_PLAYER_NAME` * | `Dashboard` | Name of the dashboard's own player in Spotify. |
| `CAST_APP_ID` | public DashCast app | Your own Cast app ID. |
| `VOICE_TAKEOVER` * | `true` | Move Spotify sessions started on the Hub into the dashboard. |
| `HUBDASH_IMAGE` | published `:latest` | Image to run, e.g. to pin a release. |
| `DATA_PATH` | `./data` | Folder that holds the Spotify sign-in and the settings page's settings. |

Only one instance may point at a Hub; two would keep re-casting over each other.

## Check it

- `http://<server>:8765/` shows the page in a browser. Add `?demo=playing` or
  `?demo=idle` to see the player states without Spotify.
  `?at=HH:MM` shows the sky at another hour (the clock stays real) and
  `?weather=<code>` other weather (an Open-Meteo weather code: 0 clear, 3 overcast,
  63 rain, 73 snow, 95 thunder), e.g. `?demo=idle&at=16:00&weather=0`.
- `http://<server>:8765/api/debug` shows the keeper state, the Hub's last
  heartbeat (including the layout it measured on its own screen), the player
  state, and recent events.
  `threads` and `open_files` count what the service holds: both stay roughly
  level in a healthy service, and one that only grows is a leak (at about 1024
  open files the service stops answering, with `Too many open files` in the
  log).
  `spotify_errors` lists the latest requests Spotify refused, and
  `spotify_refused_until` the requests the server holds back because Spotify
  said to wait (its quota for development-mode apps is counted per account,
  so the server asks Spotify what plays only every 15 to 30 seconds, and
  just after a song should end). While the music plays on the dashboard
  itself, its own player says what plays and Spotify is not asked at all:
  `player.source` shows `dashboard player` then, `Spotify` otherwise.
  Paused there, Spotify is asked as usual, since the player goes on calling
  its last song paused after the music has moved to another device.
  Under `local` it shows the built-in player (`ready` when Chrome is signed
  in to Spotify, how many pages are listening to its sound, and `skipped`:
  pieces of sound a listener lost because it could not take them in time,
  each a gap in what it plays). That player
  can lose its connection to Spotify without noticing, and Spotify then drops
  it from its devices: the server checks Spotify's list every 10 minutes while
  nothing plays there, and whenever play is pressed, and has the player sign
  in afresh when it is missing (`player: connecting to Spotify afresh` in the
  events). Spotify may also go on listing such a player and answer 404 when
  told to play there; the player then signs in afresh too, and the music
  starts on it a few seconds after the press. Under
  `beat.audio` it shows what the Hub's page is doing with that sound.
  The server sends a blip of silence every 10 s while nothing plays, so a
  sound stream that brings nothing for 30 s is dead: the page drops it and
  opens a new one. `beat.audio.stalls` counts those, and each shows up under
  `events` as `audio:stalled`. It happens when the service restarts behind a
  proxy that keeps the page's end of the stream open; until the page listens
  again, Play stays greyed out with "Connecting the sound…".
  `beat.sent` counts the page's heartbeats that got through or failed (with
  the last error), `beat.timers` any long pause in the page's timers (the
  page was frozen) and `beat.mem` its memory use; a failed heartbeat also
  shows up under `events` as `beat-failed`.
- Sound that stutters on the Hub: `beat.audio` says which part is at fault.
  `ahead` is how much sound (ms) was still queued when the latest piece
  arrived, `aheadLowest` the least of that since the heartbeat before, and
  `underruns` counts the times the queue ran dry: these go bad when the sound
  reaches the Hub late (the network, or the server). `kb` is what has arrived;
  `codec` says whether that is Opus or plain samples, and `decodeErrors`
  counts the times the Opus decoder failed and was started afresh. `drops` counts sound
  skipped because more than a second and a half was waiting. If all of that
  is steady and it still stutters, the Hub is not keeping up with playing
  what it has: `clock` compares its sound clock with its wall clock (`behind`
  and `worst`, in ms, grow when the sound clock stops and starts), `output`
  is the browser's own count of gaps in its sound output where it keeps one,
  and `beat.load` shows how busy the page keeps the Hub (`late`: a 100 ms
  timer firing late; `long`: tasks that held the page for over 50 ms;
  `frames`: how smoothly the music's picture is drawn).
  `http://<server>:8765/api/debug/sound` lists these reports for the last two
  hours, one per heartbeat, since a stutter is usually over before anyone
  looks.
- A fault that shows only on the Hub can be narrowed down there: the page
  takes a few settings from the server while it runs. Set one with
  `curl -X POST http://<server>:8765/api/tuning -d '{"lead": 800}'`
  and the page on the Hub loads afresh with it within seconds; `null` in
  place of a value clears it, and `GET /api/tuning` shows what is set. The
  settings are kept in the data folder across restarts, and `beat.tuning`
  shows the ones the page runs with. Switch the music's picture and the moving
  sky off on the settings page first: they are the likeliest to keep the Hub
  busy.

  | Setting | Values | What it does |
  | --- | --- | --- |
  | `lead` | ms, default 250 | how far ahead sound is queued after a silence |
  | `piece` | ms, default 50 | the shortest piece of sound queued on its own |
  | `ahead` | ms, default 1500 | the most sound kept queued before it is skipped |
  | `latency` | `interactive`, `balanced`, `playback` (default) or seconds | the sound buffer asked of the device |
  | `sound` | `element` | play through an `<audio>` element instead of Web Audio |
- `docker logs -f hubdash` shows the same events live.

## Local development (Windows)

```bash
python -m venv .venv
```

```bash
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

The page needs Node.js 24 to build:

```bash
cd web && npm install && npm run build
```

```bash
.venv\Scripts\python.exe server.py --no-keeper
```

Copy `config.example.json` to `config.json`; it supplies settings when the
environment variables are not set. `--no-keeper` serves the page without
casting it. The built-in player needs Chrome and PulseAudio, so it only runs
in the container; `--test-tone` streams a beep instead, to try the page's
sound path (open `http://localhost:8765/?player=1`).

While working on the page, `npm run dev` in `web/` serves it at
`http://localhost:5173/` with live reload, passing `/api` to the server on
port 8765. Without a server, add `?demo=playing` (or `plain`, `idle`,
`night`, `setup`) for made-up player states; `?at=HH:MM` and `?weather=CODE` show
other hours and weather.

```bash
.venv\Scripts\python.exe -m unittest discover -s tests
```

`tools/discover.py` lists Cast devices on the network and
`tools/status.py <hub-ip>` prints what the Hub is running.

## License

MIT, see [LICENSE](LICENSE).
