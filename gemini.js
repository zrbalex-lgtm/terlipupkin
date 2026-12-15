// Gemini client. Requests go through the Supabase edge function "terlipupkin-ai", which holds the API key.
// This browser stores only the home code that unlocks it.
(function () {
  const API = 'https://opufwbpkuofxhfmlqhqq.supabase.co/functions/v1/terlipupkin-ai';
  const FALLBACK = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-latest'];
  const K = { code: 'terlipupkin.code', model: 'terlipupkin.model', list: 'terlipupkin.models' };
  const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };

  const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  // Flash-Lite first: its free daily quota is far larger than Flash's
  const rank = (n) => (/lite/.test(n) ? 100 : 0) + ver(n) - (/preview|exp/.test(n) ? 0.05 : 0);

  function list() { try { return JSON.parse(get(K.list)) || []; } catch { return []; } }

  async function call(code, body) {
    let r;
    try {
      r = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ code }, body)),
        signal: AbortSignal.timeout(60000),
      });
    } catch (e) {
      throw Object.assign(new Error(e.name === 'TimeoutError' ? 'Gemini не ответил за минуту. Попробуйте ещё раз.' : 'Нет связи с сервером. Проверьте интернет.'), { status: 0 });
    }
    const data = await r.json().catch(() => ({}));
    if (r.ok) return data;
    const err = data.error || {}, msg = err.message || '';
    // "reason" is set by our edge function; everything else comes from Gemini itself
    if (err.reason) throw Object.assign(new Error(msg), { status: 0, ask: err.reason === 'bad' });
    const badKey = r.status === 401 || r.status === 403 || /api key/i.test(msg);
    const text = badKey ? 'Gemini не принял ключ. Проверьте его в Supabase: схема terlipupkin, таблица settings.'
      : r.status === 429 ? 'Бесплатный лимит Gemini пока исчерпан. Подождите минуту или бросьте кубик.'
      : r.status >= 500 ? 'Gemini перегружен. Попробуйте чуть позже.'
      : 'Gemini вернул ошибку: ' + (msg || r.status);
    throw Object.assign(new Error(text), { status: badKey ? 0 : r.status });
  }

  async function connect(code) {
    const d = await call(code, { action: 'models' });
    const names = (d.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace('models/', ''))
      .filter((n) => /^gemini-[\d.]+-flash/.test(n) && !/image|tts|audio|live|robotics|computer|-\d{3}$|\d{2}-\d{4}/.test(n));
    names.sort((a, b) => rank(b) - rank(a));
    set(K.code, code);
    set(K.list, JSON.stringify(names));
    return names;
  }

  function parse(text) {
    const t = text.replace(/^\s*```(?:json)?|```\s*$/g, '');
    try { return JSON.parse(t); } catch {}
    const m = t.match(/[[{][\s\S]*[\]}]/);
    try { return JSON.parse(m[0]); } catch { throw new Error('Gemini ответил неразборчиво. Попробуйте ещё раз.'); }
  }

  async function json(prompt) {
    const code = get(K.code);
    const chain = [...new Set([get(K.model), ...list().slice(0, 4), ...FALLBACK].filter(Boolean))];
    let err;
    for (const model of chain) {
      try {
        const d = await call(code, { action: 'generate', model, prompt });
        const c = (d.candidates || [])[0];
        const text = ((c && c.content && c.content.parts) || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
        if (!text) throw new Error('Gemini не стал отвечать на это. Измените пожелание или текст полей.');
        return parse(text);
      } catch (e) {
        // Keep the quota error: it explains more than a later "model not found"
        if (!err || err.status !== 429) err = e;
        // Try the next model only when this one is missing, exhausted or overloaded
        if (!(e.status === 404 || e.status === 429 || e.status >= 500)) throw e;
      }
    }
    throw err;
  }

  set('terlipupkin.key', ''); // drop the key saved by the first version of the page

  TP.ai = {
    connect, json, list,
    ready: () => !!get(K.code),
    forget: () => { set(K.code, ''); set(K.list, ''); set(K.model, ''); },
    model: (v) => v === undefined ? get(K.model) : set(K.model, v),
  };
})();
