// Minimal Gemini client. The key lives in this browser's localStorage and is sent only to Google.
(function () {
  const API = 'https://generativelanguage.googleapis.com/v1beta/';
  const FALLBACK = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-latest'];
  const K = { key: 'terlipupkin.key', model: 'terlipupkin.model', list: 'terlipupkin.models' };
  const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };

  const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  // Flash-Lite first: its free daily quota is far larger than Flash's
  const rank = (n) => (/lite/.test(n) ? 100 : 0) + ver(n) - (/preview|exp/.test(n) ? 0.05 : 0);

  function list() { try { return JSON.parse(get(K.list)) || []; } catch { return []; } }

  async function call(path, key, body) {
    let r;
    try {
      r = await fetch(API + path, {
        method: body ? 'POST' : 'GET',
        headers: Object.assign({ 'x-goog-api-key': key }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
    } catch (e) {
      throw Object.assign(new Error(e.name === 'TimeoutError' ? 'Gemini не ответил за минуту. Попробуйте ещё раз.' : 'Нет связи с Gemini. Проверьте интернет.'), { status: 0 });
    }
    const data = await r.json().catch(() => ({}));
    if (r.ok) return data;
    const msg = (data.error && data.error.message) || '';
    const badKey = r.status === 401 || r.status === 403 || /api key/i.test(msg);
    const text = badKey ? 'Gemini не принял ключ. Проверьте его в настройках.'
      : r.status === 429 ? 'Бесплатный лимит Gemini пока исчерпан. Подождите минуту или бросьте кубик.'
      : r.status >= 500 ? 'Gemini перегружен. Попробуйте чуть позже.'
      : 'Gemini вернул ошибку: ' + (msg || r.status);
    throw Object.assign(new Error(text), { status: r.status, badKey });
  }

  async function connect(key) {
    const names = [];
    let token = '';
    do {
      const d = await call('models?pageSize=1000' + (token ? '&pageToken=' + encodeURIComponent(token) : ''), key);
      (d.models || []).forEach((m) => {
        const n = m.name.replace('models/', '');
        if ((m.supportedGenerationMethods || []).includes('generateContent') && /^gemini-[\d.]+-flash/.test(n) &&
            !/image|tts|audio|live|robotics|computer|-\d{3}$|\d{2}-\d{4}/.test(n)) names.push(n);
      });
      token = d.nextPageToken;
    } while (token);
    names.sort((a, b) => rank(b) - rank(a));
    set(K.key, key);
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
    const key = get(K.key);
    const chain = [...new Set([get(K.model), ...list().slice(0, 4), ...FALLBACK].filter(Boolean))];
    let err;
    for (const model of chain) {
      try {
        const d = await call(`models/${encodeURIComponent(model)}:generateContent`, key, {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        });
        const c = (d.candidates || [])[0];
        const text = ((c && c.content && c.content.parts) || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
        if (!text) throw new Error('Gemini не стал отвечать на это. Измените пожелание или текст полей.');
        return parse(text);
      } catch (e) {
        // Keep the quota error: it explains more than a later "model not found"
        if (!err || err.status !== 429) err = e;
        // Try the next model only when this one is missing, exhausted or overloaded
        if (e.badKey || !(e.status === 404 || e.status === 429 || e.status >= 500)) throw e;
      }
    }
    throw err;
  }

  TP.ai = {
    connect, json, list,
    ready: () => !!get(K.key),
    key: () => get(K.key),
    forget: () => { set(K.key, ''); set(K.list, ''); set(K.model, ''); },
    model: (v) => v === undefined ? get(K.model) : set(K.model, v),
  };
})();
