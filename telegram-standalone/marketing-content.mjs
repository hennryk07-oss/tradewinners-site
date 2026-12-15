import sharp from "sharp";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const CHANNEL_ID = process.env.TELEGRAM_CONTENT_CHANNEL_ID || process.env.TELEGRAM_RESULTS_CHANNEL_ID || "";
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || "574a0904-25a1-48ee-bacc-47bca41b2964";
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const D1_URL = ACCOUNT_ID && DATABASE_ID
  ? `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${DATABASE_ID}/query`
  : "";
const ENABLED = process.env.TELEGRAM_CONTENT_ENABLED === "true";
const PUBLISH_HOUR = Math.max(0, Math.min(23, Number(process.env.TELEGRAM_CONTENT_HOUR ?? 9)));
const TIME_ZONE = "Africa/Nairobi";
let busy = false;

const POSTS = [
  {
    type: "EDUCATION",
    title: "UNDERSTANDING THE LAST DIGIT",
    body: "Every displayed quote ends with a final digit from 0 to 9. Digit contracts use that final digit in different ways. Learn the contract rules and payout structure before considering a trade. A past digit sequence does not predict the next tick.",
    footer: "Learn first. Practice on Demo. Never risk money you cannot afford to lose."
  },
  {
    type: "SEVEN 7 PLATFORM",
    title: "MEET THE SEVEN 7 TRADING HUB",
    body: "Explore the SEVEN 7 platform for trading tools, strategy features and educational resources for Deriv digit markets. Review each bot's rules, understand the risks and test carefully on Demo before deciding whether a tool suits you.",
    footer: "Explore: seven7platform.site"
  },
  {
    type: "EDUCATION",
    title: "EVEN & ODD: KNOW THE DIFFERENCE",
    body: "Even digits are 0, 2, 4, 6 and 8. Odd digits are 1, 3, 5, 7 and 9. An Even/Odd contract is based on the last digit at the contract's expiry. Neither side is guaranteed to occur next.",
    footer: "Understand the contract before placing any trade."
  },
  {
    type: "EDUCATION",
    title: "OVER & UNDER CONTRACTS",
    body: "Over and Under contracts compare the final digit at expiry with a selected barrier. Read the exact barrier and payout shown by Deriv before entering. A barrier changes the contract condition; it does not make an outcome certain.",
    footer: "Use Demo to learn how contract conditions work."
  },
  {
    type: "RISK MANAGEMENT",
    title: "PROTECT YOUR TRADING CAPITAL",
    body: "Set a budget before trading. Choose a stake you can afford to lose, avoid chasing losses, take breaks and stop when your plan says stop. Increasing a stake after a loss can magnify losses quickly.",
    footer: "Trading involves risk. No strategy or automation guarantees profits."
  },
  {
    type: "PLATFORM UPDATE",
    title: "CHECK THE DETAILS BEFORE YOU START",
    body: "Before using any automated strategy, check the selected market, contract type, stake, duration and account mode. Confirm whether you are on Demo or Real. Automation follows configured rules; it cannot remove market risk.",
    footer: "SEVEN 7 · seven7platform.site"
  },
  {
    type: "WEEKLY LEARNING",
    title: "A BETTER WAY TO REVIEW YOUR WEEK",
    body: "Review decisions, not just outcomes. Record the market, contract, stake, reason for entry and result. Include losing trades in your review. A balanced record helps you see risk and avoid drawing conclusions from a few outcomes.",
    footer: "Learn consistently. Results vary and losses are possible."
  },
  {
    type: "BOT SPOTLIGHT",
    title: "SMART TRADER · EXPLORE THE WORKSPACE",
    body: "Explore the SEVEN 7 Smart Trader workspace, review its available settings and understand the selected market and contract before you begin. Check account mode and practise carefully on Demo. Availability and results depend on your configuration and market conditions.",
    footer: "Explore the platform and Android options at seven7platform.site."
  },
  {
    type: "BOT SPOTLIGHT",
    title: "HYBRID AI · OVER 2 STRATEGY",
    body: "Hybrid AI is configured around a two-tick Over 2 contract with a fresh prediction signal digit of 1 or 0 as its trigger. Learn the entry rules and contract conditions before use. A strategy trigger is not a prediction of a guaranteed outcome.",
    footer: "Read the guide and check app availability at seven7platform.site."
  },
  {
    type: "BOT SPOTLIGHT",
    title: "FLASH AI · DOUBLE 9 CONFIRMATION",
    body: "Flash AI waits for a live last digit 9, then checks for the next consecutive live 9 before requesting a one-tick Under 8 contract. Understand the confirmation rule, stake and market settings first. Outcomes remain uncertain.",
    footer: "Explore SEVEN 7 and its Android options at seven7platform.site."
  },
  {
    type: "BOT SPOTLIGHT",
    title: "CLASSIC BOT · DIGIT DIFFERS 9",
    body: "Classic Bot is configured to wait for a fresh live last digit 9 before requesting a one-tick Digit Differs 9 contract. Review the contract barrier, stake and risk controls. The trigger does not guarantee a winning contract.",
    footer: "Explore the platform and Android options at seven7platform.site."
  },
  {
    type: "BOT SPOTLIGHT",
    title: "SPIN BOT · LEARN THE CONTRACT RULES",
    body: "Spin Bot lets you choose supported contract types and volatility markets, then review the actual settled contract result. Understand each contract, stake and risk setting before using it. Past outcomes do not predict future results.",
    footer: "Explore SEVEN 7 at seven7platform.site."
  },
  {
    type: "ANDROID APP",
    title: "TAKE SEVEN 7 ON ANDROID",
    body: "Visit the official SEVEN 7 website to check the Android app options currently available for your chosen bot. Use only the download links shown on the platform, and install apps from sources you trust.",
    footer: "Official app options: seven7platform.site · Open the Trading Bots section."
  },
  {
    type: "SUPPORT",
    title: "NEED HELP WITH SEVEN 7?",
    body: "Have a question about the platform, bot guides or Android installation? Contact SEVEN 7 support on WhatsApp. Never share your Deriv password, one-time codes or private account credentials with anyone.",
    footer: "WhatsApp support: +254 743 529 614"
  }
];

function localDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}
function postForToday(dateKey) {
  const day = Math.floor(Date.parse(dateKey + "T00:00:00Z") / 86400000);
  return POSTS[((day % POSTS.length) + POSTS.length) % POSTS.length];
}
function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[ch]);
}
function wrapWords(value, max = 42) {
  const words = String(value).split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? line + " " + word : word;
    if (next.length > max && line) { lines.push(line); line = word; }
    else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}
async function makeBanner(post, dateKey) {
  const titleLines = wrapWords(post.title, 30);
  const bodyLines = wrapWords(post.body, 56);
  const titleSvg = titleLines.map((line, i) =>
    `<text x="82" y="${210 + i * 58}" fill="#ffffff" font-family="Arial,sans-serif" font-size="48" font-weight="700">${escapeXml(line)}</text>`).join("");
  const bodyStart = 355 + (titleLines.length - 1) * 42;
  const bodySvg = bodyLines.map((line, i) =>
    `<text x="84" y="${bodyStart + i * 38}" fill="#c8d4e7" font-family="Arial,sans-serif" font-size="27">${escapeXml(line)}</text>`).join("");
  const svg = `<svg width="1200" height="675" viewBox="0 0 1200 675" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#070d1b"/><stop offset="1" stop-color="#172a46"/></linearGradient><radialGradient id="glow"><stop stop-color="#d6a84d" stop-opacity=".28"/><stop offset="1" stop-color="#d6a84d" stop-opacity="0"/></radialGradient></defs>
    <rect width="1200" height="675" rx="32" fill="url(#bg)"/><circle cx="1050" cy="100" r="430" fill="url(#glow)"/>
    <path d="M0 575 L1200 275" stroke="#d6a84d" stroke-opacity=".18" stroke-width="3"/>
    <text x="82" y="92" fill="#f0c66d" font-family="Arial,sans-serif" font-size="34" font-weight="700" letter-spacing="7">SEVEN 7</text>
    <text x="84" y="151" fill="#92a9c8" font-family="Arial,sans-serif" font-size="23" letter-spacing="4">${escapeXml(post.type)}</text>
    ${titleSvg}${bodySvg}
    <text x="84" y="600" fill="#f0c66d" font-family="Arial,sans-serif" font-size="25" font-weight="700">seven7platform.site</text>
    <text x="1110" y="600" text-anchor="end" fill="#91a0b7" font-family="Arial,sans-serif" font-size="20">${escapeXml(dateKey)} · DERIV EDUCATION</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
async function d1(sql, params = []) {
  if (!D1_URL || !API_TOKEN) throw new Error("D1 is not configured for the content publisher");
  const response = await fetch(D1_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ sql, params: params.map(value => value == null ? "" : String(value)) }),
    signal: AbortSignal.timeout(12000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) throw new Error("Content publisher D1 request failed");
  return payload.result?.[0] || { results: [] };
}
async function telegram(method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true) throw new Error("Telegram " + method + " failed");
  return result.result;
}
function captionFor(post) {
  return [
    `<b>🚀 SEVEN 7 · ${escapeXml(post.type)}</b>`,
    `<b>${escapeXml(post.title)}</b>`,
    "",
    escapeXml(post.body),
    "",
    `<i>${escapeXml(post.footer)}</i>`,
    "",
    '<a href="https://seven7platform.site">🌐 seven7platform.site</a>',
    '<a href="https://seven7platform.site/#bots">📲 Official Android app options</a>',
    '<a href="https://wa.me/254743529614">💬 WhatsApp support: +254 743 529 614</a>',
    '<i>Trading involves risk. Educational content only; no guaranteed outcomes.</i>'
  ].join("\n");
}
async function sendPost(chatId, post, dateKey) {
  const photo = await makeBanner(post, dateKey);
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", captionFor(post));
  form.set("parse_mode", "HTML");
  form.set("photo", new Blob([photo], { type: "image/png" }), "seven7-content.png");
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, {
    method: "POST", body: form, signal: AbortSignal.timeout(25000)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true) throw new Error("Telegram channel rejected the content post");
  return result.result;
}
async function ensureTable() {
  await d1(`CREATE TABLE IF NOT EXISTS seven7_marketing_content_posts (
    publish_date TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    post_title TEXT NOT NULL,
    delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending','sent')),
    telegram_message_id TEXT,
    sent_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
}
async function publishDaily({ force = false } = {}) {
  if (busy) return { status: "busy" };
  if (!TOKEN || !CHANNEL_ID || !D1_URL || !API_TOKEN) return { status: "not_configured" };
  busy = true;
  try {
    await ensureTable();
    const now = localDateParts();
    const dateKey = `${now.year}-${now.month}-${now.day}`;
    if (!force && Number(now.hour) < PUBLISH_HOUR) return { status: "not_due", dateKey };
    const post = postForToday(dateKey);
    await d1(`INSERT OR IGNORE INTO seven7_marketing_content_posts
      (publish_date,content_type,post_title,delivery_status) VALUES (?,?,?,'pending')`,
      [dateKey, post.type, post.title]);
    const existing = await d1("SELECT delivery_status FROM seven7_marketing_content_posts WHERE publish_date=?", [dateKey]);
    if (existing.results?.[0]?.delivery_status === "sent") return { status: "already_sent", dateKey };
    const sent = await sendPost(CHANNEL_ID, post, dateKey);
    await d1("UPDATE seven7_marketing_content_posts SET delivery_status='sent',telegram_message_id=?,sent_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE publish_date=?",
      [sent.message_id, dateKey]);
    return { status: "sent", dateKey, title: post.title };
  } finally {
    busy = false;
  }
}
async function isChannelAdmin(userId) {
  if (!CHANNEL_ID || !userId) return false;
  try {
    const member = await telegram("getChatMember", { chat_id: CHANNEL_ID, user_id: userId });
    return ["creator", "administrator"].includes(member.status);
  } catch { return false; }
}
export async function handleMarketingCommand({ chatId, userId, command, reply }) {
  if (!["/content_preview", "/content_publish", "/content_status"].includes(command)) return false;
  if (!(await isChannelAdmin(userId))) {
    await reply(chatId, "These content-management commands are available only to administrators of the SEVEN 7 channel.");
    return true;
  }
  if (!TOKEN || !CHANNEL_ID || !D1_URL || !API_TOKEN) {
    await reply(chatId, "Content publishing is not configured yet. The channel ID, Telegram bot permissions and D1 connection must be configured first.");
    return true;
  }
  const now = localDateParts();
  const dateKey = `${now.year}-${now.month}-${now.day}`;
  const post = postForToday(dateKey);
  if (command === "/content_preview") {
    const photo = await makeBanner(post, dateKey);
    const form = new FormData();
    form.set("chat_id", String(chatId));
    form.set("caption", captionFor(post));
    form.set("parse_mode", "HTML");
    form.set("photo", new Blob([photo], { type: "image/png" }), "seven7-preview.png");
    const response = await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: "POST", body: form, signal: AbortSignal.timeout(20000) });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true) throw new Error("Could not send content preview");
    await reply(chatId, "Preview only — nothing has been published to the channel. Use /content_publish to publish today's post.");
    return true;
  }
  if (command === "/content_publish") {
    const result = await publishDaily({ force: true });
    await reply(chatId, result.status === "sent"
      ? `Published today's post: ${result.title}`
      : result.status === "already_sent" ? "Today's scheduled post has already been published; no duplicate was sent."
      : "The content post could not be published. Check Render logs and channel permissions.");
    return true;
  }
  await ensureTable();
  const row = await d1("SELECT publish_date,content_type,post_title,delivery_status,sent_at FROM seven7_marketing_content_posts WHERE publish_date=?", [dateKey]);
  const item = row.results?.[0];
  await reply(chatId, item
    ? `Today's content: ${item.post_title}\nType: ${item.content_type}\nStatus: ${item.delivery_status}${item.sent_at ? "\nPublished: " + item.sent_at : ""}`
    : "Today's scheduled post has not been published yet.");
  return true;
}
export function startMarketingScheduler() {
  if (!ENABLED || !TOKEN || !CHANNEL_ID || !D1_URL || !API_TOKEN) {
    console.log("SEVEN 7 daily content scheduler disabled; configure TELEGRAM_CONTENT_ENABLED, channel ID and D1 access.");
    return;
  }
  const tick = async () => {
    try {
      const result = await publishDaily();
      if (result.status === "sent") console.log("SEVEN 7 daily content published:", result.dateKey, result.title);
    } catch (error) {
      console.error("SEVEN 7 daily content publish failed:", error instanceof Error ? error.message : "unknown error");
    }
  };
  setTimeout(() => { void tick(); }, 8000).unref?.();
  setInterval(() => { void tick(); }, 60000).unref?.();
  console.log(`SEVEN 7 daily content scheduler enabled; target time ${String(PUBLISH_HOUR).padStart(2, "0")}:00 Africa/Nairobi.`);
}
