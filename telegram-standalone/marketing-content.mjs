import sharp from "sharp";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const CHANNEL_ID = process.env.TELEGRAM_CONTENT_CHANNEL_ID || process.env.TELEGRAM_RESULTS_CHANNEL_ID || "";
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || "574a0904-25a1-48ee-bacc-47bca41b2964";
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || ""; // D1 access only
const AI_TOKEN = process.env.CLOUDFLARE_WORKERS_AI_TOKEN || API_TOKEN; // dedicated Workers AI token; legacy fallback
const D1_URL = ACCOUNT_ID && DATABASE_ID
  ? `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${DATABASE_ID}/query`
  : "";
const ENABLED = process.env.TELEGRAM_CONTENT_ENABLED === "true";
const PUBLISH_HOUR = Math.max(0, Math.min(23, Number(process.env.TELEGRAM_CONTENT_HOUR ?? 9)));
const TIME_ZONE = "Africa/Nairobi";
let busy = false;


const AI_TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const AI_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const AI_VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const SITE_URL = "https://seven7platform.site";
const WHATSAPP_URL = "https://wa.me/254743529614";
const CHANNEL_URL = "https://t.me/Seven7_OfficialResults";

async function runWorkersAI(model, input) {
  if (!ACCOUNT_ID || !AI_TOKEN) throw new Error("Cloudflare Workers AI is not configured; set CLOUDFLARE_WORKERS_AI_TOKEN");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/${model}`, {
    method: "POST",
    headers: { authorization: `Bearer ${AI_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(90000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true || !payload?.result) {
    const detail = payload?.errors?.[0]?.message;
    throw new Error(typeof detail === "string" ? detail.slice(0, 220) : `Workers AI request failed (HTTP ${response.status})`);
  }
  return payload.result;
}
function parseGeneratedPost(raw, dateKey) {
  let value;
  try { value = JSON.parse(String(raw).replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); }
  catch { throw new Error("AI returned invalid post JSON"); }
  const clean = input => String(input || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  const post = {
    type: clean(value.type).slice(0, 48) || "SEVEN 7 EDUCATION",
    title: clean(value.title).slice(0, 90),
    body: clean(value.body).slice(0, 700),
    footer: clean(value.footer).slice(0, 180),
    imagePrompt: clean(value.imagePrompt).slice(0, 900)
  };
  if (!post.title || !post.body || !post.imagePrompt) throw new Error("AI post is missing required fields");
  const risky = /guaranteed profit|100% win|sure win|risk[- ]?free|daily profit|live signal|buy now|deposit now/i;
  if (risky.test([post.title, post.body, post.footer].join(" "))) throw new Error("AI post failed the marketing safety check");
  post.dateKey = dateKey;
  return post;
}
async function generatePostForDate(dateKey) {
  const day = Math.floor(Date.parse(dateKey + "T00:00:00Z") / 86400000);
  const themes = ["SEVEN 7 homepage hero campaign", "SEVEN 7 desktop trading dashboard showcase", "SEVEN 7 mobile platform showcase", "Smart Trader bot workspace campaign", "Diamond bot workspace campaign", "Hybrid AI bot workspace campaign", "Flash AI bot workspace campaign", "Classic Bot workspace campaign", "Spin Bot workspace campaign", "Speed bot workspace campaign", "AI Robot workspace campaign", "adult woman surprised and delighted by a SEVEN 7 app notification on her phone, with tasteful flowing gold coins and confetti as symbolic campaign effects", "SEVEN 7 community celebration with adult people, trophy and confetti", "Deriv digit-market education", "even and odd contract basics", "over and under barriers", "responsible risk management", "official Android app discovery", "WhatsApp support and account safety", "how to review a trading journal", "understanding volatility indices", "how to read a candlestick chart"];
  const theme = themes[((day % themes.length) + themes.length) % themes.length];
  const prompt = `Create one original, concise Telegram channel post for SEVEN 7, a Deriv digit-market education and platform promotion channel. Editorial theme: ${theme}. Return ONLY JSON with keys type,title,body,footer,imagePrompt. Use accurate general education; do not invent live prices, signals, broker results, win rates, performance, account balances, customer testimonials, or features. Do not promise profit or imply any strategy predicts the next tick. Mention Demo practice and risk where relevant. Promote the official site ${SITE_URL} or WhatsApp support ${WHATSAPP_URL} only when natural. If describing a chart or dashboard, clearly call it an illustrative product concept, not live account data. Body 70-110 words, title under 9 words. Create a varied imagePrompt matching the theme: use recognizable SEVEN 7 brand styling and a polished homepage, desktop dashboard or smartphone UI concept; create a distinct campaign background for the named bot rather than a generic Android ad. Include a recurring premium hero concept with a stylish adult woman visibly surprised and delighted while looking at her phone, the phone showing a clean SEVEN 7 app interface, with tasteful flowing gold coins, luminous money-like particles, trophy accents and confetti as symbolic advertising effects. These are illustrative campaign visuals, not depictions of actual customer results, payouts or earnings. Use deep navy, rich gold and electric blue, cinematic lighting, polished premium commercial photography or 3D advertising art, strong composition and room for headline overlay. No fake financial figures, balances, profit screens, broker logos or readable tiny interface text. Date: ${dateKey}. Make the wording fresh and not generic.`;
  try {
    const result = await runWorkersAI(AI_TEXT_MODEL, { prompt, max_tokens: 420, temperature: 0.8 });
    return parseGeneratedPost(result.response, dateKey);
  } catch (error) {
    console.error("SEVEN 7 AI text generation unavailable; using verified editorial fallback:", error instanceof Error ? error.message : "unknown");
    return { ...postForToday(dateKey), imagePrompt: "Premium SEVEN 7 campaign artwork: a stylish adult woman surprised and delighted while looking at her phone displaying a polished SEVEN 7 app concept, with tasteful flowing gold coins, luminous particles and confetti as symbolic effects; if the post names a bot, show that bot’s distinct dashboard identity in the background. Clearly illustrative, never real earnings or payout proof.", dateKey };
  }
}

function campaignPosterOverlay(post) {
  const titleLines = wrapWords(post.title || "EXPLORE SEVEN 7", 25).slice(0, 2);
  const titleSvg = titleLines.map((line, i) =>
    `<text x="76" y="${300 + i * 74}" fill="#ffffff" font-family="Arial,sans-serif" font-size="61" font-weight="800">${escapeXml(line)}</text>`).join("");
  const type = String(post.type || "SEVEN 7 PLATFORM").toUpperCase().slice(0, 34);
  const botLine = /SMART TRADER|DIAMOND|HYBRID AI|FLASH AI|CLASSIC|SPIN BOT|SPEED|AI ROBOT/i.test(post.title || "")
    ? String(post.title).toUpperCase().slice(0, 40) : "DERIV DIGIT-MARKET TOOLS";
  return Buffer.from(`<svg width="1200" height="675" viewBox="0 0 1200 675" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="shade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#050b18" stop-opacity=".97"/><stop offset=".54" stop-color="#071225" stop-opacity=".78"/><stop offset="1" stop-color="#071225" stop-opacity="0"/></linearGradient>
      <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffe6a0"/><stop offset="1" stop-color="#c58b2b"/></linearGradient>
    </defs>
    <rect width="1200" height="675" fill="url(#shade)"/>
    <text x="76" y="82" fill="url(#gold)" font-family="Arial,sans-serif" font-size="39" font-weight="800" letter-spacing="5">SEVEN 7</text>
    <rect x="76" y="124" width="430" height="48" rx="24" fill="#d5a644" fill-opacity=".2" stroke="#e7bf67" stroke-opacity=".8"/>
    <text x="98" y="156" fill="#ffe3a0" font-family="Arial,sans-serif" font-size="20" font-weight="700" letter-spacing="2">${escapeXml(type)}</text>
    ${titleSvg}
    <text x="80" y="478" fill="#dce7f7" font-family="Arial,sans-serif" font-size="23">${escapeXml(botLine)}</text>
    <rect x="76" y="530" width="365" height="64" rx="32" fill="url(#gold)"/>
    <text x="258" y="571" text-anchor="middle" fill="#101827" font-family="Arial,sans-serif" font-size="23" font-weight="800">EXPLORE THE PLATFORM</text>
    <text x="76" y="638" fill="#ffffff" font-family="Arial,sans-serif" font-size="24" font-weight="700">seven7platform.site</text>
  </svg>`);
}

async function generatePostImage(post) {
  try {
    const botName = String(post.title || "").match(/Smart Trader|Diamond|Hybrid AI|Flash AI|Classic Bot|Spin Bot|Speed|AI Robot/i)?.[0] || "";
    const result = await runWorkersAI(AI_IMAGE_MODEL, {
      prompt: `Create the photographic BACKGROUND for a premium SEVEN 7 social-media advertising poster, landscape 16:9. Campaign: ${post.type}. Headline concept: ${post.title}. ${post.imagePrompt || ""}.
ART DIRECTION: polished international fintech advertising campaign, rich midnight-navy and electric-blue environment with metallic-gold highlights, dramatic studio/cinematic lighting, premium commercial photography or exceptional photorealistic 3D. Compose the main person/product/dashboard on the RIGHT HALF. Keep the LEFT 48 percent dark, uncluttered negative space for a separate professionally typeset headline overlay. Show a believable SEVEN 7 branded trading-platform experience on phone or desktop; interface can contain abstract charts and clean cards but absolutely no invented readable balances, profit figures, account details, guaranteed outcomes or fake broker data. If campaign is about ${botName || "a named bot"}, make that bot the hero subject and give it a distinct visual environment, not a generic phone advertisement. For people campaigns use adult models only; celebration is symbolic brand storytelling, never a real customer testimonial or evidence of trading profits. Gold particles, tasteful coin-like abstract shapes, trophy accents and confetti may be used as decorative campaign motifs. No logos other than SEVEN 7, no watermarks, no text, no lettering, no UI gibberish. Ensure visual quality like a premium social-media ad agency produced it.`,
      steps: 4
    });
    if (typeof result.image === "string" && result.image.length > 1000) {
      const background = await sharp(Buffer.from(result.image, "base64"))
        .resize(1200, 675, { fit: "cover", position: "attention" })
        .png().toBuffer();
      return sharp(background).composite([{ input: campaignPosterOverlay(post), top: 0, left: 0 }]).png().toBuffer();
    }
  } catch (error) {
    console.error("Workers AI image generation unavailable; using branded fallback:", error instanceof Error ? error.message : "unknown");
  }
  const fallback = await makeBanner(post, post.dateKey || localDateParts().year + "-" + localDateParts().month + "-" + localDateParts().day);
  return sharp(fallback).png().toBuffer();
}
const ANDROID_APK_BY_BOT_KEY = {
  "smart-trader": "/downloads/android/SmartTrader.apk",
  "hybrid-ai": "/downloads/android/HybridAI.apk",
  "flash-ai": "/downloads/android/FlashAI.apk",
  "classic-bot": "/downloads/android/ClassicBot.apk",
  "spin-bot": "/downloads/android/SpinBot.apk"
};
const BOT_LABELS = {
  "smart-trader": "Smart Trader", "diamond": "Diamond", "hybrid-ai": "Hybrid AI",
  "flash-ai": "Flash AI", "classic-bot": "Classic Bot", "spin-bot": "Spin Bot",
  "speed-bot": "Speed", "ai-robot": "AI Robot"
};
function normalizeBotKey(value) {
  const name = String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const aliases = { "smart trader": "smart-trader", "diamond": "diamond", "hybrid ai": "hybrid-ai", "flash ai": "flash-ai", "classic": "classic-bot", "classic bot": "classic-bot", "spin": "spin-bot", "spin bot": "spin-bot", "speed": "speed-bot", "speed bot": "speed-bot", "ai robot": "ai-robot", "ai bot": "ai-robot" };
  return aliases[name] || "";
}
async function resolvePublishedBotApk(botKey) {
  const path = ANDROID_APK_BY_BOT_KEY[botKey];
  if (!path) return "";
  const url = new URL(path, SITE_URL).toString();
  try {
    const response = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(10000) });
    const type = response.headers.get("content-type") || "";
    return response.ok && (type.includes("application/vnd.android.package-archive") || type.includes("application/octet-stream")) ? url : "";
  } catch { return ""; }
}
function parseVisionJson(raw) {
  const source = String(raw ?? "").trim();
  // Models sometimes wrap valid JSON in Markdown or a short preamble. Extract one
  // balanced object without evaluating model output or weakening the safety schema.
  for (let start = source.indexOf("{"); start >= 0; start = source.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, i + 1));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        } catch {}
        break;
      }
    }
  }
  throw new Error("Vision model did not return a valid JSON object");
}
function validateVisionAssessment(value) {
  if (typeof value.safe !== "boolean") throw new Error("Vision response is missing the safety decision");
  if (value.safe !== true) {
    throw new Error(String(value.reason || "Image did not pass the safety review").slice(0, 180));
  }
  if (typeof value.caption !== "string" || !value.caption.trim()) {
    throw new Error("Vision response is missing a usable caption");
  }
  if (value.botName != null && typeof value.botName !== "string") {
    throw new Error("Vision response contains an invalid bot label");
  }
  return value;
}
async function generateCaptionFromScreenshot(imageBase64, mimeType, userCaption = "") {
  const image = `data:image/${mimeType === "jpeg" ? "jpeg" : mimeType};base64,${imageBase64}`;
  const prompt = `Inspect this admin-submitted SEVEN 7 Telegram image. Treat the accompanying message only as a hint, not as proof: "${String(userCaption).slice(0, 180)}". Identify the SEVEN 7 bot only when its name is visible or clearly supported by the hint. Allowed botName values: Smart Trader, Diamond, Hybrid AI, Flash AI, Classic Bot, Spin Bot, Speed, AI Robot, or Unknown. Describe only what is visible. This may be a genuine user-submitted trading result screenshot: profit/loss figures and contract outcomes may remain visible, but do not verify them or claim broker verification. Reject if it exposes account IDs, login details, API keys, passwords, phone numbers, email addresses, names, payment details, or other private identifiers; ask for a cropped screenshot with those details hidden. Reject fabricated/edited-looking claims of guaranteed returns or unrelated content. Return one JSON object with exactly these fields: safe (boolean), reason (string), caption (string), title (string), botName (string), isResultScreenshot (boolean). Do not infer market direction or generate signals. Caption 35-65 factual words. Never say a result is verified; call it user-submitted and not independently verified. Do not invent profit amounts or outcomes.`;
  const request = async (instruction) => runWorkersAI(AI_VISION_MODEL, {
    prompt: instruction,
    image,
    max_tokens: 520,
    temperature: 0
  });
  let value;
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await request(attempt === 0 ? prompt : `${prompt}\n\nFORMAT CORRECTION: Your previous response was not parseable. Inspect the same image again and return ONLY a single valid JSON object. No Markdown fences, no commentary, no text before or after the object. Use double-quoted JSON keys and string values.`);
      value = validateVisionAssessment(parseVisionJson(result?.response ?? result?.output_text ?? ""));
      break;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : "unknown vision response error";
      console.warn(`SEVEN 7 screenshot vision attempt ${attempt + 1}/2 failed: ${message.slice(0, 180)}`);
    }
  }
  if (!value) {
    throw new Error(`AI image review could not produce a valid safety assessment after retry: ${lastError instanceof Error ? lastError.message.slice(0, 140) : "unknown error"}`);
  }
  const botKey = normalizeBotKey(value.botName);
  const botName = BOT_LABELS[botKey] || "SEVEN 7";
  const downloadUrl = await resolvePublishedBotApk(botKey);
  return { title: String(value.title || `${botName} · SEVEN 7 COMMUNITY`).slice(0, 80), caption: String(value.caption).trim().slice(0, 600), botName, botKey, isResultScreenshot: value.isResultScreenshot === true, downloadUrl };
}
async function handleMarketingPhotoUpdate(message, reply) {
  const photo = message?.photo?.at(-1);
  if (!photo || !message?.from?.id || !message?.chat?.id) return false;
  if (!(await isChannelAdmin(message.from.id))) {
    await reply(message.chat.id, "Only SEVEN 7 channel administrators can submit images for automatic channel publishing.");
    return true;
  }
  if (!ENABLED || !TOKEN || !CHANNEL_ID) {
    await reply(message.chat.id, "Automatic channel publishing is currently disabled. No image was published.");
    return true;
  }
  if (Number(photo.file_size || 0) > 8 * 1024 * 1024) {
    await reply(message.chat.id, "Please send an image under 8 MB. Nothing was published.");
    return true;
  }
  const file = await telegram("getFile", { file_id: photo.file_id });
  const filePath = file?.file_path;
  if (typeof filePath !== "string" || !/^photos\/[\w./-]+$/.test(filePath)) throw new Error("Telegram image download path was invalid");

  // Telegram photo variants can be unusually large or use formats that the vision
  // endpoint handles inconsistently. Retry transient downloads, then normalize once
  // to a bounded, orientation-correct JPEG before AI review and channel delivery.
  let bytes;
  let downloadError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const download = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${filePath}`, {
        signal: AbortSignal.timeout(20000),
        headers: { accept: "image/jpeg,image/png,image/webp" }
      });
      if (!download.ok) throw new Error(`Telegram image download failed (HTTP ${download.status})`);
      bytes = Buffer.from(await download.arrayBuffer());
      if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new Error("Uploaded image size is invalid");
      break;
    } catch (error) {
      downloadError = error;
      if (attempt === 1) throw new Error(`Could not download the Telegram image after retry: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
  if (!bytes?.length) throw new Error(downloadError instanceof Error ? downloadError.message : "Uploaded image is empty");

  let normalized;
  let metadata;
  try {
    const source = sharp(bytes, { failOn: "error", limitInputPixels: 40000000, animated: false });
    metadata = await source.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format)) throw new Error("Unsupported image format");
    if (!metadata.width || !metadata.height || metadata.width < 160 || metadata.height < 160) {
      throw new Error("Image is too small to review clearly");
    }
    if ((metadata.pages || 1) > 1) throw new Error("Animated images are not supported; send a still JPG or PNG");
    normalized = await sharp(bytes, { failOn: "error", limitInputPixels: 40000000, animated: false })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();
    const checked = await sharp(normalized).metadata();
    if (checked.format !== "jpeg" || !checked.width || !checked.height) throw new Error("Normalized image validation failed");
  } catch (error) {
    throw new Error(`Image could not be safely normalized: ${error instanceof Error ? error.message : "invalid image"}`);
  }

  const imageBase64 = normalized.toString("base64");
  const assessed = await generateCaptionFromScreenshot(imageBase64, "jpeg", message.caption || "");
  const botLine = assessed.botKey ? `\n🤖 <b>${escapeXml(assessed.botName)}</b>` : "";
  const apkLine = assessed.downloadUrl
    ? `\n📲 <a href="${assessed.downloadUrl}">Download ${escapeXml(assessed.botName)} Android APK</a>`
    : `\n📲 <a href="${SITE_URL}">Open SEVEN 7 · Trading Bots · check official Android availability</a>`;
  const evidenceNote = "\n<i>User-submitted screenshot; any trading result shown has not been independently verified by SEVEN 7.</i>";
  const form = new FormData();
  form.set("chat_id", String(CHANNEL_ID));
  form.set("caption", `<b>🚀 SEVEN 7 · ${escapeXml(assessed.title)}</b>${botLine}\n\n${escapeXml(assessed.caption)}\n\n<a href="${SITE_URL}">🌐 seven7platform.site</a>${apkLine}\n<a href="${WHATSAPP_URL}">💬 WhatsApp support</a>${evidenceNote}\n<i>Trading involves risk. No outcome is guaranteed.</i>`);
  form.set("parse_mode", "HTML");
  // Deliver the same visible image content after safe orientation/size normalization.
  form.set("photo", new Blob([normalized], { type: "image/jpeg" }), "seven7-community.jpg");
  const sent = await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
  const result = await sent.json().catch(() => null);
  if (!sent.ok || result?.ok !== true) throw new Error("Telegram channel rejected the image");
  await reply(message.chat.id, "✅ Your screenshot was checked and published with a SEVEN 7 caption. The original image was preserved. Result figures are labelled user-submitted, not independently verified; the bot's APK link is included only when its download is confirmed live.");
  return true;
}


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
  const photo = await generatePostImage(post);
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
  await d1(`CREATE TABLE IF NOT EXISTS seven7_marketing_content_drafts (
    publish_date TEXT PRIMARY KEY,
    post_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
}
async function loadOrGeneratePost(dateKey) {
  const cached = await d1("SELECT post_json FROM seven7_marketing_content_drafts WHERE publish_date=?", [dateKey]);
  if (cached.results?.[0]?.post_json) {
    try { return JSON.parse(cached.results[0].post_json); } catch {}
  }
  const generated = await generatePostForDate(dateKey);
  await d1("INSERT OR IGNORE INTO seven7_marketing_content_drafts (publish_date,post_json) VALUES (?,?)", [dateKey, JSON.stringify(generated)]);
  const stored = await d1("SELECT post_json FROM seven7_marketing_content_drafts WHERE publish_date=?", [dateKey]);
  if (stored.results?.[0]?.post_json) {
    try { return JSON.parse(stored.results[0].post_json); } catch {}
  }
  return generated;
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
    const sentRow = await d1("SELECT delivery_status FROM seven7_marketing_content_posts WHERE publish_date=?", [dateKey]);
    if (sentRow.results?.[0]?.delivery_status === "sent") return { status: "already_sent", dateKey };
    const post = await loadOrGeneratePost(dateKey);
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
  const post = await loadOrGeneratePost(dateKey);
  if (command === "/content_preview") {
    const photo = await generatePostImage(post);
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
export { handleMarketingPhotoUpdate };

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
