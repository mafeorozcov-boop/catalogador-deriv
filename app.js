// Catalogador Deriv: lee Deriv en vivo y mide cada bot con sus últimas 10 entradas y con todas.
{
const E = window.Engine, $ = id => document.getElementById(id);
const money = x => (x < 0 ? '−' : '+') + '$' + Math.abs(x).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = x => '$' + x.toLocaleString('es-CO', { maximumFractionDigits: 2 });
const pc = x => Math.round(x * 100) + '%';
const INFO = {
  tendencia: ['Tendencia', 'Va con el mercado cuando sube o baja claro'],
  rebote: ['Rebote', 'Espera un extremo y apuesta a que se devuelve'],
  lector: ['Lector de mercado', 'Cambia solo entre tendencia y rebote'],
  impulso: ['Impulso', 'Tres velas iguales: sigue esa dirección'],
  reversion: ['Reversión', 'Tres velas iguales: va en contra'],
  sma10: ['Bot comprado (SMA 10)', 'Va en contra del último movimiento, según el promedio de 10 precios. Esta versión no tiene martingala y sí tiene stop loss'],
  rsiext: ['RSI extremos', 'Entra cuando el mercado subió o bajó demasiado'],
};
const NB = { boom500: 'Boom 500', boom1000: 'Boom 1000', crash500: 'Crash 500', crash1000: 'Crash 1000' };
for (const id in NB) INFO[id] = [NB[id], id[0] === 'b' ? 'Compra (Up) cuando viene bajando mucho y espera el salto hacia arriba' : 'Vende (Down) cuando viene subiendo mucho y espera el salto hacia abajo'];
const EST = { si: 'Ahora funciona', no: 'Ahora no funciona', pocos: 'Faltan entradas' };
const FUT = { si: 'Por ahora sí alcanza', no: 'Parece que no alcanza', nose: 'Todavía no se sabe', pocos: 'Faltan entradas' };

// ---- Ajustes guardados en este navegador ----
const KEY = 'catalogador-deriv-v1';
let cfg = { v: '75', dur: 60, bet: 0.35, betb: 10, ops: [] };
let pay = 0.88; // se reemplaza con el pago real que informa Deriv
try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
if (!cfg.tk) { cfg.tk = 1; cfg.dur = '2t'; }
if (!cfg.btc) { cfg.btc = 1; cfg.v = 'BTC'; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} };
const bc = () => cfg.v === 'BC'; // Boom y Crash
const btc = () => cfg.v === 'BTC' || bc(); // mercados con Multiplicadores
const BCS = Object.values(E.BC), coms = { cryBTCUSD: 0.31, BOOM500: 0.12, BOOM1000: 0.15, CRASH500: 0.15, CRASH1000: 0.12 };
const bet = () => btc() ? cfg.betb : cfg.bet; // cada mercado recuerda su monto
const tk = () => !btc() && cfg.dur === '2t'; // 2 ticks en los Volatility normales
const dura = () => (tk() ? 2 : cfg.dur);
const secs = () => !btc() && (tk() || cfg.dur < 60); // operaciones por segundos: usan los mercados (1s)
const META = () => (btc() ? 40000 : tk() ? 43000 : secs() ? 14400 : 10000); // 4 semanas de BTC, 4 horas de precios o una semana de velas
const symbol = () => bc() ? 'BOOM500' : btc() ? 'cryBTCUSD' : (secs() && !tk() ? `1HZ${cfg.v}V` : `R_${cfg.v}`);
const market = () => bc() ? 'Boom y Crash' : btc() ? 'BTC/USD' : `Volatility ${cfg.v}${secs() && !tk() ? ' (1s)' : ''} Index`;
const file = o => bc() ? `${o.s.id}.xml` : btc() ? `btc_${o.s.id}.xml` : (secs() && o.s.id !== 'sma10' ? o.s.file.replace('bot_', 'bot_seg_') : o.s.file);

function seg(id, key, opts, after) {
  const box = $(id);
  for (const [v, t] of opts) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = t; b.setAttribute('aria-pressed', String(cfg[key]) === String(v));
    b.onclick = () => { cfg[key] = v; save(); for (const x of box.children) x.setAttribute('aria-pressed', x === b); after(); };
    box.append(b);
  }
}
seg('mk', 'v', [['BTC', 'BTC/USD'], ['BC', 'Boom y Crash'], ...['10', '25', '50', '75', '100'].map(x => [x, 'Vol. ' + x])], () => { modo(); connect(); });
seg('du', 'dur', [['2t', '2 ticks'], [1, '1 s'], [2, '2 s'], [5, '5 s'], [10, '10 s'], [60, '1 min']], () => connect());
$('set').addEventListener('input', () => {
  const b = +$('bet').value, mal = !(b >= (btc() ? 1 : 0.35) && b <= 2000);
  $('betm').textContent = mal ? `Escribe un monto entre $${btc() ? '1' : '0,35'} y $2.000.` : ''; if (mal) return;
  if (btc()) cfg.betb = b; else cfg.bet = b; save(); paint();
  clearTimeout(quoteT); quoteT = setTimeout(quote, 600);
});
let quoteT = null;
function modo() { $('fdu').hidden = btc(); $('bet').value = bet(); $('bet').min = btc() ? 1 : 0.35; $('betm').textContent = ''; log(); }
$('set').addEventListener('submit', e => e.preventDefault());

// ---- Conexión pública de Deriv (sin cuenta ni contraseña) ----
let first = 0, pages = 0, ex = {}; // ex: velas de los otros mercados de Boom y Crash
let ws = null, candles = new Map(), offset = 0, tries = 0, ping = null, retry = null;
const status = (t, ok) => { $('st').textContent = t; $('st').dataset.ok = ok ? '1' : '0'; };
function connect() {
  clearTimeout(retry); clearInterval(ping);
  if (ws) { ws.onclose = ws.onmessage = null; try { ws.close(); } catch (e) {} }
  candles = new Map(); first = Infinity; pages = 0; const sym = symbol(); let live = false;
  ex = bc() ? Object.fromEntries(BCS.slice(1).map(y => [y, { m: new Map(), t0: Infinity, n: 0, ok: false }])) : {};
  status('Conectando…', false); idle('Leyendo el mercado…', 'Pidiendo las velas a Deriv. Tarda unos segundos.');
  const s = ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
  s.onopen = () => {
    s.send(JSON.stringify({ time: 1 }));
    if (secs()) s.send(JSON.stringify({ ticks_history: sym, count: 5000, end: 'latest', style: 'ticks', subscribe: 1 }));
    else s.send(JSON.stringify({ ticks_history: sym, adjust_start_time: 1, count: 5000, end: 'latest', granularity: 60, style: 'candles', subscribe: 1 }));
    for (const y in ex) pide(y, 'latest');
    quote();
    ping = setInterval(() => s.readyState === 1 && s.send(JSON.stringify({ ping: 1 })), 25000);
  };
  // Deriv entrega la historia por partes: pide hacia atrás hasta completar la meta
  const atras = t0 => {
    const more = t0 < first && candles.size < META() && ++pages < 40; first = Math.min(first, t0);
    if (more) avance();
    if (more) s.send(JSON.stringify({ ticks_history: sym, count: Math.min(5000, META() - candles.size + 1), end: String(t0 - 1), ...(secs() ? { style: 'ticks' } : { style: 'candles', granularity: 60 }) }));
    else { mio = true; listo(); }
  };
  let mio = false; // ya terminó el mercado principal
  const avance = () => { if (btc()) $('why').textContent = `Leyendo 4 semanas de velas: ${Math.min(99, Math.round((candles.size + Object.values(ex).reduce((a, x) => a + x.m.size, 0)) / META() / (bc() ? 4 : 1) * 100))}%.`; };
  // Boom y Crash son cuatro mercados: se piden todos a la vez
  const pide = (y, end) => s.send(JSON.stringify({ ticks_history: y, count: 5000, end, granularity: 60, style: 'candles', ...(end === 'latest' ? { subscribe: 1, adjust_start_time: 1 } : {}) }));
  const listo = () => {
    if (!mio || Object.values(ex).some(x => !x.ok)) return avance();
    live = true; tries = 0; status('En vivo', true); paint();
  };
  const vela = o => ({ open: +o.open, close: +o.close, high: +o.high, low: +o.low });
  const otro = (y, d) => {
    const x = ex[y];
    if (d.ohlc) { x.m.set(+d.ohlc.open_time, { epoch: +d.ohlc.open_time, ...vela(d.ohlc) }); return; }
    if (d.candles) d.candles.forEach(c => x.m.set(+c.epoch, { epoch: +c.epoch, ...vela(c) }));
    const t = d.candles && d.candles.length ? +d.candles[0].epoch : x.t0, mas = !d.error && t < x.t0 && x.m.size < META() && ++x.n < 40; x.t0 = Math.min(x.t0, t);
    if (mas) { avance(); pide(y, String(t - 1)); } else if (!x.ok) { x.ok = true; listo(); }
  };
  s.onmessage = ev => {
    let d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    const sy = d.ohlc ? d.ohlc.symbol : d.echo_req && d.echo_req.ticks_history; if (ex[sy]) return otro(sy, d);
    if (d.error && d.msg_type === 'proposal') return; // sin cotización se usa el último pago conocido
    if (d.error && live === false && candles.size > 100) { mio = true; listo(); return; } // sin más historia: sigue con la que hay
    if (d.error) { status('Error de Deriv', false); idle('Deriv no entregó los datos', d.error.message || 'Prueba con otro mercado.'); return; }
    const put = (t, o) => candles.set(+t, { epoch: +t, open: +o.open, close: +o.close, high: +o.high, low: +o.low });
    if (d.msg_type === 'time') offset = d.time - Date.now() / 1000;
    if (d.msg_type === 'proposal') { const q = d.proposal; const de = d.echo_req && d.echo_req.underlying_symbol || sym; if (de !== sym && !ex[de]) return; if (btc()) { if (+q.commission > 0) coms[de] = +q.commission; } else pay = (+q.payout - +q.ask_price) / +q.ask_price; paint(); }
    if (d.msg_type === 'history') {
      const { times, prices } = d.history;
      times.forEach((t, i) => candles.set(+t, { epoch: +t, close: +prices[i] }));
      atras(times.length ? +times[0] : first);
    }
    if (d.msg_type === 'tick' && d.tick.symbol === sym) { candles.set(+d.tick.epoch, { epoch: +d.tick.epoch, close: +d.tick.quote }); }
    if (d.msg_type === 'candles') { d.candles.forEach(c => put(c.epoch, c)); atras(d.candles.length ? +d.candles[0].epoch : first); }
    if (d.msg_type === 'ohlc' && d.ohlc.symbol === sym) { put(d.ohlc.open_time, d.ohlc); }
  };
  s.onclose = () => {
    clearInterval(ping); status('Sin conexión, reintentando', false);
    idle('Sin conexión con Deriv', live ? 'Se cortó la señal. Vuelvo a intentar solo.' : 'Revisa tu internet. Vuelvo a intentar solo.');
    retry = setTimeout(connect, Math.min(30000, 2000 * 2 ** tries++));
  };
}
// Pregunta a Deriv cuánto paga ahora por acertar (solo consulta, no compra nada)
function quote() {
  if (!ws || ws.readyState !== 1) return;
  if (btc()) { for (const y of bc() ? BCS : [symbol()]) ws.send(JSON.stringify({ proposal: 1, amount: 10, basis: 'stake', contract_type: 'MULTUP', currency: 'USD', multiplier: 100, underlying_symbol: y })); return; }
  ws.send(JSON.stringify({ proposal: 1, amount: Math.max(0.35, cfg.bet), basis: 'stake', contract_type: 'CALL', currency: 'USD', duration: secs() ? dura() : 1, duration_unit: secs() ? 't' : 'm', underlying_symbol: symbol() }));
}
function idle(t, w) { $('ans').dataset.s = 'off'; $('ttl').textContent = t; $('why').textContent = w; $('act').hidden = true; document.title = 'Catalogador Deriv'; }

// ---- Pantalla ----
const nowSec = () => Date.now() / 1000 + offset;
const sorted = () => [...candles.values()].sort((a, b) => a.epoch - b.epoch);
let minute = -1; const open = new Set();
const cuando = l => { const h = (l[l.length - 1].epoch - l[0].epoch) / 3600; return h >= 48 ? `${Math.round(h / 24)} días` : h >= 1.5 ? `${Math.round(h)} horas` : `${Math.round(h * 60)} minutos`; };
const need = be => Math.floor(10 * be + 1e-9) + 1;

// Todas las entradas: rango donde puede estar la probabilidad real (Wilson, 95%)
function futuro(n, w, be) {
  if (n < 20) return { v: 'pocos' };
  const z = 1.96, p = w / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, s = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d, a = c - s, b = c + s;
  return { p, a, b, v: b < be ? 'no' : a > be && n >= 100 ? 'si' : 'nose' };
}
// Cómo cambió el acierto de "las últimas 10" con cada entrada nueva
function curva(e, be) {
  const v = []; for (let i = Math.max(10, e.length - 40); i <= e.length; i++) v.push(e.slice(i - 10, i).filter(x => x.win).length * 10);
  if (v.length < 3) return '';
  const y = r => 8 + (100 - r) / 100 * 84, x = i => i / (v.length - 1) * 300, a = Math.min(...v), b = Math.max(...v);
  return `<div class="cu"><p class="mute">Acierto de las últimas 10, entrada por entrada</p><svg viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label="Va en ${v[v.length - 1]}%; estuvo entre ${a}% y ${b}%"><path d="M0 ${y(be * 100)}H300" stroke="var(--mute)" stroke-dasharray="4 4"/><path d="M${v.map((r, i) => `${x(i).toFixed(1)} ${y(r).toFixed(1)}`).join('L')}" fill="none" stroke="var(--ink)" stroke-width="2.5"/></svg><p class="mute">La línea punteada es el ${pc(be)}: arriba gana plata, abajo pierde. Estuvo entre ${a}% y ${b}%.</p></div>`;
}

function paint() {
  const list = sorted(); if (list.length < 100 || $('st').dataset.ok !== '1') return;
  const now = nowSec(); minute = Math.floor(now / 60);
  const a = bc() ? E.analyzeBC(Object.fromEntries(BCS.map(y => [y, y === symbol() ? list : [...ex[y].m.values()].sort((a, b) => a.epoch - b.epoch)])), coms) : btc() ? E.analyzeBTC(list, coms.cryBTCUSD) : secs() ? E.analyzeTicks(list, dura(), 1e9, pay, tk()) : E.analyze(list, now, 1e7, pay);
  if (btc()) for (const o of a.rows) { const k = cfg.betb / 10; o.up *= k; o.dn *= k; o.profit *= k; }
  else for (const o of a.rows) { o.up = pay * cfg.bet; o.dn = cfg.bet; o.be = a.be; o.profit *= cfg.bet; }
  const R = a.rows.map(o => { const z = o.res.slice(-10), w = z.filter(x => x.win).length; return { o, id: o.s.id, name: INFO[o.s.id][0], z, w, v: z.length < 10 ? 'pocos' : w >= need(o.be) ? 'si' : 'no', f: futuro(o.n, o.w, o.be) }; });
  const RF = { si: 0, nose: 1, pocos: 2, no: 3 };
  answer(R, RF); chart(list);
  $('mode').textContent = bc() ? 'Boom 500 ahora' : a.mode === 'tendencia' ? 'El mercado tiene tendencia' : a.mode === 'lateral' ? 'El mercado va de lado' : 'El mercado no está definido';
  $('sub').textContent = btc() ? `Leí ${cuando(list)} de ${market()}. Cada operación es de ${usd(cfg.betb)} con multiplicador x100, y ya incluye la comisión${bc() ? '' : ` de ${usd(coms.cryBTCUSD * cfg.betb / 10)}`}.` : `Deriv paga ${pc(pay)} por acierto: un bot necesita ${need(a.be)} de 10 para ganar plata. Leí ${cuando(list)} de ${market().replace(' Index', '')}.`;
  $('rows').innerHTML = R.slice().sort((p, q) => q.w - p.w || RF[p.f.v] - RF[q.f.v]).map(r => {
    const o = r.o, n = r.z.length, m = r.w * o.up - (n - r.w) * o.dn, be = o.be;
    const sig = btc() ? (o.abierta ? `Ahora tendría abierta una operación a la ${o.abierta === 'G' ? 'subida (Up)' : 'bajada (Down)'}.` : 'Ahora espera una señal.') : o.sigNow ? `Ahora da señal de ${o.sigNow === 'G' ? 'subida (Rise)' : 'bajada (Fall)'}.` : 'Ahora no da señal.';
    return `<details class="r" data-id="${r.id}" data-v="${r.v === 'si' && r.f.v === 'no' ? 'racha' : r.v}"${open.has(r.id) ? ' open' : ''}>
      <summary><span><b>${r.name}</b><small class="est">${r.v === 'si' && r.f.v === 'no' ? 'Buena racha, pero en total pierde' : EST[r.v]}</small><small class="cel"> · ${r.w} de ${n}</small></span>
      <span class="sq ten" role="img" aria-label="${r.w} ganadas de ${n}">${r.z.map(e => `<i class="${e.win ? 'w1' : ''}"></i>`).join('')}</span>
      <span class="num hit">${r.w} de ${n}</span>
      <span class="num ${m >= 0 ? 'p' : 'n'}">${n ? pc(r.w / n) : '–'}<small class="mute">${n ? money(m) : ''}</small></span></summary>
      <div class="more"><div><p>${INFO[r.id][1]}. ${sig}</p>${btc() ? `<p class="mute">Gana ${usd(o.up)} o pierde ${usd(o.dn)} en cada operación: necesita acertar más del ${pc(be)}.</p>` : ''}<a class="btn" href="${file(o)}" download="${file(o)}">Descargar ${r.name}</a></div>
      <p class="mute">En todo lo leído: ${o.w} de ${o.n}${o.n ? ` (${pc(o.pct)}), ${money(o.profit)} apostando ${usd(bet())} fijos, o sea ${money(o.profit / o.n)} por operación` : ''}.</p>${curva(o.res, be)}</div></details>`;
  }).join('');
  $('raya').textContent = btc() ? 'raya negra, que cambia según el bot' : `raya del ${pc(a.be)}`;
  $('prob').innerHTML = R.slice().sort((p, q) => RF[p.f.v] - RF[q.f.v] || (q.f.p || 0) - (p.f.p || 0)).map(({ name, o, f, be = o.be }) => f.v === 'pocos'
    ? `<div class="pr"><div class="pt"><b>${name}</b><span class="mute">Faltan entradas: lleva ${o.n} de 20</span></div></div>`
    : `<div class="pr" data-v="${f.v}"><div class="pt"><b>${name}</b><span class="num">${pc(f.a)} a ${pc(f.b)}</span></div>
      <div class="pb" role="img" aria-label="Entre ${pc(f.a)} y ${pc(f.b)}; necesita más de ${pc(be)}"><i style="left:${f.a * 100}%;width:${(f.b - f.a) * 100}%"></i><em style="left:${f.p * 100}%"></em><u style="left:${be * 100}%"></u></div>
      <p class="mute"><strong>${FUT[f.v]}.</strong> Ganó ${o.w.toLocaleString('es-CO')} de ${o.n.toLocaleString('es-CO')} (${pc(f.p)}) y necesita más del ${pc(be)}. ${o.profit < 0 ? 'Perdió' : 'Ganó'} $${Math.abs(o.profit).toLocaleString('es-CO', { maximumFractionDigits: 0 })} en total.</p></div>`).join('');
}
$('rows').addEventListener('toggle', e => { const id = e.target.dataset.id; if (!id || !e.target.isConnected) return; e.target.open ? open.add(id) : open.delete(id); }, true);

// Verde solo si va bien ahora Y en el total. Amarillo: va bien ahora, pero el total no lo confirma.
function answer(R, RF) {
  const up = R.filter(r => r.v === 'si' && r.f.v !== 'no').sort((a, b) => RF[a.f.v] - RF[b.f.v] || b.w - a.w), top = up[0];
  let s = 'off', t, w;
  if (top) {
    s = top.f.v === 'si' ? 'go' : 'wait'; t = `${top.name}: ${pc(top.w / 10)}`;
    w = `Acertó ${top.w} de sus últimas 10 entradas. ` + (s === 'go' ? 'Con todas sus entradas también alcanza por ahora, pero eso no asegura la siguiente.' : 'Con todas sus entradas todavía no se sabe si gana plata: solo en demo.');
  } else {
    const malos = R.filter(r => r.v === 'si').length; t = 'Ningún bot por ahora';
    w = malos ? `${malos === 1 ? 'Uno viene' : malos + ' vienen'} bien en las últimas 10, pero con todas sus entradas ${malos === 1 ? 'pierde' : 'pierden'} plata. Una racha corta no lo cambia.` : 'Ninguno alcanza los aciertos que necesita en sus últimas 10. Mejor esperar.';
  }
  $('ans').dataset.s = s; $('ttl').textContent = t; $('why').textContent = w; $('act').hidden = !top;
  if (top) { $('dl').href = file(top.o); $('dl').setAttribute('download', file(top.o)); }
  document.title = t + ' · ' + market().replace(' Index', '');
}

// ---- Resultados que ella anota al detener un bot ----
const clase = m => (m === 'BTC' || m === 'BC' ? m : 'V'), tipo = x => clase(x.m) === clase(cfg.v);
function log() {
  const ids = bc() ? Object.keys(NB) : btc() ? Object.keys(E.BTC) : Object.keys(INFO).filter(id => !NB[id]), v = $('ob').value;
  if ($('ob').dataset.k !== cfg.v) { $('ob').replaceChildren(...ids.map(id => new Option(INFO[id][0], id))); if (ids.includes(v)) $('ob').value = v; $('ob').dataset.k = cfg.v; }
  $('om').textContent = btc() ? market() : 'los Volatility';
  const T = Object.keys(INFO).map(id => { const z = cfg.ops.filter(x => x.b === id && tipo(x)), g = z.reduce((a, x) => a + x.g, 0), n = g + z.reduce((a, x) => a + x.p, 0); return { id, g, n, k: z.length }; }).filter(x => x.n);
  $('log').innerHTML = T.length ? T.map(x => `<div class="lr"><b>${INFO[x.id][0]}</b><span>${x.g} ganadas de ${x.n} (${pc(x.g / x.n)}) en ${x.k} ${x.k === 1 ? 'sesión' : 'sesiones'}</span></div>`).join('') : '<p class="mute">Todavía no has anotado nada.</p>';
  $('ou').disabled = !cfg.ops.some(tipo);
}
$('add').onsubmit = e => { e.preventDefault(); const g = Math.max(0, Math.round(+$('og').value || 0)), p = Math.max(0, Math.round(+$('op').value || 0)); if (!(g + p)) return $('og').focus(); cfg.ops.push({ b: $('ob').value, g, p, m: cfg.v, d: cfg.dur, t: Date.now() }); $('og').value = $('op').value = ''; save(); log(); };
$('ou').onclick = () => { for (let i = cfg.ops.length - 1; i >= 0; i--) if (tipo(cfg.ops[i])) { cfg.ops.splice(i, 1); break; } save(); log(); };
modo();

function chart(list) {
  if (secs()) return chartTicks(list);
  const svg = $('ch'), W = svg.clientWidth || 480, H = 190, N = 60, from = list.length - N;
  if (from < 0) return;
  const cl = list.map(c => c.close), e9 = E.emaPrefix(cl, 9), e21 = E.emaPrefix(cl, 21), v = list.slice(from);
  const hi = Math.max(...v.map(c => c.high), ...e21.slice(from)), lo = Math.min(...v.map(c => c.low), ...e21.slice(from));
  const y = p => 6 + (hi - p) / (hi - lo || 1) * (H - 12), step = W / N, X = i => i * step + step / 2;
  const line = (e, c) => `<polyline fill="none" stroke="${c}" stroke-width="2" points="${e.slice(from).map((p, i) => X(i).toFixed(1) + ',' + y(p).toFixed(1)).join(' ')}"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = v.map((c, i) => {
    const col = c.close >= c.open ? 'var(--win)' : 'var(--lose)', a = y(Math.max(c.open, c.close)), b = y(Math.min(c.open, c.close));
    return `<path d="M${X(i).toFixed(1)} ${y(c.high).toFixed(1)}V${y(c.low).toFixed(1)}" stroke="${col}"/><rect x="${(X(i) - step * .33).toFixed(1)}" y="${a.toFixed(1)}" width="${(step * .66).toFixed(1)}" height="${Math.max(1, b - a).toFixed(1)}" fill="${col}"/>`;
  }).join('') + line(e9, '#2f6fdb') + line(e21, '#c77d0a');
}

function chartTicks(list) {
  const svg = $('ch'), W = svg.clientWidth || 480, H = 190, N = 120, from = list.length - N;
  if (from < 0) return;
  const p = list.slice(-600).map(c => c.close), cut = e => e.slice(-N), v = cut(p), a = cut(E.emaPrefix(p, 9)), b = cut(E.emaPrefix(p, 21));
  const hi = Math.max(...v), lo = Math.min(...v), y = z => 8 + (hi - z) / (hi - lo || 1) * (H - 16), X = i => i * (W - 8) / (N - 1);
  const line = (e, c, w) => `<polyline fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" points="${e.map((z, i) => X(i).toFixed(1) + ',' + y(z).toFixed(1)).join(' ')}"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = line(v, 'var(--ink)', 1.5) + line(a, '#2f6fdb', 2) + line(b, '#c77d0a', 2) + `<circle cx="${X(N - 1).toFixed(1)}" cy="${y(v[N - 1]).toFixed(1)}" r="4" fill="var(--ink)"/>`;
}

let beat = 0;
setInterval(() => {
  if (candles.size < 60) { $('cd').textContent = ''; return; }
  if ($('st').dataset.ok !== '1') return;
  if (secs()) {
    const l = sorted(); chart(l); $('cd').textContent = (tk() ? 'Últimos 4 minutos · ' : 'Últimos 2 minutos · ') + l[l.length - 1].close;
    if (candles.size > 60000) l.slice(0, 10000).forEach(c => candles.delete(c.epoch));
    if (++beat % 5 === 0) paint(); // la recomendación se revisa cada 5 segundos
    return;
  }
  const now = nowSec(); $('cd').textContent = `Nueva vela en ${60 - Math.floor(now % 60)} s`;
  // Espera 1 s tras el cierre para recibir la vela nueva
  if (Math.floor((now - 1) / 60) > minute || (Math.floor(now / 60) > minute && now % 60 >= 1)) paint(); else chart(sorted());
}, 1000);
addEventListener('resize', () => candles.size > 60 && chart(sorted()));

// ---- Ayuda e instalación ----
for (const b of document.querySelectorAll('[data-help]')) b.onclick = () => {
  $('hm').textContent = market(); $('hx').textContent = bc() ? 'Cada bot ya trae su mercado de' : btc() ? 'Revisa que el bot diga' : 'En el bot, elige el mercado';
  $('hq').textContent = btc() ? `cuánto apostar en cada operación (${usd(cfg.betb)}), la meta y el máximo a perder de la sesión (por ejemplo, ${usd(cfg.betb * 1.5)} y ${usd(cfg.betb * 1.5)})` : (secs() ? (tk() ? 'la duración (2; el Bot comprado ya la trae), ' : `los segundos por operación (${cfg.dur}), `) : '') + 'inversión, meta y stop loss';
  $('help').showModal();
};
$('cl').onclick = () => $('help').close();
$('help').onclick = e => { if (e.target === $('help')) $('help').close(); };
let ask = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; $('inst').hidden = false; });
$('inst').onclick = async () => { if (!ask) return; ask.prompt(); await ask.userChoice; ask = null; $('inst').hidden = true; };
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
connect();
}
