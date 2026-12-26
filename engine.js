// Motor del catalogador de bots.
// Simula los 6 bots de Deriv (Rise/Fall de 1 minuto, entrada al inicio de cada vela)
// con los mismos indicadores que usa Deriv Bot (EMA, RSI de Wilder, Bollinger 20/2).
// Funciona en el navegador (window.Engine) y en Node (module.exports) para pruebas.
(function (root) {
  const MIN = 60;
  const color = c => (c.close > c.open ? 'G' : c.close < c.open ? 'R' : 'D');

  // ---- Indicadores sobre la serie de cierres, en forma acumulada ----
  // Devuelve, para cada índice t, el estado DESPUÉS de procesar closes[0..t].
  function emaPrefix(v, p) {
    const k = 2 / (p + 1), out = new Array(v.length).fill(NaN);
    if (v.length < p) return out;
    let e = v.slice(0, p).reduce((a, b) => a + b, 0) / p;
    out[p - 1] = e;
    for (let t = p; t < v.length; t++) { e = (v[t] - e) * k + e; out[t] = e; }
    return out;
  }
  function rsiPrefix(v, p) {
    const g = new Array(v.length).fill(NaN), l = new Array(v.length).fill(NaN);
    if (v.length <= p) return { g, l };
    let ag = 0, al = 0;
    for (let t = 1; t <= p; t++) { const d = v[t] - v[t - 1]; ag += d > 0 ? d : 0; al += d < 0 ? -d : 0; }
    ag /= p; al /= p; g[p] = ag; l[p] = al;
    for (let t = p + 1; t < v.length; t++) { const d = v[t] - v[t - 1]; ag = (ag * (p - 1) + (d > 0 ? d : 0)) / p; al = (al * (p - 1) + (d < 0 ? -d : 0)) / p; g[t] = ag; l[t] = al; }
    return { g, l };
  }
  const rsiVal = (ag, al) => (ag === 0 ? 0 : al === 0 ? 100 : 100 - 100 / (1 + ag / al));

  // Indicadores tal como los ve el bot al empezar la vela t:
  // cierres de las velas anteriores + el precio de apertura de la vela t.
  function makeReader(candles) {
    const cl = candles.map(c => c.close);
    const e9 = emaPrefix(cl, 9), e21 = emaPrefix(cl, 21), rs = rsiPrefix(cl, 14);
    return function at(t, price) {
      if (t < 30) return null;
      const p = price, k9 = 2 / 10, k21 = 2 / 22;
      const ema9 = (p - e9[t - 1]) * k9 + e9[t - 1];
      const ema21 = (p - e21[t - 1]) * k21 + e21[t - 1];
      const d = p - cl[t - 1];
      const ag = (rs.g[t - 1] * 13 + (d > 0 ? d : 0)) / 14, al = (rs.l[t - 1] * 13 + (d < 0 ? -d : 0)) / 14;
      const rsi = rsiVal(ag, al);
      const w = cl.slice(t - 19, t).concat(p), mean = w.reduce((a, b) => a + b, 0) / 20;
      const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / 20);
      const up = mean + 2 * sd, lo = mean - 2 * sd;
      const fuerza = Math.abs(ema9 - ema21) / Math.max(up - lo, 1e-9);
      const cols = [color(candles[t - 1]), color(candles[t - 2]), color(candles[t - 3])];
      return { price: p, ema9, ema21, rsi, up, lo, fuerza, cols };
    };
  }

  // ---- Reglas de cada bot (devuelven 'G' sube, 'R' baja o null) ----
  const tendencia = x => (x.ema9 > x.ema21 && x.rsi > 50 && x.rsi < 70 ? 'G' : x.ema9 < x.ema21 && x.rsi < 50 && x.rsi > 30 ? 'R' : null);
  const rebote = x => (x.price >= x.up && x.rsi > 60 ? 'R' : x.price <= x.lo && x.rsi < 40 ? 'G' : null);
  const tres = (x, c) => x.cols.every(k => k === c);

  const STRATEGIES = [
    { id: 'tendencia', name: 'Tendencia EMA + RSI', file: 'bot_tendencia.xml', for: 'tendencia',
      desc: 'Compra a favor de la tendencia: EMA 9 sobre EMA 21 con RSI entre 50 y 70 (o al revés para bajar).', rule: tendencia },
    { id: 'rebote', name: 'Rebote Bollinger', file: 'bot_rebote.xml', for: 'lateral',
      desc: 'Apuesta al rebote cuando el precio toca una banda de Bollinger con RSI sobre 60 o bajo 40.', rule: rebote },
    { id: 'lector', name: 'Lector de mercado', file: 'bot_lector.xml', for: 'ambos',
      desc: 'Si hay tendencia (fuerza ≥ 0,15) usa Tendencia; si está lateral (fuerza ≤ 0,10) usa Rebote; si no, espera.',
      rule: x => (x.fuerza >= 0.15 ? tendencia(x) : x.fuerza <= 0.10 ? rebote(x) : null) },
    { id: 'impulso', name: 'Impulso 3 velas', file: 'bot_impulso.xml', for: 'tendencia',
      desc: 'Tras 3 velas seguidas del mismo color, entra en esa misma dirección.', rule: x => (tres(x, 'G') ? 'G' : tres(x, 'R') ? 'R' : null) },
    { id: 'reversion', name: 'Reversión 3 velas', file: 'bot_reversion.xml', for: 'lateral',
      desc: 'Tras 3 velas seguidas del mismo color, entra en la dirección contraria.', rule: x => (tres(x, 'G') ? 'R' : tres(x, 'R') ? 'G' : null) },
    { id: 'rsiext', name: 'RSI extremos', file: 'bot_rsiext.xml', for: 'lateral',
      desc: 'Compra si el RSI baja de 30 y vende si sube de 70.', rule: x => (x.rsi < 30 ? 'G' : x.rsi > 70 ? 'R' : null) },
  ];

  // ---- Estadística: probabilidad de que el acierto real supere el de equilibrio ----
  function lgamma(z) { const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]; z -= 1; let x = c[0]; for (let i = 1; i < 9; i++) x += c[i] / (z + i); const t = z + 7.5; return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x); }
  function probAbove(w, l, be) { const a = w + 1, b = l + 1, lb = lgamma(a) + lgamma(b) - lgamma(a + b), N = 2000; let tot = 0, up = 0; for (let k = 1; k < N; k++) { const p = k / N, d = Math.exp((a - 1) * Math.log(p) + (b - 1) * Math.log(1 - p) - lb); tot += d; if (p > be) up += d; } return tot ? up / tot : 0; }

  function verdict(n, prob) {
    if (n < 30) return { id: 'pocos', label: 'Pocos datos' };
    if (prob >= 0.95) return { id: 'usar', label: 'Funcionando' };
    if (prob <= 0.25) return { id: 'no', label: 'No usar' };
    return { id: 'obs', label: 'Observar' };
  }

  // candles: velas de 1 minuto ordenadas (incluida la que se está formando al final)
  // nowEpoch: hora del servidor; windowMin: minutos a catalogar; r: pago (0.95)
  function analyze(candles, nowEpoch, windowMin, r) {
    const closedUntil = Math.floor(nowEpoch / MIN) * MIN;
    const closed = candles.filter(c => c.epoch < closedUntil);
    const forming = candles.find(c => c.epoch === closedUntil) || null;
    const all = forming ? closed.concat(forming) : closed;
    const read = makeReader(all);
    const be = 1 / (1 + r), from = closedUntil - windowMin * MIN;
    const out = STRATEGIES.map(s => ({ s, res: [] }));
    for (let t = 30; t < closed.length; t++) {
      if (closed[t].epoch < from) continue;
      const x = read(t, closed[t].open);
      if (!x) continue;
      for (const o of out) { const d = o.s.rule(x); if (d) o.res.push({ at: closed[t].epoch, dir: d, win: color(closed[t]) === d }); }
    }
    // Lectura en vivo
    let now = null, preview = null;
    if (forming && closed.length > 30) {
      now = read(all.length - 1, forming.open);            // la señal real de la vela que acaba de abrir
      const fake = all.concat({ epoch: closedUntil + MIN, open: forming.close, close: forming.close });
      preview = makeReader(fake)(fake.length - 1, forming.close); // probable señal para la próxima vela
    }
    for (const o of out) {
      const n = o.res.length, w = o.res.filter(x => x.win).length;
      o.n = n; o.w = w; o.pct = n ? w / n : NaN;
      o.profit = w * r - (n - w);
      o.prob = n ? probAbove(w, n - w, be) : NaN;
      o.v = verdict(n, o.prob);
      o.sigNow = now ? o.s.rule(now) : null;
      o.sigNext = preview ? o.s.rule(preview) : null;
    }
    // Tipo de mercado al abrir la vela actual: no cambia hasta la siguiente vela.
    const mode = now ? (now.fuerza >= 0.15 ? 'tendencia' : now.fuerza <= 0.10 ? 'lateral' : 'indefinido') : null;
    return { rows: out, be, read: preview, mode, closedUntil };
  }


  // ---- Operaciones por segundos (mercados 1s: un precio por segundo) ----
  // ticks: [{epoch, close}] ordenados. D: segundos que dura la operación.
  // El bot decide con el precio t, entra en el siguiente (t+1) y sale D precios después.
  // Mientras hay una operación abierta no abre otra, igual que en Deriv Bot.
  // Bot SMA 10: va contra el último movimiento según el lado del promedio de 10 precios (sin martingala)
  const SMA10 = { id: 'sma10', name: 'SMA 10', file: 'bot_sma10_stoploss.xml', for: 'ambos', rule: x => (x.price >= x.sma && x.cols[0] === 'R' ? 'G' : x.price <= x.sma && x.cols[0] === 'G' ? 'R' : null) };
  function analyzeTicks(ticks, D, windowSec, r, conSma) {
    const n = ticks.length, p = ticks.map(t => t.close), be = 1 / (1 + r);
    const e9 = emaPrefix(p, 9), e21 = emaPrefix(p, 21), rs = rsiPrefix(p, 14);
    const step = k => (p[k] > p[k - 1] ? 'G' : p[k] < p[k - 1] ? 'R' : 'D');
    const out = (conSma ? [SMA10, ...STRATEGIES] : STRATEGIES).map(s => ({ s, res: [], free: 0, sigNow: null }));
    const start = Math.max(40, n - windowSec), modes = [];
    for (let t = start; t < n; t++) {
      let m = 0, q = 0;
      for (let k = t - 19; k <= t; k++) m += p[k]; m /= 20;
      for (let k = t - 19; k <= t; k++) q += (p[k] - m) ** 2;
      const sd = Math.sqrt(q / 20), up = m + 2 * sd, lo = m - 2 * sd;
      let sma = 0; for (let k = t - 9; k <= t; k++) sma += p[k]; sma /= 10;
      const x = { sma, price: p[t], ema9: e9[t], ema21: e21[t], rsi: rsiVal(rs.g[t], rs.l[t]), up, lo,
        fuerza: Math.abs(e9[t] - e21[t]) / Math.max(up - lo, 1e-9), cols: [step(t), step(t - 1), step(t - 2)] };
      if (t >= n - 60) modes.push(x.fuerza);
      const exit = t + 1 + D;
      for (const o of out) {
        const d = o.s.rule(x);
        if (t === n - 1) o.sigNow = d;
        if (!d || t < o.free || exit >= n) continue;
        const a = p[t + 1], b = p[exit];
        o.res.push({ at: ticks[t].epoch, dir: d, win: d === 'G' ? b > a : b < a });
        o.free = exit + 1;
      }
    }
    for (const o of out) {
      o.n = o.res.length; o.w = o.res.filter(z => z.win).length; o.pct = o.n ? o.w / o.n : NaN;
      o.profit = o.w * r - (o.n - o.w); o.prob = o.n ? probAbove(o.w, o.n - o.w, be) : NaN; o.v = verdict(o.n, o.prob);
    }
    // Tipo de mercado: lo que más se vio en el último minuto, para que no salte cada segundo
    const f = modes.sort((a, b) => a - b)[modes.length >> 1];
    return { rows: out, be, mode: f >= 0.15 ? 'tendencia' : f <= 0.10 ? 'lateral' : 'indefinido' };
  }

  // ---- BTC/USD con Multiplicadores: $10 x100, cada operación cierra en su tope ----
  // iv: minutos de la vela que lee el bot; tp y sl: lo que gana o pierde, ya con la comisión adentro.
  const BTC = { tendencia: { iv: 5, tp: 6, sl: 3 }, rebote: { iv: 1, tp: 3, sl: 3 }, rsiext: { iv: 1, tp: 3, sl: 3 }, lector: { iv: 1, tp: 4, sl: 4 }, impulso: { iv: 5, tp: 6, sl: 3 } };
  // Un bot sobre una serie de velas de 1 minuto. Si tocó los dos topes en el mismo minuto, cuenta como perdida.
  function sim(c1, C, s, { tp, sl }, com) {
    const size = 1000, read = makeReader(C), up = (tp + com) / size, dn = (sl - com) / size;
    const o = { s, res: [], up: tp, dn: sl, be: sl / (tp + sl), abierta: null, sigNow: null }; let free = 0;
    for (let t = 30; t < C.length; t++) {
      if (C[t].i < free) continue;
      const p = C[t].open, d = s.rule(read(t, p)); if (!d) continue;
      let fin = false;
      for (let i = C[t].i; i < c1.length; i++) {
        const c = c1[i], mal = d === 'G' ? c.low <= p * (1 - dn) : c.high >= p * (1 + dn), bien = d === 'G' ? c.high >= p * (1 + up) : c.low <= p * (1 - up);
        if (!mal && !bien) continue;
        o.res.push({ at: C[t].epoch, dir: d, win: !mal }); free = i + 1; fin = true; break;
      }
      if (!fin) { o.abierta = d; break; }
    }
    o.n = o.res.length; o.w = o.res.filter(z => z.win).length; o.pct = o.n ? o.w / o.n : NaN; o.profit = o.w * tp - (o.n - o.w) * sl;
    return o;
  }
  const join = (c1, m) => c1.reduce((o, c, i) => { const k = Math.floor(c.epoch / 60 / m), u = o[o.length - 1]; if (u && u.k === k) u.close = c.close; else o.push({ k, i, epoch: c.epoch, open: c.open, close: c.close }); return o; }, []);
  function analyzeBTC(c1, com) {
    const agg = { 1: join(c1, 1), 5: join(c1, 5) }, C = agg[1];
    const rows = Object.keys(BTC).map(id => sim(c1, agg[BTC[id].iv], STRATEGIES.find(z => z.id === id), BTC[id], com));
    const x = C.length > 31 && makeReader(C)(C.length - 1, C[C.length - 1].open);
    return { rows, mode: !x ? null : x.fuerza >= 0.15 ? 'tendencia' : x.fuerza <= 0.10 ? 'lateral' : 'indefinido' };
  }
  // ---- Boom y Crash: un bot por mercado, siempre a favor del salto ----
  const BC = { boom500: 'BOOM500', boom1000: 'BOOM1000', crash500: 'CRASH500', crash1000: 'CRASH1000' };
  function analyzeBC(velas, coms) {
    return { mode: null, rows: Object.entries(BC).map(([id, sy]) => sim(velas[sy], join(velas[sy], 1), { id, rule: x => (sy[0] === 'B' ? (x.rsi < 30 ? 'G' : null) : (x.rsi > 70 ? 'R' : null)) }, { tp: 6, sl: 3 }, coms[sy])) };
  }

  const api = { analyzeBTC, BTC, analyzeBC, BC, analyzeTicks, STRATEGIES, color, emaPrefix, rsiPrefix, makeReader, analyze, probAbove, MIN };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(this);
