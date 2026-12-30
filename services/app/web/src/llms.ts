// /llms.txt: what this site is, for AI assistants. The facts are the ones in README.md; update both together.
export const llmsTxt = (publicUrl: string) => `# Flisk Inference

> A free-tier AI model API with an OpenAI-compatible /v1 endpoint. Sign in with GitHub and create an API key.
> Daily limits are shared by everyone, and keys and usage may be reset.

## API

All calls take the key as a Bearer token. Base URL: ${publicUrl}/v1

- POST /v1/chat/completions and GET /v1/models: chat. flisk-wolf writes and repairs Flisk service.json files; flisk-wolf-chat is for general chat.
- GET /v1/ai-accounts, POST /providers/{provider}/v1/chat/completions: the person's own account at OpenRouter, OpenCode and others, with the same key.
- POST /v1/messages: Anthropic Messages API.
- POST /v1/guest/messages: the same format with no key, for Flisk apps. Text only, small, with a daily limit. \`model\` is ignored: every answer comes from flisk-wolf-agent, a public name for whichever free model answers.
- POST /v1/guest/transcribe: speech to text with no key, for Flisk apps. Up to 15 seconds of WAV, with a daily limit.
- POST /v1/images/generate: one image from a prompt.
- POST /v1/audio/transcribe: speech to text.
- POST /v1/choices: structured choices from a short text.

## Links

- [OpenAPI description](https://inference.flisk.si/openapi.json): every call, what it takes and what it answers.
- [Home](${publicUrl}/)
- [中文](${publicUrl}/zh/)
- [API contracts](https://github.com/flisk-sh/flisk-inference/blob/main/docs/api-contracts.md): request examples, response shapes, error codes.
- [Source](https://github.com/flisk-sh/flisk-inference)
- [The model and its scores](https://github.com/flisk-sh/flisk-model)
`;
