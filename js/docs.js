// Document handling, all in the browser: PDF text (pdf.js), OCR for scans/photos (Tesseract.js),
// chapter detection (ported from the mobile app's detectChapters) and passage retrieval.
window.Docs = (() => {
  const OCR_LANGS = ['eng', 'hin', 'guj'];
  const OCR_MAX_PAGES = 15;            // scanned PDFs: OCR is slow, cap it
  const CONTEXT_CHARS = 7000;          // mobile app caps book context at 8000 chars
  const fail = code => Object.assign(new Error(code), {code});

  async function ocrWorker(progress) {
    return Tesseract.createWorker(OCR_LANGS, 1, {logger: m => m.status === 'recognizing text' && progress?.({ocr: m.progress})});
  }

  async function pdf(file, progress) {
    // Browsers refuse a cross-origin Worker URL, so start the worker from a blob that imports the CDN script.
    pdfjsLib.GlobalWorkerOptions.workerSrc ||= URL.createObjectURL(new Blob(
      ['importScripts("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js")'], {type: 'text/javascript'}));
    const doc = await pdfjsLib.getDocument({data: await file.arrayBuffer()}).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      pages.push(tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' '));
    }
    const text = pages.join('\n\n');
    // Indian-language PDFs often have a broken text layer (NUL / U+FFFD where conjuncts and matras should be).
    const garbled = (text.match(/[\u0000\uFFFD]/g) || []).length / Math.max(text.length, 1) > 0.01;
    const hasText = text.replace(/\s/g, '').length >= 30 * doc.numPages;
    const clean = t => t.replace(/[\u0000\uFFFD]/g, '');
    if (hasText && !garbled) return {text, pages: doc.numPages, method: 'text'};

    // No usable text layer (scan or garbled): OCR the first pages instead.
    try {
      const n = Math.min(doc.numPages, OCR_MAX_PAGES), worker = await ocrWorker(progress), out = [];
      try {
        for (let i = 1; i <= n; i++) {
          progress?.({scan: i, total: n});
          const page = await doc.getPage(i), vp = page.getViewport({scale: 2});
          const canvas = Object.assign(document.createElement('canvas'), {width: vp.width, height: vp.height});
          await page.render({canvasContext: canvas.getContext('2d'), viewport: vp}).promise;
          out.push((await worker.recognize(canvas)).data.text);
        }
      } finally { await worker.terminate(); }
      return {text: out.join('\n\n'), pages: doc.numPages, method: 'ocr', ocrPages: n};
    } catch (e) {
      if (hasText) return {text: clean(text), pages: doc.numPages, method: 'text'}; // OCR unavailable: keep what we have
      throw e;
    }
  }

  async function image(file, progress) {
    progress?.({scan: 1, total: 1});
    const worker = await ocrWorker(progress);
    try { return {text: (await worker.recognize(file)).data.text, pages: 1, method: 'ocr'}; }
    finally { await worker.terminate(); }
  }

  async function extract(file, progress) {
    const name = file.name.toLowerCase();
    if (file.type === 'application/pdf' || name.endsWith('.pdf')) return pdf(file, progress);
    if (file.type.startsWith('image/')) return image(file, progress);
    if (file.type.startsWith('text/') || /\.(txt|md)$/.test(name)) return {text: await file.text(), pages: 1, method: 'text'};
    throw fail('unsupported');
  }

  // Same patterns as the mobile app (English, Hindi अध्याय, Gujarati પ્રકરણ).
  const CHAPTER_RE = [
    /^chapter\s+(\d+|[ivxlcdm]+)[:\s.-]*(.*)/i, /^(\d{1,3})\.\s+(\S.{2,70})$/, /^section\s+(\d+)[:\s-]*(.*)/i,
    /^unit\s+(\d+)[:\s-]*(.*)/i, /^part\s+(\d+|[ivxlcdm]+)[:\s-]*(.*)/i, /^अध्याय\s+(\d+)[:\s-]*(.*)/, /^પ્રકરણ\s+(\d+)[:\s-]*(.*)/,
  ];
  function chapters(text) {
    const found = [];
    let pos = 0;
    for (const line of text.split('\n')) {
      const s = line.trim();
      if (s.length < 90) for (const re of CHAPTER_RE) {
        const m = s.match(re);
        if (m) { found.push({title: s.slice(0, 70), start: pos}); break; }
      }
      pos += line.length + 1;
    }
    if (found.length >= 2 && found.length <= 80) return found;
    // No usable headings: split into ~25 evenly sized sections.
    const size = Math.max(2000, Math.ceil(text.length / 25)), out = [];
    for (let i = 0; i * size < text.length; i++) out.push({title: `Section ${i + 1}`, start: i * size});
    return out;
  }

  const words = s => (s.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) || []);

  // Pick the passages most relevant to the question (simple TF-IDF over ~1000-char chunks),
  // optionally limited to one chapter. Falls back to the start of the range when nothing matches.
  function pickContext(book, query, chapterIdx = -1) {
    const ch = book.chapters, c = chapterIdx >= 0 ? ch[chapterIdx] : null;
    const range = book.text.slice(c ? c.start : 0, c ? (ch[chapterIdx + 1]?.start ?? book.text.length) : book.text.length);
    if (range.length <= CONTEXT_CHARS) return range;

    const chunks = [];
    let cur = '';
    for (const para of range.split(/\n+/)) {
      if (cur.length + para.length > 1000 && cur) { chunks.push(cur); cur = ''; }
      cur += para + '\n';
    }
    if (cur) chunks.push(cur);

    const q = [...new Set(words(query))];
    const tok = chunks.map(words);
    const df = {};
    tok.forEach(t => new Set(t).forEach(w => df[w] = (df[w] || 0) + 1));
    const scored = chunks.map((text, i) => {
      const tf = {};
      tok[i].forEach(w => tf[w] = (tf[w] || 0) + 1);
      return {i, text, score: q.reduce((s, w) => s + (tf[w] ? (1 + Math.log(tf[w])) * Math.log(1 + chunks.length / df[w]) : 0), 0)};
    });
    const best = scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    const pick = [];
    let size = 0;
    for (const x of best.length ? best : scored) {
      if (size + x.text.length > CONTEXT_CHARS) break;
      pick.push(x); size += x.text.length;
    }
    return pick.sort((a, b) => a.i - b.i).map(x => x.text).join('\n…\n');
  }

  // Title: first short non-empty line of the text, else the file name.
  function title(text, filename) {
    const first = text.split('\n').map(s => s.trim()).find(s => s.length >= 4 && s.length <= 80);
    return first || filename?.replace(/\.[^.]+$/, '') || 'Untitled';
  }

  return {extract, chapters, pickContext, title};
})();
