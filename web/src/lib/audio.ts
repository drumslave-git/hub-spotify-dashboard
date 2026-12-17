// Sound on this device. The server runs the Spotify player; this page plays
// its sound. The audio arrives as Opus packets (or, where the browser cannot
// decode them, as plain 16-bit stereo samples) and is queued on the Web Audio
// clock, so pausing and skipping can cut it off at once. Plain samples take
// about 1.4 Mbit/s, more than the Hub's Wi-Fi carries at times; Opus takes a
// ninth of that.
import { heartbeat, pageStatus } from './heartbeat';
import { demo, isCast, loadedAt, params } from './environment';
import { tunedNumber, tunedText } from './tuning';

const RATE = 48000;
// How the sound is queued. Each can be set from the server to try another
// value on the Hub itself (see tuning.ts).
/** Seconds ahead of the clock that the first sound after a silence is queued. */
const LEAD = tunedNumber('lead', 250, 50, 5000) / 1000;
/** The most sound kept queued, in seconds; what arrives beyond it is skipped. */
const MAX_AHEAD = Math.max(LEAD + 0.25, tunedNumber('ahead', 1500, 300, 10000) / 1000);
/** The shortest piece of sound queued on its own, in sample frames. */
const MIN_FRAMES = Math.round(RATE * tunedNumber('piece', 50, 10, 2000) / 1000);
/** Nothing at all from the sound stream for this long, and it is taken as dead. */
const STALL_MS = 30000;

/** How the sound fares; goes out with the heartbeat. */
export const audio = {
  mode: 'off' as 'off' | 'webaudio' | 'element',
  /** How the sound comes: Opus packets, or plain samples. */
  codec: 'none' as 'none' | 'opus' | 'pcm',
  /** Times the Opus decoder failed and was started afresh. */
  decodeErrors: 0,
  state: 'off' as string,
  connected: false, kb: 0, played: 0,
  underruns: 0, drops: 0, reconnects: 0, stalls: 0, level: 0, rate: 0,
  /** Pieces of sound queued so far. */
  pieces: 0,
  /** Sound still queued when the latest piece arrived, in ms: the safety margin. */
  ahead: 0,
};
// The same over the time since the last heartbeat: the smallest margin seen.
let aheadLowest = Infinity;
// The device's sound clock against its wall clock, sampled every second. A
// device that cannot keep up with playing leaves its sound clock behind.
const clock = {
  /** ms the sound clock fell behind in the seconds it did, added up. */
  behind: 0,
  /** The most it fell behind in one second since the last heartbeat (ms). */
  worst: 0,
  /** Wall clock minus sound clock since the sound started (ms): the net of it. */
  drift: 0,
};
(window as unknown as { dashAudio: typeof audio }).dashAudio = audio;   // readable from a debugging console

export let ctx: AudioContext | null = null;
/** Hears exactly what the speaker plays, so the picture keeps time with the sound. */
export let analyser: AnalyserNode | null = null;
let gain: GainNode | null = null, el: HTMLAudioElement | null = null, started = false;
let baseAt = 0, framesQueued = 0, lastChunk = 0, muteUntil = 0, sources: AudioBufferSourceNode[] = [];
let stash = new Uint8Array(0);

const listeners = new Set<() => void>();
/** Called whenever the sound starts or is held back. */
export function onSoundChange(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const changed = () => listeners.forEach((fn) => fn());

export function startSound() {
  if (started || demo) return;
  // Desktop previews stay silent unless asked (?player=1).
  if (!isCast && params.get('player') !== '1') return;
  started = true;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const element = params.get('audio') === 'element' || tunedText('sound', 'webaudio') === 'element';
  if (!AC || !window.ReadableStream || element) { startElement(); return; }
  audio.mode = 'webaudio';
  let c: AudioContext;
  try { c = new AC({ sampleRate: RATE, latencyHint: latencyAsked() }); } catch { c = new AC(); }
  ctx = c;
  gain = c.createGain();
  analyser = c.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.7;
  analyser.minDecibels = -85;
  analyser.maxDecibels = -22;
  gain.connect(analyser);
  analyser.connect(c.destination);
  audio.rate = c.sampleRate;
  audio.state = c.state;
  reportSoundReload();
  c.onstatechange = () => {
    audio.state = c.state;
    heartbeat('audio:' + c.state);
    changed();
  };
  audio.codec = codecFor(wantedCodec);
  watchClock(c);
  readStream();
}

// How the music comes: the settings page chooses (the server tells the page
// with its state). Opus needs WebCodecs, and a server with no encoder answers
// the Opus stream with 404; plain samples work everywhere.
let wantedCodec: 'opus' | 'pcm' = 'opus', opusRefused = false;
/** Drops the sound stream so that it opens again (as the codec now says). */
let dropStream: (() => void) | null = null;
const codecFor = (wanted: 'opus' | 'pcm') =>
  wanted === 'opus' && typeof AudioDecoder === 'function' && !opusRefused ? 'opus' : 'pcm';

/** Takes the codec chosen on the settings page; a stream already open with
 *  the other one is opened again. */
export function chooseCodec(wanted: 'opus' | 'pcm') {
  wantedCodec = wanted;
  if (audio.mode !== 'webaudio') return;   // not started, or the <audio> fallback
  const codec = codecFor(wanted);
  if (codec === audio.codec) return;
  audio.codec = codec;
  heartbeat('audio:codec:' + codec);
  dropStream?.();
}

function latencyAsked(): AudioContextLatencyCategory | number {
  const asked = tunedText('latency', 'playback');
  if (asked === 'interactive' || asked === 'balanced' || asked === 'playback') return asked;
  const seconds = Number(asked);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 'playback';
}

function watchClock(c: AudioContext) {
  let first: AudioTimestamp | null = null, last: AudioTimestamp | null = null;
  setInterval(() => {
    let stamp: AudioTimestamp | null = null;
    try { stamp = c.state === 'running' ? c.getOutputTimestamp() : null; } catch { /* not offered */ }
    // Nothing has come out yet, or the sound is held: start over when it runs.
    if (!stamp || !stamp.performanceTime || stamp.contextTime == null) { first = last = null; return; }
    const behindSince = (from: AudioTimestamp) =>
      stamp.performanceTime! - from.performanceTime! - (stamp.contextTime! - from.contextTime!) * 1000;
    if (last) {
      const behind = Math.round(behindSince(last));
      if (behind > 5) {
        clock.behind += behind;
        if (behind > clock.worst) clock.worst = behind;
      }
    }
    first ??= stamp;
    clock.drift = Math.round(behindSince(first));
    last = stamp;
  }, 1000);
}

/** What the device says of its own sound output, where it does (Chrome's playbackStats). */
function outputStats() {
  try {
    const stats = (ctx as unknown as { playbackStats?: Record<string, number> } | null)?.playbackStats;
    if (!stats) return null;
    return {
      underruns: stats.underrunEvents,
      underrunMs: Math.round(stats.underrunDuration * 1000),
      seconds: Math.round(stats.totalDuration),
      latencyMs: Math.round(stats.averageLatency * 1000),
      latencyMostMs: Math.round(stats.maximumLatency * 1000),
    };
  } catch { return null; }
}

/** How the sound fares, for the heartbeat; the "since the last heartbeat" numbers start over. */
export function soundReport() {
  const ms = (seconds: number | undefined) => (seconds == null ? null : Math.round(seconds * 1000));
  const report = {
    ...audio,
    kb: Math.round(audio.kb),
    played: Math.round(audio.played),
    aheadLowest: aheadLowest === Infinity ? null : aheadLowest,
    clock: { ...clock },
    output: outputStats(),
    latency: ctx ? { base: ms(ctx.baseLatency), output: ms(ctx.outputLatency) } : null,
  };
  aheadLowest = Infinity;
  clock.worst = 0;
  return report;
}

function readStream() {
  const stop = new AbortController();
  let heard = performance.now(), over = false;
  // The stream can die without ever closing: when the server restarts behind
  // the reverse proxy, the proxy keeps the page's end open and nothing more
  // arrives, so the server sees no listener and the player stays unusable.
  // The server sends at least a blip of silence every 10 s, so a longer
  // quiet means the stream is gone.
  const watch = window.setInterval(() => {
    if (performance.now() - heard < STALL_MS) return;
    audio.stalls++;
    heartbeat('audio:stalled');
    again();
  }, 5000);
  function again() {
    if (over) return;   // the watchdog and the failing read both get here
    over = true;
    clearInterval(watch);
    stop.abort();       // lets go of the connection, and the file the browser holds for it
    audio.connected = false;
    audio.reconnects++;
    stash = new Uint8Array(0);
    closeDecoder();
    setTimeout(readStream, 2000);
  }
  dropStream = again;
  const codec = audio.codec;
  fetch(codec === 'opus' ? '/api/audio.opus' : '/api/audio', { cache: 'no-store', signal: stop.signal }).then((r) => {
    // A server without an Opus encoder: plain samples from now on.
    if (r.status === 404 && codec === 'opus') { opusRefused = true; audio.codec = 'pcm'; }
    // An unread reply would hold a file open in the browser.
    if (!r.ok || !r.body) { r.body?.cancel().catch(() => {}); again(); return; }
    audio.connected = true;
    const reader = r.body.getReader();
    // Not chained with return: an endless promise chain would never be freed.
    const next = () => {
      reader.read().then((res) => {
        if (res.done) { again(); return; }
        heard = performance.now();
        if (codec === 'opus') takePackets(res.value); else takeSamples(res.value);
        next();
      }, again);
    };
    next();
  }, again);
}

/** Adds what arrived to what is left over from before. */
function stashBytes(bytes: Uint8Array) {
  audio.kb += bytes.length / 1024;
  const joined = new Uint8Array(stash.length + bytes.length);
  joined.set(stash, 0);
  joined.set(bytes, stash.length);
  stash = joined;
}

// Plain samples: 16-bit little-endian, left and right in turn.
function takeSamples(bytes: Uint8Array) {
  stashBytes(bytes);
  if (stash.length < MIN_FRAMES * 4) return;
  const usable = stash.length - stash.length % 4;   // whole stereo frames only
  const view = new DataView(stash.buffer, stash.byteOffset, usable);
  const frames = usable / 4;
  const left = new Float32Array(frames), right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    left[i] = view.getInt16(i * 4, true) / 32768;
    right[i] = view.getInt16(i * 4 + 2, true) / 32768;
  }
  stash = stash.slice(usable);
  queueSamples(left, right);
}

// Opus: each packet comes as a 2-byte big-endian length and the packet; a
// length of 0 is the server saying it is still there while nothing plays.
let decoder: AudioDecoder | null = null, packetTime = 0;
let decoded: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>][] = [], decodedFrames = 0;

function takePackets(bytes: Uint8Array) {
  stashBytes(bytes);
  let at = 0;
  while (stash.length - at >= 2) {
    const size = (stash[at] << 8) | stash[at + 1];
    if (stash.length - at - 2 < size) break;   // the rest of it is still on its way
    if (size) decodePacket(stash.slice(at + 2, at + 2 + size));
    at += 2 + size;
  }
  stash = stash.slice(at);
}

function decodePacket(packet: Uint8Array) {
  if (!decoder) {
    const d = new AudioDecoder({
      output: takeDecoded,
      error: () => { audio.decodeErrors++; if (decoder === d) decoder = null; },
    });
    d.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 2 });
    decoder = d;
  }
  // Every packet holds 20 ms; the time stamp only has to keep them in order.
  decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: packetTime, data: packet }));
  packetTime += 20000;
}

function takeDecoded(data: AudioData) {
  const frames = data.numberOfFrames;
  const plane = (index: number) => {
    const out = new Float32Array(frames);
    data.copyTo(out, { planeIndex: Math.min(index, data.numberOfChannels - 1), format: 'f32-planar' });
    return out;
  };
  decoded.push([plane(0), plane(1)]);
  decodedFrames += frames;
  data.close();
  if (decodedFrames < MIN_FRAMES) return;
  // Queued as one piece: fewer, longer pieces are easier on the device.
  const left = new Float32Array(decodedFrames), right = new Float32Array(decodedFrames);
  let at = 0;
  for (const [l, r] of decoded) { left.set(l, at); right.set(r, at); at += l.length; }
  decoded = [];
  decodedFrames = 0;
  queueSamples(left, right);
}

function closeDecoder() {
  if (decoder && decoder.state !== 'closed') decoder.close();
  decoder = null;
  decoded = [];
  decodedFrames = 0;
}

function queueSamples(left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>) {
  const c = ctx!;
  const frames = left.length, quiet = performance.now() - lastChunk;
  lastChunk = performance.now();
  // Not allowed to play yet, or just told to stop: drop it and stay current.
  if (c.state !== 'running' || performance.now() < muteUntil) { baseAt = 0; return; }
  const now = c.currentTime;
  let at = baseAt + framesQueued / RATE;
  const running = !!baseAt && quiet < 1000;   // in the middle of music, not after a pause
  if (running) {
    audio.ahead = Math.round((at - now) * 1000);
    if (audio.ahead < aheadLowest) aheadLowest = audio.ahead;
  }
  if (!baseAt || at < now + 0.02) {
    if (running) audio.underruns++;
    baseAt = Math.ceil((now + LEAD) * RATE) / RATE;   // on a sample boundary
    framesQueued = 0;
    at = baseAt;
  }
  if (at - now > MAX_AHEAD) { audio.drops++; return; }   // clocks drifted: skip ahead

  const buffer = c.createBuffer(2, frames, RATE);
  buffer.copyToChannel(left, 0);
  buffer.copyToChannel(right, 1);
  let peak = 0;
  for (let i = 0; i < frames; i++) {
    const a = left[i];
    if (a > peak) peak = a; else if (-a > peak) peak = -a;
  }
  audio.level = Math.round(peak * 100) / 100;
  const source = c.createBufferSource();
  source.buffer = buffer;
  source.connect(gain!);
  source.start(at);
  sources.push(source);
  if (sources.length > 40) sources.shift();
  framesQueued += frames;
  audio.played += frames / RATE;
  audio.pieces++;
}

/** Stop what is already queued (pause or skip pressed here): no trailing sound. */
export function cutSound(ms: number) {
  if (!ctx) return;
  muteUntil = performance.now() + ms;
  for (const source of sources) { try { source.stop(); } catch { /* not started */ } }
  sources = [];
  baseAt = 0;
}

// Fallback for a browser without Web Audio: let an <audio> element play the
// same stream as a WAV file. Simpler, but it lags a little more.
function startElement() {
  audio.mode = 'element';
  audio.state = 'suspended';
  const a = (el = new Audio());
  a.onplaying = () => { audio.state = 'running'; changed(); };
  a.onpause = () => { audio.state = 'suspended'; };
  a.onerror = a.onended = () => { audio.reconnects++; setTimeout(loadElement, 2000); };
  loadElement();
}
function loadElement() {
  el!.src = '/api/audio.wav?t=' + Date.now();
  el!.play().catch(() => {});
}

/** Browsers only start sound after a touch; every touch is a chance to. */
export function unlockSound() {
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  if (el && el.paused) el.play().catch(() => {});
}
export const soundBlocked = () => audio.mode !== 'off' && audio.state !== 'running';
export const soundRunning = () => !!ctx && ctx.state === 'running';

// The Hub holds back the sound of a freshly cast page until the screen is
// touched (as after "Hey Google": the dashboard is cast again), yet a page
// that reloads itself has been seen playing straight away. So when music is
// meant to come out here and the sound is held, reload once; at most every
// ten minutes, in case it doesn't help. /api/debug shows how it went.
const RELOAD_KEY = 'hubdash.soundReload';
let reloading = false;
export function reloadForSound() {
  if (pageStatus.touches || reloading || !isCast || Date.now() - loadedAt < 3000) return;
  try {
    if (Date.now() - (+(sessionStorage.getItem(RELOAD_KEY) ?? 0) || 0) < 600000) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { return; }
  reloading = true;
  heartbeat('sound-reload');
  setTimeout(() => location.reload(), 300);
}
function reportSoundReload() {
  try {
    if (Date.now() - (+(sessionStorage.getItem(RELOAD_KEY) ?? 0) || 0) > 60000) return;
  } catch { return; }
  setTimeout(() => heartbeat('after-sound-reload:' + audio.state), 2000);
}
