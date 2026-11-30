import { TOPICS, TOPIC_I18N, LINES, PHRASES, LANGS, LEVELS, BOARDS, DEFAULT_LEVEL, mockTopic, localTopic } from "./topics.js";
import { wikiTopic, notesTopic } from "./sources.js";
import { fetchImages } from "./images.js";
import { ask as rawAsk, isMock, mockReason, testConnection, DEFAULTS, local } from "./provider.js";
import { CONFIG } from "./config.js";
import { TurnManager } from "./turn.js";
import * as tts from "./tts.js";
import { pickAsr } from "./asr/index.js";
import { webSpeechSupported, createWebSpeech } from "./asr/webspeech.js";
import { Learn } from "./modes/learn.js";
import { Teach } from "./modes/teach.js";

const $ = (s) => document.querySelector(s);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const readCfg = () => { try { return JSON.parse(store.get("tutee.cfg") || "{}"); } catch { return {}; } };
let cfg = { ...DEFAULTS, groqKey: "", geminiKey: "", headphones: false, holdOnly: false, mute: false, voice: "", ...readCfg() };
if (new URLSearchParams(location.search).has("mute")) cfg.mute = true;

const S = { sid: 0, mode: null, lang: "en", topic: null, session: null, asr: null, turn: null, waiter: null, queue: [], busy: false, resultAt: 0, last: null };
const ask = (task, ctx) => rawAsk(task, ctx, cfg, (msg) => { toast(msg); updateMockNotice(); });
const P = () => PHRASES[S.lang] || PHRASES.en;
const curLang = () => document.querySelector("input[name=lang]:checked")?.value || "en";
const curLevel = () => document.querySelector("input[name=level]:checked")?.value || DEFAULT_LEVEL;
const curBoard = () => (LEVELS[curLevel()]?.school ? $("#board").value : "");
const hash = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33) ^ t.charCodeAt(i); return (h >>> 0).toString(36); };
const link = (href, text) => { const a = document.createElement("a"); a.href = href; a.target = "_blank"; a.rel = "noopener"; a.textContent = text; return a; };

function show(view, push = true) {
  if (push && document.body.dataset.view && document.body.dataset.view !== view) history.pushState({ view }, "");
  const swap = () => { for (const v of ["landing", "home", "choose", "session", "clarity"]) $("#" + v).hidden = v !== view; document.body.dataset.view = view; window.scrollTo(0, 0); reveal($("#" + view)); };
  if (document.startViewTransition && document.body.dataset.view !== view) return void document.startViewTransition(swap);
  swap(); const el = $("#" + view); el.classList.remove("enter"); void el.offsetWidth; el.classList.add("enter");
}
const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((e) => {
  if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
}), { rootMargin: "0px 0px -5% 0px" }) : null;
function reveal(root) {
  root.querySelectorAll(".reveal").forEach((el, i) => {
    el.style.setProperty("--i", i); el.classList.remove("in");
    io ? (io.unobserve(el), io.observe(el)) : el.classList.add("in");
  });
}
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function countUp(el, to, ms = 700) {
  const from = Number(el.textContent) || 0, t0 = performance.now();
  cancelAnimationFrame(el._raf);
  if (reduced.matches || from === to) { el.textContent = to; return; }
  const step = (t) => { const k = Math.min(1, (t - t0) / ms); el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) el._raf = requestAnimationFrame(step); };
  el._raf = requestAnimationFrame(step);
}
async function thinking(promise) {
  const li = document.createElement("li"); li.className = "msg pip thinking"; li.setAttribute("aria-label", "Pip is thinking");
  li.append(document.createElement("i"), document.createElement("i"));
  $("#log").append(li); $("#log").scrollTop = 1e9;
  const prev = document.body.dataset.state; setState("thinking");
  try { return (await Promise.all([promise, new Promise((r) => setTimeout(r, 300))]))[0]; }
  finally { li.remove(); if (document.body.dataset.state === "thinking") setState(prev); }
}
function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 3500); }
function bubble(who, text, cls = "") {
  const li = document.createElement("li"); li.className = `msg ${who} ${cls}`.trim(); li.textContent = text;
  $("#log").append(li); $("#log").scrollTop = 1e9; return li;
}
function setMeter(v) {
  const n = Math.max(0, Math.min(100, Math.round(v)));
  $("#meterFill").style.transform = `scaleX(${n / 100})`; countUp($("#meterNum"), n); $("#meter").setAttribute("aria-valuenow", n);
}
const STATUS = {
  idle: "", thinking: `${CONFIG.persona} is thinking…`,
  listening: "Listening… talk any time, or type below",
  speaking: `${CONFIG.persona} is speaking — talk or press Space to cut in`,
};
function setState(s) { document.body.dataset.state = s; $("#status").textContent = STATUS[s]; }
const MOCK_WHY = {
  nokey: `API key not set, so ${CONFIG.persona} uses scripted replies.`,
  offline: `You're offline, so ${CONFIG.persona} uses scripted replies until the network is back.`,
  auth: `The provider rejected your key, so ${CONFIG.persona} uses scripted replies. Check the key in Settings.`,
  rate: `Free limit reached, so ${CONFIG.persona} uses scripted replies for a minute.`,
};
function updateMockNotice() {
  const why = mockReason(cfg);
  $("#mockNotice").hidden = !why;
  if (why) $("#mockWhy").textContent = MOCK_WHY[why];
  if (why === "rate") setTimeout(updateMockNotice, Math.max(0, cfg.mockUntil - Date.now()) + 50);
}
addEventListener("online", updateMockNotice); addEventListener("offline", updateMockNotice);

function micOn() { if (S.asr?.continuous && !cfg.holdOnly) S.asr.start(); }
function micOff() { S.asr?.stop(); }
function micNote(t) { $("#micText").textContent = t; $("#micNote").hidden = !t; }

async function say(text, kind = "", cls = kind) {
  const sid = S.sid;
  const key = `${kind}:${S.session?.idx}`;
  if (["chunk", "reexplain", "hook"].includes(kind) && S.last?.key === key) S.last.el.textContent += " " + text;
  else {
    S.last = { key, el: bubble("pip", text, cls) };
    if (kind === "chunk" && S.pendingFig) { const li = document.createElement("li"); li.className = "fig-msg"; li.append(figureEl(S.pendingFig)); $("#log").append(li); S.pendingFig = null; }
  }
  setState("speaking");
  if (!cfg.headphones) micOff();
  const finished = await tts.speak(text, LANGS[S.lang].tts, cfg.mute, cfg.voice, cfg.geminiKey);
  if (sid !== S.sid) return false;
  setState("listening"); micOn();
  return finished;
}
function bargeIn() {
  if (!tts.speaking()) return;
  tts.cancel(); bubble("sys", "you cut in"); S.last = null; micOn();
}

function onAsr(r) {
  S.resultAt = performance.now();
  if (tts.speaking() && isCutIn(r.final || r.interim)) bargeIn();
  S.turn.result(r);
}
const isCutIn = (t) => t.trim().split(/\s+/).length >= 2 || /^(wait|stop|sorry|hold|ruko|रुको|रुकिए|suno|सुनो)(?=\s|$)/i.test(t.trim());
function onInterim(text) {
  $("#live").textContent = text;
  if (S.mode === "teach" && !S.busy) tryBuzz(text);
}
function tryBuzz(text) {
  const b = S.session.buzz(text);
  if (!b) return false;
  const ms = Math.round(performance.now() - (S.resultAt || performance.now()));
  S.turn.reset(); $("#live").textContent = "";
  bubble("you", text);
  markChip(b.term);
  $("#latency").textContent = `buzz in ${ms} ms`;
  S.busy = true;
  say(b.say, "buzz").then(() => { S.busy = false; drain(); });
  return true;
}
const markChip = (term) => document.querySelector(`.chip[data-term="${CSS.escape(term)}"]`)?.classList.add("hit");
function onTurn(text) {
  $("#live").textContent = ""; $("#heardNote").hidden = true;
  bubble("you", text); S.last = null;
  if (S.mode === "learn") {
    if (tts.speaking()) tts.cancel();
    if (S.waiter) S.waiter(text); else S.queue.push(text);
  } else { S.queue.push(text); drain(); }
}
function onGarbled(text) {
  $("#live").textContent = "";
  say(P().didntCatch, "sys-pip");
  $("#say").value = text; $("#heardNote").hidden = false; $("#say").focus();
}

async function drain() {
  if (S.mode !== "teach" || S.busy || !S.queue.length) return;
  const sid = S.sid, text = S.queue.shift();
  S.busy = true;
  const t0 = performance.now();
  const r = await thinking(S.session.turn(text));
  if (sid !== S.sid) return;
  $("#latency").textContent = `${Math.round(performance.now() - t0)} ms to reply`;
  setMeter(r.meter);
  if (r.pip.term) markChip(r.pip.term);
  const j = r.judge;
  $("#judgeLine").hidden = false;
  $("#judgeLine").textContent = `Judge: correct ${j.correct}/10 · simple ${j.simple}/10 · complete ${j.complete}/10${j.gaps[0] ? ` · gap: ${j.gaps[0]}` : ""}`;
  await say(r.pip.say, r.pip.move === "buzz" ? "buzz" : r.pip.move);
  S.busy = false; drain();
}

const learnIo = {
  say: (text, kind) => say(text, kind, kind === "check" ? "check" : ""),
  progress: (i, n, c) => { setMeter((i / n) * 100); S.pendingFig = S.images?.byIdea?.[c?.idea] || null; },
  listen(ms, expectShort = false) {
    if (S.queue.length) return Promise.resolve(S.queue.shift());
    setState("listening"); micOn();
    if (S.turn) S.turn.allowShort = expectShort;
    return new Promise((res) => {
      let t;
      const finish = (v) => { S.waiter = null; clearTimeout(t); if (S.turn) S.turn.allowShort = false; res(v); };
      const arm = (d) => (t = setTimeout(() => (S.turn?.text || S.turn?.holding || $("#say").value.trim() ? arm(400) : finish(null)), d));
      S.waiter = finish; arm(ms);
    });
  },
};

function renderTopics() {
  const lang = curLang();
  $("#topicOptions").replaceChildren(...Object.keys(TOPICS).map((k) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip-btn"; b.textContent = localTopic(k, lang).title;
    b.onclick = () => { $("#customTopic").value = b.textContent; $("#customTopic").focus(); };
    return b;
  }));
}
function renderLangs() {
  $("#langOptions").replaceChildren(...Object.entries(LANGS).map(([k, L]) => {
    const l = document.createElement("label"); l.className = "pill lang-pill"; l.lang = k;
    l.innerHTML = `<input type="radio" name="lang" value="${k}" ${k === "en" ? "checked" : ""}> `;
    const n = document.createElement("span"); n.className = "native"; n.textContent = L.native; l.append(n);
    if (L.native !== L.label) { const e = document.createElement("small"); e.textContent = L.label; l.append(e); }
    return l;
  }));
  $("#langMarquee").replaceChildren(...[0, 1].flatMap(() => Object.values(LANGS).map((L) => { const sp = document.createElement("span"); sp.textContent = L.native; return sp; })));
  $("#board").replaceChildren(...BOARDS.map((b) => new Option(b.label, b.id)));
}
function syncBoard() { $("#boardField").hidden = !LEVELS[curLevel()]?.school; }
function toMode() {
  const typed = $("#customTopic").value.trim();
  if (!typed && !$("#notes").value.trim()) { toast("Type a topic, or tap a suggestion."); $("#customTopic").focus(); return; }
  $("#chooseTopic").textContent = typed || "your notes";
  show("choose");
}
function renderLevels() {
  $("#levelOptions").replaceChildren(...Object.entries(LEVELS).map(([k, L]) => {
    const l = document.createElement("label"); l.className = "pill";
    l.innerHTML = `<input type="radio" name="level" value="${k}" ${k === DEFAULT_LEVEL ? "checked" : ""}> `;
    l.append(L.label); return l;
  }));
}
const demoKey = (t, lang) => Object.keys(TOPICS).find((k) => [k, TOPICS[k].title, localTopic(k, lang).title].some((x) => x.toLowerCase() === t));

async function preparing(label, work) {
  $("#prepWhat").textContent = label; $("#preparing").hidden = false;
  $("#preparing").scrollIntoView({ block: "nearest", behavior: reduced.matches ? "auto" : "smooth" });
  try { return (await Promise.all([work(), new Promise((r) => setTimeout(r, 300))]))[0]; }
  finally { $("#preparing").hidden = true; }
}

async function resolveTopic(lang) {
  const typed = $("#customTopic").value.trim(), focus = $("#focus").value.trim(), notes = $("#notes").value.trim(), level = curLevel();
  if (!typed && !notes) { toast("Type a topic, or tap a suggestion."); $("#customTopic").focus(); return null; }
  const board = curBoard(), meta = { level, focus, ...(board ? { board } : {}), ...(notes ? { notes } : {}) };
  const key = demoKey(typed.toLowerCase(), lang);
  if (key && !notes && (lang === "en" || TOPIC_I18N[key]?.[lang]) && (isMock(cfg) || (level === DEFAULT_LEVEL && !focus))) return { ...localTopic(key, lang), ...meta };
  const k = `tutee.topic.${lang}.${level}.${board}.${focus.toLowerCase()}.${typed.toLowerCase()}${notes ? `.n${hash(notes)}` : ""}`;
  try { const c = JSON.parse(store.get(k)); if (c?.outline && (c.src === "llm" || isMock(cfg))) return c; } catch {}
  return preparing(typed ? `“${typed}” · ${LEVELS[level].label}${focus ? ` · ${focus}` : ""}` : "From your notes", async () => {
    let t = null;
    if (!isMock(cfg)) {
      const r = await ask("topic", { title: typed || "the pasted notes", lang, ...meta });
      if (!r.mock) t = { ...r, src: "llm", ...(notes ? { source: { kind: "notes", title: "your notes" } } : {}) };
    }
    if (!t && notes) { const n = notesTopic(notes, typed, { level, lang }); if (n) t = { ...n, src: "notes" }; }
    if (!t && typed && navigator.onLine !== false) t = await wikiTopic(typed, { level, lang }).then((w) => w && { ...w, src: "wiki" });
    if (!t) return { ...mockTopic(typed || "your notes"), ...meta };
    t = { ...t, ...meta };
    store.set(k, JSON.stringify(t));
    return t;
  });
}

function figureEl(cap, cls = "fig") {
  const f = document.createElement("figure"); f.className = cls; fillFig(f, cap); return f;
}
function fillFig(f, cap) {
  const img = new Image(); img.loading = "lazy"; img.decoding = "async"; img.alt = cap.alt; img.src = cap.src;
  if (cap.w && cap.h) { img.width = cap.w; img.height = cap.h; f.style.setProperty("--ar", `${cap.w} / ${cap.h}`); }
  img.onload = () => f.classList.add("loaded"); img.onerror = () => (f.hidden = true);
  const fc = document.createElement("figcaption");
  fc.append(link(cap.page, cap.title), ` · ${cap.author} · `, cap.licenseUrl ? link(cap.licenseUrl, cap.license) : cap.license);
  f.replaceChildren(img, fc); f.classList.remove("loaded"); f.hidden = false;
}
async function loadImages(topic, lang, sid) {
  const k = `tutee.img.${lang}.${hash(topic.title + topic.outline.map((o) => o.idea).join("|"))}`;
  let r = null; try { r = JSON.parse(store.get(k)); } catch {}
  if (!r) {
    if (navigator.onLine === false || (topic.source?.kind === "notes" && !$("#customTopic").value.trim())) return;
    r = await fetchImages(topic.source?.kind === "wikipedia" ? topic.source.title : topic.title, topic.outline, lang === "hi" ? "hi" : "en");
    if (r.header || Object.keys(r.byIdea).length) store.set(k, JSON.stringify(r));
  }
  if (sid !== S.sid) return;
  S.images = r;
  if (r.header) fillFig($("#topicFig"), r.header);
}
function sourceLine(topic) {
  const el = $("#source"), src = topic.source; el.replaceChildren(); el.hidden = false;
  if (src?.kind === "wikipedia") el.append("Based on Wikipedia: ", link(src.url, src.title), " (text CC BY-SA)");
  else if (src?.kind === "notes") el.textContent = "Based on your notes";
  else if (topic.mock) el.textContent = "Generic outline: no key, and Wikipedia had nothing (or you're offline)";
  else if (topic.src === "llm") el.textContent = `Outline made by ${cfg.provider === "groq" ? "Groq" : "Gemini"}`;
  else el.hidden = true;
}

function sayTopic() {
  const b = $("#sayTopic");
  if (!webSpeechSupported()) return toast("Speech input needs Chrome or Edge. Type the topic instead.");
  if (b._asr) { b._asr.stop(); b._asr = null; b.setAttribute("aria-pressed", "false"); return; }
  const lang = curLang();
  const done = () => { b._asr?.stop(); b._asr = null; b.setAttribute("aria-pressed", "false"); };
  b._asr = createWebSpeech({ lang: LANGS[lang].asr,
    onResult: (r) => { $("#customTopic").value = (r.final || r.interim).trim().replace(/[.?!।]$/, ""); if (r.final) done(); },
    onError: () => { done(); toast("Mic is blocked. Type the topic instead."); } });
  b.setAttribute("aria-pressed", "true"); b._asr.start();
  setTimeout(() => { if (b._asr) done(); }, 8000);
}

async function start(mode) {
  const lang = document.querySelector("input[name=lang]:checked").value;
  const btns = [$("#startLearn"), $("#startTeach")]; btns.forEach((b) => (b.disabled = true));
  const topic = await resolveTopic(lang).finally(() => btns.forEach((b) => (b.disabled = false)));
  if (!topic) return;
  const sid = ++S.sid;
  Object.assign(S, { mode, lang, topic, queue: [], busy: false, waiter: null, last: null, images: null, pendingFig: null });
  sourceLine(topic); $("#topicFig").hidden = true; $("#topicFig").replaceChildren();
  $("#deeperBtn").hidden = $("#skipBtn").hidden = mode !== "learn";
  loadImages(topic, lang, sid);
  document.documentElement.lang = lang;
  $("#log").replaceChildren(); $("#live").textContent = ""; $("#heardNote").hidden = true; $("#judgeLine").hidden = true;
  $("#sessionTitle").textContent = `${mode === "learn" ? "Learn" : "Teach"}: ${topic.title}`;
  $("#meterLabel").textContent = mode === "learn" ? "Progress" : "Understanding";
  $("#latency").textContent = "no replies yet"; setMeter(0);
  $("#chips").hidden = mode !== "teach";
  $("#chips").replaceChildren(...topic.jargon.map((t) => { const c = document.createElement("span"); c.className = "chip"; c.dataset.term = t.toLowerCase(); c.textContent = t; return c; }));
  micNote("");
  S.turn = new TurnManager({ interim: onInterim, turn: onTurn, garbled: onGarbled });
  S.asr = pickAsr({ lang: LANGS[lang].asr, groqKey: CONFIG.features.whisper ? cfg.groqKey : "", onResult: onAsr, onError: asrError });
  if (!S.asr) micNote("This browser has no speech recognition. Use Chrome or Edge (or add a Groq key for Whisper), or type below.");
  else if (!S.asr.continuous) micNote("Hold the talk button while you speak (Whisper mode).");
  show("session");
  if (mode === "learn") {
    S.session = new Learn({ topic, lang, ask: (t, c) => thinking(ask(t, c)), io: learnIo });
    S.session.run().then((card) => { if (sid === S.sid) finish(card); });
  } else {
    S.session = new Teach({ topic, lang, ask, judge: CONFIG.features.judge });
    await say(S.session.opening(), "opening");
  }
}
function asrError(code) {
  if (code === "blocked") { S.asr = null; micNote(isSecureContext ? "Mic is blocked. Allow it from the address bar, or type below." : "The mic needs https or localhost. Open http://localhost:3000, or type below."); }
  else toast("Speech service unreachable. Type below, or check your network.");
}
function stopSession() {
  S.sid++; tts.cancel(); micOff(); S.turn?.reset(); setState("idle");
  if (S.mode === "learn") { S.session.stop(); S.waiter?.(null); }
}
function finish(card) {
  stopSession();
  const practice = card.mode === "teach" && isMock(cfg);
  $("#cardSub").textContent = `${card.title} · ${card.mode === "learn" ? "Learn" : "Teach"}${practice ? " · Practice score: no AI judge, so mistakes aren't checked. Add a free key in Settings for a real score." : ""}`;
  $("#cardScore").textContent = "0";
  const li = (t) => { const e = document.createElement("li"); e.textContent = t; return e; };
  $("#cardWell").replaceChildren(...card.well.map(li));
  $("#cardWeak").replaceChildren(...card.weak.map(li));
  $("#cardPops").replaceChildren(...card.pops.map(li));
  const imgs = [S.images?.header, ...((S.topic?.outline || []).map((o) => S.images?.byIdea?.[o.idea]))].filter(Boolean);
  $("#cardImgsSec").hidden = !imgs.length;
  $("#cardImgs").replaceChildren(...imgs.slice(0, 6).map((c) => figureEl(c, "fig small")));
  $("#cardRelatedSec").hidden = !card.related?.length;
  $("#cardRelated").replaceChildren(...(card.related || []).map((r) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip-btn"; b.textContent = r;
    b.onclick = () => { $("#customTopic").value = r; $("#notes").value = ""; $("#notesCount").textContent = "0"; start(card.mode); };
    return b;
  }));
  show("clarity");
  setTimeout(() => countUp($("#cardScore"), card.score, 900), 250);
}

function openSettings() {
  for (const k of ["provider", "groqKey", "geminiKey"]) $("#" + k).value = cfg[k] || "";
  for (const k of ["headphones", "holdOnly", "mute"]) $("#" + k).checked = !!cfg[k];
  fillVoices();
  $("#testResult").textContent = ""; $("#testResult").className = "test-result";
  $("#settings").classList.remove("closing");
  syncLocal(); $("#settings").showModal();
}
function fillVoices() {
  const list = tts.rankVoices(tts.voices(), LANGS[curLang()].tts), sel = $("#voice");
  const key = $("#geminiKey").value.trim();
  sel.replaceChildren(new Option(key ? "Auto (natural Gemini voice)" : list[0] ? `Auto (${list[0].name})` : "Auto (browser default)", ""), ...list.map((v) => new Option(`${v.name} · ${v.lang}`, v.voiceURI)));
  sel.value = list.some((v) => v.voiceURI === cfg.voice) ? cfg.voice : "";
}
const PREVIEW = { en: `Hi, I'm ${CONFIG.persona}. Shall we learn something new today? It takes about 5 minutes.`, hi: `नमस्ते, मैं ${CONFIG.persona} हूँ। आज कुछ नया सीखें?` };
$("#previewVoice").onclick = () => tts.speak(PREVIEW[curLang()] || LINES[curLang()]?.preview || PREVIEW.en, LANGS[curLang()].tts, false, $("#voice").value, $("#geminiKey").value.trim());
if (typeof speechSynthesis !== "undefined") speechSynthesis.addEventListener?.("voiceschanged", () => { if ($("#settings").open) fillVoices(); });
function closeSettings(value) {
  const d = $("#settings"); if (d.classList.contains("closing")) return;
  d.classList.add("closing");
  setTimeout(() => { d.close(value); d.classList.remove("closing"); }, reduced.matches ? 150 : 250);
}
$("#settings form").addEventListener("submit", (e) => { e.preventDefault(); closeSettings(e.submitter?.value || "cancel"); });
$("#settings").addEventListener("cancel", (e) => { e.preventDefault(); closeSettings("cancel"); });
$("#settings").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeSettings("cancel"); });
$("#settings").addEventListener("close", () => {
  if (!S.mode || $("#session").hidden) tts.cancel();
  if ($("#settings").returnValue !== "save") return;
  for (const k of ["provider", "groqKey", "geminiKey", "voice"]) cfg[k] = $("#" + k).value.trim();
  for (const k of ["headphones", "holdOnly", "mute"]) cfg[k] = $("#" + k).checked;
  const { provider, groqKey, geminiKey, headphones, holdOnly, mute, voice } = cfg;
  cfg.mockUntil = 0; cfg.mockReason = "";
  store.set("tutee.cfg", JSON.stringify({ provider, groqKey, geminiKey, headphones, holdOnly, mute, voice }));
  updateMockNotice(); toast(isMock(cfg) ? "Saved. API key not set, so Pip uses scripted replies." : `Saved. Using ${cfg.provider}.`);
});

local.onProgress = ({ progress = 0, text = "" }) => {
  const msg = progress >= 1 ? "On-device AI ready." : `Loading on-device AI: ${Math.round(progress * 100)}%${/cache/i.test(text) ? " (from cache)" : ""}`;
  $("#localNote").hidden = false; $("#localNote").textContent = msg;
  if (!$("#preparing").hidden) $("#prepWhat").textContent = msg; else if (progress < 1) toast(msg);
};
const syncLocal = () => ($("#localNote").hidden = $("#provider").value !== "local");
$("#provider").addEventListener("change", syncLocal);
$("#geminiKey").addEventListener("input", fillVoices);
$("#testConn").onclick = async () => {
  const b = $("#testConn"), out = $("#testResult");
  const draft = { ...cfg, provider: $("#provider").value, groqKey: $("#groqKey").value.trim(), geminiKey: $("#geminiKey").value.trim() };
  b.disabled = true; out.className = "test-result"; out.textContent = "Testing…";
  const r = await testConnection(draft);
  b.disabled = false; out.className = `test-result ${r.ok ? "ok" : "bad"}`; out.textContent = r.message;
};

function applyConfig() {
  document.title = CONFIG.appName;
  $("#appName").textContent = CONFIG.appName; $("#tagline").textContent = CONFIG.tagline;
  if (CONFIG.persona !== "Pip") {
    const re = /\bPip\b/g, w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) { const t = n.data.replace(re, CONFIG.persona); if (t !== n.data) n.data = t; }
    document.querySelectorAll("[aria-label],[placeholder],[title]").forEach((el) => {
      for (const a of ["aria-label", "placeholder", "title"]) if (el.hasAttribute(a)) el.setAttribute(a, el.getAttribute(a).replace(re, CONFIG.persona));
    });
  }
  const vars = (o) => Object.entries(o || {}).map(([k, v]) => `${k}:${v}`).join(";");
  const { light, dark } = CONFIG.theme || {};
  if (vars(light) || vars(dark)) {
    const st = document.createElement("style");
    st.textContent = `:root{${vars(light)}} @media (prefers-color-scheme: dark){:root{${vars(dark)}}}`;
    document.head.append(st);
  }
  $("#startLearn").hidden = !CONFIG.features.learn; $("#startTeach").hidden = !CONFIG.features.teach;
  const r = document.querySelector(`input[name=lang][value="${CONFIG.defaultLang}"]`); if (r) r.checked = true;
}

applyConfig();
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
renderLangs(); renderTopics(); renderLevels(); syncBoard(); updateMockNotice(); history.replaceState({ view: "landing" }, ""); show("landing", false); setState("idle"); demo();
document.querySelectorAll("input[name=lang]").forEach((r) => r.addEventListener("change", renderTopics));
document.querySelectorAll("input[name=level]").forEach((r) => r.addEventListener("change", syncBoard));
document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); show(b.dataset.go); }));
$("#toMode").onclick = toMode;
document.querySelector("[data-open-settings]").onclick = openSettings;
$("#typeInstead").onclick = () => $("#say").focus();
if (typeof speechSynthesis !== "undefined") speechSynthesis.getVoices();
$("#openSettings").onclick = openSettings;
$("#sayTopic").onclick = sayTopic;
$("#startLearn").onclick = () => start("learn");
$("#startTeach").onclick = () => start("teach");
$("#customTopic").addEventListener("keydown", (e) => { if (e.key === "Enter") toMode(); });
$("#notes").addEventListener("input", () => ($("#notesCount").textContent = $("#notes").value.length.toLocaleString("en-IN")));
const learnSays = (t) => () => { if (S.mode !== "learn" || !S.session) return; bargeIn(); onTurn(t); };
$("#deeperBtn").onclick = learnSays("go deeper");
$("#skipBtn").onclick = learnSays("skip");
$("#end").onclick = () => S.session && finish(S.session.card());
function quit(to = "choose") { if (S.session) { stopSession(); S.session = null; S.queue = []; } show(to, false); }
$("#quit").onclick = () => { quit(); history.pushState({ view: "choose" }, ""); };
addEventListener("popstate", (e) => {
  const from = document.body.dataset.view, to = e.state?.view || "landing";
  if (from === "session") return quit(to === "session" ? "choose" : to);
  show(to === "session" ? "choose" : to, false);
});
$("#backHome").onclick = () => show("home");
$("#cut").onclick = bargeIn;
document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && e.target === document.body && S.mode && !$("#session").hidden) { e.preventDefault(); bargeIn(); }
});
$("#typed").onsubmit = (e) => {
  e.preventDefault();
  const t = $("#say").value.trim(); if (!t || !S.session) return;
  $("#say").value = ""; $("#heardNote").hidden = true;
  bargeIn();
  onTurn(t);
};
const hold = $("#hold");
hold.addEventListener("pointerdown", (e) => {
  e.preventDefault(); if (!S.turn) return;
  bargeIn(); hold.classList.add("held"); hold.setPointerCapture(e.pointerId);
  S.turn.hold(true); S.asr?.start();
});
const release = () => {
  if (!hold.classList.contains("held")) return;
  hold.classList.remove("held");
  S.turn.hold(false);
  if (cfg.holdOnly || !S.asr?.continuous) S.asr?.stop();
};
hold.addEventListener("pointerup", release);
hold.addEventListener("pointercancel", release);

function demo() {
  const lines = [["pip", "Plants make their own food. They take in sunlight, water and carbon dioxide…"], ["you", "Wait, how does the water get to the leaf?"],
    ["pip", "Good question. Roots pull it up through thin tubes called xylem. Shall I carry on?"], ["you", "Yes. And the oxygen comes out of the leaf?"],
    ["pip", "Exactly, through tiny pores called stomata. Quick check: what goes in through them?"], ["you", "Carbon dioxide!"],
    ["sys", "Teach mode · now you explain it to Pip"], ["you", "So plants make glucose, and it all happens in the mitochondria."],
    ["pip", "Wait, are you sure? I thought that happens in the chloroplast."], ["you", "Oh right, chloroplasts. Mitochondria use the glucose later."],
    ["pip", "That makes sense now. What does chlorophyll do?"]];
  const log = $("#demoLog"); let i = 0;
  const add = () => { const [who, t] = lines[i++], li = document.createElement("li"); li.className = `demo-msg ${who}`; li.textContent = t; log.append(li); };
  add(); add(); add(); add();
  const step = () => {
    if ($("#landing").hidden) return setTimeout(step, 1500);
    if (i === lines.length) { log.replaceChildren(); i = 0; }
    add();
    setTimeout(step, reduced.matches ? 4000 : 2600);
  };
  setTimeout(step, 2600);
}
