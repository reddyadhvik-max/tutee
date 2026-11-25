// Free pictures for a lesson: images already used in the topic's own Wikipedia article (files live on Wikimedia Commons),
// matched to each idea by file-name words. MediaWiki API with origin=*, no key. Only bitmap/drawing files with a clear
// CC or public-domain licence are kept, each with author, licence and a link to its file page. No match = no picture.
import { wikiHost } from "./sources.js";
import { keywords } from "./topics.js";

const api = (lang, q) => `${wikiHost(lang)}/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...q })}`;
const IMG_EXT = /\.(svg|png|jpe?g|gif|webp)$/i;
const OK_MIME = /^image\/(png|jpeg|svg\+xml|gif|webp)$/;
const OK_LICENSE = /^(cc0|cc[ -]by(?:-sa)?(?:[ -]\d(?:\.\d)?)?(?:\s|$)|public domain|pd(?:\b|-))/i;
// Interface icons, flags, logos, maps of locator style, audio: never a teaching picture.
const SKIP_FILE = /(logo|icon|flag[_ ]of|symbol|commons-|wiki|edit-|question[_ ]book|padlock|ambox|crystal[_ ]clear|nuvola|disambig|stub|portal|speaker|signature|coat[_ ]of[_ ]arms|map[_ ]marker|red[_ ]pog|increase|decrease|steady|loudspeaker|folder|lock-)/i;

export const stripHtml = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const short = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…");
const fileName = (t) => String(t).replace(/^[^:]+:/, "").replace(IMG_EXT, "").replace(/_/g, " ");

// Licence filter: a picture is usable only if it is an image type we show and its licence is plainly CC or PD.
export function licenseOk(info) {
  const m = info?.extmetadata || {};
  const lic = stripHtml(m.LicenseShortName?.value);
  if (!OK_MIME.test(info?.mime || "") || !info?.thumburl || /true/i.test(stripHtml(m.NonFree?.value))) return "";
  return OK_LICENSE.test(lic) ? lic : "";
}

// Caption data for one file (null when the licence check fails). This is the attribution the licence requires.
export function caption(title, info) {
  const license = licenseOk(info);
  if (!license) return null;
  const m = info.extmetadata;
  return {
    src: info.thumburl, w: info.thumbwidth || 0, h: info.thumbheight || 0, page: info.descriptionurl,
    title: short(stripHtml(m.ObjectName?.value) || fileName(title), 80),
    author: short(stripHtml(m.Artist?.value) || "Unknown author", 80),
    license, licenseUrl: stripHtml(m.LicenseUrl?.value),
    alt: short(stripHtml(m.ImageDescription?.value) || fileName(title), 160),
  };
}

// Rank candidate files for one idea by shared words with the file name; diagrams (SVG/PNG) win ties. Score 0 = no match.
export function rankFiles(files, text) {
  const kw = keywords(text, 12).map((w) => w.slice(0, 6));
  return files.map((f) => {
    const name = fileName(f).toLowerCase().split(/[^\p{L}\p{N}]+/u);
    const hit = kw.filter((k) => name.some((w) => w.length > 3 && w.startsWith(k))).length;
    return [f, hit ? hit + (/\.(svg|png)$/i.test(f) ? 0.5 : 0) : 0];
  }).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([f]) => f);
}

// Network. Resolves { header: caption|null, byIdea: { ideaText: caption } }. Never throws.
export async function fetchImages(articleTitle, ideas, lang = "en", fetchFn = fetch) {
  const get = async (q) => { const r = await fetchFn(api(lang, q)); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
  try {
    let page = (await get({ action: "query", titles: articleTitle, redirects: "1", prop: "images|pageimages", imlimit: "max", piprop: "name" })).query?.pages?.[0];
    if (!page || page.missing) {
      const hit = (await get({ action: "query", list: "search", srsearch: articleTitle, srlimit: "1", srnamespace: "0" })).query?.search?.[0];
      if (!hit) return { header: null, byIdea: {} };
      page = (await get({ action: "query", titles: hit.title, prop: "images|pageimages", imlimit: "max", piprop: "name" })).query?.pages?.[0];
    }
    const files = (page?.images || []).map((i) => i.title).filter((t) => IMG_EXT.test(t) && !SKIP_FILE.test(t));
    const prefix = files[0]?.split(":")[0] || "File";
    const lead = page?.pageimage && !SKIP_FILE.test(page.pageimage) ? `${prefix}:${page.pageimage.replace(/_/g, " ")}` : null;
    const cands = ideas.map((o) => rankFiles(files, `${o.idea} ${o.explain}`).slice(0, 3));
    const want = [...new Set([lead, ...cands.flat()].filter(Boolean))].slice(0, 50);
    if (!want.length) return { header: null, byIdea: {} };
    const info = (await get({ action: "query", titles: want.join("|"), prop: "imageinfo", iiprop: "url|mime|extmetadata", iiurlwidth: "480",
      iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|ImageDescription|ObjectName|NonFree" })).query?.pages || [];
    return chooseImages(info, lead, ideas, cands);
  } catch { return { header: null, byIdea: {} }; }
}

// Pure: imageinfo pages + candidates -> one licensed picture per idea, no picture used twice.
export function chooseImages(pages, lead, ideas, cands) {
  const norm = (t) => String(t).replace(/_/g, " ");
  const caps = new Map(pages.map((p) => [norm(p.title), caption(p.title, p.imageinfo?.[0])]));
  const used = new Set(), byIdea = {};
  const header = lead ? caps.get(norm(lead)) || null : null;
  if (header) used.add(norm(lead));
  ideas.forEach((o, i) => {
    const f = (cands[i] || []).map(norm).find((t) => caps.get(t) && !used.has(t));
    if (f) { used.add(f); byIdea[o.idea] = caps.get(f); }
  });
  return { header, byIdea };
}
