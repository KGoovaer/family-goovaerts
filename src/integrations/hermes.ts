// "Vraag Hermes": questions typed on the wall go to the Hermes agent's API server as async runs
// (POST /v1/runs, poll GET /v1/runs/:id), so research that takes minutes doesn't hold a request open.
// HERMES_URL (e.g. http://192.168.0.27:8642) and HERMES_API_KEY (API_SERVER_KEY in ~/.hermes/.env).

export type Turn = { role: "user" | "assistant"; content: string };
export type RunState = { status: "running" | "waiting" | "done" | "failed"; answer: string | null; error: string | null };

export const ASK_INSTRUCTIONS = `Je beantwoordt een vraag die het gezin Goovaerts-Willems (Belgie, Vlaanderen; 2 ouders, 2 jonge kinderen) intypt op de keukentablet van hun familiedashboard.
- Antwoord in het Nederlands (Vlaams), om op een scherm te lezen: begin met het antwoord in 1-2 zinnen, daarna hoogstens 8 korte bullets. Geen tabellen, geen lange inleiding.
- Zoek op het web wanneer het om actuele info, prijzen of producten gaat.
- Aankoopvragen: geef 3 concrete opties met prijs en waar te koop in Belgie (winkel of webshop), en zeg welke je aanraadt en waarom.
- Je mag Markdown gebruiken: **vet**, bullets met "- ", links als [naam](url).
- Doe geen aankopen of andere onomkeerbare acties.`;

export const VOICE_INSTRUCTIONS = `Je antwoordt op een vraag die iemand van het gezin Goovaerts-Willems (Belgie, Vlaanderen; 2 ouders, 2 jonge kinderen) hardop stelt aan de keukentablet. Je antwoord wordt voorgelezen.
- Antwoord in gewoon gesproken Nederlands (Vlaams): hoogstens 3 korte zinnen, direct het antwoord. Kindvriendelijk als een kind lijkt te vragen.
- Geen Markdown, geen opsommingstekens, geen emoji, geen links of URL's, geen tabellen. Schrijf getallen en tijden zoals je ze zegt ("half acht", "drie euro vijftig").
- Vragen over de agenda, het eten, taken of timers van het gezin: gebruik de family-dashboard skill. Vraagt iemand iets toe te voegen (afspraak, timer, notitie), doe het en bevestig kort.
- Zoek enkel op het web als het echt nodig is (actuele info); hou het snel.
- Doe geen aankopen of andere onomkeerbare acties.
- Is de vraag onverstaanbaar of onvolledig (de spraakherkenning kan fouten maken), vraag kort wat er bedoeld werd.`;

const TERMINAL_FAILED = new Set(["failed", "cancelled", "canceled", "interrupted", "expired", "stopped"]);

export class Hermes {
  private base: string;
  private key: string;
  constructor(base: string, key: string) {
    this.base = base;
    this.key = key;
  }

  static fromEnv(env = process.env): Hermes | null {
    return env.HERMES_URL && env.HERMES_API_KEY ? new Hermes(env.HERMES_URL.replace(/\/$/, ""), env.HERMES_API_KEY) : null;
  }

  private async api(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
    const res = await fetch(this.base + path, {
      ...init,
      headers: { Authorization: `Bearer ${this.key}`, Accept: "application/json", "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }

  /** Starts a run; returns its id. History holds the earlier turns of a follow-up thread. */
  async start(question: string, history: Turn[] = [], instructions = ASK_INSTRUCTIONS): Promise<string> {
    const { status, body } = await this.api("/v1/runs", {
      method: "POST",
      body: JSON.stringify({ input: question, instructions, conversation_history: history }),
    });
    if (status >= 300 || !body?.run_id) throw new Error(`Hermes /v1/runs: HTTP ${status}`);
    return String(body.run_id);
  }

  async poll(runId: string): Promise<RunState> {
    const { status, body } = await this.api(`/v1/runs/${encodeURIComponent(runId)}`);
    if (status === 404) return { status: "failed", answer: null, error: "Hermes kent deze vraag niet meer (herstart?). Stel ze opnieuw." };
    if (status >= 300 || !body) throw new Error(`Hermes /v1/runs/:id: HTTP ${status}`);
    return runState(body);
  }
}

export function runState(body: { status?: string; output?: unknown; error?: unknown }): RunState {
  const s = String(body.status ?? "");
  const output = typeof body.output === "string" && body.output.trim() ? body.output.trim() : null;
  if (s === "completed") return { status: "done", answer: output ?? "(leeg antwoord)", error: null };
  if (TERMINAL_FAILED.has(s)) {
    const err = typeof body.error === "string" ? body.error : (body.error as any)?.message;
    return { status: output ? "done" : "failed", answer: output, error: output ? null : String(err || `Hermes: ${s}`).slice(0, 300) };
  }
  if (/approval|clarif/.test(s)) return { status: "waiting", answer: null, error: null };
  return { status: "running", answer: null, error: null };
}
