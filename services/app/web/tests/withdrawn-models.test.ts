// No feature may run on a Workers AI model that Cloudflare has withdrawn: calls to one fail with 410. /v1/choices did for a month.
// The list: https://developers.cloudflare.com/changelog/post/2026-11-05-planned-model-deprecations/ (add the next one here).
import { readFileSync } from "node:fs";
import { expect, it } from "bun:test";
import { CHOICES_DEFAULT_MODEL } from "../src/choices";
import { DEFAULT_VISION_BASE_MODELS } from "../src/vision";

const WITHDRAWN = [
  "@cf/meta/llama-3.2-1b-instruct", "@cf/meta/llama-3.2-3b-instruct", "@cf/meta/llama-3.1-8b-instruct", "@cf/meta/llama-3.1-8b-instruct-fp8",
  "@cf/llava-hf/llava-1.5-7b-hf", "@cf/myshell-ai/melotts", "@cf/openai/whisper-tiny-en", "@cf/google/embeddinggemma-300m", "@cf/google/gemma-3-12b-it",
  "@cf/qwen/qwen3-30b-a3b-fp8", "@cf/qwen/qwq-32b", "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b", "@cf/deepseek-ai/deepseek-v4-flash-0731",
  "@cf/deepseek-ai/deepseek-v4-pro-0813", "@cf/nvidia/nemotron-3-120b-a12b", "@cf/moonshotai/kimi-k2.5", "@cf/moonshotai/kimi-k2.6",
  "@cf/moonshotai/kimi-k2.7-code", "@cf/zai-org/glm-5.2", "@cf/zai-org/glm-5.3-flash",
];

it("runs on no withdrawn Workers AI model", () => {
  const config = Bun.TOML.parse(readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8")) as { vars: Record<string, unknown> };
  const vars = Object.values(config.vars);
  const used = [CHOICES_DEFAULT_MODEL, ...DEFAULT_VISION_BASE_MODELS, ...vars.flatMap((v) => String(v).split(",").map((m) => m.trim()))].filter((m) => m.startsWith("@cf/"));
  expect(used.length).toBeGreaterThan(3);
  expect(used.filter((m) => WITHDRAWN.includes(m))).toEqual([]);
});
