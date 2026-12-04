# Server voice for "talk to Hermes"

The orb on the wall speaks Hermes' answer. Without a server voice it relies on the tablet (Fully Kiosk's Android
text-to-speech, which needs the Plus licence + JavaScript interface, or the WebView's `speechSynthesis`, which often has
no Dutch voice) and stays silent when that isn't there. With `TTS_URL` set the dashboard fetches the audio from a
text-to-speech server and the tablet only has to play it, which works in any browser.

`server.py` is such a server: [Piper](https://github.com/OHF-Voice/piper1-gpl) with the Flemish `nl_BE-nathalie-medium`
voice, OpenAI-compatible (`POST /v1/audio/speech`), offline, CPU only. It runs next to Hermes:

```bash
mkdir -p ~/piper-tts && cd ~/piper-tts
cp <repo>/docs/tts-server/server.py .
uv venv --python 3.11 .venv && uv pip install --python .venv/bin/python piper-tts
.venv/bin/python -m piper.download_voices --data-dir voices nl_BE-nathalie-medium   # nl_BE-rdh-medium is the male one
```

systemd user unit (`~/.config/systemd/user/piper-tts.service`, `loginctl enable-linger` once):

```ini
[Unit]
Description=Piper TTS for the family wall
After=network-online.target

[Service]
WorkingDirectory=%h/piper-tts
ExecStart=%h/piper-tts/.venv/bin/python server.py
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload && systemctl --user enable --now piper-tts
curl -s -X POST localhost:8644/v1/audio/speech -H 'Content-Type: application/json' \
  -d '{"input":"Hallo, ik ben Hermes."}' -o /tmp/hallo.wav
```

Then give the dashboard `TTS_URL=http://<host>:8644/v1` (no key needed on the LAN). `GET /api/status` should now say
`voice.serverVoice: true`.
