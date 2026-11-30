import { webSpeechSupported, createWebSpeech } from "./webspeech.js";
import { whisperSupported, createGroqWhisper } from "./groq-whisper.js";

export function pickAsr(opts) {
  if (webSpeechSupported()) return createWebSpeech(opts);
  if (whisperSupported() && opts.groqKey) return createGroqWhisper(opts);
  return null;
}
