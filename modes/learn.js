// Learn mode: Pip explains in 2-3 sentence chunks, pauses ~2 s, takes cut-in questions, asks a check every 3 chunks.
// io: { say(text, kind) -> Promise<bool finished (false = cut in)>, listen(ms, expectShort) -> Promise<string|null>, progress(i, n) }
// expectShort: Pip just asked something, so a one-word reply ("yes", "oxygen") is a real answer, not noise.
// Dynamic: "go deeper" splits the current idea into 2-4 sub-ideas that come next; "skip"/"next" moves on; anything else is a question.
import { PHRASES } from "../topics.js";
import { clarityCard } from "./card.js";

export const LEARN = { pauseMs: 2000, questionMs: 8000, carryOnMs: 4000, checkMs: 15000, checkEvery: 3 };
const YES = /^(yes|yeah|yep|ok|okay|sure|go|carry|continue|haan|han|ha|theek|chalo|हाँ|हां|ठीक)/i;
const NO = /^(no|nope|wait|nahi|ruko|नहीं|रुको)\b/i;

const DEEPER = /(go deeper|deeper|more detail|tell me more|explain more|in depth|aur batao|aur detail|detail mein|विस्तार|और बताओ|गहराई)/i;
const SKIP = /^(skip|next|move on|go on|aage|agla|agle|अगला|आगे)(?=$|[\s.,!?])/i;
export function intent(q) {
  const t = String(q || "").trim();
  if (DEEPER.test(t)) return "deeper";
  return SKIP.test(t) && t.split(/\s+/).length <= 4 ? "skip" : null;
}
export const MAX_DEPTH = 2; // a sub-idea can go one level deeper again, then no further

export const sentences = (t) => (t.match(/[^.!?।]+[.!?।]*/g) || [t]).map((s) => s.trim()).filter(Boolean);

export class Learn {
  constructor({ topic, lang = "en", ask, io }) {
    Object.assign(this, { topic, lang, ask, io, p: PHRASES[lang] || PHRASES.en });
    this.idx = 0; this.checks = []; this.questions = []; this.stopped = false; this.log = []; this.skipNow = false;
    this.out = topic.outline.map((o) => ({ ...o })); // grows when the student says "go deeper"
  }
  stop() { this.stopped = true; }
  async say(text, kind) { this.log.push(kind); return this.io.say(text, kind); }

  async run() {
    const out = this.out;
    if (!(await this.say(this.p.learnIntro(this.topic.title), "intro"))) await this.cutIn();
    if (this.topic.hook && !this.stopped) await this.explain(this.p.hook(this.topic.hook), "hook");
    for (this.idx = 0; this.idx < out.length && !this.stopped; this.idx++) {
      const c = out[this.idx];
      this.skipNow = false; this.wentDeeper = false;
      this.io.progress?.(this.idx, out.length, c);
      await this.explain(c.explain, "chunk");
      if (this.stopped) break;
      if (this.wentDeeper) continue;
      if (this.skipNow) { await this.say(this.p.skipped, "skip"); continue; }
      const q = await this.io.listen(LEARN.pauseMs); // silence = carry on
      if (q) await this.handle(q);
      if (this.skipNow) { await this.say(this.p.skipped, "skip"); continue; }
      if (this.wentDeeper) continue; // sub-ideas come next; their checks come later
      if (!this.stopped && ((this.idx + 1) % LEARN.checkEvery === 0 || this.idx === out.length - 1)) await this.check(c);
    }
    this.io.progress?.(out.length, out.length);
    if (!this.stopped) await this.say(this.p.done(this.topic.title), "done");
    return this.card();
  }

  // Sentence by sentence, so a cut-in resumes at the exact sentence that was interrupted.
  async explain(text, kind) {
    const ss = sentences(text);
    for (let i = 0; i < ss.length && !this.stopped && !this.skipNow && !this.wentDeeper; ) {
      if (await this.say(ss[i], kind)) i++;
      else await this.cutIn();
    }
  }
  async cutIn() { const q = await this.io.listen(LEARN.questionMs); if (q) await this.handle(q); }

  // Route what the student said: go deeper, skip, or a question (on or off the outline).
  async handle(q) {
    const k = intent(q);
    if (k === "skip") { this.skipNow = true; return; }
    if (k === "deeper") return this.deeper();
    return this.answer(q);
  }

  // Split the current idea into 2-4 sub-ideas, inserted right after it, so the loop teaches them next.
  async deeper() {
    const c = this.out[this.idx];
    if (!c || (c.depth || 0) >= MAX_DEPTH) return this.say(this.p.deepest, "deeper");
    const r = await this.ask("deeper", { topic: this.topic, lang: this.lang, chunk: c });
    const subs = (r?.ideas || []).slice(0, 4).map((x) => ({ ...x, depth: (c.depth || 0) + 1 }));
    if (!subs.length) return;
    this.out.splice(this.idx + 1, 0, ...subs);
    this.wentDeeper = true; // stop the rest of this chunk: the sub-ideas replace it
    await this.say(this.p.deeper(subs.length), "deeper");
  }

  // Answer, then "Shall I carry on?"; anything other than yes is treated as another question.
  async answer(q) {
    for (let n = 0; q && !this.stopped && n < 5; n++) {
      if (intent(q)) return this.handle(q);
      this.questions.push(q);
      const r = await this.ask("answer", { topic: this.topic, lang: this.lang, chunk: this.out[this.idx] || this.out.at(-1), text: q });
      if (!(await this.say(r.say, "answer"))) { q = await this.io.listen(LEARN.questionMs); continue; }
      await this.say(this.p.carryOn, "carryOn");
      const reply = await this.io.listen(LEARN.carryOnMs, true);
      if (!reply || YES.test(reply.trim())) return;
      if (intent(reply)) return this.handle(reply);
      q = NO.test(reply.trim()) && reply.trim().split(/\s+/).length <= 2 ? await this.io.listen(LEARN.questionMs) : reply;
    }
  }

  async check(c) {
    await this.say(`${this.p.checkIntro} ${c.check}`, "check");
    const a = await this.io.listen(LEARN.checkMs, true);
    if (this.stopped) return;
    if (!a) { this.checks.push({ q: c.check, idx: this.idx, correct: false }); await this.say(this.p.moveOn, "moveOn"); return; }
    const r = await this.ask("check", { topic: this.topic, lang: this.lang, chunk: c, text: a });
    this.checks.push({ q: c.check, idx: this.idx, answer: a, correct: r.correct });
    await this.say(r.say || (r.correct ? this.p.right : this.p.wrong), r.correct ? "right" : "wrong");
    if (!r.correct) await this.explain(c.alt, "reexplain"); // a wrong answer: same idea, explained another way
  }

  card() { return clarityCard({ mode: "learn", topic: { ...this.topic, outline: this.out }, checks: this.checks, questions: this.questions }); }
}
