// Language data, Pip's fixed lines and topic helpers. Topic content comes from the pack named in config.js.
import { CONFIG } from "./config.js";

// Throws a plain message naming the first broken field, so a bad pack fails loudly at load time.
export function validatePack(p) {
  const need = (ok, what) => { if (!ok) throw new Error(`topic pack ${p?.id || "?"}: ${what}`); };
  need(p && typeof p.id === "string" && p.name && p.audience, "needs id, name and audience");
  const check = (t, where) => {
    need(t?.title && Array.isArray(t.jargon) && t.jargon.length >= 1, `${where} needs title and jargon[]`);
    need(Array.isArray(t.outline) && t.outline.length >= 3, `${where} needs 3+ outline ideas`);
    t.outline.forEach((o, i) => need(o.idea && o.explain && o.alt && o.check && Array.isArray(o.answer), `${where} idea ${i + 1} needs idea, explain, alt, check, answer[]`));
  };
  const keys = Object.keys(p.topics || {});
  need(keys.length, "needs at least one topic");
  for (const k of keys) {
    check(p.topics[k], k);
    for (const [lang, t] of Object.entries(p.i18n?.[k] || {})) check({ ...p.topics[k], ...t }, `${k}/${lang}`);
  }
  return p;
}

export const PACK = validatePack(CONFIG.pack);
export const TOPICS = PACK.topics;
export const TOPIC_I18N = PACK.i18n || {};

// The demo topic in the picked language (falls back to English).
export const localTopic = (key, lang) => ({ ...TOPICS[key], ...(TOPIC_I18N[key]?.[lang] || {}) });

// No key + unknown topic: a generic outline so the whole flow still runs.
export function mockTopic(title) {
  const t = title.trim();
  const ideas = [
    ["What it is", `Let's start with what ${t} actually is. Think of it in one plain sentence before any big words.`, `Another way to see ${t}: imagine explaining it to a ten-year-old using one picture.`],
    ["Its main parts", `Next, ${t} has a few main parts. Each part has its own job, and together they make the whole thing work.`, `Picture ${t} as a team: every player has a role.`],
    ["How it works", `Now, how does ${t} work, step by step? One thing leads to the next, like dominoes.`, `Think of ${t} as a recipe: first this, then that.`],
    ["A real-life example", `You can see ${t} around you in daily life. Spotting it at home makes it easier to remember.`, `Try to find ${t} in your kitchen, your street or your phone.`],
    ["Why it matters", `Finally, ${t} matters because it explains things we see every day and shows up in exams.`, `If ${t} vanished tomorrow, what would change? That is why it matters.`],
  ];
  return {
    title: t, mock: true, related: [],
    jargon: [t.toLowerCase()],
    outline: ideas.map(([idea, explain, alt]) => ({ idea: `${t}: ${idea.toLowerCase()}`, explain, alt, check: `Can you tell me ${idea.toLowerCase()} of ${t}?`, answer: [] })),
  };
}

// Student levels: label on the home screen, line for the prompts, and how much a no-key outline says per idea.
export const LEVELS = {
  "6-8": { label: "Class 6-8", llm: "a Class 6-8 school student in India (age 11-14): very simple words, everyday examples", sentences: 2, maxIdeas: 6 },
  "9-12": { label: "Class 9-12", llm: "a Class 9-12 school student in India (age 14-18), board-exam level", sentences: 3, maxIdeas: 8 },
  college: { label: "College", llm: "a college undergraduate: correct terms, some depth", sentences: 3, maxIdeas: 9 },
  expert: { label: "Expert", llm: "an expert who wants precise, detailed, technical depth", sentences: 3, maxIdeas: 10 },
};
export const DEFAULT_LEVEL = "9-12";

// ---------- validating a generated outline (LLM, Wikipedia or notes) ----------
const STOPW = new Set("that this with from they them their there what when which into your have about does just like then than also only very much some each make makes used were been being will would could should these those other such more most over under after before because while where whose here".split(" "));
export const keywords = (s, n = 3) => [...new Set((String(s).toLowerCase().match(/[\p{L}\p{M}][\p{L}\p{M}\p{N}-]{3,}/gu) || []).filter((w) => !STOPW.has(w)))]
  .sort((a, b) => b.length - a.length).slice(0, n);
const JUNK = /^(\.{2,}|…|idea|n\/?a|none|null|todo|tbd|string|text|one-line key idea|2-3 plain spoken sentences|example|\?+)$/i;
const str = (v, min, max) => typeof v === "string" && v.trim().length >= min && v.trim().length <= max && !JUNK.test(v.trim()) && !/lorem ipsum|\{\{|\[object/i.test(v) ? v.trim() : "";
const list = (v, n, max = 40) => [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, 2, max)).filter(Boolean))].slice(0, n);

// One idea: {idea, explain, alt, check, answer[]}. Returns null for junk (missing text, placeholders, absurd length).
export function cleanIdea(x) {
  if (!x || typeof x !== "object") return null;
  const idea = str(x.idea, 3, 220), explain = str(x.explain, 15, 900);
  if (!idea || !explain) return null;
  const answer = list(x.answer, 4).map((a) => a.toLowerCase());
  return { idea, explain, alt: str(x.alt, 10, 900) || explain, check: str(x.check, 5, 300) || `Can you explain this: ${idea}`,
    answer: answer.length ? answer : keywords(idea), ...(Array.isArray(x.more) ? { more: x.more.filter((m) => typeof m === "string") } : {}) };
}

// Whole topic. Keeps 4-10 good ideas (deduped); throws when fewer than `min` survive so the caller can fall back.
export function validateTopic(o, fallbackTitle = "", { min = 4, max = 10 } = {}) {
  if (!o || typeof o !== "object") throw new Error("topic not an object");
  const seen = new Set();
  const outline = (Array.isArray(o.outline) ? o.outline : []).map(cleanIdea)
    .filter((x) => x && !seen.has(x.idea.toLowerCase()) && seen.add(x.idea.toLowerCase())).slice(0, max);
  if (outline.length < min) throw new Error(`outline has ${outline.length} usable ideas, need ${min}+`);
  const title = str(o.title, 1, 120) || fallbackTitle;
  let jargon = list(o.jargon, 8).map((t) => t.toLowerCase()).filter((t) => t !== title.toLowerCase());
  if (!jargon.length) jargon = [...new Set(outline.flatMap((x) => keywords(x.idea, 1)))].slice(0, 6);
  return { title, jargon, outline, hook: str(o.hook, 10, 400), related: list(o.related, 3, 80).filter((r) => r.toLowerCase() !== title.toLowerCase()) };
}

// Pip's fixed lines, per picked language.
export const LANGS = {
  en: { label: "English", asr: "en-IN", tts: "en-IN", llm: "English" },
  hi: { label: "Hindi", asr: "hi-IN", tts: "hi-IN", llm: "Hindi in Devanagari script" },
  // Hinglish: en-IN ASR returns Roman script, which the model and en-IN voice both handle better than mixed scripts.
  hinglish: { label: "Hinglish", asr: "en-IN", tts: "en-IN", llm: "Hinglish (Hindi and English mixed, in Roman script), the same mix the student uses" },
};

export const PHRASES = {
  en: {
    teachMe: "Okay, teach me!", carryOn: "Shall I carry on?", didntCatch: "Sorry, I didn't catch that, can you say it again?",
    buzz: (t) => `Wait, wait! What does "${t}" mean?`, lost: "Hmm, I'm lost. Can you say a bit more?",
    learnIntro: (t) => `Let's learn ${t} together. Cut in any time by talking.`, checkIntro: "Quick check.",
    right: "Yes, that's right!", wrong: "Not quite. Let me explain that part another way.",
    moveOn: "Okay, let's keep going.", done: (t) => `That's the whole of ${t}. Nicely done!`,
    why: "But why does that happen? I don't get the why yet.", example: "Can you give me a real-life example, like something at home?",
    flaw: (s) => `Okay, so ${s}? Did I get that right?`, pop: (q) => `Pop question! ${q}`, flag: (i) => `Wait, I think a step is missing. What about this: ${i}`,
    ack: "Oh, I think I get it. What comes next?", goodQ: "Good question.", inShort: "Here it is in short:",
    deeper: (n) => `Let's go deeper. I'll break this into ${n} smaller parts.`, deepest: "That's as deep as I'll go here. Let's carry on.",
    skipped: "Okay, skipping ahead.", hook: (h) => `Why care? ${h}`,
  },
  hi: {
    teachMe: "ठीक है, मुझे सिखाओ!", carryOn: "क्या मैं आगे बढ़ूँ?", didntCatch: "माफ़ करना, मैं समझ नहीं पाया, फिर से बोलोगे?",
    buzz: (t) => `रुको, रुको! "${t}" का मतलब क्या है?`, lost: "हम्म, मैं उलझ गया। थोड़ा और बताओ?",
    learnIntro: (t) => `चलो ${t} साथ में सीखते हैं। जब चाहो बोलकर रोक सकते हो।`, checkIntro: "एक छोटा सवाल।",
    right: "हाँ, बिल्कुल सही!", wrong: "पूरा सही नहीं। मैं इसे दूसरे तरीके से समझाता हूँ।",
    moveOn: "ठीक है, आगे चलते हैं।", done: (t) => `${t} पूरा हो गया। बहुत बढ़िया!`,
    why: "पर ऐसा क्यों होता है? मुझे वजह समझ नहीं आई।", example: "कोई असली ज़िंदगी का उदाहरण दो, जैसे घर में?",
    flaw: (s) => `अच्छा, तो ${s}? मैंने सही समझा?`, pop: (q) => `पॉप सवाल! ${q}`, flag: (i) => `रुको, एक कदम छूट गया लगता है: ${i}`,
    ack: "ओह, समझ गया। आगे क्या होता है?", goodQ: "अच्छा सवाल।", inShort: "छोटे में कहूँ तो:",
    deeper: (n) => `चलो गहराई में चलते हैं। इसे ${n} छोटे हिस्सों में समझते हैं।`, deepest: "यहाँ इतनी गहराई काफ़ी है। आगे चलते हैं।",
    skipped: "ठीक है, आगे बढ़ते हैं।", hook: (h) => `यह क्यों ज़रूरी है? ${h}`,
  },
  hinglish: {
    teachMe: "Okay, mujhe sikhao!", carryOn: "Shall I carry on? Aage badhun?", didntCatch: "Sorry, samajh nahi aaya, ek baar phir bolo?",
    buzz: (t) => `Ruko ruko! "${t}" ka matlab kya hai?`, lost: "Hmm, main lost ho gaya. Thoda aur batao?",
    learnIntro: (t) => `Chalo ${t} saath mein seekhte hain. Kabhi bhi bol ke rok sakte ho.`, checkIntro: "Quick check.",
    right: "Haan, bilkul sahi!", wrong: "Not quite. Main ise doosre tareeke se samjhata hoon.",
    moveOn: "Okay, aage chalte hain.", done: (t) => `${t} poora ho gaya. Bahut badhiya!`,
    why: "Par aisa kyun hota hai? Why samajh nahi aaya.", example: "Ek real-life example do na, jaise ghar mein?",
    flaw: (s) => `Achha, toh ${s}? Sahi samjha maine?`, pop: (q) => `Pop question! ${q}`, flag: (i) => `Ruko, ek step miss ho gaya lagta hai: ${i}`,
    ack: "Oh, samajh gaya. Aage kya hota hai?", goodQ: "Achha sawaal.", inShort: "Short mein:",
    deeper: (n) => `Chalo deeper chalte hain. Ise ${n} chhote parts mein samjhte hain.`, deepest: "Itna deep kaafi hai. Aage chalte hain.",
    skipped: "Okay, skip karke aage chalte hain.", hook: (h) => `Kyun zaroori hai? ${h}`,
  },
};
