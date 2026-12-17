"""Opus encoding through the system's libopus.

The page used to get the sound as plain samples, about 1.4 Mbit/s. At times
the Hub's Wi-Fi carries only half of that, and the sound stutters. Opus at
160 kbit/s is a ninth of it and sounds the same; the Hub's browser decodes
it (WebCodecs).

On the wire every packet goes as a 2-byte big-endian length and the packet.
A length of 0 carries nothing: the stream sends one now and then while
nothing plays, so the page can tell the connection is alive.
"""
from __future__ import annotations

import ctypes
import ctypes.util
import struct

RATE = 48000                 # Opus works at 48 kHz
CHANNELS = 2
FRAME_SAMPLES = RATE // 50   # 20 ms per packet
FRAME_BYTES = FRAME_SAMPLES * CHANNELS * 2   # 16-bit samples
BITRATE = 160000

_APPLICATION_AUDIO = 2049
_SET_BITRATE = 4002
_MAX_PACKET = 4000

KEEPALIVE = b"\x00\x00"      # an empty packet: "still here"


def _load():
    name = ctypes.util.find_library("opus") or "libopus.so.0"
    try:
        lib = ctypes.CDLL(name)
    except OSError:
        return None
    lib.opus_encoder_create.restype = ctypes.c_void_p
    lib.opus_encoder_create.argtypes = [ctypes.c_int32, ctypes.c_int, ctypes.c_int, ctypes.POINTER(ctypes.c_int)]
    lib.opus_encode.restype = ctypes.c_int32
    lib.opus_encode.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_int32]
    lib.opus_encoder_ctl.restype = ctypes.c_int
    lib.opus_encoder_destroy.argtypes = [ctypes.c_void_p]
    return lib


_lib = _load()


def available() -> bool:
    """Whether libopus is installed (it is in the container)."""
    return _lib is not None


def frame(packet: bytes) -> bytes:
    """One packet as it goes on the wire."""
    return struct.pack(">H", len(packet)) + packet


class Encoder:
    """Turns 48 kHz 16-bit stereo samples into framed Opus packets.

    Takes any amount of sound; what is short of a whole 20 ms packet waits
    for the next call.
    """

    def __init__(self) -> None:
        if _lib is None:
            raise OSError("libopus is not installed")
        error = ctypes.c_int()
        self._state = _lib.opus_encoder_create(RATE, CHANNELS, _APPLICATION_AUDIO, ctypes.byref(error))
        if error.value != 0 or not self._state:
            raise OSError(f"opus_encoder_create failed ({error.value})")
        _lib.opus_encoder_ctl(ctypes.c_void_p(self._state), _SET_BITRATE, ctypes.c_int32(BITRATE))
        self._out = ctypes.create_string_buffer(_MAX_PACKET)
        self._pending = b""

    def encode(self, pcm: bytes) -> bytes:
        self._pending += pcm
        out = []
        while len(self._pending) >= FRAME_BYTES:
            samples, self._pending = self._pending[:FRAME_BYTES], self._pending[FRAME_BYTES:]
            size = _lib.opus_encode(self._state, samples, FRAME_SAMPLES, self._out, _MAX_PACKET)
            if size < 0:
                raise OSError(f"opus_encode failed ({size})")
            out.append(frame(self._out.raw[:size]))
        return b"".join(out)

    def __del__(self) -> None:
        if _lib is not None and getattr(self, "_state", None):
            _lib.opus_encoder_destroy(self._state)
