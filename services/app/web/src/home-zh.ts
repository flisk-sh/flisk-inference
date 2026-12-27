// The Chinese (Simplified) text of the home page (public/home.html), served at /zh/.
import { zhPage } from "./zh";

/** [English as it appears in public/home.html, Chinese]; the test fails if one stops matching. */
export const HOME_HTML: Array<[string, string]> = [
  ['role="status">Free tier<', 'role="status">免费版<'],
  ["<b>No card needed</b>", "<b>无需信用卡</b>"],
  [">Every kind of model, one key <", ">各类模型，一个密钥 <"],
  ['class="brand" href="/"', 'class="brand" href="/zh/"'],
  ['aria-label="Page sections"', 'aria-label="页面章节"'],
  ['<a href="#models">Models</a><a href="#routing">Routing</a><a href="#limits">Free limits</a>', '<a href="#models">模型</a><a href="#routing">路由</a><a href="#limits">免费额度</a>'],
  ['aria-label="Language"', 'aria-label="语言"'],
  ["<span>EN</span></summary>", "<span>中文</span></summary>"],
  ['lang="en" aria-current="true">English', 'lang="en">English'],
  ['lang="zh-Hans">中文 (简体)', 'lang="zh-Hans" aria-current="true">中文 (简体)'],
  ['aria-label="Toggle theme"', 'aria-label="切换主题"'],
  [">Sign in</a>", ">登录</a>"],
  [">Get a key</a>", ">获取密钥</a>"],
  ['<h1>One key for <span class="px">every model</span> you use</h1>', '<h1>一个密钥，<span class="px">所有模型</span></h1>'],
  [">Get a free key</a>", ">获取免费密钥</a>"],
  [">Open source</a>", ">开源</a>"],
  ['<b>Your app</b><span class="cap">any app</span>', '<b>你的应用</b><span class="cap">任意应用</span>'],
  ["<span>one key</span>", "<span>一个密钥</span>"],
  ['aria-label="A glass tile with the Inference star on it"', 'aria-label="带有 Inference 星形标志的玻璃方块"'],
  ["</span> models <em>and voices</em></h2>", "</span> 个模型<em>与语音</em></h2>"],
  ['Limits are per person or key a day, and all of the free part is shared. "Called by" means that this Flisk app calls the model itself today.', "额度按每人或每个密钥每天计算，免费部分由所有人共用。“由某应用调用”表示目前由该 Flisk 应用自己调用这个模型。"],
  ['<h2>Bring your own account<br><span class="px">0%</span> <em>on top</em></h2>', '<h2>使用你自己的账号<br><span class="px">0%</span> <em>加价</em></h2>'],
  ["<h3>No five addresses</h3>", "<h3>不必记五个地址</h3>"],
  ["<h3>One address</h3>", "<h3>只用一个地址</h3>"],
  [">Flisk adds<", ">Flisk 加收<"],
  ["<h3><span>0%</span> added fee.</h3>", "<h3><span>0%</span> 附加费。</h3>"],
  ["<i>$</i> provider price <i>+</i> <b>$0.000 from Flisk</b> = your price ", "<i>$</i> 服务商价格 <i>+</i> <b>Flisk 收取 $0.000</b> = 你的价格 "],
  ["› you pay the provider on your own account", "› 你用自己的账号直接向服务商付费"],
  ["<h2>Ten Flisk apps <em>run on it</em></h2>", "<h2>十个 Flisk 应用<em>靠它运行</em></h2>"],
  ["<h2>Routing that skips<br><em>a busy model</em></h2>", "<h2>自动跳过<br><em>繁忙的模型</em></h2>"],
  ['<p class="cap">Job</p>', '<p class="cap">任务</p>'],
  ["</i>answers</span>", "</i>作答</span>"],
  ["</i>busy</span>", "</i>繁忙</span>"],
  ['<span>Model</span><span class="tk">Asked in this order</span><span>Result</span>', '<span>模型</span><span class="tk">按此顺序询问</span><span>结果</span>'],
  ["<h2>Free <em>every day</em><br>on one key</h2>", "<h2>一个密钥<br><em>每天免费</em></h2>"],
  [">Calls a day<", ">每天的调用次数<"],
  ["<p>to start<span>no card, sign in with GitHub</span></p>", "<p>即可开始<span>无需信用卡，用 GitHub 登录</span></p>"],
  ["<b>5 spare</b><p>models behind Flisk Wolf<span>asked when it is used up</span></p>", "<b>5 个备用</b><p>模型支撑 Flisk Wolf<span>额度用完时启用</span></p>"],
  ["<b>45 s</b><p>at most for the spares<span>then it says it is busy</span></p>", "<b>45 秒</b><p>是备用模型的时间上限<span>之后会告知繁忙</span></p>"],
  ["Each step up is ten times more. These are limits, not promises: the free part is small and shared, so a busy day can end early.", "每上升一格是十倍。这些是上限，不是承诺：免费部分不大且由所有人共用，繁忙的日子可能提前用完。"],
  ["<h2>Your keys <em>stay yours</em></h2>", "<h2>你的密钥<em>始终属于你</em></h2>"],
  ["<h3>What is kept of a call</h3>", "<h3>每次调用会保留什么</h3>"],
  ["<li>Prompts<span>none</span></li><li>Answers<span>none</span></li><li>Pictures and sound<span>none</span></li><li>Counts for the limits<span>a number</span></li>", "<li>提示词<span>不保留</span></li><li>回答<span>不保留</span></li><li>图片和声音<span>不保留</span></li><li>用于限额的计数<span>一个数字</span></li>"],
  ["<h3>Keys</h3>", "<h3>密钥</h3>"],
  ['<li>Your Flisk key<span>only a hash</span></li><li>Your provider key<span class="g">encrypted</span></li><li>Shown again<span>last 4 characters</span></li>', '<li>你的 Flisk 密钥<span>只存哈希</span></li><li>你的服务商密钥<span class="g">已加密</span></li><li>再次显示<span>最后 4 个字符</span></li>'],
  ["<h3>Limits you can see</h3>", "<h3>看得见的额度</h3>"],
  [">an example day<", ">某一天的示例<"],
  [">Ready code for GitHub Actions and the AI SDKs<", ">GitHub Actions 与 AI SDK 的现成代码<"],
  [">Real answers and test scores<", ">真实回答与测试成绩<"],
  [">API contracts<", ">API 契约<"],
  ["<h2>Models from ", "<h2>模型来自 "],
  ["</span> <em>makers</em></h2>", "</span> <em>家厂商</em></h2>"],
  ["<h2>One key<br><em>for every model.</em></h2>", "<h2>一个密钥<br><em>调用所有模型。</em></h2>"],
];

/** The words that public/home/home.js draws, from there and from public/home/data.js. */
export const HOME_WORDS: Record<string, string> = {
  "Model online": "模型在线", "Model offline right now": "模型暂时离线", "Console": "控制台",
  "Chat": "聊天", "Code": "代码", "Decide": "判断", "See": "看图", "Draw": "画图", "Listen": "听写", "Speak": "朗读", "Translate & search": "翻译与搜索", "In your browser": "在浏览器中",
  "writes the answer": "撰写回答", "runs your coding agent": "驱动你的编程智能体", "picks one answer and says how sure it is": "选出一个答案并给出把握程度", "reads the picture": "读懂图片", "draws the picture": "画出图片",
  "writes down what you said": "写下你说的话", "reads the answer aloud": "读出回答", "turns pages into answers": "把网页变成答案", "answers inside your own tab": "在你的标签页里作答",
  "your own key": "使用你自己的密钥", "free backup": "免费备用", "its backup": "它的备用", "needs a paid plan": "需要付费套餐", "invited people": "仅限受邀者",
  "20 free a day": "每天免费 20 次", "300 free a day": "每天免费 300 次", "2,000 free a day": "每天免费 2,000 次", "100 free a day": "每天免费 100 次", "10 free a day": "每天免费 10 次", "6 free a day": "每天免费 6 次",
  "free, 1 GB once": "免费，一次下载 1 GB", "free, 400 MB once": "免费，一次下载 400 MB", "called by {app}": "由 {app} 调用",
  "Hundreds on OpenRouter": "OpenRouter 上的数百个模型", "Flisk Wolf for config": "Flisk Wolf 配置版", "Claude on your computer": "你电脑上的 Claude", "Homework photos": "作业照片", "4 of the backups": "其中 4 个备用模型",
  "Ava, every language": "Ava，所有语言", "Elvira, Spanish": "Elvira，西班牙语", "Denise, French": "Denise，法语", "Katja, German": "Katja，德语", "Fenna, Dutch": "Fenna，荷兰语", "Francisca, Portuguese": "Francisca，葡萄牙语",
  "free": "免费", "to Anthropic": "付给 Anthropic",
  "ask for a website, get a live link": "说出想要的网站，得到可用链接", "say it, and your Mac clicks and types": "你说，Mac 来点击和输入", "talk to the page you are on": "与你正在看的网页对话", "a coding agent that asks first": "先征求同意的编程智能体", "takes a job from the board and does it": "从看板领取任务并完成",
  "one sentence in, first five tasks out": "输入一句话，得到前五项任务", "who would buy what I made?": "谁会买我做的东西？", "ask the docs, get the pages too": "向文档提问，同时得到出处", "draw what my repo stands on": "画出我的仓库依赖什么", "resolve the conflicts in this PR": "解决这个 PR 里的冲突",
  "Answer a chat": "回答聊天", "Run a coding agent": "运行编程智能体", "Read a picture": "读懂图片", "Read homework": "读懂作业", "Decide what you want": "判断你想要什么", "Sum up a search": "总结搜索结果", "Translate a text": "翻译文本",
  "{model} first": "先问 {model}", "{n} models · asked by {app}": "{n} 个模型 · 由 {app} 询问", "Tap a model to make it busy.": "点一下某个模型，让它变忙。",
  "The backups get 25 seconds a list and 45 in all. After that your app is told that they are busy.": "备用模型每组有 25 秒，总共 45 秒。之后你的应用会被告知它们繁忙。",
  "Works with Claude Code. The backups answer when the free part of the day is used up.": "可与 Claude Code 配合使用。当天的免费部分用完后，由备用模型作答。",
  "The next one answers when a call fails or comes back empty.": "调用失败或返回空结果时，由下一个模型作答。",
  "Chat does this one itself today.": "目前由 Chat 自己完成。", "Search does this one itself today, cheapest first.": "目前由 Search 自己完成，最便宜的优先。", "Translate does this one itself today.": "目前由 Translate 自己完成。",
  "None busy": "都不忙", "First one busy": "第一个忙", "All busy": "全都忙", "waiting": "等待", "asking": "询问中", "busy": "繁忙", "answers": "作答", "not needed": "不需要",
  "Coding agent": "编程智能体", "a key": "每个密钥", "for all": "所有人共用", "a person": "每人",
};

/** The home page for /zh/. `base` is the public URL without a trailing slash. */
export function zhHome(html: string, base: string): string {
  let out = zhPage(html, base);
  for (const [en, zh] of HOME_HTML) out = out.split(en).join(zh);
  const words = JSON.stringify(HOME_WORDS).replaceAll("<", "\\u003c");
  return out.replace('<script src="/home/data.js"', () => `<script>window.ZH=${words}</script><script src="/home/data.js"`);
}
