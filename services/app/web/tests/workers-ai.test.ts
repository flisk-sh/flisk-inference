import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseModelfile, workersAiProbe, workersAiUpstream } from "../src/workers-ai";

const modelfile = readFileSync(join(import.meta.dir, "..", "..", "..", "..", "deploy", "Modelfile"), "utf-8");
const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

describe("parseModelfile", () => {
  it("reads the system prompt and the example turns in order", () => {
    const msgs = parseModelfile(modelfile);
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain("You write Flisk service.json files");
    expect(msgs.slice(1).map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant", "user", "assistant", "user", "assistant"]);
    expect(msgs.some((m) => m.content.includes('"""'))).toBe(false);
  });
});

describe("workersAiProbe", () => {
  it("makes one tiny model call, so the binding is actually exercised", async () => {
    const calls: Array<{ model: string; input: Record<string, unknown> }> = [];
    const probe = workersAiProbe({ run: async (model, input) => { calls.push({ model, input }); return { response: "pong" }; } }, "@cf/qwen/qwen3-30b-a3b-instruct-2507");
    expect(await probe(AbortSignal.timeout(2500))).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe("@cf/qwen/qwen3-30b-a3b-instruct-2507");
    expect(calls[0].input.max_tokens).toBe(1);
    expect(calls[0].input.messages).toEqual([{ role: "user", content: "ping" }]);
  });
  it("reports the portal unhealthy when the model call fails", async () => {
    const probe = workersAiProbe({ run: async () => { throw new Error("binding unavailable"); } }, "m");
    expect(await probe(AbortSignal.timeout(2500))).toBe(false);
  });
  it("reports the portal unhealthy when the free allowance is used up", async () => {
    const probe = workersAiProbe({ run: async () => { throw new Error("4006: daily free allocation used up"); } }, "m");
    expect(await probe(AbortSignal.timeout(2500))).toBe(false);
  });
  it("keeps the upstream error text out of the logs, so a prompt or key echoed in it cannot leak", async () => {
    const lines: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
    try {
      const probe = workersAiProbe({ run: async () => { throw new Error("4006: SENTINEL-must-not-leak prompt=hello key=sk-1234"); } }, "m");
      expect(await probe(AbortSignal.timeout(2500))).toBe(false);
    } finally { console.warn = warn; }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("budget is used up");
    expect(lines.join(" ")).not.toContain("SENTINEL-must-not-leak");
    expect(lines.join(" ")).not.toContain("sk-1234");
  });
  it("spaces real calls by the interval, so a status poll cannot spend the daily neuron allowance", async () => {
    let calls = 0;
    let clock = 0;
    const probe = workersAiProbe({ run: async () => { calls += 1; return {}; } }, "m", { minIntervalMs: 60_000, now: () => clock });
    expect(await probe(AbortSignal.timeout(2500))).toBe(true);
    clock = 59_000;
    expect(await probe(AbortSignal.timeout(2500))).toBe(true);
    expect(calls).toBe(1);
    clock = 61_000;
    expect(await probe(AbortSignal.timeout(2500))).toBe(true);
    expect(calls).toBe(2);
  });
});

describe("workersAiUpstream", () => {
  const calls: Array<{ model: string; input: Record<string, unknown> }> = [];
  const up = workersAiUpstream({
    ai: { run: async (model, input) => { calls.push({ model, input }); return { response: '{"a":1}', usage: { prompt_tokens: 7, completion_tokens: 3 } }; } },
    model: "@cf/qwen/qwen2.5-coder-32b-instruct", publicModel: "flisk-wolf", prelude: [{ role: "system", content: "rules" }],
  });
  it("puts the rules first, caps output tokens and answers in the OpenAI shape", async () => {
    const res = await up("/v1/chat/completions", post({ model: "flisk-wolf", max_tokens: 99999, messages: [{ role: "user", content: "hi" }] }));
    const json = (await res.json()) as { model: string; choices: Array<{ message: { content: string } }>; usage: { total_tokens: number } };
    expect(json.model).toBe("flisk-wolf");
    expect(json.choices[0].message.content).toBe('{"a":1}');
    expect(json.usage.total_tokens).toBe(10);
    expect(calls[0].model).toBe("@cf/qwen/qwen2.5-coder-32b-instruct");
    expect(calls[0].input.messages).toEqual([{ role: "system", content: "rules" }, { role: "user", content: "hi" }]);
    expect(calls[0].input.max_tokens).toBe(1024);
  });
  it("returns an answer the model gave as parsed JSON as text, the way OpenAI clients expect", async () => {
    const parsed = workersAiUpstream({ ai: { run: async () => ({ response: { appName: "x" } }) }, model: "m", publicModel: "p", prelude: [] });
    const json = (await (await parsed("/v1/chat/completions", post({ messages: [{ role: "user", content: "x" }] }))).json()) as { choices: Array<{ message: { content: unknown } }> };
    expect(json.choices[0].message.content).toBe('{\n  "appName": "x"\n}');
  });
  it("serves flisk-wolf-chat from the same model without the Flisk rules, and lists both names", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const two = workersAiUpstream({ ai: { run: async (_m, input) => { seen.push(input); return { response: "hello" }; } }, model: "m", publicModel: "flisk-wolf", prelude: [{ role: "system", content: "rules" }], others: { "flisk-wolf-chat": [] } });
    const json = (await (await two("/v1/chat/completions", post({ model: "flisk-wolf-chat", messages: [{ role: "user", content: "hi" }] }))).json()) as { model: string };
    expect(json.model).toBe("flisk-wolf-chat");
    expect(seen[0].messages).toEqual([{ role: "user", content: "hi" }]);
    await two("/v1/chat/completions", post({ model: "toString", messages: [{ role: "user", content: "hi" }] }));
    expect(seen[1].messages).toEqual([{ role: "system", content: "rules" }, { role: "user", content: "hi" }]);
    const list = (await (await two("/v1/models", { method: "GET" })).json()) as { data: Array<{ id: string }> };
    expect(list.data.map((m) => m.id).sort()).toEqual(["flisk-wolf", "flisk-wolf-chat"]);
  });
  it("lists only the public model name", async () => {
    expect(((await (await up("/v1/models", {})).json()) as { data: Array<{ id: string }> }).data.map((d) => d.id)).toEqual(["flisk-wolf"]);
  });
  it("refuses an empty conversation and reports a failed model call as 502", async () => {
    expect((await up("/v1/chat/completions", post({ messages: [] }))).status).toBe(400);
    const broken = workersAiUpstream({ ai: { run: async () => { throw new Error("quota"); } }, model: "m", publicModel: "p", prelude: [] });
    expect((await broken("/v1/chat/completions", post({ messages: [{ role: "user", content: "x" }] }))).status).toBe(502);
  });
  it("runs an overridden public model on its own base model, with its system suffix and output cap", async () => {
    const seen: Array<{ model: string; input: Record<string, unknown> }> = [];
    const two = workersAiUpstream({
      ai: { run: async (model, input) => { seen.push({ model, input }); return { response: "<think>hm</think>\n\nhello" }; } },
      model: "big", publicModel: "flisk-wolf", prelude: [{ role: "system", content: "rules" }], others: { chat: [] },
      overrides: { chat: { model: "small", systemSuffix: "\n/no_think", maxTokens: 2048 } },
    });
    const ask = (body: unknown) => two("/v1/chat/completions", post(body));
    const res = await ask({ model: "chat", max_tokens: 99999, messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hi" }] });
    expect(((await res.json()) as { choices: Array<{ message: { content: string } }> }).choices[0].message.content).toBe("hello");
    expect(seen[0].model).toBe("small");
    expect(seen[0].input.messages).toEqual([{ role: "system", content: "be brief\n/no_think" }, { role: "user", content: "hi" }]);
    expect(seen[0].input.max_tokens).toBe(2048);
    await ask({ model: "chat", messages: [{ role: "user", content: "hi" }] });
    expect(seen[1].input.messages).toEqual([{ role: "system", content: "/no_think" }, { role: "user", content: "hi" }]);
    await ask({ model: "flisk-wolf", max_tokens: 99999, messages: [{ role: "user", content: "hi" }] });
    expect(seen[2].model).toBe("big");
    expect(seen[2].input.messages).toEqual([{ role: "system", content: "rules" }, { role: "user", content: "hi" }]);
    expect(seen[2].input.max_tokens).toBe(1024);
  });
  it("sends a reasoning effort: the model's default, medium on request, never xhigh", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const up = workersAiUpstream({
      ai: { run: async (_m, input) => { seen.push(input); return { response: "ok" }; } },
      model: "big", publicModel: "p", prelude: [], others: { chat: [] },
      overrides: { chat: { model: "q", reasoningEffort: "low" } },
    });
    const ask = (extra: object, model = "chat") => up("/v1/chat/completions", post({ model, messages: [{ role: "user", content: "hi" }], ...extra }));
    await ask({});
    await ask({ reasoning_effort: "medium" });
    await ask({ reasoning_effort: "xhigh" });
    await ask({}, "p");
    expect(seen.map((i) => i.reasoning_effort)).toEqual(["low", "medium", "low", undefined]);
  });
});

describe("flisk-wolf-large on Inkling 2 Small", () => {
  it("runs on its own base model at low effort, with no Flisk rules", async () => {
    const seen: Array<{ model: string; input: Record<string, unknown> }> = [];
    const up = workersAiUpstream({ ai: { run: async (model, input) => { seen.push({ model, input }); return { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }; } }, model: "coder", publicModel: "flisk-wolf", prelude: [{ role: "system", content: "rules" }], others: { "flisk-wolf-large": [] }, overrides: { "flisk-wolf-large": { model: "@cf/thinkingmachines/inkling-2-small", reasoningEffort: "low", maxTokens: 2048 } } });
    const res = await up("/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "flisk-wolf-large", messages: [{ role: "user", content: "hi" }] }) });
    const json = (await res.json()) as { model: string; choices: Array<{ message: { content: string } }> };
    expect(json.model).toBe("flisk-wolf-large");
    expect(json.choices[0].message.content).toBe("ok");
    expect(seen[0].model).toBe("@cf/thinkingmachines/inkling-2-small");
    expect(seen[0].input.reasoning_effort).toBe("low");
    expect((seen[0].input.messages as Array<{ content: string }>).some((m) => m.content === "rules")).toBe(false);
  });
});

describe("workersAiUpstream streaming", () => {
  const sse = (parts: string[], usage?: object) => new ReadableStream<Uint8Array>({
    start(c) {
      const e = new TextEncoder();
      for (const p of parts) c.enqueue(e.encode(`data: ${JSON.stringify({ response: p })}\n\n`));
      if (usage) c.enqueue(e.encode(`data: ${JSON.stringify({ response: "", usage })}\n\n`));
      c.enqueue(e.encode("data: [DONE]\n\n"));
      c.close();
    },
  });
  it("sends each word as an OpenAI chunk, then the usage and [DONE]", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const up = workersAiUpstream({ ai: { run: async (_m, input) => { seen.push(input); return sse(["The sea", " is salty"], { prompt_tokens: 5, completion_tokens: 4 }); } }, model: "m", publicModel: "flisk-wolf", prelude: [] });
    const res = await up("/v1/chat/completions", post({ model: "flisk-wolf", stream: true, messages: [{ role: "user", content: "hi" }] }));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(seen[0].stream).toBe(true);
    const text = await res.text();
    const events = text.split("\n\n").filter((l) => l.startsWith("data: ") && !l.includes("[DONE]")).map((l) => JSON.parse(l.slice(6)));
    expect(events.map((e) => e.choices[0]?.delta?.content).filter((c) => c)).toEqual(["The sea", " is salty"]);
    expect(events.some((e) => e.choices[0]?.finish_reason === "stop")).toBe(true);
    expect(events.at(-1).usage).toEqual({ prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 });
    expect(text.trim().endsWith("data: [DONE]")).toBe(true);
  });
  it("sends a thinking model's answer whole, with its notes cut out", async () => {
    const up = workersAiUpstream({ ai: { run: async () => ({ response: "<think>x</think>done", usage: {} }) }, model: "m", publicModel: "p", prelude: [], overrides: { p: { reasoningEffort: "low" } } });
    const res = await up("/v1/chat/completions", post({ model: "p", stream: true, messages: [{ role: "user", content: "hi" }] }));
    const text = await res.text();
    expect(text).toContain('"content":"done"');
    expect(text).not.toContain("think");
  });
});

describe("flisk-wolf-chat-lite on mistral-small-3.1 (the fallback model)", () => {
  const BASE = "@cf/mistralai/mistral-small-3.1-24b-instruct";
  const LITE = "flisk-wolf-chat-lite";
  const sseOf = (events: object[]) => new ReadableStream<Uint8Array>({
    start(c) {
      const e = new TextEncoder();
      for (const ev of events) c.enqueue(e.encode(`data: ${JSON.stringify(ev)}\n\n`));
      c.enqueue(e.encode("data: [DONE]\n\n"));
      c.close();
    },
  });
  const finishes = (text: string) => text.split("\n\n").filter((l) => l.startsWith("data: ") && !l.includes("[DONE]")).map((l) => (JSON.parse(l.slice(6)) as { choices?: Array<{ finish_reason?: string | null }> }).choices?.[0]?.finish_reason).filter(Boolean);
  const lite = (run: (model: string, input: Record<string, unknown>) => Promise<unknown>) => workersAiUpstream({ ai: { run }, model: BASE, publicModel: LITE, prelude: [], maxTokens: 1024 });
  const ask = { messages: [{ role: "user", content: "hi" }] };

  it("takes max_tokens 1024, temperature 0 and reasoning_effort low, and never answers 400", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const up = lite(async (_m, input) => { seen.push(input); return { response: "hi", usage: { prompt_tokens: 4, completion_tokens: 1 } }; });
    const res = await up("/v1/chat/completions", post({ model: LITE, max_tokens: 99999, temperature: 0, reasoning_effort: "low", ...ask }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { model: string }).model).toBe(LITE);
    expect(seen[0]).toMatchObject({ max_tokens: 1024, temperature: 0 });
    expect(seen[0]).not.toHaveProperty("reasoning_effort");
  });
  it("streams the answer and ends with data: [DONE]", async () => {
    const up = lite(async () => sseOf([{ response: "Hel" }, { response: "lo", usage: { prompt_tokens: 3, completion_tokens: 2 } }]));
    const res = await up("/v1/chat/completions", post({ model: LITE, stream: true, reasoning_effort: "low", ...ask }));
    const text = await res.text();
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(text).toContain('"content":"Hel"');
    expect(text.trim().endsWith("data: [DONE]")).toBe(true);
    expect(finishes(text)).toEqual(["stop"]);
  });
  it("reports finish_reason length when the upstream says the answer was cut by max_tokens, in a stream and whole", async () => {
    const usage = { prompt_tokens: 3, completion_tokens: 1024 };
    const streamed = lite(async () => sseOf([{ response: "The sea is" }, { response: "", choices: [{ finish_reason: "length" }], usage }]));
    expect(finishes(await (await streamed("/v1/chat/completions", post({ model: LITE, stream: true, ...ask }))).text())).toEqual(["length"]);
    const whole = lite(async () => ({ response: "The sea is", choices: [{ finish_reason: "length" }], usage }));
    const json = (await (await whole("/v1/chat/completions", post({ model: LITE, ...ask }))).json()) as { choices: Array<{ finish_reason: string }> };
    expect(json.choices[0].finish_reason).toBe("length");
    // Without the upstream saying so, the answer is a stop, as before.
    const plain = lite(async () => ({ response: "done", usage }));
    expect(((await (await plain("/v1/chat/completions", post({ model: LITE, ...ask }))).json()) as { choices: Array<{ finish_reason: string }> }).choices[0].finish_reason).toBe("stop");
  });
});
