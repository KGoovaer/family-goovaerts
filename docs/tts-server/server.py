#!/usr/bin/env python3
"""Offline Dutch (Flemish) text-to-speech for the family wall: Piper behind an OpenAI-compatible endpoint.

    POST /v1/audio/speech   {"input": "Hallo", "voice": "nl_BE-nathalie-medium"?}   ->  audio/wav
    GET  /health

The family dashboard's `TTS_URL` points at this (e.g. http://192.168.0.27:8644/v1). No account, no key, no cloud:
the voice is a 60 MB ONNX model that runs on the CPU (~0.5 s for a sentence). LAN only, like the dashboard itself.
Setup: see README.md in this folder.
"""
import io
import json
import os
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from piper import PiperVoice

VOICES = Path(os.environ.get("PIPER_VOICES", Path(__file__).parent / "voices"))
DEFAULT = os.environ.get("PIPER_VOICE", "nl_BE-nathalie-medium")
PORT = int(os.environ.get("PORT", "8644"))
MAX_CHARS = 1500

_voices: dict[str, PiperVoice] = {}
_lock = threading.Lock()  # one synthesis at a time: the wall asks for a sentence or two


def voice(name: str) -> PiperVoice:
    name = name if (VOICES / f"{name}.onnx").exists() else DEFAULT
    if name not in _voices:
        _voices[name] = PiperVoice.load(VOICES / f"{name}.onnx")
    return _voices[name]


def speak(text: str, name: str) -> bytes:
    buf = io.BytesIO()
    with _lock, wave.open(buf, "wb") as wav:
        voice(name).synthesize_wav(text, wav)
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: bytes, ctype: str = "application/json") -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/health":
            return self._send(200, b'{"ok":true}')
        self._send(404, b'{"error":"not found"}')

    def do_POST(self) -> None:
        if self.path.rstrip("/") not in ("/v1/audio/speech", "/audio/speech"):
            return self._send(404, b'{"error":"not found"}')
        try:
            body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 65536)) or b"{}")
            text = str(body.get("input", "")).strip()[:MAX_CHARS]
            if not text:
                return self._send(400, b'{"error":"empty input"}')
            self._send(200, speak(text, str(body.get("voice", ""))), "audio/wav")
        except Exception as e:  # never take the service down for one bad request
            self._send(500, json.dumps({"error": str(e)[:200]}).encode())

    def log_message(self, fmt: str, *args) -> None:
        print(fmt % args, flush=True)


if __name__ == "__main__":
    voice(DEFAULT)  # fail fast if the model is missing
    print(f"piper tts on :{PORT} (voice {DEFAULT})", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
