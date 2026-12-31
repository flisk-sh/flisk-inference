// Read on 27 December 2026 from flisk-inference (catalog.ts, providers.ts, browser-models.ts, backup.ts, wrangler.toml, ADR 0006 and 0007),
// chat (model.js, see.js, photo-model.js, photo.js, voice.js, tts.js), search (overview.js) and translate (translate.js).
export const LOGO = { anthropic: 'claude', openai: 'openai', openrouter: 'openrouter', bedrock: 'bedrock', opencode: 'opencode', deepseek: 'deepseek', google: 'google', meta: 'meta', mistral: 'mistral', qwen: 'qwen', nvidia: 'nvidia', ling: 'ling', ibm: 'ibm', flux: 'flux', microsoft: 'microsoft', typesafe: 'typesafe', zai: 'zai', claudecode: 'claudecode', thinking: '', particle: '' };
const own = 'your own key', spare = 'free backup';
// [name, maker, what it costs or its free limit, app, model behind a Flisk name]: with an app, that Flisk app calls the model itself today, not through Inference.
export const KINDS = [
  { id: 'chat', name: 'Chat', color: '#5b7cf0', does: 'writes the answer', models: [
    ['Flisk Wolf', 'flisk', '20 free a day', '', 'Qwen3.8 27B'], ['Flisk Wolf Lite', 'flisk', '300 free a day', '', 'Mistral Small 3.1'], ['Flisk Wolf Large', 'flisk', 'needs a paid plan', '', 'Inkling 2 Small'],
    ['Claude Opus 5.5', 'anthropic', own], ['Claude Sonnet 5.5', 'anthropic', own], ['Claude Haiku 5.5', 'anthropic', own],
    ['GPT-6.2 Astra', 'openai', own], ['GPT-6.2 Sol', 'openai', own], ['GPT-6.1 Terra', 'openai', own], ['GPT-6 Astra', 'openai', own], ['GPT-6 Luna', 'openai', own],
    ['DeepSeek V4.1 Flash', 'deepseek', own], ['Amazon Ergo', 'bedrock', own], ['Hundreds on OpenRouter', 'openrouter', own, '', '-'],
    ['Gemma 4 31B', 'google', spare], ['Gemma 4 26B', 'google', spare], ['Nemotron 3.5 Super', 'nvidia', spare], ['Ling 3.2 Flash', 'ling', spare], ['Particle 1', 'particle', spare] ] },
  { id: 'code', name: 'Code', color: '#d98a2b', does: 'runs your coding agent', models: [
    ['Flisk Wolf Agent', 'flisk', '2,000 free a day', '', 'Mistral Small 3.1'], ['Flisk Wolf for config', 'flisk', '20 free a day', '', 'Qwen2.5-Coder 32B'], ['Claude on your computer', 'claudecode', 'invited people', '', '-'] ] },
  { id: 'decide', name: 'Decide', color: '#d6528f', does: 'picks one answer and says how sure it is', models: [
    ['Flisk Choices', 'flisk', '100 free a day', '', 'Granite 4.0 Micro'], ['Jev', 'typesafe', '', 'Chat'] ] },
  { id: 'see', name: 'See', color: '#2f9e78', does: 'reads the picture', models: [
    ['Llama 3.2 11B Vision', 'meta', '10 free a day'], ['Gemma 4 26B', 'google', 'its backup'], ['Homework photos', 'flisk', '', 'Chat', '4 of the backups'] ] },
  { id: 'draw', name: 'Draw', color: '#e0564a', does: 'draws the picture', models: [ ['FLUX.1 schnell', 'flux', '6 free a day'] ] },
  { id: 'listen', name: 'Listen', color: '#8b62e8', does: 'writes down what you said', models: [ ['Whisper Large v3 Turbo', 'openai', '20 free a day'] ] },
  { id: 'speak', name: 'Speak', color: '#1f97a8', does: 'reads the answer aloud', models: [
    ['Ava, every language', 'microsoft', '', 'Chat'], ['Elvira, Spanish', 'microsoft', '', 'Chat'], ['Denise, French', 'microsoft', '', 'Chat'], ['Katja, German', 'microsoft', '', 'Chat'], ['Fenna, Dutch', 'microsoft', '', 'Chat'], ['Francisca, Portuguese', 'microsoft', '', 'Chat'] ] },
  { id: 'words', name: 'Translate & search', color: '#4f9a3c', does: 'turns pages into answers', models: [
    ['Mistral Small 3.1', 'mistral', '', 'Translate'], ['Llama 3.3 70B', 'meta', '', 'Translate'], ['GLM-4.7 Flash', 'zai', '', 'Search'], ['Granite 4.0 Micro', 'ibm', '', 'Search'] ] },
  { id: 'tab', name: 'In your browser', color: '#b5802a', does: 'answers inside your own tab', models: [ ['Flisk Browser', 'qwen', 'free, 1 GB once', '', 'Qwen2.5 1.5B'], ['Flisk Browser Lite', 'qwen', 'free, 400 MB once', '', 'Qwen2.5 0.5B'] ] },
];
// the tiles that drift past each kind in the hero: the makers behind it
export const DRIFT = { chat: ['flisk', 'anthropic', 'openai', 'google', 'nvidia', 'deepseek', 'bedrock', 'openrouter', 'qwen', 'ling'], code: ['claudecode', 'mistral', 'qwen', 'flisk', 'google', 'nvidia'], decide: ['ibm', 'typesafe', 'flisk'], see: ['meta', 'google', 'particle', 'nvidia'], draw: ['flux', 'flisk'], listen: ['openai', 'flisk'], speak: ['microsoft', 'flisk'], words: ['mistral', 'meta', 'zai', 'ibm'], tab: ['qwen', 'flisk'] };

export const ADDRESSES = [['OpenAI', 'openai', 'api.openai.com'], ['Claude', 'anthropic', 'api.anthropic.com'], ['OpenRouter', 'openrouter', 'openrouter.ai'], ['MartLLM', 'martllm', 'martllm.com'], ['OpenCode Zen', 'opencode', 'opencode.ai'], ['Amazon Bedrock', 'bedrock', 'api.aws']];
export const RECEIPT = [['chat', 'Flisk Wolf', 'flisk', 'free'], ['choices', 'Flisk Choices', 'flisk', 'free'], ['transcribe', 'Whisper', 'openai', 'free'], ['images', 'FLUX.1', 'flux', 'free'], ['chat', 'Claude Sonnet', 'anthropic', 'to Anthropic']];

// app, icon, model, what a person does with it, dark card
export const APPS = [
  ['Chat', 'chat', 'flisk-wolf-chat', 'ask for a website, get a live link', 1], ['Control', 'control', 'flisk-wolf-agent', 'say it, and your Mac clicks and types', 0], ['Browser', 'browser', 'flisk-wolf-agent', 'talk to the page you are on', 1], ['Code', 'code', 'flisk-wolf-chat', 'a coding agent that asks first', 0], ['Bot', 'bot', 'flisk-wolf-chat', 'takes a job from the board and does it', 1],
  ['Founder', 'founder', 'flisk-wolf-chat', 'one sentence in, first five tasks out', 0], ['Grow', 'grow', 'flisk-wolf-chat', 'who would buy what I made?', 1], ['Learn', 'learn-ai', 'flisk-wolf-chat', 'ask the docs, get the pages too', 0], ['Gardener', 'gardener', 'flisk-wolf', 'draw what my repo stands on', 1], ['GEL', 'gel', 'flisk-wolf', 'resolve the conflicts in this PR', 0],
];

export const FIVE = [['Gemma 4 31B', 'google'], ['Gemma 4 26B', 'google'], ['Nemotron 3.5 Super', 'nvidia'], ['Ling 3.2 Flash', 'ling'], ['Particle 1', 'particle']];
export const JOBS = [
  { name: 'Answer a chat', by: 'Inference', order: [['Flisk Wolf', 'flisk'], ...FIVE], note: 'The backups get 25 seconds a list and 45 in all. After that your app is told that they are busy.' },
  { name: 'Run a coding agent', by: 'Inference', order: [['Mistral Small 3.1', 'mistral'], ...FIVE], note: 'Works with Claude Code. The backups answer when the free part of the day is used up.' },
  { name: 'Read a picture', by: 'Inference', order: [['Llama 3.2 11B Vision', 'meta'], ['Gemma 4 26B', 'google']], note: 'The next one answers when a call fails or comes back empty.' },
  { name: 'Read homework', by: 'Chat', order: [['Particle 1', 'particle'], ['Gemma 4 31B', 'google'], ['Gemma 4 26B', 'google'], ['Nemotron 3.5 Super', 'nvidia']], note: 'Chat does this one itself today.' },
  { name: 'Decide what you want', by: 'Chat', order: [['Jev', 'typesafe'], ['Mistral Small 3.1', 'mistral']], note: 'Chat does this one itself today.' },
  { name: 'Sum up a search', by: 'Search', order: [['GLM-4.7 Flash', 'zai'], ['Granite 4.0 Micro', 'ibm'], ['Llama 3.3 70B', 'meta'], ['Mistral Small 3.1', 'mistral']], note: 'Search does this one itself today, cheapest first.' },
  { name: 'Translate a text', by: 'Translate', order: [['Mistral Small 3.1', 'mistral'], ['Llama 3.3 70B', 'meta']], note: 'Translate does this one itself today.' },
];

export const FREE_DAY = [['Coding agent', 2000, 'a key'], ['Wolf Lite', 300, 'a key'], ['Decide', 100, 'for all'], ['Flisk Wolf', 20, 'a person'], ['Listen', 20, 'a person'], ['See', 10, 'a key'], ['Draw', 6, 'a person']];
export const MAKERS = [['Anthropic', 'anthropic'], ['OpenAI', 'openai'], ['Google', 'google'], ['Meta', 'meta'], ['Mistral', 'mistral'], ['Qwen', 'qwen'], ['DeepSeek', 'deepseek'], ['Amazon', 'bedrock'], ['NVIDIA', 'nvidia'], ['IBM', 'ibm'], ['Microsoft', 'microsoft'], ['Z.ai', 'zai'], ['Black Forest Labs', 'flux'], ['TypeSafe AI', 'typesafe'], ['Inclusion AI', 'ling'], ['Particle', 'particle'], ['Thinking Machines', 'thinking'], ['Flisk', 'flisk']];

const H = 'curl https://inference.flisk.si', A = '-H "Authorization: Bearer $FLISK_API_KEY"';
export const CALLS = {
  Chat: `${H}/v1/chat/completions ${A} \\
  -d '{"model": "flisk-wolf-chat",
       "messages": [{"role": "user", "content": "Say hello."}]}'`,
  Code: `export ANTHROPIC_BASE_URL="https://inference.flisk.si"
export ANTHROPIC_AUTH_TOKEN="$FLISK_API_KEY"
claude`,
  Decide: `${H}/v1/choices ${A} \\
  -d '{"state": "Draw a bicycle.",
       "questions": {"kind": {"instructions": "What does the user want?",
         "criteria": {"image": "A picture", "other": "Anything else"}}}}'

{"answers": {"kind": {"choice": "image", "confidence": 0.9}}}`,
  See: `${H}/v1/chat/completions ${A} \\
  -d '{"model": "flisk-wolf-vision", "messages": [{"role": "user", "content": [
       {"type": "text", "text": "What do you see?"},
       {"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}]}]}'`,
  Draw: `${H}/v1/images/generate ${A} \\
  -d '{"prompt": "A red bicycle on a white background",
       "login": "your-github-name"}'`,
  Listen: `${H}/v1/audio/transcribe ${A} \\
  -d '{"audio": "<base64 audio>"}'

{"text": "Hello.", "transcription_info": {"language": "en"}}`,
};
