// The Chinese (Simplified) landing page at /zh/. English stays the default at /.
// The page itself is one HTML file whose script translates the interface from a table (ZH_T in public/index.html) when the path starts with /zh.
// What a crawler or a link preview reads without running that script is swapped here: the language, the head tags, and the static fallback text.
const TITLE = "Flisk Inference：免费的 AI 模型 API，无需信用卡";
const DESCRIPTION = "可在任何应用、脚本或聊天机器人中调用的免费 AI 模型。用 GitHub 登录，获取密钥，无需信用卡。兼容 OpenAI SDK。免费公测。";

const EN_TITLE = "Flisk Inference: a free AI model API, no card";
const EN_DESCRIPTION = "A free AI model you can call from any app, script or chatbot. Sign in with GitHub, get a key, no card. Works with the OpenAI SDK. Free beta.";

/** [English as it appears in public/index.html, Chinese]; the test fails if one stops matching. */
export const ZH_HEAD: Array<[string, string]> = [
  ['<html lang="en">', '<html lang="zh-Hans">'],
  [`<title>${EN_TITLE}</title>`, `<title>${TITLE}</title>`],
  [`<meta name="description" content="${EN_DESCRIPTION}">`, `<meta name="description" content="${DESCRIPTION}">`],
  [`<meta property="og:title" content="${EN_TITLE}">`, `<meta property="og:title" content="${TITLE}">`],
  [`<meta property="og:description" content="${EN_DESCRIPTION}">`, `<meta property="og:description" content="${DESCRIPTION}">`],
  [`<meta name="twitter:title" content="${EN_TITLE}">`, `<meta name="twitter:title" content="${TITLE}">`],
  [`<meta property="og:image:alt" content="${EN_TITLE}">`, `<meta property="og:image:alt" content="${TITLE}">`],
  ['<link rel="canonical" href="{BASE}/">', '<link rel="canonical" href="{BASE}/zh/">'],
  ['<meta property="og:url" content="{BASE}/">', '<meta property="og:url" content="{BASE}/zh/">'],
  ['<meta property="og:site_name" content="Flisk Inference">', '<meta property="og:site_name" content="Flisk Inference"><meta property="og:locale" content="zh_CN">'],
  ['<a class="skip-link" href="#main">Skip to content</a>', '<a class="skip-link" href="#main">跳到正文</a>'],
  ["<h1>A free AI model for your apps.</h1>", "<h1>为你的应用提供免费 AI 模型。</h1>"],
  ["Get a free key in one minute and call the model from any app, script or chatbot. It speaks the OpenAI API, so your existing code works. Free beta, limited capacity.",
    "一分钟获取免费密钥，即可在任何应用、脚本或聊天机器人中调用该模型。它兼容 OpenAI API，现有代码无需改动。免费公测，容量有限。"],
  ["<h2>See it work</h2>", "<h2>查看效果</h2>"],
  ["Five real runs: write a file, a one-shot job, fix a rejected file, ask the docs, and suggest fixes in CI.", "五次真实运行：编写文件、一次性任务、修复被拒绝的文件、查询文档，以及在 CI 中给出修复建议。"],
  ["<h2>Call it from anywhere</h2>", "<h2>随处调用</h2>"],
  ["Create a key, then point any OpenAI-compatible client at this address.", "创建密钥后，把任何兼容 OpenAI 的客户端指向这个地址即可。"],
  ["<h2>What teams use it for</h2>", "<h2>团队用它做什么</h2>"],
  ["<h2>How good is it, honestly</h2>", "<h2>实话实说，效果如何</h2>"],
];

/** The page for /zh/. `base` is the public URL without a trailing slash. */
export function zhPage(html: string, base: string): string {
  let out = html;
  for (const [en, zh] of ZH_HEAD) out = out.split(en.replaceAll("{BASE}", base)).join(zh.replaceAll("{BASE}", base));
  return out;
}
