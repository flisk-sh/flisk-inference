// The models Flisk apps may offer, in one public list. Chat (chat.flisk.si) draws its model picker from it, so a model
// added here shows up in chat with no chat change. `free` models run on Flisk Inference itself; the others are called
// with the visitor's own key for that provider (`key`), which never reaches us. An empty `model` means the visitor types it.
export interface CatalogModel {
  id: string; name: string; provider: string; providerName: string; description: string;
  price: "free" | "$" | "$$" | "$$$"; free: boolean; key: "" | "anthropic" | "openai" | "openrouter" | "martllm" | "bedrock" | "opencode"; model: string;
  tags: string[];
  // A recently released model: pickers show a "new" label next to it.
  new?: boolean;
}

export const CATALOG: CatalogModel[] = [
  { id: "flisk-wolf-chat", name: "Flisk Wolf", provider: "flisk", providerName: "Flisk", description: "Free model for everyday tasks and small websites", price: "free", free: true, key: "", model: "flisk-wolf-chat", tags: ["code", "fast"] },
  // The fallback chat model (FALLBACK_MODEL in wrangler.toml): a small free model with its own daily allowance per key.
  { id: "flisk-wolf-chat-lite", name: "Flisk Wolf Lite", provider: "flisk", providerName: "Flisk", description: "Small, quick free model for short questions, on its own daily allowance", price: "free", free: true, key: "", model: "flisk-wolf-chat-lite", tags: ["fast"] },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic", providerName: "Anthropic", description: "Fast, strong model for websites, code and everyday work", price: "$$", free: false, key: "anthropic", model: "claude-sonnet-5-5", tags: ["code", "reasoning"] },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic", providerName: "Anthropic", description: "Anthropic's most capable model for long, demanding tasks", price: "$$$", free: false, key: "anthropic", model: "claude-opus-5-5", tags: ["code", "reasoning"] },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "anthropic", providerName: "Anthropic", description: "Quick and low-cost for short tasks", price: "$", free: false, key: "anthropic", model: "claude-haiku-5-5", tags: ["fast"] },
  { id: "gpt-6-2-astra", name: "GPT-6.2 Astra", provider: "openai", providerName: "OpenAI", description: "OpenAI's frontier model for the hardest professional work. Needs your OpenAI key", price: "$$$", free: false, key: "openai", model: "gpt-6.2-astra", tags: ["reasoning", "code"], new: true },
  { id: "gpt-6-2-sol", name: "GPT-6.2 Sol", provider: "openai", providerName: "OpenAI", description: "OpenAI's efficient model for everyday work. Needs your OpenAI key", price: "$$", free: false, key: "openai", model: "gpt-6.2-sol", tags: ["fast"], new: true },
  { id: "gpt-6-astra", name: "GPT-6 Astra", provider: "openai", providerName: "OpenAI", description: "The previous Astra: a reasoning model for complex coding and professional work. Needs your OpenAI key", price: "$$$", free: false, key: "openai", model: "gpt-6-astra", tags: ["reasoning", "code"] },
  { id: "gpt-6-1-terra", name: "GPT-6.1 Terra", provider: "openai", providerName: "OpenAI", description: "A fast, efficient model for visual reasoning, computer use and clear writing. Needs your OpenAI key", price: "$", free: false, key: "openai", model: "gpt-6.1-terra", tags: ["fast"] },
  { id: "gpt-6-luna", name: "GPT-6 Luna", provider: "openai", providerName: "OpenAI", description: "OpenAI's most efficient model for focused, high-volume tasks. Needs your OpenAI key", price: "$", free: false, key: "openai", model: "gpt-6-luna", tags: ["fast"] },
  { id: "amazon-ergo", name: "Amazon Ergo", provider: "bedrock", providerName: "Amazon", description: "Amazon's open-weight model for coding agents (1.1T parameters, mixture of experts). Needs your Amazon Bedrock API key", price: "$", free: false, key: "bedrock", model: "amazon.ergo-1.0", tags: ["code", "reasoning"], new: true },
  { id: "opencode-deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash (OpenCode Zen)", provider: "opencode", providerName: "OpenCode", description: "Fast, low-cost coding model through OpenCode Zen. Needs your OpenCode Zen API key", price: "$", free: false, key: "opencode", model: "deepseek-v4.1-flash", tags: ["code", "fast"] },
  { id: "openai", name: "OpenAI", provider: "openai", providerName: "OpenAI", description: "Any OpenAI model: type its name from your OpenAI model list", price: "$$", free: false, key: "openai", model: "", tags: [] },
  { id: "openrouter", name: "OpenRouter", provider: "openrouter", providerName: "OpenRouter", description: "Hundreds of models (Gemini, Llama, DeepSeek, Kimi, Qwen) with one OpenRouter key", price: "$", free: false, key: "openrouter", model: "", tags: [] },
  { id: "martllm", name: "MartLLM", provider: "martllm", providerName: "MartLLM", description: "Many makers' models on one prepaid balance. Independent sellers may read your requests", price: "$", free: false, key: "martllm", model: "", tags: [] },
];

export const catalogResponse = (): Response =>
  Response.json({ object: "list", data: CATALOG }, { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" } });
