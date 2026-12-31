// Providers a person can pick in the cabinet to run their own calls on their own account. All speak the OpenAI chat format,
// so one upstream (openai.ts) covers them; only the address, the default model and the name of the answer-length field differ.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export interface Provider { label: string; url: string; defaultModel: string; tokenParam: "max_tokens" | "max_completion_tokens"; keyHint: string }
export const PROVIDERS: Record<string, Provider> = {
  openai: { label: "OpenAI", url: "https://api.openai.com/v1/chat/completions", defaultModel: "gpt-4o-mini", tokenParam: "max_completion_tokens", keyHint: "sk-…" },
  anthropic: { label: "Claude (Anthropic)", url: "https://api.anthropic.com/v1/chat/completions", defaultModel: "claude-sonnet-4-5", tokenParam: "max_tokens", keyHint: "sk-ant-…" },
  // MartLLM (docs/adr/0012): many makers' models on one prepaid balance, served by independent sellers. https://martllm.com/docs, read on 2026-12-31.
  martllm: { label: "MartLLM", url: "https://api.martllm.com/v1/chat/completions", defaultModel: "deepseek/deepseek-v4.1-flash-1214", tokenParam: "max_tokens", keyHint: "mart_…" },
  openrouter: { label: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions", defaultModel: "openai/gpt-4o-mini", tokenParam: "max_tokens", keyHint: "sk-or-…" },
  // Amazon Bedrock's OpenAI-compatible endpoint (bedrock-mantle, us-east-1). The key is a Bedrock API key, not an AWS access key.
  // OpenCode Zen (OpenCode Console): chat/completions models only, from https://opencode.ai/docs/zen/ (checked 2026-12-03).
  // Its free-tier models are for the OpenCode app only, so only paid models are offered here.
  opencode: { label: "OpenCode Zen", url: "https://opencode.ai/inference/openai/v1/chat/completions", defaultModel: "deepseek-v4.1-flash", tokenParam: "max_tokens", keyHint: "OpenCode Zen API key" },
  bedrock: { label: "Amazon Bedrock", url: "https://bedrock-mantle.us-east-1.api.aws/v1/chat/completions", defaultModel: "amazon.ergo-1.0", tokenParam: "max_tokens", keyHint: "Bedrock API key" },
};

// A saved key is sealed with AES-256-GCM under a key derived from the portal's own secret, so a copy of the database alone shows nothing.
const sealKey = (secret: string) => createHash("sha256").update(`provider-keys:${secret}`).digest();
export function seal(secret: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", sealKey(secret), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
export function open(secret: string, sealed: string): string | null {
  try {
    const b = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", sealKey(secret), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch { return null; }
}
