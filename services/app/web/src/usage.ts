// Tells usage.flisk.si (flisk-sh/usage, flisk-sh/connectors ADR 0177) how many tokens one answered call used and on which model, so that a
// person sees it in Flisk Platform. Counts only: never a prompt, an answer or a key. Never throws. The answer does not wait for it.
const WAIT_MS = 5000;

export interface UsageBinding { report(reports: UsageReport[]): Promise<{ ok: boolean; error?: string }> }
export interface UsageReport { id: string; person?: number; at: number; meter: "tokens_in" | "tokens_out" | "calls"; amount: number; model?: string; provider?: string; pays: "flisk" | "own_account" }
/** Flisk Chat answers everybody with one key of ours. It says here for whom, as "chat:<GitHub number>", or "chat:" for a guest. */
export const FOR_HEADER = "x-flisk-usage-for";
/** One answered call. `for` is that header; it counts only with a key of Flisk's own apps, so nobody else can write into a person's numbers. A stolen key of ours could: that adds wrong counts, and shows nothing. `model` is the model that really ran, not the public name; missing when a backup answered and nobody knows which. */
export interface UsedModel { userId: string; input?: number; output?: number; model?: string; provider: string; own?: boolean; for?: string }

const whole = (n: number | undefined) => (Number.isFinite(n) && (n as number) > 0 ? Math.round(n as number) : 0);

/** `ours`: the accounts that hold the keys of Flisk's own apps. One such key answers many people, so their calls name nobody. */
export function usageReporter(binding: UsageBinding | undefined, ours: string[] = [], waitMs = WAIT_MS, chat?: UsageBinding) {
  return async (used: UsedModel): Promise<void> => {
    if (!binding) return;
    const isOurs = ours.includes(used.userId);
    const asChat = chat && isOurs ? /^chat:([1-9]\d{0,14})?$/.exec(used.for ?? "") : null;
    const id = asChat ? asChat[1] ?? "" : isOurs ? "" : used.userId;
    const person = /^[1-9]\d{0,14}$/.test(id) ? Number(id) : undefined;
    // An own provider here is that of the account with our key, never of the person in Chat.
    const about = { id: crypto.randomUUID(), person, at: Date.now(), model: used.model, provider: used.provider, pays: used.own && !asChat ? ("own_account" as const) : ("flisk" as const) };
    const reports: UsageReport[] = [];
    if (whole(used.input)) reports.push({ ...about, meter: "tokens_in", amount: whole(used.input) });
    if (whole(used.output)) reports.push({ ...about, meter: "tokens_out", amount: whole(used.output) });
    if (!reports.length) reports.push({ ...about, meter: "calls", amount: 1 }); // the model did not say how many tokens
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<{ ok: boolean; error?: string }>((done) => { timer = setTimeout(() => done({ ok: false, error: "no answer in time" }), waitMs); });
      const said = await Promise.race([(asChat && chat ? chat : binding).report(reports), late]);
      if (!said.ok) console.warn(JSON.stringify({ usage: "not counted", error: said.error }));
    } catch (e) {
      console.warn(JSON.stringify({ usage: "not counted", error: String((e as Error)?.message ?? e).slice(0, 100) }));
    } finally { clearTimeout(timer); }
  };
}
