// Self-checks, no deps. Run: node check.js
import assert from "node:assert/strict";
import { findUnexplained } from "./jargon.js";
import { decideTurn, isGarbled } from "./turn.js";
import { parseJSON, normalizeJudge, meterFrom, ask, MOCK, isMock } from "./provider.js";
import { TOPICS, TOPIC_I18N, localTopic, mockTopic } from "./topics.js";
import { Teach, firstSentences } from "./modes/teach.js";
import { Learn, LEARN, sentences, intent, MAX_DEPTH } from "./modes/learn.js";

const ok = (name) => console.log("ok -", name);

// ---- jargon ----
{
  const terms = TOPICS.photosynthesis.jargon;
  assert.equal(findUnexplained("plants use chlorophyll to catch the light from sun", terms, new Set()), "chlorophyll");
  assert.equal(findUnexplained("chlorophyll means the green stuff in leaves", terms, new Set()), null);
  assert.equal(findUnexplained("chlorophyll is basically a green pigment", terms, new Set()), null);
  assert.equal(findUnexplained("plants use chlorophyll", terms, new Set()), null, "waits for words after the term mid-sentence");
  assert.equal(findUnexplained("plants use chlorophyll", terms, new Set(), true), "chlorophyll", "end of turn decides");
  assert.equal(findUnexplained("chlorophyll matlab hara rang jo light pakadta hai", terms, new Set()), null, "Hinglish cue");
  const seen = new Set(["chlorophyll"]);
  assert.equal(findUnexplained("chlorophyll and then glucose gets made in the leaf", terms, seen), "glucose");
  assert.equal(findUnexplained("the reaction was big and loud today ok", ["action"], new Set()), null, "whole words only");
  assert.equal(findUnexplained("electrons move through the wire very slowly", ["electron"], new Set()), "electron", "plural");
  assert.equal(findUnexplained("anything at all here", [], new Set()), null);
  // buzz must be instant: local and synchronous
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) findUnexplained("so the plant uses chlorophyll and stomata and glucose in the leaf every day", terms, new Set());
  assert.ok((performance.now() - t0) / 1000 < 1, "buzz check under 1 ms");
  ok("jargon detection");
}

// ---- turn-end timing ----
{
  const base = { text: "the plant makes food", firstAt: 0, lastAt: 2000 };
  assert.equal(decideTurn({ ...base, now: 2500 }), "wait", "under 1.1 s of silence");
  assert.equal(decideTurn({ ...base, now: 3100 }), "end", "1.1 s silence ends the turn");
  assert.equal(decideTurn({ text: "um", firstAt: 0, lastAt: 300, now: 2000 }), "ignore", "short noise ignored");
  assert.equal(decideTurn({ text: "  ", firstAt: 0, lastAt: 0, now: 5000 }), "none");
  assert.equal(decideTurn({ ...base, now: 9000, confidence: 0.2 }), "garbled");
  assert.equal(decideTurn({ ...base, now: 9000, confidence: 0 }), "end", "unknown confidence is not garbled");
  assert.equal(decideTurn({ ...base, now: Infinity }), "end", "hold-to-talk release forces the end");
  assert.ok(isGarbled("?? ..")); assert.ok(!isGarbled("हाँ ठीक है"));
  assert.equal(decideTurn({ text: "oxygen", firstAt: 0, lastAt: 300, now: 2000, minSpeechMs: 0 }), "end", "short answer kept when Pip asked");
  const { TurnManager } = await import("./turn.js");
  let now = 0, got = [];
  const tm = new TurnManager({ turn: (t) => got.push(t) }, () => now);
  tm.result({ final: "yes" }); now = 200; tm.result({ final: "" }); now = 5000; tm.tick();
  assert.deepEqual(got, [], "one short word dropped as noise by default");
  tm.allowShort = true; now = 0; tm.result({ final: "yes" }); now = 5000; tm.tick();
  assert.deepEqual(got, ["yes"], "allowShort keeps it");
  tm.reset();
  ok("turn-end timing");
}

// ---- judge JSON parsing ----
{
  assert.deepEqual(parseJSON('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJSON('```json\n{"a": 1,}\n```'), { a: 1 }, "fence + trailing comma");
  assert.deepEqual(parseJSON('Sure! Here you go: {"a": [1, 2,], "b": "x"} hope it helps'), { a: [1, 2], b: "x" });
  assert.throws(() => parseJSON("no json here"));
  assert.throws(() => parseJSON('{"a": '));
  const j = normalizeJudge({ correct: "8", simple: 12, complete: -3, evidence: 5, gaps: "stomata", hand_waved: ["atp"] });
  assert.deepEqual(j, { correct: 8, simple: 10, complete: 0, evidence: "5", gaps: ["stomata"], vague: ["atp"], extra: [], errors: [] });
  assert.throws(() => normalizeJudge({ say: "hi" }), "not a judge object");
  assert.equal(meterFrom({ correct: 10, simple: 10, complete: 10 }), 100);
  ok("judge JSON parsing");
}

// ---- provider fallback: malformed model output and timeouts fall back to mock ----
{
  const { providers } = await import("./provider.js");
  const real = providers.groq;
  const cfg = { provider: "groq", groqKey: "test", timeoutMs: 50 };
  const topic = TOPICS.photosynthesis;
  const ctx = { topic, lang: "en", text: "plants make food from light", turns: ["plants make food from light"], vague: [] };
  let note = "";
  providers.groq = async () => "I think the score is about seven";
  const j = await ask("judge", ctx, cfg, (m) => (note = m));
  assert.ok(note.includes("couldn't read") && typeof j.correct === "number", "malformed -> mock judge + toast");
  providers.groq = (_, __, signal) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("x"), { name: "AbortError" }))));
  await ask("pip", ctx, cfg, (m) => (note = m));
  assert.ok(note.includes("took too long"), "timeout -> mock");
  providers.groq = async () => '```json\n{"correct": 7, "simple": 8, "complete": 3, "evidence": "make food", "gaps": ["stomata"], "vague": []}\n```';
  assert.equal((await ask("judge", ctx, cfg)).complete, 3, "good output is used");
  providers.groq = real;
  assert.ok(isMock({ provider: "groq", groqKey: "" }) && isMock({ provider: "mock" }) && !isMock(cfg));
  ok("provider fallback");
}

// ---- Teach state machine (mock provider) ----
{
  const topic = { ...TOPICS.photosynthesis, jargon: ["chlorophyll", "stomata"] };
  const t = new Teach({ topic, lang: "en", ask: (task, ctx) => MOCK[task](ctx) });
  assert.equal(t.opening(), "Okay, teach me!");
  const b = t.buzz("so plants have chlorophyll inside their leaves and");
  assert.equal(b.term, "chlorophyll");
  assert.equal(t.buzz("so plants have chlorophyll inside their leaves and"), null, "each term buzzes once");
  const moves = [], meters = [];
  for (const s of [
    "Plants make their own food using light, water and carbon dioxide from the air.",
    "It happens in the chloroplasts of the leaf cells which hold green chlorophyll pigment.",
    "Carbon dioxide enters through tiny holes and water comes up from the roots.",
    "The light energy turns them into glucose and oxygen is released into the air.",
  ]) {
    const r = await t.turn(s);
    moves.push(r.pip.move);
    assert.ok(firstSentences(r.pip.say, 2) === r.pip.say, "max 2 sentences");
    meters.push(r.meter);
  }
  assert.ok(meters.at(-1) > meters[0], "meter rises as more ideas are covered");
  assert.equal(new Set(moves).size, 4, "one move per turn, varied");
  assert.equal((await t.turn("and air gets in through the stomata")).pip.move, "buzz", "term hanging at turn end buzzes");
  const r = await t.turn("the plant needs light");
  assert.ok(["why", "example", "flaw", "flag", "pop", "buzz"].includes(r.pip.move));
  const card = t.card();
  assert.ok(card.well.length && card.weak.length && card.pops.length === 3, "clarity card filled");
  assert.ok(card.weak.some((w) => w.includes("chlorophyll")), "buzzed term shows as vague");
  // Hindi path
  const h = new Teach({ topic: TOPICS.photosynthesis, lang: "hi", ask: (task, ctx) => MOCK[task](ctx) });
  assert.ok(h.opening().includes("सिखाओ"));
  ok("teach state machine");
}

// ---- Learn state machine (mock provider, scripted student) ----
{
  Object.assign(LEARN, { pauseMs: 0, questionMs: 0, carryOnMs: 0, checkMs: 0 });
  const topic = TOPICS["newton's third law"];
  const said = [];
  // listen() answers, in order: pause after chunk 1 = silence; cut-in question; carry on = yes; ... check 1 wrong; check 2 right.
  const script = {
    listen: [null, "wait, why?", "yes", null, null, "the moon pulls the sun", null, null, "both feel the same force"],
    say: { 3: false }, // cut Pip off at the 4th line (intro, 2 lines of chunk 1, then chunk 2's first sentence)
  };
  let li = 0, si = 0;
  const io = {
    say: async (text, kind) => { said.push([kind, text]); return script.say[si++] ?? true; },
    listen: async () => script.listen[li++] ?? null,
    progress: () => {},
  };
  const learn = new Learn({ topic, lang: "en", ask: (task, ctx) => MOCK[task](ctx), io });
  const card = await learn.run();
  const kinds = said.map((s) => s[0]);
  const chunk2 = sentences(topic.outline[1].explain)[0];
  const cutAt = 3;
  assert.equal(said[cutAt][1], chunk2, "line 4 is chunk 2's first sentence");
  assert.equal(kinds[cutAt + 1], "answer", "cut-in gets an answer");
  assert.equal(said[cutAt + 2][1], "Shall I carry on?");
  assert.equal(said[cutAt + 3][1], chunk2, "resumes from the same sentence");
  assert.ok(kinds.includes("check") && kinds.includes("wrong") && kinds.includes("reexplain") && kinds.includes("right"));
  assert.equal(kinds.filter((k) => k === "check").length, 2, "checks after chunk 3 and the last chunk");
  assert.equal(kinds.at(-1), "done");
  assert.equal(card.pops.length, 3);
  assert.ok(card.well.some((w) => w.includes("truck")) && card.weak.some((w) => w.includes("Check missed")), "card reflects checks");
  assert.ok(card.weak.some((w) => w.includes("wait, why?")), "card lists cut-in questions");
  // stop mid-way ends cleanly
  const l2 = new Learn({ topic, lang: "en", ask: (task, ctx) => MOCK[task](ctx), io: { say: async () => { l2.stop(); return true; }, listen: async () => null } });
  assert.equal((await l2.run()).mode, "learn");
  ok("learn state machine");
}

// ---- free-text topic without a key ----
{
  const m = mockTopic("black holes");
  assert.equal(m.outline.length, 5); assert.ok(m.jargon.length >= 1);
  assert.equal((await ask("topic", { title: "black holes", lang: "en" }, { provider: "mock" })).title, "black holes");
  ok("mock topic");
}
// ---- every demo topic has en/hi/hinglish content ----
{
  for (const k of Object.keys(TOPICS)) {
    for (const lang of ["en", "hi", "hinglish"]) {
      const t = lang === "en" ? TOPICS[k] : TOPIC_I18N[k]?.[lang];
      assert.ok(t?.title && t.jargon.length >= 3 && t.outline.length === 5, `${k}/${lang} present`);
      for (const o of t.outline) assert.ok(o.idea && o.explain && o.alt && o.check && o.answer.length, `${k}/${lang} idea complete`);
    }
    assert.ok(/[\u0900-\u097F]/.test(TOPIC_I18N[k].hi.outline[0].explain), `${k}/hi is Devanagari`);
    assert.ok(!/[\u0900-\u097F]/.test(TOPIC_I18N[k].hinglish.outline[0].explain), `${k}/hinglish is Roman`);
  }
  const hi = localTopic("photosynthesis", "hi");
  assert.equal(findUnexplained("पौधे में क्लोरोफिल होता है जो पत्ती को हरा बनाता", hi.jargon, new Set()), "क्लोरोफिल", "Hindi buzz");
  assert.equal(findUnexplained("क्लोरोफिल मतलब हरा रंग जो धूप पकड़ता है", hi.jargon, new Set()), null, "Hindi explain cue");
  assert.equal(localTopic("photosynthesis", "en").title, "Photosynthesis");
  ok("topic languages");
}

// ---- real-API error handling: fetch is stubbed, no network ----
{
  const { testConnection, mockReason } = await import("./provider.js");
  const realFetch = globalThis.fetch;
  const topic = TOPICS.photosynthesis;
  const ctx = { topic, lang: "en", text: "plants make food from light", turns: ["plants make food from light"], vague: [] };
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  let seen = null;
  globalThis.fetch = async (url, init) => { seen = { url, body: JSON.parse(init.body), headers: init.headers }; return reply(200, { choices: [{ message: { content: '{"say":"Why though?","move":"why"}' } }] })(); };
  let cfg = { provider: "groq", groqKey: "k" };
  assert.equal((await ask("pip", ctx, cfg)).say, "Why though?", "groq happy path");
  assert.equal(seen.body.reasoning_effort, "low"); assert.ok(seen.body.max_completion_tokens && seen.body.response_format.type === "json_object");
  assert.ok(seen.body.messages[0].content.includes("You are Pip") && seen.body.messages[0].content.includes("same language mix"), "persona + language-mix line in prompt");
  // Gemini happy path, thought parts skipped
  globalThis.fetch = async (url, init) => { seen = { url, body: JSON.parse(init.body), headers: init.headers }; return reply(200, { candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text: '{"say":"Hmm, why?","move":"why"}' }] } }] })(); };
  cfg = { provider: "gemini", geminiKey: "g" };
  assert.equal((await ask("pip", ctx, cfg)).say, "Hmm, why?", "gemini happy path");
  assert.ok(seen.url.includes("gemini-flash-lite-latest:generateContent") && seen.headers["x-goog-api-key"] === "g" && seen.body.systemInstruction);
  // 401 -> plain message, mock answers, stays mock until settings change
  let msgs = [];
  globalThis.fetch = reply(401, { error: { message: "Invalid API Key", type: "invalid_request_error" } });
  cfg = { provider: "groq", groqKey: "bad" };
  const r401 = await ask("pip", ctx, cfg, (m, k) => msgs.push([m, k]));
  assert.ok(r401.say && msgs[0][1] === "auth" && msgs[0][0].includes("rejected the key"), "401 -> auth message + mock");
  assert.ok(isMock(cfg) && mockReason(cfg) === "auth", "stays mock after a bad key");
  // Gemini bad key arrives as 400 "API key not valid"
  globalThis.fetch = reply(400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } });
  msgs = []; cfg = { provider: "gemini", geminiKey: "bad" };
  await ask("judge", ctx, cfg, (m, k) => msgs.push([m, k]));
  assert.equal(msgs[0][1], "auth", "gemini 400 bad key -> auth");
  // 429 -> rate, mock for ~60 s
  globalThis.fetch = reply(429, { error: { message: "Rate limit reached" } });
  msgs = []; cfg = { provider: "groq", groqKey: "k" };
  await ask("judge", ctx, cfg, (m, k) => msgs.push([m, k]));
  assert.ok(msgs[0][1] === "rate" && msgs[0][0].includes("free limit") && cfg.mockUntil > Date.now() + 50000 && mockReason(cfg) === "rate");
  // 5xx, network down, blocked prompt, Groq json_validate_failed salvage
  for (const [f, kind] of [
    [reply(503, { error: { message: "busy" } }), "server"],
    [async () => { throw new TypeError("Failed to fetch"); }, "network"],
    [reply(200, { promptFeedback: { blockReason: "SAFETY" } }), "bad"],
    [reply(200, { candidates: [{ finishReason: "MAX_TOKENS", content: {} }] }), "bad"],
  ]) {
    globalThis.fetch = f; msgs = [];
    await ask("pip", ctx, { provider: "gemini", geminiKey: "g" }, (m, k) => msgs.push(k));
    assert.equal(msgs[0], kind, `-> ${kind}`);
  }
  globalThis.fetch = reply(400, { error: { message: "json_validate_failed", failed_generation: 'Sure: {"say":"Salvaged!","move":"pop"}' } });
  assert.equal((await ask("pip", ctx, { provider: "groq", groqKey: "k" })).say, "Salvaged!", "failed_generation is salvaged");
  // Test connection
  globalThis.fetch = reply(200, { choices: [{ message: { content: '{"ok": true}' } }] });
  assert.ok((await testConnection({ provider: "groq", groqKey: "k" })).ok, "test ok");
  globalThis.fetch = reply(401, { error: { message: "Invalid API Key" } });
  const t401 = await testConnection({ provider: "groq", groqKey: "k" });
  assert.ok(!t401.ok && t401.kind === "auth" && !t401.message.includes("Mock"), "test 401 is plain");
  assert.ok(!(await testConnection({ provider: "gemini", geminiKey: "" })).ok, "test with no key");
  assert.ok((await testConnection({ provider: "mock" })).ok, "mock needs no test");
  globalThis.fetch = realFetch;
  ok("API error handling + test connection");
}

// ---- config + topic packs ----
{
  const { CONFIG } = await import("./config.js");
  const { validatePack, PACK } = await import("./topics.js");
  for (const k of ["appName", "tagline", "persona", "defaultLang", "features", "theme", "pack"]) assert.ok(k in CONFIG, `config.${k}`);
  for (const f of ["learn", "teach", "judge", "whisper"]) assert.equal(typeof CONFIG.features[f], "boolean", `features.${f}`);
  assert.equal(PACK, CONFIG.pack);
  const { readdirSync } = await import("node:fs");
  for (const f of readdirSync(new URL("./topics/", import.meta.url)).filter((f) => f.endsWith(".js"))) {
    const p = (await import(`./topics/${f}`)).default;
    validatePack(p);
    for (const [k, t] of Object.entries(p.topics)) for (const lang of ["en", "hi", "hinglish"]) {
      const lt = { ...t, ...(p.i18n?.[k]?.[lang] || {}) };
      assert.ok(lt.outline.length >= 3 && lt.jargon.length, `${f}:${k}/${lang} usable (falls back to English)`);
    }
  }
  assert.throws(() => validatePack({ id: "x", name: "X", audience: "y", topics: { a: { title: "A", jargon: ["b"], outline: [{ idea: "i" }] } } }), /3\+ outline/);
  assert.throws(() => validatePack({ id: "x", name: "X", audience: "y", topics: {} }), /at least one topic/);
  // judge flag off: no judge call is made, the meter still moves
  const calls = [];
  const t = new Teach({ topic: TOPICS.photosynthesis, ask: async (task, c) => (calls.push(task), MOCK[task](c)), judge: false });
  const r = await t.turn("Plants make their own food using light water and carbon dioxide from the air.");
  assert.ok(!calls.includes("judge") && r.meter > 0, "judge:false scores locally");
  ok("config + topic packs");
}

// ---- service worker never caches API calls ----
{
  const { readFileSync, existsSync } = await import("node:fs");
  const sw = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
  assert.ok(/method !== "GET" \|\| u\.origin !== location\.origin\) return/.test(sw), "sw skips non-GET and cross-origin");
  for (const f of sw.match(/FILES = \[([\s\S]*?)\]/)[1].match(/"([^"]+)"/g).map((x) => x.slice(1, -1)).filter((f) => f !== "./"))
    assert.ok(existsSync(new URL("./" + f, import.meta.url)), `sw caches existing file ${f}`);
  const { execSync } = await import("node:child_process");
  const jsFiles = execSync("git ls-files --cached --others --exclude-standard '*.js'", { cwd: new URL(".", import.meta.url) }).toString().split("\n").filter((f) => f && !["sw.js", "check.js"].includes(f));
  for (const f of jsFiles) assert.ok(sw.includes(`"${f}"`), `sw.js FILES lists ${f} (else it breaks offline)`);
  const manifest = JSON.parse(readFileSync(new URL("./manifest.webmanifest", import.meta.url), "utf8"));
  assert.ok(manifest.name && manifest.icons.length && manifest.start_url);
  ok("offline files");
}
// ---- judge partial credit: half-right answer never scores 0 (real Gemini run gave correct=0 for this) ----
{
  const { providers } = await import("./provider.js");
  const real = providers.gemini;
  const said = "plants make food using sunlight and chlorophyll, and give out carbon dioxide";
  const topic = TOPICS.photosynthesis;
  const ctx = { topic, lang: "en", text: said, turns: [said], vague: [] };
  // What a harsh model might send: correct 0, but its own claims show three right parts and one wrong.
  providers.gemini = async () => JSON.stringify({
    claims: [
      { quote: "plants make food", verdict: "right" }, { quote: "using sunlight", verdict: "right" },
      { quote: "and chlorophyll", verdict: "right" }, { quote: "give out carbon dioxide", verdict: "wrong", fix: "they give out oxygen" },
      { quote: "plants breathe through their roots at night", verdict: "right" }, // invented quote: dropped
    ],
    covered: [1], partly: [2, 4], extra: [], correct: 0, simple: 8, complete: 2, evidence: "using sunlight", gaps: ["oxygen is released"], vague: [],
  });
  const j = await ask("judge", ctx, { provider: "gemini", geminiKey: "g" }, () => assert.fail("should not fall back"));
  assert.equal(j.correct, 8, "3 right vs 1 wrong -> 10*3/4 rounded");
  assert.equal(j.complete, 4, "1 full + 2 half of 5 ideas");
  assert.deepEqual(j.errors, [{ quote: "give out carbon dioxide", fix: "they give out oxygen" }], "the error is named with its quote");
  assert.equal(j.evidence, "using sunlight", "evidence quote is from the student");
  // clamping: one right + many wrong still >= 2; nothing right = 0; partly counts half on both sides
  const nj = (claims) => normalizeJudge({ claims, simple: 5 }, ctx).correct;
  assert.equal(nj([{ quote: "plants make food", verdict: "right" }, ...["using sunlight", "and chlorophyll", "give out carbon dioxide", "carbon dioxide"].map((q) => ({ quote: q, verdict: "wrong" }))]), 2, "floor 2 when something is right");
  assert.equal(nj([{ quote: "give out carbon dioxide", verdict: "wrong" }]), 0, "0 only when nothing is right");
  assert.equal(nj([{ quote: "plants make food", verdict: "partly" }]), 5, "partly alone = half");
  assert.equal(normalizeJudge({ claims: [{ quote: "made up words", verdict: "wrong" }], correct: 6 }, ctx).correct, 6, "all quotes invented -> model score kept");
  providers.gemini = real;
  ok("judge partial credit");
}

// ---- topic validator: 4-10 ideas, junk rejected ----
{
  const { validateTopic, cleanIdea } = await import("./topics.js");
  const idea = (i) => ({ idea: `Idea number ${i} about stars`, explain: `Stars shine because of fusion, part ${i}.`, alt: "Like a furnace.", check: "Why do stars shine?", answer: ["fusion"] });
  const t = validateTopic({ title: "Stars", jargon: ["Fusion", "", 5, "stars"], outline: Array.from({ length: 12 }, (_, i) => idea(i)), hook: "Look up tonight.", related: ["Sun", "Galaxy", "Nebula", "Comet"] });
  assert.equal(t.outline.length, 10, "capped at 10");
  assert.deepEqual(t.jargon, ["fusion"], "junk and title dropped, lowercased");
  assert.equal(t.related.length, 3);
  assert.throws(() => validateTopic({ outline: [idea(1), idea(2), idea(3)] }), /need 4/, "3 ideas is too few");
  const junk = [idea(1), idea(1), { idea: "...", explain: "2-3 plain spoken sentences" }, { idea: "Lorem ipsum dolor", explain: "lorem ipsum dolor sit amet etc" }, "string", null, { idea: "x".repeat(400), explain: "too long idea text here" }, idea(2), idea(3)];
  assert.throws(() => validateTopic({ outline: junk }), /3 usable/, "duplicates, placeholders, lorem, non-objects, absurd lengths rejected");
  assert.equal(validateTopic({ outline: [...junk, idea(4)] }, "Typed").title, "Typed", "fallback title");
  assert.deepEqual(cleanIdea({ idea: "Fusion powers stars", explain: "Hydrogen nuclei join to make helium." }).answer, ["fusion", "powers", "stars"], "keywords when no answer");
  // LLM topic reply goes through the validator; a junk reply falls back to the generic outline
  const { providers } = await import("./provider.js");
  const real = providers.groq;
  providers.groq = async () => JSON.stringify({ title: "Stars", jargon: ["fusion"], outline: Array.from({ length: 6 }, (_, i) => idea(i)), related: ["Sun"] });
  assert.equal((await ask("topic", { title: "stars", lang: "en", level: "6-8" }, { provider: "groq", groqKey: "k" })).outline.length, 6, "LLM decides 6");
  providers.groq = async () => JSON.stringify({ title: "Stars", outline: [{ idea: "...", explain: "..." }] });
  let note = ""; const fb = await ask("topic", { title: "stars", lang: "en" }, { provider: "groq", groqKey: "k" }, (m) => (note = m));
  assert.ok(fb.mock && note.includes("couldn't read"), "junk -> generic fallback");
  let seen = ""; providers.groq = async ({ system, maxTokens }) => { seen = system + maxTokens; return JSON.stringify({ outline: Array.from({ length: 4 }, (_, i) => idea(i)) }); };
  await ask("topic", { title: "stars", lang: "hi", level: "college", focus: "for JEE", notes: "Stars fuse hydrogen." }, { provider: "groq", groqKey: "k" });
  assert.ok(seen.includes("college undergraduate") && seen.includes('"for JEE"') && seen.includes("ONLY from the study material") && seen.includes("Stars fuse hydrogen.") && seen.includes("Devanagari") && seen.includes("4-10") && seen.endsWith("4000"), "level, focus, notes, language and token room in the topic prompt");
  providers.groq = real;
  ok("topic validator");
}

// ---- Wikipedia -> outline (saved fixture, no network) ----
{
  const { readFileSync } = await import("node:fs");
  const { parseWiki, buildOutline, fetchWiki, wikiTopic, splitSections } = await import("./sources.js");
  const raw = JSON.parse(readFileSync(new URL("./fixtures/wiki-black-hole.json", import.meta.url), "utf8"));
  const doc = parseWiki(raw);
  assert.equal(doc.source.url, "https://en.wikipedia.org/wiki/Black_hole");
  assert.ok(!doc.sections.some((s) => /references|see also/i.test(s.heading)));
  const t = buildOutline(doc, { level: "9-12", lang: "en" });
  assert.ok(t.outline.length >= 4 && t.outline.length <= 8, "4..maxIdeas ideas");
  assert.equal(t.outline[0].answer[0], "gravity", "first check blanks a jargon term");
  assert.ok(t.outline[0].check.startsWith('Fill the gap: "') && t.outline[0].check.includes("blank") && !t.outline[0].check.includes("gravity"));
  assert.ok(t.jargon.includes("event horizon") && t.jargon.includes("general relativity"), "linked terms become jargon");
  assert.deepEqual(t.related, ["Astronomical body", "Gravity", "Light"], "related = links in the intro, in order");
  assert.equal(t.source.kind, "wikipedia");
  for (const o of t.outline) assert.ok(!/\(|\[\d/.test(o.explain), "parentheses and citation marks stripped");
  assert.ok(sentences(buildOutline(doc, { level: "6-8" }).outline[0].explain).length === 2 && sentences(buildOutline(doc, { level: "expert" }).outline[0].explain).length === 3, "level sets chunk size");
  assert.deepEqual(buildOutline(doc), buildOutline(doc), "deterministic");
  assert.deepEqual(splitSections("Intro line that is long enough to keep here.\n== A ==\nText one.\n=== Sub ===\nText two.\n== References ==\nx."), { intro: ["Intro line that is long enough to keep here."], sections: [{ heading: "A", text: "Text one.\nText two.\n" }] });
  // fetchWiki with a fake fetch: disambiguation skipped, hi host for Hindi; offline -> null (generic fallback stays)
  const urls = [];
  const fake = async (url) => { urls.push(url); const body = url.includes("list=search") ? { query: { search: [{ title: "Mercury" }, { title: "Black hole" }] } }
    : url.includes("/summary/Mercury") ? { type: "disambiguation", extract: "may refer to" } : url.includes("/summary/") ? raw.summary : raw.page;
    return new Response(JSON.stringify(body), { status: 200 }); };
  assert.equal((await wikiTopic("black holes", { lang: "en" }, fake)).title, "Black hole");
  assert.ok(urls[0].startsWith("https://en.wikipedia.org/w/api.php") && urls[0].includes("origin=*") && urls.length === 4, "search, 2 summaries, 1 page");
  urls.length = 0; await fetchWiki("x", "hi", fake); assert.ok(urls[0].startsWith("https://hi.wikipedia.org/"));
  assert.equal(await wikiTopic("x", {}, async () => { throw new TypeError("Failed to fetch"); }), null, "offline -> null");
  assert.equal(await wikiTopic("zzqq", {}, async () => new Response('{"query":{"search":[]}}')), null, "nothing found -> null");
  ok("wikipedia outline builder");
}

// ---- notes-based topics ----
{
  const { notesTopic } = await import("./sources.js");
  const notes = `# The Water Cycle
Water evaporates from oceans and lakes when the Sun heats it. The vapour rises into the air.

Condensation
The vapour cools high up and turns into tiny droplets. These droplets form clouds in the sky.

Precipitation
When droplets join and get heavy, they fall as rain, snow or hail. This is called precipitation.

Collection
Rain water collects in rivers, lakes and underground. Then the Sun heats it again and the cycle repeats.`;
  const t = notesTopic(notes, "", { level: "6-8" });
  assert.equal(t.title, "The Water Cycle"); assert.equal(t.source.kind, "notes");
  assert.equal(t.outline.length, 4, "one idea per notes section");
  assert.ok(t.outline.every((o) => notes.includes(o.explain.split(". ")[0])), "explanations come from the notes text");
  assert.ok(t.jargon.includes("droplets") || t.jargon.includes("vapour"), "repeated note words become jargon");
  assert.equal(notesTopic("too short", "x"), null, "too little text -> null");
  // with a key, notes go into the topic prompt (checked above) and into Pip/judge prompts as the reference
  const { providers } = await import("./provider.js");
  const real = providers.groq; let sys = "";
  providers.groq = async ({ system }) => { sys = system; return '{"correct":5,"simple":5,"complete":5}'; };
  await ask("judge", { topic: { ...t, notes, level: "6-8" }, lang: "en", text: "x", turns: ["water goes up"], vague: [] }, { provider: "groq", groqKey: "k" });
  assert.ok(sys.includes("own study material") && sys.includes("Condensation") && sys.includes("Class 6-8"), "judge reference = notes, level line");
  providers.groq = real;
  ok("notes topics");
}
// ---- Learn: go deeper / skip / off-outline question ----
{
  Object.assign(LEARN, { pauseMs: 0, questionMs: 0, carryOnMs: 0, checkMs: 0 });
  assert.equal(intent("go deeper"), "deeper"); assert.equal(intent("can you tell me more about that"), "deeper"); assert.equal(intent("aur batao"), "deeper");
  assert.equal(intent("skip"), "skip"); assert.equal(intent("next please"), "skip"); assert.equal(intent("आगे"), "skip");
  assert.equal(intent("what happens next?"), null, "a question that ends in next is a question"); assert.equal(intent("why is the sky blue"), null);
  const topic = TOPICS["newton's third law"];
  const run = async (listen, sayResults = {}, t = topic) => {
    const said = []; let li = 0, si = 0;
    const io = { say: async (text, kind) => { said.push([kind, text]); return sayResults[si++] ?? true; }, listen: async () => listen[li++] ?? null, progress: () => {} };
    const l = new Learn({ topic: t, lang: "en", ask: (task, ctx) => MOCK[task](ctx), io });
    const card = await l.run(); return { l, said, card, kinds: said.map((x) => x[0]) };
  };
  // "go deeper" in the pause after idea 1: 2 sub-ideas inserted after it and taught next
  let r = await run(["go deeper"]);
  assert.equal(r.l.out.length, topic.outline.length + 2, "outline grew by the sub-ideas");
  assert.equal(r.l.out[1].depth, 1); assert.equal(r.l.out[3].idea, topic.outline[1].idea, "original idea 2 follows the subs");
  const iDeeper = r.kinds.indexOf("deeper");
  assert.ok(r.said[iDeeper][1].includes("2 smaller parts") && r.said[iDeeper + 1][1] === sentences(r.l.out[1].explain)[0], "subs taught right after");
  assert.equal(r.card.pops.length, 3); assert.equal(r.kinds.at(-1), "done");
  // "go deeper" said while cutting in mid-chunk stops that chunk; subs from leftover source sentences when present
  const t2 = { ...topic, outline: topic.outline.map((o, i) => (i ? o : { ...o, more: ["First extra fact about forces in pairs.", "Second extra fact about forces in pairs.", "Third extra fact about pushes and pulls.", "Fourth extra fact about pushes and pulls."] })) };
  r = await run(["go deeper"], { 1: false }, t2); // cut in on the first sentence of idea 1
  assert.ok(!r.said.some((x) => x[1] === sentences(topic.outline[0].explain)[1]), "rest of the chunk not read after going deeper");
  assert.equal(r.l.out[1].explain, "First extra fact about forces in pairs. Second extra fact about forces in pairs.", "sub-ideas built from the leftover sentences");
  // depth limit
  const deep = new Learn({ topic, ask: (task, ctx) => MOCK[task](ctx), io: { say: async () => true, listen: async () => null } });
  deep.out[0].depth = MAX_DEPTH; await deep.deeper();
  assert.equal(deep.out.length, topic.outline.length, "no deeper than MAX_DEPTH");
  // "skip" mid-chunk: rest of the chunk dropped, next idea starts, no check for the skipped one
  r = await run(["skip"], { 1: false });
  const iSkip = r.kinds.indexOf("skip");
  assert.ok(iSkip > 0 && r.said[iSkip + 1][1] === sentences(topic.outline[1].explain)[0], "skip moves to the next idea");
  // an off-outline question still gets an answer (mock: closest topic sentence), then carry on
  r = await run(["what about a rocket in space?", "yes"]);
  const iAns = r.kinds.indexOf("answer");
  assert.ok(iAns > 0 && /rocket|gas/i.test(r.said[iAns][1]), "off-outline question answered from the topic text");
  ok("learn go deeper / skip");
}

// ---- Teach: credit beyond the outline; Clarity Card related chips ----
{
  const topic = { ...TOPICS.photosynthesis, related: ["Respiration", "Food chain", "Chlorophyll"] };
  const t = new Teach({ topic, ask: (task, ctx) => MOCK[task](ctx) });
  const base = await new Teach({ topic, ask: (task, ctx) => MOCK[task](ctx) }).turn("Plants make their own food using light, water and carbon dioxide.");
  const r = await t.turn("Plants make their own food using light, water and carbon dioxide. Gardeners notice that leaves in the shade grow slower because less light reaches them.");
  assert.ok(r.judge.extra.length === 1 && r.judge.correct > base.judge.correct, "correct point outside the outline earns credit");
  const card = t.card();
  assert.ok(card.well.some((w) => w.startsWith("Beyond the outline")), "card shows it");
  assert.deepEqual(card.related, ["Respiration", "Food chain", "Chlorophyll"], "related topics on the card");
  const { clarityCard } = await import("./modes/card.js");
  const c2 = clarityCard({ mode: "teach", topic, turns: ["x"], judge: { correct: 8, simple: 8, complete: 4, evidence: "", gaps: [], vague: [], extra: [], errors: [{ quote: "give out carbon dioxide", fix: "they give out oxygen" }] } });
  assert.ok(c2.weak[0] === 'You said "give out carbon dioxide": they give out oxygen', "judge errors listed with the fix");
  ok("teach extra credit + card related");
}
// ---- open images: licence filter, caption (attribution), matching (saved Commons fixture, no network) ----
{
  const { readFileSync } = await import("node:fs");
  const { licenseOk, caption, chooseImages, rankFiles, fetchImages } = await import("./images.js");
  const pages = JSON.parse(readFileSync(new URL("./fixtures/commons-imageinfo.json", import.meta.url), "utf8"));
  const m87 = pages.find((p) => p.title.includes("Messier 87"));
  const c = caption(m87.title, m87.imageinfo[0]);
  assert.deepEqual([c.license, c.page, c.author.startsWith("Event Horizon Telescope")], ["CC BY 4.0", "https://commons.wikimedia.org/wiki/File:Black_hole_-_Messier_87_crop_max_res.jpg", true], "licence, file page, author");
  assert.ok(c.src.startsWith("https://") && c.w === 480 && c.alt && !/[<>]/.test(c.author + c.alt), "thumbnail + HTML stripped");
  for (const p of pages) assert.ok(licenseOk(p.imageinfo[0]), `${p.title} passes`);
  const info = m87.imageinfo[0], meta = (o) => ({ ...info, extmetadata: { ...info.extmetadata, ...o } });
  assert.equal(licenseOk(meta({ LicenseShortName: { value: "Fair use" } })), "", "fair use rejected");
  assert.equal(licenseOk(meta({ LicenseShortName: { value: "" } })), "", "no licence rejected");
  assert.equal(licenseOk(meta({ LicenseShortName: { value: "CC BY-NC 2.0" } })), "", "non-commercial rejected");
  assert.equal(licenseOk(meta({ NonFree: { value: "true" } })), "", "NonFree flag rejected");
  assert.equal(licenseOk({ ...info, mime: "video/webm" }), "", "video rejected");
  assert.equal(licenseOk({ ...info, mime: "application/pdf" }), "", "pdf rejected");
  assert.equal(licenseOk(meta({ LicenseShortName: { value: "Public domain" } })), "Public domain");
  assert.equal(licenseOk(meta({ LicenseShortName: { value: "CC BY-SA 3.0" } })), "CC BY-SA 3.0");
  assert.equal(caption("File:x.jpg", meta({ LicenseShortName: { value: "All rights reserved" } })), null);
  // matching: by idea words, diagrams first, unmatched idea gets nothing (never a random picture)
  const files = pages.map((p) => p.title);
  assert.equal(rankFiles(files, "Gravitational waves were measured by LIGO")[0], "File:LIGO measurement of gravitational waves.svg");
  assert.deepEqual(rankFiles(files, "The French king called the Estates General"), [], "no shared words -> no picture");
  const ideas = [{ idea: "LIGO measured gravitational waves", explain: "" }, { idea: "Taxes in France", explain: "" }];
  const got = chooseImages(pages, "File:Black_hole_-_Messier_87_crop_max_res.jpg", ideas, ideas.map((o) => rankFiles(files, o.idea)));
  assert.equal(got.header.license, "CC BY 4.0"); assert.ok(got.byIdea[ideas[0].idea] && !got.byIdea[ideas[1].idea]);
  assert.deepEqual(await fetchImages("x", ideas, "en", async () => { throw new TypeError("offline"); }), { header: null, byIdea: {} }, "offline -> no images, no throw");
  ok("open images");
}

// ---- voice: natural voice ranking, numbers and abbreviations ----
{
  const tts = await import("./tts.js");
  const V = (name, lang, d = false) => ({ name, lang, voiceURI: name, default: d });
  const vs = [V("Albert", "en-US"), V("Samantha", "en-US", true), V("Rishi", "en-IN"), V("Google UK English Female", "en-GB"), V("Microsoft Neerja Online (Natural) - English (India)", "en-IN"), V("Lekha", "hi-IN"), V("Google हिन्दी", "hi-IN"), V("Veena (Enhanced)", "en_IN")];
  const en = tts.rankVoices(vs, "en-IN").map((v) => v.name);
  assert.equal(en[0], "Microsoft Neerja Online (Natural) - English (India)", "Edge natural voice first");
  assert.equal(en[1], "Veena (Enhanced)", "then an enhanced en-IN voice");
  assert.ok(!en.includes("Albert") && !en.includes("Lekha"), "novelty voices and other languages left out");
  assert.equal(tts.rankVoices(vs, "hi-IN")[0].name, "Google हिन्दी");
  assert.equal(tts.naturalize("CO2 rose 25% in 1990-2000, e.g. near cities; Dr. Rao said ~3 km."), "C O 2 rose 25 percent in 1990 to 2000, for example near cities; Doctor Rao said about 3 kilometres.");
  assert.equal(tts.naturalize("It is 30°C, i.e. hot & dry."), "It is 30 degrees Celsius, that is hot and dry.");
  assert.equal(tts.naturalize("1,00,000 लोग 5% ...", "hi-IN"), "100000 लोग 5 प्रतिशत ...");
  assert.ok(tts.VOICE.rate < 1 && tts.VOICE.pitch.length > 1 && tts.VOICE.pauseMs > 0, "slower, pitch varies, pauses between sentences");
  // muted speak still resolves, and cancel stops it at once with false (barge-in)
  const p = tts.speak("Hello there. Second sentence.", "en-IN", true);
  assert.ok(tts.speaking()); tts.cancel();
  assert.equal(await p, false); assert.ok(!tts.speaking());
  ok("voice");
}
console.log("all checks passed");

// judge gaps given as outline numbers are mapped to the idea text
{
  const { normalizeJudge } = await import("./provider.js");
  const topic = { outline: [{ idea: "A" }, { idea: "B" }, { idea: "C" }] };
  const r = normalizeJudge({ correct: 8, simple: 8, complete: 3, gaps: ["2", "C is missing"] }, { topic, turns: [] });
  if (JSON.stringify(r.gaps) !== JSON.stringify(["B", "C is missing"])) throw new Error("gap index mapping: " + JSON.stringify(r.gaps));
  console.log("ok - judge gap numbers");
}
