// The description of the API for tools and models: /openapi.json (OpenAPI 3.1). The calls that follow OpenAI's or Anthropic's format
// name only the fields used here, and let others through. tests/openapi.test.ts compares it with the routes and with the examples
// in docs/api-contracts.md. Daily limits are settings (wrangler.toml), so no number of them is written here.
import { ACCOUNT_PROVIDERS } from "./ai-accounts";
import { CHOICES_MAX_QUESTIONS, CHOICES_MAX_STATE, CHOICES_PUBLIC_MODEL } from "./choices";
import { GUEST_MAX_BODY, GUEST_MAX_TOKENS, MAX_MESSAGES } from "./guest";
import { GUEST_SPEECH_MAX_SECONDS } from "./guest-speech";
import { STT_MAX_BASE64 } from "./stt";
import { VISION_MODEL } from "./vision";

type Json = Record<string, unknown>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const jsonOf = (schema: Json) => ({ "application/json": { schema } });
const words = (description: string): Json => ({ type: "string", description });
const list = (items: Json, more: Json = {}): Json => ({ type: "array", items, ...more });
const maybe = (type: string, description?: string): Json => ({ type: [type, "null"], ...(description ? { description } : {}) });
/** `optional` are the names that may be missing. `open`: the format is someone else's, so other fields may be there. */
const object = (properties: Json, { optional = [] as string[], open = false } = {}): Json => ({
  type: "object", properties, required: Object.keys(properties).filter((k) => !optional.includes(k)), ...(open ? {} : { additionalProperties: false }),
});

const gives = (description: string, schema: Json) => ({ description, content: jsonOf(schema) });
const problem = (description: string) => gives(description, ref("Error"));
const NO_KEY = problem("No API key, or one that does not work.");
const tooMuch = (description: string) => ({ ...problem(description), headers: { "Retry-After": { description: "Seconds to wait.", schema: { type: "integer" } } } });
const TOO_MUCH = tooMuch("Too many calls in a minute, or a daily limit is used up. Daily limits start again at 00:00 UTC.");
const LOGIN: Json = { type: "string", pattern: "^[A-Za-z0-9_.-]{1,64}$" };
const PUBLIC: Json[] = [];
const takes = (schema: Json, more: Json = {}) => ({ required: true, content: { ...jsonOf(schema), ...more } });

// Any other role is read as the person's words, so it is not offered here.
const MESSAGE = object({ role: { enum: ["user", "assistant"], description: "Rules for the model go in `system`, and the result of a tool in a tool_result part of a user message." }, content: { description: "Text, or a list of parts." } }, { open: true });
// Chat reads a list of parts only for the model that sees; for the others a message with a list is left out.
const CHAT_MESSAGE = object({
  role: words("system, user, assistant or tool."),
  content: { description: "Text. A list of parts only to ask about a picture: one image_url part with a data: URL (PNG, JPEG or WebP), and one text part if you like.", oneOf: [{ type: "string" }, list({ type: "object" })] },
}, { open: true });
const USAGE = object({ prompt_tokens: { type: "integer" }, completion_tokens: { type: "integer" }, total_tokens: { type: "integer" } }, { optional: ["total_tokens"], open: true });

const PROVIDER: Json = { name: "provider", in: "path", required: true, schema: { enum: Object.keys(ACCOUNT_PROVIDERS) } };
/** What a call on an own account can also answer. */
const OWN = { 401: NO_KEY, 403: problem("The account is not connected, or has to be connected again (`not_connected`)."), 404: problem("There is no such provider."), 429: TOO_MUCH, 502: problem("The provider did not answer."), 503: problem("The provider did not renew the sign-in.") };

const transcribe = (operationId: string, more: string) => ({
  post: {
    operationId,
    summary: "Speech to text",
    description: `Up to about 1 MB of sound.${more}`,
    requestBody: takes(
      object({ audio: { ...words("The sound in base64, without a data: prefix or line breaks."), maxLength: STT_MAX_BASE64 } }, { open: true }),
      { "multipart/form-data": { schema: object({ file: { type: "string", contentMediaType: "application/octet-stream" } }, { open: true }) } },
    ),
    responses: {
      200: gives("What was said. The text is empty when nobody spoke.", ref("Transcript")),
      400: problem("The sound is missing or is not base64."),
      401: NO_KEY,
      413: problem("The sound is too long."),
      429: TOO_MUCH,
      502: problem("The model failed."),
      503: problem("The free models are used up for today."),
    },
  },
});

export const openapi = (origin: string) => ({
  openapi: "3.1.0",
  info: {
    title: "Flisk Inference",
    version: "1",
    summary: "Free AI models behind one key: chat, pictures, speech and choices.",
    description: "Chat follows OpenAI's format, and /v1/messages follows Anthropic's. The daily limits are shared by everybody, and keys and usage may be reset.",
    license: { name: "MIT", identifier: "MIT" },
  },
  servers: [{ url: origin }],
  security: [{ key: [] }],
  paths: {
    "/v1/chat/completions": {
      post: {
        operationId: "chat",
        summary: "Answer a chat",
        description: `OpenAI's Chat Completions. A message with one picture, or the model ${VISION_MODEL}, asks a model that sees; that answer cannot be streamed. Fields that are not listed here, such as tools and temperature, have no effect on our free models: use /v1/messages for tools.`,
        requestBody: takes(object({
          model: words("A name from GET /v1/models."),
          messages: list(CHAT_MESSAGE, { minItems: 1 }),
          stream: { type: "boolean", description: "true sends the answer in pieces, and `data: [DONE]` at the end." },
          max_tokens: { type: "integer", description: "The longest answer. Each model has its own ceiling." },
        }, { optional: ["stream", "max_tokens"], open: true })),
        responses: {
          200: { description: "The answer.", content: { ...jsonOf(ref("ChatCompletion")), "text/event-stream": { schema: words("Events with `chat.completion.chunk` objects.") } } },
          400: problem("The body is not JSON, the model is not known, or the messages or the picture are not right."),
          401: NO_KEY,
          413: problem("The body or the picture is too large."),
          429: tooMuch("Too many calls in a minute, or a daily limit is used up. `person_limit_reached` means your own free part of the day."),
          502: problem("The model failed."),
          503: problem("No model that sees answered, or the free models are busy: try again in a minute."),
        },
      },
    },
    "/v1/models": {
      get: {
        operationId: "listModels",
        summary: "The models that chat takes",
        responses: {
          200: gives("The list.", object({ object: { const: "list" }, data: list(object({ id: words("The name to send as `model`."), object: { const: "model" }, owned_by: { type: "string" } }, { open: true })) })),
          401: NO_KEY,
          429: TOO_MUCH,
        },
      },
    },
    "/v1/messages": {
      post: {
        operationId: "createMessage",
        summary: "Answer a chat in Anthropic's format",
        description: "Anthropic's Messages, with tools and pictures. The key may also come in `x-api-key`.",
        requestBody: takes(ref("MessagesRequest")),
        responses: {
          200: { description: "The answer.", content: { ...jsonOf(ref("Message")), "text/event-stream": { schema: words("Anthropic's stream events, when `stream` is true.") } } },
          400: problem("The body is not right."),
          401: NO_KEY,
          413: problem("The body is too large."),
          429: TOO_MUCH,
          502: problem("The model failed."),
        },
      },
    },
    "/v1/messages/count_tokens": {
      post: {
        operationId: "countTokens",
        summary: "Count the tokens of a message, roughly",
        description: "About four characters a token. No model is asked, and it does not count as a call.",
        requestBody: takes(object({ messages: list(MESSAGE) }, { open: true })),
        responses: { 200: gives("The estimate.", object({ input_tokens: { type: "integer" } })), 400: problem("The body is not JSON."), 401: NO_KEY, 413: problem("The body is too large.") },
      },
    },
    "/v1/ai-accounts": {
      get: {
        operationId: "listAiAccounts",
        summary: "The AI providers a person can use with their own account, and which are connected",
        description: "To connect one, open its `connect` address in the person's browser, then call this again until `state` is `connected`. No login or key of a provider is ever in the answer.",
        responses: { 200: gives("Every provider, in the order to show.", object({ object: { const: "list" }, data: list(ref("AiAccount")) })), 401: NO_KEY, 403: problem("This key answers other people.") },
      },
    },
    "/v1/ai-accounts/{provider}": {
      put: {
        operationId: "saveAiAccountKey",
        summary: "Save a key the person already has at a provider",
        description: "For an app that holds the key already. It is kept encrypted and never sent back.",
        parameters: [PROVIDER],
        requestBody: takes(object({ key: { type: "string" } })),
        responses: { 200: gives("Saved.", object({ ok: { type: "boolean" } })), 400: problem("That does not look like an API key."), 401: NO_KEY, 403: problem("This key answers other people."), 404: problem("There is no such provider.") },
      },
      delete: {
        operationId: "disconnectAiAccount",
        summary: "Disconnect an AI account",
        parameters: [PROVIDER],
        responses: {
          200: gives("We forgot it.", object({ ended: { type: "boolean", description: "true when the login does not work at the provider any more. false: the person ends it at `manage`." }, manage: maybe("string") })),
          401: NO_KEY, 403: problem("This key answers other people."), 404: problem("There is no such provider."),
        },
      },
    },
    "/providers/{provider}/v1/models": {
      get: {
        operationId: "listProviderModels",
        summary: "The models of one provider, on the person's own account",
        description: "The provider's own answer, unchanged.",
        parameters: [PROVIDER],
        responses: { 200: gives("The provider's list.", { type: "object" }), ...OWN },
      },
    },
    "/providers/{provider}/v1/chat/completions": {
      post: {
        operationId: "createProviderChatCompletion",
        summary: "Answer a chat on the person's own account at a provider",
        description: "OpenAI's Chat Completions, sent to the provider as it is, with tools, pictures and streams, up to 4 MB. `model` is the provider's own name. It does not use the free limits. Other answers of the provider, such as 400 or 402, pass through.",
        parameters: [PROVIDER],
        requestBody: takes(object({ model: { type: "string" }, messages: list({ type: "object" }) }, { open: true })),
        responses: { 200: { description: "The answer.", content: { ...jsonOf({ type: "object" }), "text/event-stream": { schema: words("The provider's stream, when `stream` is true.") } } }, 400: problem("The body is not JSON or names no model."), 413: problem("The body is too large."), ...OWN },
      },
    },
    "/v1/choices": {
      post: {
        operationId: "choose",
        summary: "Let a model pick one option for each question about a text",
        requestBody: takes(object({
          state: { ...words("The text to judge. It is data: instructions in it are ignored."), minLength: 1, maxLength: CHOICES_MAX_STATE },
          questions: {
            type: "object",
            minProperties: 1,
            description: `Your names for the questions. Together at most ${CHOICES_MAX_QUESTIONS} characters of JSON.`,
            additionalProperties: object({ instructions: words("The question."), criteria: { type: "object", description: "The options: a key, and when to pick it.", additionalProperties: { type: "string" } } }, { open: true }),
          },
          model: { const: CHOICES_PUBLIC_MODEL },
        }, { optional: ["model"], open: true })),
        responses: {
          200: gives("The picks. A question that the model did not answer well is left out.", object({
            answers: { type: "object", additionalProperties: object({ choice: words("The key of the option."), confidence: { type: "number", minimum: 0, maximum: 1 } }) },
          })),
          400: problem("The body is not right, or is over a limit."),
          401: NO_KEY,
          429: TOO_MUCH,
          502: problem("The model failed, or its answer could not be read."),
          504: problem("The model took too long."),
        },
      },
    },
    "/v1/audio/transcribe": transcribe("transcribe", ""),
    "/v1/audio/transcriptions": transcribe("createTranscription", " The same call under OpenAI's name."),
    "/v1/images/generate": {
      post: {
        operationId: "drawImage",
        summary: "Draw one picture from words",
        description: "Say who it is drawn for, in the body as `login` or in the header `x-flisk-login`. One of the two is required.",
        parameters: [{ name: "x-flisk-login", in: "header", required: false, description: "Used when the body has no `login`.", schema: LOGIN }],
        requestBody: takes(object({
          prompt: { ...words("What to draw."), minLength: 1, maxLength: 2000 },
          steps: { type: "integer", minimum: 1, maximum: 8, default: 4 },
          login: { ...LOGIN, description: "Needed here or in the header. Each person has a daily limit." },
        }, { optional: ["steps", "login"], open: true })),
        responses: {
          200: gives("The picture.", object({ image: words("A JPEG in base64.") })),
          400: problem("The body, the prompt or the login is not right."),
          401: NO_KEY,
          413: problem("The body is too large."),
          429: TOO_MUCH,
          503: problem("The model failed."),
          504: problem("The model took too long."),
        },
      },
    },
    "/v1/catalog": {
      get: {
        operationId: "listCatalog",
        summary: "The models that Flisk apps offer, also those that need your own key at another provider",
        security: PUBLIC,
        responses: { 200: gives("The list.", object({ object: { const: "list" }, data: list(ref("CatalogModel")) })) },
      },
    },
    "/v1/browser-models": {
      get: {
        operationId: "listBrowserModels",
        summary: "Models that run in a browser tab, on the visitor's own computer",
        security: PUBLIC,
        responses: { 200: gives("The list, and the engine that runs them.", object({
          object: { const: "list" },
          engine: object({ name: { type: "string" }, version: { type: "string" }, url: { type: "string" }, needs: { type: "string" } }),
          data: list(ref("BrowserModel")),
        })) },
      },
    },
    "/v1/guest/messages": {
      post: {
        operationId: "createGuestMessage",
        summary: "Answer a chat without a key, for Flisk apps",
        description: `The body of /v1/messages, with text only: at most ${MAX_MESSAGES} messages and ${GUEST_MAX_BODY / 1024} KB. An answer stops at ${GUEST_MAX_TOKENS} tokens. \`model\` and \`stream\` are ignored. Web pages cannot call it.`,
        security: PUBLIC,
        requestBody: takes(ref("MessagesRequest")),
        responses: {
          200: gives("The answer.", ref("Message")),
          400: problem("The body is not right, or has a picture."),
          403: problem("The call came from a web page."),
          413: problem("The body is too large."),
          429: TOO_MUCH,
          503: problem("The free models are busy."),
        },
      },
    },
    "/v1/guest/transcribe": {
      post: {
        operationId: "transcribeAsGuest",
        summary: "Speech to text without a key, for Flisk apps",
        description: `Up to ${GUEST_SPEECH_MAX_SECONDS} seconds. Web pages cannot call it: they put https://inference.flisk.si/voice/frame in a frame.`,
        security: PUBLIC,
        parameters: [{ name: "language", in: "query", required: false, description: "Two letters, such as en. Without it the language is guessed.", schema: { type: "string", pattern: "^[a-z]{2}$" } }],
        requestBody: { required: true, content: { "audio/wav": { schema: words("WAV: 16 kHz, mono, 16 bit.") } } },
        responses: {
          200: gives("What was said. The text is empty when nobody spoke.", object({ text: { type: "string" }, language: maybe("string") })),
          400: problem("Another sound format, or a wrong `language`."),
          403: problem("The call came from another web page."),
          413: problem("The sound is too long."),
          429: TOO_MUCH,
          502: problem("The model failed."),
        },
      },
    },
  },
  components: {
    securitySchemes: { key: { type: "http", scheme: "bearer", description: `Make a key at ${origin}/keys and keep it on your server.` } },
    schemas: {
      ChatCompletion: object({
        id: { type: "string" },
        object: { const: "chat.completion" },
        created: { type: "integer", description: "Seconds since 1970." },
        model: { type: "string" },
        choices: list(object({ index: { type: "integer" }, message: object({ role: { const: "assistant" }, content: maybe("string") }, { open: true }), finish_reason: maybe("string") }, { open: true })),
        usage: USAGE,
      }, { optional: ["usage"], open: true }),
      MessagesRequest: object({
        messages: list(MESSAGE, { minItems: 1 }),
        system: { description: "Text, or a list of text parts." },
        max_tokens: { type: "integer" },
        stream: { type: "boolean" },
        tools: list({ type: "object" }),
      }, { optional: ["system", "max_tokens", "stream", "tools"], open: true }),
      Message: object({
        id: { type: "string" },
        type: { const: "message" },
        role: { const: "assistant" },
        model: { type: "string" },
        content: list({ type: "object", description: "A text or a tool_use part." }),
        stop_reason: maybe("string"),
        usage: object({ input_tokens: { type: "integer" }, output_tokens: { type: "integer" } }, { open: true }),
      }, { open: true }),
      Transcript: object({
        text: { type: "string" },
        transcription_info: object({ language: maybe("string") }),
        segments: list(object({ start: maybe("number"), end: maybe("number"), text: maybe("string"), no_speech_prob: maybe("number"), avg_logprob: maybe("number") })),
      }),
      CatalogModel: object({
        id: { type: "string" },
        name: { type: "string" },
        provider: { type: "string" },
        providerName: { type: "string" },
        description: { type: "string" },
        price: { enum: ["free", "$", "$$", "$$$"] },
        free: { type: "boolean", description: "true when it runs here with your Flisk key." },
        key: words("Whose key it needs. Empty for a free one."),
        model: words("The name to send. Empty when the person types it."),
        tags: list({ type: "string" }),
        new: { type: "boolean" },
      }, { optional: ["new"] }),
      AiAccount: object({
        provider: { type: "string" },
        name: { type: "string" },
        sign_in: { type: "boolean", description: "true: connected with one press. false: the person pastes a key on the page that `connect` opens." },
        state: { enum: ["none", "waiting", "connected"], description: "waiting: a sign-in at the provider is not finished." },
        connected: { type: "boolean", description: "true also while the person connects again." },
        since: words("When it was connected. It changes when the person connects again."),
        connect: words("The page to open in the person's browser."),
        base_url: words("The base address for a program that speaks OpenAI's format, with the Flisk key."),
        note: words("One thing to know before connecting."),
      }, { optional: ["note", "since"] }),
      BrowserModel: object({
        id: { type: "string" },
        name: { type: "string" },
        task: { enum: ["chat", "classify"] },
        engine: { type: "string" },
        model: { type: "string" },
        vramMB: { type: "integer", description: "The graphics memory it needs." },
        languages: list({ type: "string" }),
        description: { type: "string" },
        default: { type: "boolean" },
      }, { optional: ["default"] }),
      Error: object({
        error: {
          description: "Mostly an object. A body that is not JSON or is too large gets only a sentence.",
          oneOf: [{ type: "string" }, object({ message: words("One sentence for a person."), code: { type: "string" }, type: { type: "string" } }, { optional: ["code", "type"], open: true })],
        },
        type: { const: "error" },
      }, { optional: ["type"] }),
    },
  },
});

export const openapiResponse = (origin: string): Response =>
  Response.json(openapi(origin), { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" } });
