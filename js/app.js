(() => {
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const MAX_CHARS = 300000;   // per book; ponytail: localStorage is ~5 MB, move books to IndexedDB for more
  const SPEECH_LANG = {en: 'en-IN', hi: 'hi-IN', gu: 'gu-IN'};

  // ---------- state (persisted in localStorage) ----------
  const read = (k, def) => { try { return JSON.parse(localStorage.getItem('studyai.' + k)) ?? def; } catch { return def; } };
  const browserLang = navigator.language.slice(0, 2);
  const S = {
    lang: read('lang', ['hi', 'gu'].includes(browserLang) ? browserLang : 'en'),
    theme: read('theme', matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'),
    books: read('books', []),
    sessions: read('sessions', []),
    cur: null,       // open chat session (added to S.sessions on its first message)
    busy: false,
  };
  const save = k => { try { localStorage.setItem('studyai.' + k, JSON.stringify(S[k])); return true; } catch { toast(t('storageFull')); return false; } };

  const t = (k, v = {}) => (I18N[S.lang][k] ?? I18N.en[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => v[n] ?? '');
  t.raw = k => I18N[S.lang][k] ?? I18N.en[k];
  const book = id => S.books.find(b => b.id === id);
  const uid = () => crypto.randomUUID?.() ?? String(Date.now() + Math.random());

  const icon = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const delBtn = (kind, id) => `<button class="x" data-del-${kind}="${id}" title="${esc(t('remove'))}" aria-label="${esc(t('remove'))}">${icon('x')}</button>`;

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
  }

  // ---------- language & theme ----------
  function applyI18n() {
    document.documentElement.lang = S.lang;
    document.querySelectorAll('[data-i18n]').forEach(e => e.textContent = t(e.dataset.i18n));
    document.querySelectorAll('[data-i18n-placeholder]').forEach(e => e.placeholder = t(e.dataset.i18nPlaceholder));
    document.querySelectorAll('[data-i18n-title]').forEach(e => { e.title = t(e.dataset.i18nTitle); e.setAttribute('aria-label', e.title); });
    document.querySelectorAll('#langs [data-lang]').forEach(b => { const on = b.dataset.lang === S.lang; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    renderExample(0);
    $('#input').placeholder = t(S.cur?.bookId ? 'chatPh' : 'chatPhGeneral');
    render();
  }
  function applyTheme() { document.documentElement.dataset.theme = S.theme; }

  // ---------- markdown (escape first, then a small safe subset) ----------
  function md(src) {
    const code = [];
    let s = esc(String(src).replace(/\u0000/g, '')).replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, c) => `\u0000${code.push(c.trim()) - 1}\u0000`);
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1<em>$2</em>');
    let html = '', list = null, para = [];
    const flush = () => { if (para.length) html += `<p>${para.join('<br>')}</p>`; para = []; };
    const close = () => { if (list) html += `</${list}>`; list = null; };
    for (const line of s.split('\n')) {
      let m;
      if (!line.trim()) { flush(); close(); }
      else if ((m = line.match(/^\s*#{1,4}\s+(.*)/))) { flush(); close(); html += `<h4>${m[1]}</h4>`; }
      else if ((m = line.match(/^\s*(?:[-*•])\s+(.*)/))) { flush(); if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += `<li>${m[1]}</li>`; }
      else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { flush(); if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; } html += `<li>${m[1]}</li>`; }
      else { close(); para.push(line); }
    }
    flush(); close();
    return html.replace(/\u0000(\d+)\u0000/g, (_, i) => `<pre><code>${code[i]}</code></pre>`);
  }

  // ---------- rendering ----------
  const sessionBook = s => book(s.bookId);
  const stamp = s => s.updatedAt || s.createdAt;

  function renderSidebar() {
    $('#books').innerHTML = S.books.map(b => `<li class="${S.cur?.bookId === b.id ? 'on' : ''}"><button class="open" data-book="${b.id}">${esc(b.title)}</button>${delBtn('book', b.id)}</li>`).join('')
      || `<li class="empty">${esc(t('noBooks'))}</li>`;
    const sessions = [...S.sessions].sort((a, b) => stamp(b) - stamp(a));
    $('#sessions').innerHTML = sessions.map(s => {
      const first = s.messages.find(m => m.role === 'user')?.content || '';
      return `<li class="${S.cur?.id === s.id ? 'on' : ''}"><button class="open" data-session="${s.id}">${esc(sessionBook(s)?.title || t('generalQa'))}<small>${esc(first)}</small></button>${delBtn('session', s.id)}</li>`;
    }).join('') || `<li class="empty">${esc(t('noHistory'))}</li>`;
  }

  function renderHome() {
    $('#shelf').hidden = !S.books.length;
    $('#cards').innerHTML = S.books.map(b => `<article class="card"><button class="open" data-book="${b.id}"><span class="label"><b>${esc(b.title)}</b><small>${esc(t('sections', {n: b.chapters.length}).replace(/^1 sections$/, '1 section'))}${b.pages > 1 ? `, ${b.pages} p` : ''}</small></span></button>${delBtn('book', b.id)}</article>`).join('');
  }

  // Example page on the home screen: the line that answers the question gets marked. Prepared answers, no AI call.
  function renderExample(pick) {
    const ex = t.raw('example'), [, line, answer] = ex.qa[pick], out = $('#exAnswer');
    $('#exTitle').textContent = ex.title;
    $('#exText').innerHTML = ex.lines.map(l => `<span>${esc(l)}</span>`).join(' ');
    $('#exQs').innerHTML = ex.qa.map(([q], i) => `<button type="button" data-ex="${i}" aria-pressed="${i === pick}">${esc(q)}</button>`).join('');
    out.textContent = answer;
    out.classList.remove('in'); void out.offsetWidth; out.classList.add('in'); // restart the reveal, and commit the unmarked state first
    $('#exText').children[line]?.classList.add('on');
  }

  function renderMsgs(extra = '') {
    const s = S.cur, b = s && sessionBook(s);
    const quick = [['qSummarize', 'pSummarize'], ['qQuiz', 'pQuiz'], ['qSimple', 'pSimple']];
    $('#quick').innerHTML = quick.map(([l, p]) => `<button type="button" data-q="${p}">${esc(t(l))}</button>`).join('');
    $('#msgs').innerHTML = (s.messages.length ? s.messages.map((m, i) => m.role === 'user'
      ? `<div class="msg user">${esc(m.content)}</div>`
      : `<div class="msg ai">${md(m.content)}<button class="speak" data-speak="${i}" title="${esc(t('speak'))}" type="button">${icon('listen')}${esc(t('speak'))}</button></div>`).join('')
      : `<div class="welcome"><p>${esc(b ? t('welcomeBook', {title: b.title}) : t('welcomeGeneral'))}</p></div>`) + extra;
    const box = $('#msgs');
    box.scrollTop = box.scrollHeight;
  }

  function renderTop() {
    const b = S.cur && sessionBook(S.cur), sel = $('#chapter');
    $('#title').textContent = S.cur ? (b?.title || t('generalQa')) : 'StudyAI';
    $('#newChat').hidden = !S.cur;
    sel.hidden = !b;
    if (b) {
      sel.innerHTML = `<option value="-1">${esc(t('wholeBook'))}</option>` + b.chapters.map((c, i) => `<option value="${i}">${esc(c.title)}</option>`).join('');
      sel.value = S.cur.chapter ?? -1;
    }
    $('#input').placeholder = t(b ? 'chatPh' : 'chatPhGeneral');
  }

  function render() {
    $('#home').hidden = !!S.cur;
    $('#chat').hidden = !S.cur;
    document.body.classList.toggle('at-home', !S.cur);
    renderTop(); renderSidebar();
    if (S.cur) renderMsgs(); else renderHome();
  }

  function menu(open) {
    $('#side').classList.toggle('open', open);
    $('#scrim').hidden = !open;
    $('#menu').setAttribute('aria-expanded', open);
  }

  // ---------- chat ----------
  function openChat(bookId, sessionId) {
    S.cur = (sessionId && S.sessions.find(s => s.id === sessionId))
      || {id: uid(), bookId: bookId || null, messages: [], chapter: -1, createdAt: Date.now()};
    menu(false);
    render();
    $('#input').focus();
  }
  const goHome = () => { S.cur = null; render(); };

  function setBusy(on, label = '') {
    S.busy = on;
    $('#sendBtn').disabled = on;
    return on ? renderMsgs(`<div class="msg ai typing"><span id="typingText">${esc(label || t('thinking'))}</span></div>`) : null;
  }

  async function ask() {
    const s = S.cur, b = sessionBook(s);
    setBusy(true);
    try {
      const lastQ = s.messages.filter(m => m.role === 'user').slice(-2).map(m => m.content).join(' ');
      const ctx = b ? Docs.pickContext(b, lastQ, s.chapter) : '';
      const system = AI.buildSystemPrompt({title: b?.title, context: ctx, lang: S.lang, chapter: s.chapter >= 0 ? b?.chapters[s.chapter]?.title : null});
      const reply = await AI.chat([{role: 'system', content: system}, ...s.messages.slice(-20)],
        sec => { const el = $('#typingText'); if (el) el.textContent = `${t('thinking')} (${sec}s)`; });
      s.messages.push({role: 'assistant', content: reply});
      s.updatedAt = Date.now();
      if (!S.sessions.includes(s)) S.sessions.push(s);
      save('sessions');
      setBusy(false); renderMsgs(); renderSidebar();
    } catch (e) {
      setBusy(false);
      renderMsgs(`<div class="msg ai err"><span>${esc(e.message)}</span><button class="btn" id="retry">${esc(t('retry'))}</button></div>`);
      $('#retry').onclick = ask;
    }
  }

  function send(text) {
    text = text.trim();
    if (!text || S.busy || !S.cur) return;
    S.cur.messages.push({role: 'user', content: text});
    $('#input').value = ''; autosize();
    ask();
  }

  // ---------- library ----------
  function progress(p) {
    const box = $('#progress');
    box.hidden = !p;
    if (!p) return;
    $('#bar').style.transform = `scaleX(${p.frac ?? 0})`;
    $('#progressText').textContent = p.msg;
  }

  function addBook(title, text, pages) {
    text = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (text.length > MAX_CHARS) { text = text.slice(0, MAX_CHARS); toast(t('truncated', {n: MAX_CHARS.toLocaleString()})); }
    const b = {id: uid(), title: title.slice(0, 80), text, pages, chapters: Docs.chapters(text), createdAt: Date.now()};
    S.books.unshift(b);
    if (!save('books')) { S.books.shift(); return; }
    openChat(b.id);
  }

  async function handleFile(f) {
    if (!f || S.busy) return;
    if (f.size > 25e6) return toast(t('fileTooBig'));
    progress({msg: t('reading', {name: f.name}), frac: .05});
    try {
      let scan = null; // latest {n,total}; Tesseract then reports per-page fractions
      const r = await Docs.extract(f, p => {
        if (p.scan) { scan = p; progress({msg: t('scanning', {n: p.scan, total: p.total}), frac: (p.scan - 1) / p.total}); }
        else if (scan && p.ocr != null) progress({msg: t('scanning', {n: scan.scan, total: scan.total}), frac: (scan.scan - 1 + p.ocr) / scan.total});
      });
      if (r.text.replace(/\s/g, '').length < 20) throw Object.assign(new Error('noText'), {code: 'noText'});
      addBook(f.name.replace(/\.[^.]+$/, ''), r.text, r.pages);
    } catch (e) {
      console.error(e);
      toast(['unsupported', 'noText'].includes(e.code) ? t(e.code) : `${e.message}`);
    } finally { progress(null); $('#file').value = ''; }
  }

  // ---------- voice ----------
  const SR = window['SpeechRecognition'] || window['webkitSpeechRecognition'];
  let rec = null;
  function toggleMic() {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = SPEECH_LANG[S.lang]; rec.interimResults = true;
    const base = $('#input').value ? $('#input').value + ' ' : '';
    rec.onresult = e => { $('#input').value = base + [...e.results].map(r => r[0].transcript).join(''); autosize(); };
    rec.onend = rec.onerror = () => { rec = null; $('#mic').classList.remove('rec'); };
    $('#mic').classList.add('rec');
    rec.start();
  }
  function speak(i) {
    speechSynthesis.cancel();
    const plain = S.cur.messages[i].content.replace(/[*#`_>-]/g, ' ');
    const u = new SpeechSynthesisUtterance(plain);
    u.lang = SPEECH_LANG[S.lang];
    speechSynthesis.speak(u);
  }

  // ---------- events ----------
  function autosize() { const i = $('#input'); i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight, 160) + 'px'; }
  const pickFile = () => $('#file').click();

  $('#file').onchange = e => handleFile(e.target.files[0]);
  $('#addBook').onclick = () => { goHome(); menu(false); pickFile(); };
  $('#newGeneral').onclick = () => openChat(null);
  $('#newChat').onclick = () => openChat(S.cur?.bookId);
  $('.brand').onclick = e => { e.preventDefault(); goHome(); menu(false); };
  $('#menu').onclick = () => { menu(true); $('.brand').focus(); };
  $('#scrim').onclick = () => menu(false);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#side').classList.contains('open')) { menu(false); $('#menu').focus(); } });
  $('#exQs').onclick = e => { const i = e.target.dataset.ex; if (i) { renderExample(+i); $(`[data-ex="${i}"]`).focus(); } };
  $('#exUse').onclick = () => { const ex = t.raw('example'); addBook(ex.title, `${ex.title}\n\n${ex.lines.join(' ')}`, 1); };
  $('#drop').addEventListener('keydown', e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), pickFile()));
  ['dragover', 'dragenter'].forEach(ev => $('#drop').addEventListener(ev, e => { e.preventDefault(); $('#drop').classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => $('#drop').addEventListener(ev, () => $('#drop').classList.remove('over')));
  $('#drop').addEventListener('drop', e => { e.preventDefault(); handleFile(e.dataTransfer.files[0]); });
  $('#pasteAdd').onclick = () => {
    const text = $('#pasteText').value;
    if (text.trim().length < 20) return toast(t('noText'));
    addBook($('#pasteTitle').value.trim() || Docs.title(text), text, 1);
    $('#pasteText').value = $('#pasteTitle').value = '';
  };

  $('#langs').onclick = e => {
    if (e.target.dataset.lang) { S.lang = e.target.dataset.lang; save('lang'); applyI18n(); }
    if (e.target.id === 'themeBtn') { S.theme = S.theme === 'dark' ? 'light' : 'dark'; save('theme'); applyTheme(); }
  };
  $('#chapter').onchange = e => { S.cur.chapter = +e.target.value; if (S.sessions.includes(S.cur)) save('sessions'); };
  $('#composer').onsubmit = e => { e.preventDefault(); send($('#input').value); };
  $('#input').addEventListener('input', autosize);
  $('#input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($('#input').value); } });
  $('#quick').onclick = e => e.target.dataset.q && send(t(e.target.dataset.q));
  $('#msgs').onclick = e => e.target.dataset.speak && speak(+e.target.dataset.speak);
  if (SR) { $('#mic').hidden = false; $('#mic').onclick = toggleMic; }

  // sidebar + cards (delegated)
  document.addEventListener('click', e => {
    const delBook = e.target.closest('[data-del-book]'), delSession = e.target.closest('[data-del-session]');
    if (delBook) {
      e.stopPropagation();
      const id = delBook.dataset.delBook;
      S.books = S.books.filter(b => b.id !== id);
      S.sessions = S.sessions.filter(s => s.bookId !== id);
      if (S.cur?.bookId === id) S.cur = null;
      save('books'); save('sessions'); render();
    } else if (delSession) {
      e.stopPropagation();
      const id = delSession.dataset.delSession;
      S.sessions = S.sessions.filter(s => s.id !== id);
      if (S.cur?.id === id) S.cur = null;
      save('sessions'); render();
    } else {
      const bk = e.target.closest('[data-book]'), ss = e.target.closest('[data-session]');
      if (bk) openChat(bk.dataset.book);
      else if (ss) openChat(null, ss.dataset.session);
    }
  });

  applyTheme(); applyI18n();
})();
