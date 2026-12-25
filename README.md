# StudyAI Web

**Live:** https://aakashpadhiyar.github.io/studyai-web/

<img src="assets/logo.png" alt="StudyAI" width="320">

The web version of [StudyAI](https://aakashpadhiyar.github.io/): upload a book, chat with an AI tutor that answers **from your pages** in **English, हिन्दी or ગુજરાતી**. Everything runs in your browser; your books stay in your browser's storage.

## Features

- **Upload** a PDF, a photo of a page, or a `.txt` file — or paste text.
- **Reads scans and photos** with OCR (Tesseract.js, English + Hindi + Gujarati). PDFs with a broken Indic text layer (common with Hindi/Gujarati books) are detected and OCR'd automatically.
- **Book-anchored tutor** — the same pedagogy as the mobile app: answers only from the book, says so when a topic isn't covered, Socratic questions, a "💡 Quick Check" after explanations, replies in the chosen language.
- **Finds the right pages** — long books are split into passages and the most relevant ones for your question go to the model (TF-IDF); pick a chapter to focus on it. Chapters are auto-detected (`Chapter N`, `अध्याय N`, `પ્રકરણ N`, …).
- **Quick actions** — Summarize, Quiz me, Explain simply. **General Q&A** mode without a book.
- **Voice** — speak your question (browser speech recognition) and listen to answers (speech synthesis), where your browser supports Hindi/Gujarati.
- **History** of chats, English / हिन्दी / ગુજરાતી UI, light and dark themes, works on mobile.

## Run

```bash
node server.js
```

then open http://localhost:8765 (no install, no dependencies — Node 18+). Opening `index.html` directly or using another local server (e.g. `python3 -m http.server`) makes Pollinations answer 403, so chat shows an error — use `node server.js`.

```
index.html
css/style.css
js/i18n.js     UI strings (en / hi / gu)
js/docs.js     PDF text, OCR, chapter detection, passage retrieval
js/ai.js       tutor prompt + free AI providers
js/app.js      library, chats, rendering, voice
assets/        icon.svg (favicon), icon-512.png, logo.svg, logo.png
server.js      local static server + proxy for the Kilo free AI gateway
```

## AI providers (all free, no key)

Tried in order, with automatic fallback:

| Provider | How | Notes |
|---|---|---|
| **Kilo free gateway** — `nvidia/nemotron-3.5-lightning:free`, then `kilo-auto/free` | via `server.js` (`/ai`) or the Cloudflare Worker | Default. About 7 s per reply with the lightning model (the auto-routed model took 40–55 s in tests). The gateway sends no CORS headers, hence the proxy. |
| **Pollinations** | direct from the browser | Fallback. Works from the hosted GitHub Pages site, but answers `403 Missing Turnstile token` from `localhost` / `file://` pages (use `node server.js` there). 1 reply per 45 s per IP, so back-to-back messages wait. |

### GitHub Pages / hosting

The hosted site uses a free Cloudflare Worker (`https://trip-planner-ai.aakashpadhiyar.workers.dev`, shared with Trip Planner) to reach the Kilo gateway, about 3–10 s per reply; if it is down the app falls back to Pollinations (up to ~45 s). To deploy your own Worker, use the one in the [Trip Planner repo](https://github.com/aakashpadhiyar/trip-planner/tree/main/worker) (one Worker serves both apps):

```bash
cd worker && npx wrangler login && npx wrangler deploy
```

Paste the printed URL into `const WORKER = ''` in `js/ai.js`.

## Limits (honest list)

- Books are kept in `localStorage` (~5 MB): about 300,000 characters per book and a handful of books. Move to IndexedDB for a bigger library.
- OCR runs in the browser: slow, first scan downloads ~15 MB of language data, only the first 15 pages of a scanned PDF are read, and mixed Hindi/Gujarati/English pages can get a few wrong characters.
- English, Hindi and Gujarati only (the mobile app lists more languages).
- Answers are AI-generated and can be wrong — check important facts in the book.
- Chat history is stored in your browser only (no accounts, no sync).

## Credits

PDF.js, Tesseract.js, the free Kilo and Pollinations AI gateways. Set in [Anek](https://github.com/EkType/Anek) by Ek Type (SIL OFL), one family across Latin, Devanagari and Gujarati.

## Author

Developed by **aakashpadhiyar** — [aakashpadhiyar.github.io](https://aakashpadhiyar.github.io/)
