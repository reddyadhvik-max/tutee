let current = null;
const synth = () => (typeof speechSynthesis !== "undefined" ? speechSynthesis : null);

const NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|deranged|hysterical|pipe organ)\b/i;
const PLAIN = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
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
export const rankVoices = (voices, lang) => voices.map((v) => [v, voiceScore(v, lang)]).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1]).map(([v]) => v);
export const voices = () => synth()?.getVoices() || [];
function pickVoice(lang, uri) {
  const vs = voices(), chosen = uri && vs.find((v) => v.voiceURI === uri);
  if (chosen && voiceScore(chosen, lang) >= 0) return chosen;
  return rankVoices(vs, lang)[0] || null;
}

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

const clips = new Map();
export const GEMINI_VOICE = "gemini";
async function geminiClip(text, key, signal) {
  if (clips.has(text)) return clips.get(text);
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-lite-tts:generateContent", {
    method: "POST", signal, headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: `Say in a warm, lively, friendly tutor voice: ${text}` }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Leda" } } } } }),
  });
  if (!r.ok) throw new Error(`tts ${r.status}`);
  const d = (await r.json()).candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!d) throw new Error("tts empty");
  const url = `data:${d.mimeType.startsWith("audio/wav") ? "audio/wav" : d.mimeType};base64,${d.data}`;
  clips.set(text, url);
  return url;
}

export function speak(text, lang = "en-IN", mute = false, voiceURI = "", geminiKey = "") {
  cancel();
  return new Promise((done) => {
    const tok = { t: 0, over: false };
    const end = (ok) => { if (tok.over) return; tok.over = true; clearTimeout(tok.t); tok.audio?.pause(); tok.ctl?.abort(); if (current === tok) current = null; done(ok); };
    tok._cut = () => end(false);
    current = tok;
    const s = synth();
    if (!mute && geminiKey && (!voiceURI || voiceURI === GEMINI_VOICE)) {
      tok.ctl = new AbortController();
      const slow = setTimeout(() => tok.ctl.abort(), 9000);
      geminiClip(text, geminiKey, tok.ctl.signal).then((url) => {
        clearTimeout(slow);
        if (tok.over) return;
        const a = (tok.audio = new Audio(url));
        a.onended = () => end(true); a.onerror = () => browser();
        a.play().catch(() => browser());
      }, () => { clearTimeout(slow); if (!tok.over) browser(); });
      return;
    }
    browser();
    function browser() {
    if (tok.over) return;
    tok.audio = null;
    if (mute || !s) { tok.t = setTimeout(() => end(true), Math.min(2500, 300 + text.length * 15)); return; }
    const ps = parts(naturalize(text, lang)), v = pickVoice(lang, voiceURI);
    const say = (i) => {
      if (tok.over) return;
      if (i >= ps.length) return end(true);
      const u = new SpeechSynthesisUtterance(ps[i]);
      u.lang = lang; if (v) u.voice = v; u.rate = VOICE.rate; u.pitch = VOICE.pitch[i % VOICE.pitch.length];
      let fired = false;
      const next = (ok) => { if (fired) return; fired = true; clearTimeout(tok.t); if (!ok) return end(false); tok.t = setTimeout(() => say(i + 1), i < ps.length - 1 ? VOICE.pauseMs : 0); };
      tok.t = setTimeout(() => next(true), 2500 + ps[i].length * 90);
      u.onend = () => next(true);
      u.onerror = (e) => next(e.error !== "interrupted" && e.error !== "canceled");
      s.speak(u);
    };
    say(0);
    }
  });
}

export function cancel() {
  const u = current;
  synth()?.cancel();
  if (u) u._cut();
}
