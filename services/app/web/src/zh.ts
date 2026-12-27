// The Chinese (Simplified) pages under /zh/. English stays the default at /.
// The console (public/index.html) translates itself from a table in its script (ZH_T) when the path starts with /zh; the home page gets its text
// from src/home-zh.ts. What both share is swapped here: the language, the head tags that a crawler or a link preview reads, and the skip link.
const TITLE = "Flisk Inference：免费的 AI 模型 API，无需信用卡";
const DESCRIPTION = "可在任何应用、脚本或聊天机器人中调用的免费 AI 模型。用 GitHub 登录，获取密钥，无需信用卡。兼容 OpenAI SDK。免费版。";

const EN_TITLE = "Flisk Inference: a free AI model API, no card";
const EN_DESCRIPTION = "A free AI model you can call from any app, script or chatbot. Sign in with GitHub, get a key, no card. Works with the OpenAI SDK. Free tier.";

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
];

/** A page for /zh/ with its head and skip link in Chinese. `base` is the public URL without a trailing slash. */
export function zhPage(html: string, base: string): string {
  let out = html;
  for (const [en, zh] of ZH_HEAD) out = out.split(en.replaceAll("{BASE}", base)).join(zh.replaceAll("{BASE}", base));
  return out;
}
