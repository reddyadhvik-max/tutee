# Tutee

Tutee is a study app you use by talking. Pip, the study partner, has two modes:

- **Learn.** Pip teaches you a topic out loud in short chunks. Cut in any time by talking ("wait, why?", "give me an example") and Pip stops, answers, then carries on from where it was. Every few chunks it asks a quick check question.
- **Teach.** You explain the topic to Pip. If you use a big word without explaining it, Pip buzzes and asks what it means. When you stop, Pip asks "but why?", wants an example, or repeats your idea back with a mistake for you to catch.

You can study **any topic**: type or say it on the home screen ("What do you want to learn?"), pick a level (Class 6-8, Class 9-12, College, Expert), optionally add a focus ("for JEE", "exam tomorrow") and paste your own notes or a chapter. The demo topics are just suggestions.

A separate judge scores each turn and moves the Understanding meter. At the end you get a Clarity Card: what went well, where you were vague, and three questions to try again later. It works in English, Hindi and 21 more Indian languages.

## Run it locally

With Docker:

```
docker compose up --build
```

Open http://localhost:3000 in Chrome or Edge (use localhost, not a LAN IP: browsers only allow the mic on https or localhost).

Without Docker:

```
cd tutee
python3 -m http.server 8767
```

Then open http://localhost:8767.

No `.env` or API key is needed to start. Keys are optional and typed into Settings in the app (kept in your browser only); `.env.example` lists them for reference. With no key, Pip runs in mock mode, so you can try the whole flow straight away: typed topics are built from a free Wikipedia article (see below), and Pip's replies are scripted. Add `?mute` to the URL if you want Pip's text without its voice.

No key and no account at all: pick **On-device AI** in Settings. It runs the open-source Gemma 2 2B model in the browser with WebLLM (WebGPU, Chrome or Edge). The first use downloads about 1.4 GB once, then it works offline. With a Gemini key, Pip also speaks with Gemini's natural voice in every language, and falls back to the browser voice when the free limit is hit.

Self-checks: `node check.js` (no dependencies). `SPEC_CHECKLIST.md` lists every promised behaviour, where it lives and how it was checked.

Once loaded, the app also works offline in mock mode: a small service worker (`sw.js`) caches the static files. It never caches API calls. On Android Chrome you can "Add to Home screen" (`manifest.webmanifest`).

## Where a lesson comes from

| You have | Outline built from | Shown on screen |
|---|---|---|
| A free key | the LLM: 4-10 ideas depending on how broad the topic is, at your level, language and focus, plus jargon, one real-life hook and 3 related topics. Validated (junk, placeholders, duplicates rejected) | "Outline made by Groq/Gemini" |
| Pasted notes (key or not) | your text only. With a key the LLM is told to use nothing else; without one, each section of your notes becomes an idea. Pip, the checks and the judge use the notes as the reference | "Based on your notes" |
| No key | Wikipedia in the chosen language (an English topic name is matched to the local article through its language link): REST summary + the article's plain text via the MediaWiki API (`origin=*`, no key). Ideas = intro paragraphs and sections, chunk size by level, "fill the gap" checks with keyword answers, jargon = linked concept terms, related = links in the intro | "Based on Wikipedia: <title>" with a link (text CC BY-SA) |
| No key, offline or nothing found | the old generic outline | "Generic outline" |

Outlines are cached in localStorage per language + level + focus + topic (+ a hash of your notes). Demo topics are used as they are when there's no key, or at the default level with no focus.

During Learn, say (or tap) **"go deeper"** and Pip splits the current idea into 2-4 sub-ideas and teaches them next (one more level at most); **"skip"** or **"next"** moves on; any other question, even off the outline, still gets an answer. In Teach, correct points beyond the outline earn credit. The Clarity Card ends with 3 related topics you can tap to start.

**Judge.** Partial credit: the model quotes each claim the student made and marks it right, partly or wrong; the code does the maths (correct = right / (right + wrong), partly counts half each way, at least 2/10 whenever anything right was said, 0 only when nothing was). Quotes that aren't in the student's words are thrown out. Temperature 0.

**Pictures.** Each idea can show one picture from the topic's own Wikipedia article (files on Wikimedia Commons), matched by words in its file name. Only PNG/JPEG/SVG/GIF/WebP files with a plain CC or public-domain licence are kept, each with title, author, licence and a link to its file page. No match means no picture. Cached per topic.

**Voice.** Pip picks the most natural installed voice for the language (Edge "Online (Natural)", Chrome "Google", macOS "Enhanced/Premium", en-IN/hi-IN first); pick another in Settings and press Preview. It speaks sentence by sentence with short pauses, a little slower, with small pitch changes, and says "25%", "°C", "km", "e.g.", "CO2" in words. A downloadable neural voice (Piper/Kokoro) was not added.

## Free keys (no card needed)

- **Groq:** go to console.groq.com, sign in with Google or GitHub, open API Keys and create one. It starts with `gsk_`. If a page ever asks for a card, skip it and use Gemini.
- **Gemini:** go to aistudio.google.com and click Get API key. The free tier needs no billing. Google may use free-tier prompts to improve its products, so don't type in anything private.

Paste the key into Settings (the gear, top right), pick the provider and press **Test connection**. It makes one tiny call and says "Connected" or what went wrong (bad key, free limit reached, no network). If a key stops working mid-session, Tutee switches to mock mode, says why on screen and carries on; save a new key to try again.

## The free stack and its limits

These numbers were checked on 22 Nov 2026. Groq's console page is the final word for your own account.

| Part | What we use | Free limit |
|---|---|---|
| Hosting | GitHub Pages | free for public repos |
| Speech to text | Web Speech API in the browser | free, no key, Chrome/Edge only |
| Speech to text backup | Groq whisper-large-v3-turbo | 20 requests/min, 2,000/day, 7,200 audio seconds/hour |
| Pip and the judge | Groq openai/gpt-oss-20b | 30 requests/min, 1,000/day, 8K tokens/min, 200K tokens/day |
| Backup model | Gemini Flash-Lite (`gemini-flash-lite-latest`) | free tier, no billing; limits shown per project in AI Studio |
| Pip's voice | the browser's speechSynthesis | free, voice depends on the device |
| Topics with no key | Wikipedia REST + MediaWiki API (en/hi) | free, no key; be polite (one search + 2-3 calls per new topic, then cached) |
| Pictures | Wikimedia Commons files used in the Wikipedia article | free, CC/PD only, attribution shown |
| No key or no network | built-in mock | unlimited, runs offline |

Each student turn makes two model calls (Pip plus the judge), about 600-900 tokens, so Groq's free tier covers roughly 500 turns a day.

## Browser support

- **Chrome and Edge** (desktop and Android): full voice, with live transcripts, cut-in and the jargon buzz.
- **Firefox and Safari** have no Web Speech recognition. With a Groq key, Tutee switches to Whisper and you hold the talk button while speaking. Without a key, you type.
- If the mic is blocked, Tutee says so and you can type instead.

## Privacy

Your keys, settings, notes and saved topics stay in your browser (localStorage). There is no Tutee server. Your words and pasted notes go only to the provider you pick (Groq or Gemini), and in Chrome the speech recognition audio goes to the browser's own speech service. In mock mode only the topic name you type goes to Wikipedia (to find the article and its pictures); your notes and spoken turns go nowhere.

## How to reuse for another event

Everything event-specific is in two places, so you don't touch any logic file:

1. **`config.js`**: app name, tagline, persona name (`Pip`), who the persona plays (`learnerRole`, `tutorRole`), default language, feature flags (`learn`, `teach`, `judge`, `whisper`) and colour overrides for the CSS tokens in `style.css` (`--accent`, `--bg`, `--ink`, ...; keep STYLE.md's no orange/amber/yellow rule).
2. **A topic pack in `topics/`**: copy `topics/science.js` (or the small `topics/civic.js`) to e.g. `topics/health.js`, set `id`, `name`, `audience` (goes into the prompt that builds outlines for typed topics) and your topics. Each topic needs a title, a jargon list (what the buzzer listens for) and 3 to 5 outline ideas with `idea`, `explain`, `alt`, `check` and `answer` keywords. Versions in other languages under `i18n` are optional; missing ones fall back to English. Then change the one import line at the top of `config.js`.

Then:
- `node check.js` validates every pack in `topics/` and tells you which field is missing.
- If you add a new `.js` file, add it to `FILES` in `sw.js` (check.js fails if you forget) and bump `VERSION`.
- Rename by hand: `<title>`/`name` in `index.html` and `manifest.webmanifest` (the app sets the visible name from config at load, but the manifest and first paint use these), `icon.svg` if you want a new icon, and this README.
- Pip's fixed spoken lines (per language) are `PHRASES` in `topics.js`. They avoid the persona's name, so they work for any persona; edit them if your event needs a different tone.
- The hero line "What do you want to learn?" and the mode descriptions are in `index.html`. Any "Pip" in the HTML is swapped for your persona name at load.

| File | What it does |
|---|---|
| `config.js` | event settings + which topic pack |
| `topics/*.js` | topic packs |
| `topics.js` | languages, levels, Pip's fixed lines, pack + generated-topic validation |
| `provider.js` | prompts, Groq/Gemini/mock calls, judge maths, error handling, test connection |
| `sources.js` | Wikipedia and pasted notes -> outline, no LLM |
| `images.js` | licensed pictures from the Wikipedia article, with attribution |
| `fixtures/` | saved Wikipedia/Commons replies for `check.js` (no network in tests) |
| `turn.js` | end of turn, noise filter, garbled detection |
| `jargon.js` | the local jargon buzzer |
| `modes/learn.js`, `modes/teach.js`, `modes/card.js` | the two modes and the Clarity Card |
| `asr/` | Web Speech and Groq Whisper adapters |
| `tts.js` | Pip's voice: voice ranking, pauses, numbers in words |
| `app.js` | UI glue |
| `sw.js`, `manifest.webmanifest` | offline cache and install |

## Built by voice

Tutee was built by voice for the Wispr Flow "India Runs on Voice" hackathon: the prompts and the writing were dictated with Wispr Flow rather than typed.
