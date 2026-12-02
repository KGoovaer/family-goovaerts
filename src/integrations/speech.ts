// Voice on the wall: speech-to-text and (optional) text-to-speech through any OpenAI-compatible audio API:
// Groq (default, fast + free tier), OpenAI, or a local speaches/faster-whisper server on the homelab.
// STT_API_KEY enables it; STT_URL / STT_MODEL override the Groq defaults.
// TTS_URL (+ TTS_API_KEY, TTS_MODEL, TTS_VOICE) adds a server voice; without it the tablet speaks itself
// (Fully Kiosk's textToSpeech or the browser's speechSynthesis).

const GROQ = "https://api.groq.com/openai/v1";

/** Whisper's well-known inventions on silence/noise (it was trained on subtitled video). */
const HALLUCINATIONS = [/ondertitel/i, /bedankt voor het kijken/i, /tv gelderland/i, /amara\.org/i, /^(\W|uh|eh|hm+)*$/i];

export const isNoise = (text: string): boolean => HALLUCINATIONS.some((re) => re.test(text.trim()));

export class Stt {
  private base: string;
  private key: string;
  private model: string;
  constructor(base: string, key: string, model: string) {
    this.base = base;
    this.key = key;
    this.model = model;
  }

  static fromEnv(env = process.env): Stt | null {
    if (!env.STT_API_KEY && !env.STT_URL) return null;
    return new Stt((env.STT_URL || GROQ).replace(/\/$/, ""), env.STT_API_KEY ?? "", env.STT_MODEL || "whisper-large-v3-turbo");
  }

  async transcribe(audio: Buffer, mime: string): Promise<string> {
    const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm";
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `speech.${ext}`);
    form.append("model", this.model);
    form.append("language", "nl");
    form.append("response_format", "json");
    form.append("prompt", "Hey Hermes, zet zwemles in de agenda. Wat eten we vanavond?");
    const res = await fetch(`${this.base}/audio/transcriptions`, {
      method: "POST",
      headers: this.key ? { Authorization: `Bearer ${this.key}` } : {},
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`STT HTTP ${res.status}`);
    const body = (await res.json()) as { text?: string };
    return String(body.text ?? "").trim();
  }
}

export class Tts {
  private base: string;
  private key: string;
  private model: string;
  private voice: string;
  constructor(base: string, key: string, model: string, voice: string) {
    this.base = base;
    this.key = key;
    this.model = model;
    this.voice = voice;
  }

  static fromEnv(env = process.env): Tts | null {
    if (!env.TTS_URL) return null;
    return new Tts(env.TTS_URL.replace(/\/$/, ""), env.TTS_API_KEY ?? "", env.TTS_MODEL || "tts-1", env.TTS_VOICE || "nova");
  }

  async speak(text: string): Promise<{ type: string; audio: Buffer }> {
    const res = await fetch(`${this.base}/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}) },
      body: JSON.stringify({ model: this.model, voice: this.voice, input: text, response_format: "mp3" }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
    return { type: res.headers.get("content-type") ?? "audio/mpeg", audio: Buffer.from(await res.arrayBuffer()) };
  }
}
