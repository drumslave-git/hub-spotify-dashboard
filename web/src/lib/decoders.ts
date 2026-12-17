// Which compressed sound this device can decode, found out once and sent with
// the heartbeat. The sound now comes as plain samples (about 1.4 Mbit/s),
// more than the Hub's Wi-Fi carries at times; a compressed stream needs a
// decoder the page can feed piece by piece, and this tells which ones work.

type Probe = Record<string, unknown>;

/** What was found; null until the checks are done. */
export let decoders: Probe | null = null;

// The smallest whole Opus packet: one byte saying "20 ms, stereo, one frame"
// with no frame data, which a decoder turns into 20 ms of silence. Decoding
// it shows the decoder really works, not only that it is listed.
const OPUS_PACKET = new Uint8Array([0xfc]);

/** Decodes one Opus packet with WebCodecs and says what came out. */
function decodeOpus(): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (text: string) => { if (!settled) { settled = true; resolve(text); } };
    try {
      const decoder = new AudioDecoder({
        output: (data) => {
          done(`ok ${data.numberOfFrames} frames, ${data.numberOfChannels} ch, ${data.sampleRate} Hz, ${data.format}`);
          data.close();
        },
        error: (e) => done('error: ' + String(e?.message || e).slice(0, 120)),
      });
      decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 });
      decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: 0, data: OPUS_PACKET }));
      decoder.flush().then(
        () => { done('no output'); decoder.close(); },
        (e) => done('flush failed: ' + String(e?.message || e).slice(0, 120)),
      );
      setTimeout(() => done('timed out'), 5000);
    } catch (e) {
      done('threw: ' + String((e as Error)?.message || e).slice(0, 120));
    }
  });
}

/** Whether WebCodecs lists a codec as supported. */
async function listed(codec: string, sampleRate: number): Promise<boolean | string> {
  try {
    return !!(await AudioDecoder.isConfigSupported({ codec, sampleRate, numberOfChannels: 2 })).supported;
  } catch (e) {
    return 'threw: ' + String((e as Error)?.message || e).slice(0, 80);
  }
}

/** Runs the checks once; the next heartbeat carries the result. */
export async function probeDecoders() {
  const result: Probe = {};
  const hasWebCodecs = typeof AudioDecoder === 'function' && typeof EncodedAudioChunk === 'function';
  result.webCodecs = hasWebCodecs;
  if (hasWebCodecs) {
    result.listed = {
      opus: await listed('opus', 48000),
      aac: await listed('mp4a.40.2', 44100),
      mp3: await listed('mp3', 44100),
      flac: await listed('flac', 44100),
    };
    result.opusDecode = await decodeOpus();
  }
  // Media Source Extensions: the other way to feed compressed sound piece by
  // piece, through an <audio> element.
  const types = ['audio/webm; codecs="opus"', 'audio/mp4; codecs="opus"', 'audio/mp4; codecs="mp4a.40.2"', 'audio/mpeg'];
  result.mediaSource = typeof MediaSource === 'function'
    ? Object.fromEntries(types.map((t) => [t, MediaSource.isTypeSupported(t)]))
    : false;
  decoders = result;
}
