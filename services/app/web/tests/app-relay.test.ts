import { expect, test } from "bun:test";
import { appRelay, RELAY_TARGETS } from "../src/app-relay";

const ask = (target: string, init: RequestInit = {}) => new Request("https://inference.flisk.si/relay", { method: "POST", body: '{"model":"m"}', ...init, headers: { "x-flisk-target": target, "content-type": "application/json", authorization: "Bearer test-key", cookie: "a=b" } });

test("a call goes to the named provider with its key, and nothing else of the request", async () => {
  for (const target of RELAY_TARGETS) {
    const seen: [string, RequestInit][] = [];
    const res = await appRelay(ask(target), (async (u: string, i: RequestInit) => { seen.push([u, i]); return new Response("data: x", { status: 429 }); }) as unknown as typeof fetch);
    expect([res.status, await res.text(), res.headers.has("x-inference-error")]).toEqual([429, "data: x", false]);
    const [url, init] = seen[0]!;
    const headers = new Headers(init.headers);
    expect([url, init.body, init.redirect]).toEqual([target, '{"model":"m"}', "manual"]);
    expect([headers.get("authorization"), headers.get("cookie"), headers.get("x-flisk-target")]).toEqual(["Bearer test-key", null, null]);
  }
});

test("a key is not sent to any other address", async () => {
  let calls = 0;
  const doFetch = (async () => { calls++; return new Response("ok"); }) as unknown as typeof fetch;
  for (const target of ["", "https://example.com/v1/chat/completions", "https://openrouter.ai/api/v1/chat/completions?x=1"]) {
    const res = await appRelay(ask(target), doFetch);
    expect([res.status, res.headers.get("x-inference-error")]).toEqual([400, "1"]);
  }
  expect(calls).toBe(0);
});

test("a provider that cannot be reached is inference's own answer, so the app asks it directly", async () => {
  const res = await appRelay(ask(RELAY_TARGETS[0]!), (async () => { throw new Error("down"); }) as unknown as typeof fetch);
  expect([res.status, res.headers.get("x-inference-error")]).toEqual([502, "1"]);
});
