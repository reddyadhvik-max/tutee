// Pip's voice: browser speechSynthesis, made more human: the most natural installed voice for the language, sentence by
// sentence with short pauses, slightly slower, gentle pitch changes, numbers and abbreviations said in words.
// speak() resolves true when finished, false when cut off. cancel() stops it at once (barge-in).
let current = null;
const synth = () => (typeof speechSynthesis !== "undefined" ? speechSynthesis : null);

// macOS joke voices and old robotic ones: never pick them on purpose.
const NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|deranged|hysterical|pipe organ)\b/i;
const PLAIN = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i; // multilingual macOS voices: fine, not the best
export function voiceScore(v, lang) {
  const l = String(v.lang || "").replace("_", "-").toLowerCase(), want = lang.toLowerCase();
  let s = l === want ? 50 : l.slice(0, 2) === want.slice(0, 2) ? 25 : -100;
  if (/natural|neural/i.test(v.name)) s += 40;
  if (/online/i.test(v.name)) s += 10;
  if (/premium/i.test(v.name)) s += 35; else if (/enhanced/i.test(v.name)) s += 30;
  if (/^google/i.test(v.name)) s += 25;
  if (/siri/i.test(v.name)) s += 20;
  if (NOVELTY.test(v.name)) s -= 200;
  if (PLAIN.test(v.name)) s -= 15;
  if (v.default) s += 2;
  return s;
}
// Voices for a language, most natural first (score >= 0 means the language matches).
export const rankVoices = (voices, lang) => voices.map((v) => [v, voiceScore(v, lang)]).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1]).map(([v]) => v);
export const voices = () => synth()?.getVoices() || [];
function pickVoice(lang, uri) {
  const vs = voices(), chosen = uri && vs.find((v) => v.voiceURI === uri);
  if (chosen && voiceScore(chosen, lang) >= 0) return chosen; // the saved choice, if it speaks this language
  return rankVoices(vs, lang)[0] || null;
}

// Say symbols, units and abbreviations the way a person would. English/Hinglish only; Hindi text is left as is.
const FORMULA = { CO2: "C O 2", H2O: "H 2 O", O2: "O 2", CO: "C O", N2: "N 2", CH4: "C H 4", NaCl: "N a C l", H2: "H 2" };
export function naturalize(text, lang = "en-IN") {
  let t = String(text).replace(/…/g, ".").replace(/(\d),(?=\d{2,3}\b)/g, "$1");
  if (lang.startsWith("hi")) return t.replace(/(\d)\s*%/g, "$1 प्रतिशत");
  return t
    .replace(/\be\.g\.,?/gi, "for example").replace(/\bi\.e\.,?/gi, "that is").replace(/\betc\./gi, "et cetera")
    .replace(/\bvs\.?(?=\s)/gi, "versus").replace(/\bapprox\./gi, "about").replace(/\bDr\./g, "Doctor").replace(/\bMr\./g, "Mister")
    .replace(/\bNo\.\s?(?=\d)/g, "number ").replace(/~\s?(?=\d)/g, "about ")
    .replace(/(\d)\s*%/g, "$1 percent").replace(/\s?°C\b/g, " degrees Celsius").replace(/\s?°F\b/g, " degrees Fahrenheit").replace(/°/g, " degrees")
    .replace(/(\d)\s?km\/h\b/g, "$1 kilometres per hour").replace(/(\d)\s?m\/s\b/g, "$1 metres per second")
    .replace(/(\d)\s?km\b/g, "$1 kilometres").replace(/(\d)\s?kg\b/g, "$1 kilograms").replace(/(\d)\s?cm\b/g, "$1 centimetres").replace(/(\d)\s?mm\b/g, "$1 millimetres")
    .replace(/\b(\d{3,4})\s?[–-]\s?(\d{2,4})\b/g, "$1 to $2").replace(/\s[–—]\s/g, ", ")
    .replace(/\s&\s/g, " and ").replace(/\s=\s/g, " equals ").replace(/(\d)\s?[×x]\s?(\d)/g, "$1 times $2")
    .replace(/\b(CO2|H2O|O2|CO|N2|CH4|NaCl|H2)\b/g, (m) => FORMULA[m]);
}
const parts = (t) => (t.match(/[^.!?।]+[.!?।]*/g) || [t]).map((s) => s.trim()).filter(Boolean);
export const VOICE = { rate: 0.95, pitch: [1.12, 1.18, 1.07], pauseMs: 220 };

export const speaking = () => !!current;

// mute: text-only mode (quiet room, tests); still "speaks" for a reading-time delay so cut-in works the same.
export function speak(text, lang = "en-IN", mute = false, voiceURI = "") {
  cancel();
  return new Promise((done) => {
    const tok = { t: 0, over: false };
    const end = (ok) => { if (tok.over) return; tok.over = true; clearTimeout(tok.t); if (current === tok) current = null; done(ok); };
    tok._cut = () => end(false);
    current = tok;
    const s = synth();
    if (mute || !s) { tok.t = setTimeout(() => end(true), Math.min(2500, 300 + text.length * 15)); return; }
    const ps = parts(naturalize(text, lang)), v = pickVoice(lang, voiceURI);
    const say = (i) => {
      if (tok.over) return;
      if (i >= ps.length) return end(true);
      const u = new SpeechSynthesisUtterance(ps[i]);
      u.lang = lang; if (v) u.voice = v; u.rate = VOICE.rate; u.pitch = VOICE.pitch[i % VOICE.pitch.length];
      let fired = false;
      const next = (ok) => { if (fired) return; fired = true; clearTimeout(tok.t); if (!ok) return end(false); tok.t = setTimeout(() => say(i + 1), i < ps.length - 1 ? VOICE.pauseMs : 0); };
      tok.t = setTimeout(() => next(true), 2500 + ps[i].length * 90); // some browsers never fire onend
      u.onend = () => next(true);
      u.onerror = (e) => next(e.error !== "interrupted" && e.error !== "canceled");
      s.speak(u);
    };
    say(0);
  });
}

export function cancel() {
  const u = current;
  synth()?.cancel();
  if (u) u._cut();
}
