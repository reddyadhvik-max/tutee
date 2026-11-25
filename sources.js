// Topic material without an LLM: a free Wikipedia article (REST summary + action API plain text, no key, CORS via origin=*)
// or the student's pasted notes, turned into an outline deterministically. Pure except fetchWiki.
import { LEVELS, DEFAULT_LEVEL, keywords, validateTopic } from "./topics.js";

export const wikiHost = (lang) => `https://${lang === "hi" ? "hi" : "en"}.wikipedia.org`;
const api = (lang, q) => `${wikiHost(lang)}/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...q })}`;

async function getJSON(url, fetchFn, ms = 8000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetchFn(url, { signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); }
  finally { clearTimeout(t); }
}

// Network: search -> first non-disambiguation summary -> plain-text article + links. Resolves the raw responses or null.
export async function fetchWiki(query, lang = "en", fetchFn = fetch) {
  const s = await getJSON(api(lang, { action: "query", list: "search", srsearch: query, srlimit: "3", srnamespace: "0" }), fetchFn);
  for (const { title } of s?.query?.search || []) {
    const summary = await getJSON(`${wikiHost(lang)}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, fetchFn).catch(() => null);
    if (!summary || summary.type === "disambiguation" || !summary.extract) continue;
    const page = await getJSON(api(lang, { action: "query", titles: summary.title, prop: "extracts|links", explaintext: "1",
      exsectionformat: "wiki", pllimit: "max", plnamespace: "0", redirects: "1" }), fetchFn);
    return { summary, page };
  }
  return null;
}

const JUNK_HEAD = /^(see also|references|notes|external links|further reading|bibliography|sources|citations|gallery|footnotes|explanatory notes|works cited|सन्दर्भ|संदर्भ|बाहरी कड़ियाँ|इन्हें भी देखें|टिप्पणी)/i;

// Plain text with "== Heading ==" lines -> { intro: [paragraphs], sections: [{heading, text}] } (sub-sections fold into their parent).
export function splitSections(text) {
  const intro = [], sections = [];
  let cur = null;
  for (const line of String(text).split("\n")) {
    const h = line.match(/^(={2,})\s*(.+?)\s*\1\s*$/);
    if (h) { if (h[1].length === 2) sections.push((cur = { heading: h[2], text: "" })); continue; }
    if (!/[.!?।]\s*$/.test(line.trim()) && line.trim().length < 60) continue; // list stubs, captions
    if (cur) cur.text += line + "\n"; else if (line.trim()) intro.push(line.trim());
  }
  return { intro, sections: sections.filter((s) => !JUNK_HEAD.test(s.heading) && s.text.trim()) };
}

// Raw Wikipedia responses -> doc for buildOutline.
export function parseWiki({ summary, page }) {
  const p = page?.query?.pages?.[0] || {};
  const { intro, sections } = splitSections((p.extract || "").slice(0, 20000));
  return {
    title: summary.title, intro: intro.length ? intro : [summary.extract], sections,
    links: (p.links || []).map((l) => l.title),
    source: { kind: "wikipedia", title: summary.title, url: summary.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(summary.title)}` },
  };
}

// Pasted notes -> doc. Markdown "# headings" or short heading-like lines start sections; else blank-line paragraphs.
export function notesDoc(text, title = "") {
  const sections = [];
  let cur = { heading: "", text: "" };
  for (const raw of String(text).slice(0, 12000).split("\n")) {
    const line = raw.trim(), md = line.match(/^#{1,4}\s+(.+)/);
    const headingLike = md || (line && line.length < 60 && !/[.!?।,;:]$/.test(line) && line.split(/\s+/).length <= 8);
    if (headingLike) { if (cur.text.trim()) sections.push(cur); cur = { heading: md ? md[1] : line, text: "" }; continue; }
    if (!line) { if (cur.text.trim()) { sections.push(cur); cur = { heading: "", text: "" }; } continue; }
    cur.text += line + " ";
  }
  if (cur.text.trim()) sections.push(cur);
  const t = title || sections.find((s) => s.heading)?.heading || String(text).trim().split(/\s+/).slice(0, 5).join(" ");
  return { title: t, intro: [], sections, links: [], source: { kind: "notes", title: "your notes" } };
}

// Sentence clean-up: drop (parentheticals) and [1] markers, keep readable-length sentences.
const sentencesOf = (t) => (String(t).replace(/\s*\([^()]*\)/g, "").replace(/\[\d+\]/g, "").match(/[^.!?।]+(?:[.!?।]+(?=\s|$)|$)/g) || [])
  .map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s.length >= 25 && /[\p{L}]{3}/u.test(s));
const shorten = (s, n) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n)) + "…");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (text, term) => new RegExp(`(^|[^\\p{L}])${esc(term)}(?=$|[^\\p{L}])`, "iu").test(text);
const GAP = { en: "Fill the gap:", hi: "खाली जगह भरो:", hinglish: "Gap bharo:" }, BLANK = { en: "blank", hi: "खाली", hinglish: "blank" };

// Jargon: linked terms that occur in the text (most frequent first), then Capitalised phrases used mid-sentence.
function jargonOf(doc, all) {
  const tl = doc.title.toLowerCase();
  // Single words must be long and used in lower case somewhere (so "France" or "light" never buzz); phrases always qualify.
  const concept = (l) => /\s/.test(l) || (l.length >= 7 && (!/\p{Lu}/u.test(l[0]) || new RegExp(`(^|[^\\p{L}])${esc(l.toLowerCase())}(?=$|[^\\p{L}])`, "u").test(all)));
  const linked = doc.links.map((l) => l.replace(/\s*\(.*\)$/, "")).filter((l) => l.length > 2 && l.length <= 30 && !/^\d/.test(l) && l.toLowerCase() !== tl && concept(l) && has(all, l));
  const caps = {};
  for (const m of all.matchAll(/[a-z,;] ((?:[A-Z][a-z]+)(?: [A-Z][a-z]+){0,2})/g)) caps[m[1]] = (caps[m[1]] || 0) + 1;
  const count = (t) => (all.toLowerCase().match(new RegExp(esc(t.toLowerCase()), "g")) || []).length;
  const freq = doc.links.length ? [] : keywords(all, 40).filter((w) => count(w) >= 2);
  return [...new Set([...linked.sort((a, b) => count(b) - count(a)), ...Object.keys(caps).filter((k) => caps[k] >= 2), ...freq]
    .map((t) => t.toLowerCase()).filter((t) => !tl.includes(t)))].slice(0, 8);
}

// doc -> topic. Ideas: intro paragraphs, then sections; split further when there are fewer than 4. Level sets ideas and sentences.
export function buildOutline(doc, { level = DEFAULT_LEVEL, lang = "en" } = {}) {
  const L = LEVELS[level] || LEVELS[DEFAULT_LEVEL], n = L.sentences, maxLen = level === "6-8" ? 220 : 340;
  const fit = (ss) => { const f = ss.filter((s) => s.length <= maxLen); return f.length ? f : ss; };
  let groups = [...doc.intro.map((p) => ({ heading: "", ss: fit(sentencesOf(p)) })), ...doc.sections.map((s) => ({ heading: s.heading, ss: fit(sentencesOf(s.text)) }))]
    .filter((g) => g.ss.length);
  if (groups.length < 4) groups = groups.flatMap((g) => Array.from({ length: Math.ceil(g.ss.length / n) }, (_, i) => ({ heading: g.heading, ss: g.ss.slice(i * n) })));
  groups = groups.slice(0, L.maxIdeas);
  const all = [...doc.intro, ...doc.sections.map((s) => s.text)].join("\n");
  const jargon = jargonOf(doc, all);
  const outline = groups.map((g) => {
    const first = g.ss[0];
    const term = [...jargon].sort((a, b) => b.length - a.length).find((t) => has(first, t))
      || keywords(first, 6).find((w) => !doc.title.toLowerCase().includes(w));
    const gapped = term ? first.replace(new RegExp(esc(term), "i"), BLANK[lang] || BLANK.en) : first;
    return {
      idea: shorten(first, 170), explain: g.ss.slice(0, n).join(" "),
      alt: g.ss.slice(n, 2 * n).join(" ") || g.ss.slice(0, n).join(" "),
      check: term ? `${GAP[lang] || GAP.en} "${shorten(gapped, 220)}"` : `Can you explain this in your own words: ${shorten(first, 120)}`,
      answer: term ? [term.toLowerCase()] : keywords(first), more: g.ss.slice(2 * n, 2 * n + 8),
    };
  });
  const used = new Set(outline.map((o) => o.explain));
  const hook = sentencesOf(all).find((s) => /\b(used|everyday|daily|for example|such as|you can see)\b/i.test(s) && ![...used].some((e) => e.includes(s))) || "";
  const intro = doc.intro.join(" ").toLowerCase();
  const related = doc.links.filter((l) => l.toLowerCase() !== doc.title.toLowerCase() && intro.includes(l.toLowerCase()))
    .sort((a, b) => intro.indexOf(a.toLowerCase()) - intro.indexOf(b.toLowerCase())).slice(0, 3);
  const t = validateTopic({ title: doc.title, jargon, outline, hook: shorten(hook, 380), related }, doc.title);
  return { ...t, source: doc.source };
}

// Convenience for the app: Wikipedia topic or null (nothing found / offline / too little text).
export async function wikiTopic(query, opts = {}, fetchFn = fetch) {
  try { const raw = await fetchWiki(query, opts.lang, fetchFn); return raw ? buildOutline(parseWiki(raw), opts) : null; }
  catch { return null; }
}
export function notesTopic(text, title, opts = {}) {
  try { return buildOutline(notesDoc(text, title), opts); } catch { return null; }
}
