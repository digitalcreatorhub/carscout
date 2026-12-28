/**
 * CarScout Live: Cloudflare Worker.
 * Reads car listings and search results from public marketplace pages on the server side
 * (so the browser CORS rule does not apply) and returns clean JSON to the CarScout web page.
 *
 * Endpoints (all GET, JSON):
 *   /                       status and version
 *   /api/listing?url=       facts from one listing page
 *   /api/comps?source=ss|as24de&make=&model=&year=&ssPath=
 *                           real similar listings from ss.com (Latvia) or AutoScout24 (Germany)
 *   /api/europe?make=&model=&year=&fuel=&km=&kw=   typical prices in 8 European countries (EuroCarIndex, open data)
 *   /api/priceindex         how prices of used cars moved (Eurostat index)
 *   /api/search?url=        any pasted search results page (autoplius, auto24, otomoto, ...)
 *   /api/debug?url=         what the worker actually received (use it when a site stops working)
 *
 * Settings (Workers > your worker > Settings > Variables):
 *   ALLOW_ORIGIN  optional, e.g. https://yourname.github.io  (default: any origin)
 */
const VERSION = '1.9.0';

const HOSTS = [
  /(^|\.)ss\.(com|lv)$/, /(^|\.)autoplius\.lt$/, /(^|\.)autogidas\.lt$/, /(^|\.)auto24\.(ee|lv|lt|fi|ru)$/,
  /(^|\.)autoscout24\.[a-z.]+$/, /(^|\.)mobile\.de$/, /(^|\.)otomoto\.pl$/, /(^|\.)autovit\.ro$/, /(^|\.)kleinanzeigen\.de$/, /(^|\.)autoportaal\.ee$/, /(^|\.)autouncle\.de$/, /(^|\.)pkw\.de$/
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAKES = ['Alfa Romeo', 'Aston Martin', 'Audi', 'Bentley', 'BMW', 'Citroën', 'Citroen', 'Cupra', 'Dacia', 'DS', 'Fiat', 'Ford', 'Honda', 'Hyundai', 'Infiniti',
  'Jaguar', 'Jeep', 'Kia', 'Land Rover', 'Lexus', 'Mazda', 'Mercedes-Benz', 'Mercedes', 'MINI', 'Mini', 'Mitsubishi', 'Nissan', 'Opel', 'Peugeot', 'Polestar', 'Porsche',
  'Renault', 'SEAT', 'Seat', 'Škoda', 'Skoda', 'Smart', 'Subaru', 'Suzuki', 'Tesla', 'Toyota', 'Volkswagen', 'VW', 'Volvo', 'Chevrolet', 'Chrysler', 'Dodge', 'Saab', 'Lancia', 'GWM','Great Wall','Ora','BYD','Chery','Geely','MG','Lynk & Co','NIO','XPeng','Zeekr','Leapmotor','Haval','Omoda','Jaecoo','Dongfeng','Voyah','Maxus','Lotus','SsangYong','KGM','Isuzu','Lada','UAZ','GAZ','Iveco','Cadillac','Lincoln','Buick','GMC','RAM','Hummer','Abarth','Alpine','Maserati','Ferrari','Lamborghini','Rolls-Royce','McLaren','Genesis','Daihatsu','Daewoo','Rover','Aiways','Fisker','Lucid','Rivian','Seres','Skywell','Togg','ZAZ','Moskvich','Tata','Mahindra','Proton','Bugatti','Pontiac','Plymouth','Mercury','Acura','Scion','Datsun','Morgan','Tatra','Wartburg','Trabant','Iran Khodro','DR','Xev','Microcar','Aixam','Ligier','Piaggio','Vauxhall','Holden','BAIC','JAC'];

/* ---------------- HTTP helpers ---------------- */
function cors(env) {
  return {
    'access-control-allow-origin': (env && env.ALLOW_ORIGIN) || '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-carscout-auth, authorization',
    'access-control-max-age': '86400'
  };
}
function json(env, data, status) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, cors(env)) });
}
function allowed(u) {
  try {
    const x = new URL(u);
    return /^https?:$/.test(x.protocol) && HOSTS.some(function (re) { return re.test(x.hostname); });
  } catch (e) { return false; }
}
async function getPage(url, ttl) {
  const r = await fetch(url, {
    headers: { 'user-agent': UA, 'accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9,lv;q=0.8,ru;q=0.7,de;q=0.6' },
    redirect: 'follow',
    cf: { cacheTtlByStatus: { '200-299': ttl || 900, '404': ttl || 900, '300-399': 0, '400-403': 0, '405-599': 0 }, cacheEverything: true }
  });
  const buf = await r.text();
  return { status: r.status, url: r.url || url, text: buf.length > 3000000 ? buf.slice(0, 3000000) : buf };
}
function blockedBy(p) {
  if ([401, 403, 407, 429, 503].indexOf(p.status) > -1) return 'HTTP ' + p.status;
  const head = p.text.slice(0, 6000);
  if (p.text.length < 80000 && /captcha|cf-chl|just a moment|access denied|pardon our interruption|are you a human|bot detection/i.test(head)) return 'anti-bot page';
  return null;
}

/* ---------------- request limits (best effort) ----------------
   Why: the Cloudflare free plan stops everything after 100 000 requests a day, D1 after 5 million rows read, and the car
   sites ban an address that asks too often. ALLOW_ORIGIN only stops other web pages from READING answers; the work is still
   done. So one address may make a limited number of requests a minute. One check of a car in the app is about 15–20 requests.
   How: a counter per address and kind in the memory of the worker instance (nothing is written anywhere, so it costs no
   database writes). It is approximate on purpose: Cloudflare runs several instances, each counts separately, and a counter
   starts again when an instance restarts, so this stops a runaway page or script, not a determined attacker.
   If a Cloudflare Rate Limiting binding named RATE is added in wrangler.toml, it is used as well (see wrangler.toml). */
const RL_WINDOW = 60000, RL_MAX_KEYS = 2000;
const RL_LIMIT = { read: 120, write: 40, tick: 200, ai: 12 };
const RL_MEM = new Map();
/* which budget a request uses: null = never limited (status page, the public key), write = POST, tick = the cron helpers */
function rlKind(method, path) {
  if (path === '/' || path === '' || path === '/api/push/key') return null;
  if (method === 'POST') return 'write';
  if (path === '/api/push/tick' || path === '/api/alive/tick') return 'tick';
  if (path === '/api/photogen') return 'ai';   // a neural network call: its own small budget, and it is never counted against reads
  return 'read';
}
function rlCount(ip, kind, now) {
  const k = kind + '|' + ip, w = Math.floor(now / RL_WINDOW);
  let e = RL_MEM.get(k);
  if (!e || e.w !== w) {
    if (!e && RL_MEM.size >= RL_MAX_KEYS) {
      RL_MEM.forEach(function (v, key) { if (v.w !== w) RL_MEM.delete(key); });
      if (RL_MEM.size >= RL_MAX_KEYS) RL_MEM.clear();   // many addresses at once: forget everything rather than grow
    }
    e = { w: w, n: 0 }; RL_MEM.set(k, e);
  }
  e.n++;
  return e.n <= RL_LIMIT[kind];
}
async function rlAllow(env, request, kind) {
  const ip = request.headers.get('cf-connecting-ip');
  if (!ip) return true;   // not through the Cloudflare network (a local test): nothing to count
  if (env && env.RATE && typeof env.RATE.limit === 'function') {
    try { const r = await env.RATE.limit({ key: kind + '|' + ip }); if (r && r.success === false) return false; } catch (e) { }   // a broken limiter never blocks people
  }
  return rlCount(ip, kind, Date.now());
}
function tooMany(env) {
  const secs = 60 - Math.floor((Date.now() % RL_WINDOW) / 1000);
  const r = json(env, { ok: false, error: 'rate_limited', retryAfter: secs, message: 'Слишком много запросов подряд, подождите ' + secs + ' с и повторите. / Too many requests in a row, wait ' + secs + ' s and try again.' }, 429);
  r.headers.set('retry-after', String(secs));
  return r;
}

/* ---------------- text helpers ---------------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', ndash: '–', mdash: '—', scaron: 'š', Scaron: 'Š' };
function dec(s) {
  return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, function (m, e) {
    if (e.charAt(0) === '#') {
      const c = (e.charAt(1) === 'x' || e.charAt(1) === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return c ? String.fromCodePoint(c) : m; } catch (x) { return m; }
    }
    return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : (Object.prototype.hasOwnProperty.call(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : m);
  });
}
function strip(h) {
  return dec(String(h).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/[   ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function toNum(s) {
  if (typeof s === 'number') return isFinite(s) ? s : null;
  s = String(s == null ? '' : s).replace(/[   \s]/g, '').replace(/[^\d.,]/g, '');
  if (!s) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return parseInt(s.replace(/[.,]/g, ''), 10);
  const n = parseFloat(s.replace(',', '.'));
  return isFinite(n) ? n : null;
}
function absUrl(href, base) { try { return new URL(dec(href), base).href; } catch (e) { return null; } }
function meta(html, prop) {
  const re1 = new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=["\']([^"\']*)["\']', 'i');
  const re2 = new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + prop + '["\']', 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? dec(m[1]) : null;
}
function slugify(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function cleanMakeModel(make, model) {
  let mk = String(make || '').trim(), md = String(model || '').trim();
  const rv = mk.match(/^(?:land[\s\-]*)?rover\s+(range\s+rover.*|discovery.*|defender.*|freelander.*)$/i); if (rv) { mk = 'Land Rover'; if (!md) md = rv[1].trim(); }
  if (/^(?:land[\s\-]*)?rover$/i.test(mk) && /range|discovery|defender|freelander|evoque|velar/i.test(md)) mk = 'Land Rover';
  let best = null;
  MAKES.forEach(function (m) { if (mk.toLowerCase().indexOf(m.toLowerCase()) === 0 && (!best || m.length > best.length)) best = m; });
  if (best) {
    const rest = mk.slice(best.length).replace(/^[\s,\-–:]+/, '').trim();
    if (rest && !md) md = multiModel(rest) || rest.split(/\s+/)[0];
    if (/^ora$/i.test(best) && !md) md = 'Ora';
    best = normMakeName(best);
    mk = best;
  }
  const re = new RegExp('^' + mk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+', 'i');
  if (md && mk) md = md.replace(re, '');
  return { make: mk || null, model: md || null };
}
/* a model line chosen in the app ("5 Series", "E-Class", "Mazda6") against the exact models in an ad (520d, E 220, 6) */
function modelFamilyOk(mk, fam, it) {
  let m;
  if (mk === 'bmw' && (m = fam.match(/^(\d)series$/))) return new RegExp('^(' + m[1] + '\\d\\d|' + m[1] + '$|' + m[1] + 'series|m' + m[1] + ')').test(it);
  if (/^mercedes/.test(mk) && (m = fam.match(/^([a-z]{1,3})(class)?$/))) return new RegExp('^' + m[1] + '(\\d|class|klass|$)').test(it);
  if (mk === 'mazda') return it.replace(/^mazda/, '') === fam.replace(/^mazda/, '') || it.replace(/^mazda/, '').indexOf(fam.replace(/^mazda/, '')) === 0;
  return false;
}
function as24Model(mk, md) {
  // AutoScout24 names Mercedes models like "e-350", "c-220", "gle-350"; most other makes keep the plain model name.
  if (mk === 'mercedes-benz') { const m = md.match(/^([a-z]{1,4})-?(\d{2,3})(?:-?[a-z]+)?$/); if (m) return m[1] + '-' + m[2]; }
  if (mk === 'bmw') { const m = md.match(/^(\d{3})[a-z]*$/); if (m) return m[1]; }
  return md;
}
var MAKE_BOUNDED={'GW':1,'MG':1,'NIO':1,'Ora':1,'BYD':1,'GWM':1,'DS':1,'Lynk & Co':1,'Haval':1,'Omoda':1,'Jaecoo':1,'Lotus':1,'Chery':1,'Geely':1,'Zeekr':1,'XPeng':1,'Leapmotor':1,'Dongfeng':1,'Voyah':1,'Maxus':1,'Great Wall':1};
function normMakeName(mk){
  if(/^vw$/i.test(mk)) return 'Volkswagen'; if(/^citroen$/i.test(mk)) return 'Citroën'; if(/^skoda$/i.test(mk)) return 'Škoda'; if(/^mercedes$/i.test(mk)) return 'Mercedes-Benz';
  if(/^(great wall|gw|ora)$/i.test(mk)) return 'GWM'; if(/^xpeng$/i.test(mk)) return 'XPeng'; return mk;
}
function findMake(t){
  var lt=String(t||'').toLowerCase(), best=null;
  MAKES.forEach(function(mk){
    var l=mk.toLowerCase(), i=-1;
    if(MAKE_BOUNDED[mk]){ var m=new RegExp('(^|[^a-z0-9])'+l.replace(/[.*+?^${}()|[\]\\&]/g,'\\$&')+'(?![a-z0-9])').exec(lt); if(m) i=m.index+m[1].length; }
    else i=lt.indexOf(l);
    if(i>-1&&(!best||i<best.i||(i===best.i&&mk.length>best.mk.length))) best={mk:mk,i:i};
  });
  return best;
}
function multiModel(rest){
  var r=String(rest||''), m, cap=function(s){ return s.charAt(0).toUpperCase()+s.slice(1).toLowerCase(); };
  if((m=r.match(/^model[\s\-]?([3sxy])(?![A-Za-z0-9])/i))) return 'Model '+m[1].toUpperCase();
  if(/^ora(?![a-z0-9])/i.test(r)) return 'Ora';
  if(/^cyber[\s\-]?truck/i.test(r)) return 'Cybertruck';
  if((m=r.match(/^range[\s\-]?rover(?:[\s\-]+(sport|evoque|velar))?(?![A-Za-z0-9])/i))) return 'Range Rover'+(m[1]?' '+cap(m[1]):'');
  if(/^discovery[\s\-]?sport/i.test(r)) return 'Discovery Sport';
  if((m=r.match(/^land[\s\-]?cruiser(?:[\s\-]+(prado))?/i))) return 'Land Cruiser'+(m[1]?' Prado':'');
  if(/^santa[\s\-]?fe/i.test(r)) return 'Santa Fe';
  if(/^grand[\s\-]+c-?max/i.test(r)) return 'Grand C-Max';
  if((m=r.match(/^grand[\s\-]+(cherokee|vitara|scenic|espace|modus|touran)/i))) return 'Grand '+cap(m[1]);
  if((m=r.match(/^id[.\s\-]?([3-9])(?![0-9])/i))) return 'ID.'+m[1];
  if((m=r.match(/^ioniq[\s\-]?([56])(?![0-9])/i))) return 'Ioniq '+m[1];
  if(/^mustang[\s\-]+mach[\s\-]?e/i.test(r)) return 'Mustang Mach-E';
  return null;
}
function guessMakeModel(title) {
  const t = String(title || '');
  const best = findMake(t);
  if (!best) return { make: null, model: null };
  { const lt = t.toLowerCase(), lm = best.mk.toLowerCase(); let p = best.i; while (p > -1) { if (multiModel(t.slice(p + lm.length).replace(/^[\s,\-–:]+/, ''))) { best.i = p; break; } p = lt.indexOf(lm, p + 1); } }
  const rest = t.slice(best.i + best.mk.length).replace(/^[\s,\-–:]+/, '');
  const mm = rest.match(/^([A-Za-z0-9ČčŠšŽžĀāĒēĪīŪū][A-Za-z0-9ČčŠšŽžĀāĒēĪīŪū\-]*)/);
  const make = normMakeName(best.mk);
  const rest2 = best.mk === 'Ora' ? 'Ora ' + rest : rest;
  return { make: make, model: multiModel(rest2) || (mm ? mm[1] : null) };
}

/* ---------------- field parsers (shared logic) ---------------- */
function parseEngine(v) {
  v = String(v || '');
  const o = {};
  const m = v.match(/(\d)[.,](\d)/);
  if (m) o.engine_l = parseFloat(m[1] + '.' + m[2]);
  const f = v.match(/(\d[.,]\d)\s*([A-Za-zА-Яа-я])/);
  const w = v.toLowerCase();
  if (/diesel|d[iī]ze[lļ]|дизел|(\d[.,]\d)\s*d\b/i.test(v)) o.fuel = 'diesel';
  else if (/hibrīd|гибрид|hybrid|(\d[.,]\d)\s*h\b/i.test(v)) o.fuel = 'hybrid';
  else if (/elektr|электр|electric|(\d[.,]\d)\s*e\b/i.test(v)) o.fuel = 'electric';
  else if (/benz|бензин|petrol|gasoline/.test(w)) o.fuel = 'petrol';
  else if (/gāze|газ|\blpg\b/.test(w)) o.fuel = 'lpg';
  else if (m && !f) o.fuel = 'petrol';
  return o;
}
/* The fuel is taken from the FIRST fuel word in a short text (title/description), never from a whole page:
   a page can mention other fuels in menus and ads. Petrol + LPG together is a petrol car converted to gas. */
function fuelEarliest(s) {
  s = String(s || '');
  const pats = [
    ['diesel', /diesel|d[iī]ze[lļ]|дизел|dizel|\b(?:tdi|cdi|hdi|dci|cdti|crdi|tdci|bluetec|d-?4d)\b/i],
    ['hybrid', /hybrid|hibrīd|гибрид/i],
    ['electric', /\belectric(?:al)?\s+(?:car|vehicle|motor|drive)|\bfully\s+electric|\belektro(?:auto|mobil\w*|motors)?\b|\belektriskais\b|\belektroauto|\belektromobil|электромобил|\bэлектро\b|электрокар|\bBEV\b/i],
    ['petrol', /petrol|benz|бензин|gasoline|\b(?:tsi|tfsi|fsi|gdi|vvt-?i|mpi)\b/i],
    ['lpg', /\blpg\b|gāze|gaze|газ/i]
  ];
  let best = null, hasPetrol = false, hasLpg = false;
  pats.forEach(function (p) {
    const m = p[1].exec(s); if (!m) return;
    if (p[0] === 'petrol') hasPetrol = true; if (p[0] === 'lpg') hasLpg = true;
    if (!best || m.index < best.i) best = { k: p[0], i: m.index };
  });
  if (!best) return null;
  if (best.k === 'lpg' && hasPetrol) return 'petrol';
  if (best.k === 'petrol' && hasLpg) return 'petrol';
  return best.k;
}
function hasLpg(s) { return /\blpg\b|\b(?:petrol|gasoline|benzin\w*)\s*[\/+]\s*gas\b|\bgas\s*[\/+]\s*(?:petrol|gasoline|benzin\w*)|(^|[^а-яёa-z])газ(?![а-яё])|(^|[^а-яё])газов\w*\s+(?:оборуд|установк|баллон)|(^|[^а-яё])гбо(?![а-яё])|(^|[^a-zāēīūčšž])gāz(?:e|es|i)(?![a-zāēīūčšž])|\bhbo\b|пропан|propān/i.test(String(s || '')); }
function normFuel(s) {
  s = String(s || '').toLowerCase();
  if (/diesel|d[iī]ze[lļ]|дизел|\bd\b/.test(s)) return 'diesel';
  if (/hybrid|hibrīd|гибрид/.test(s)) return 'hybrid';
  if (/electr|elektr|электр/.test(s)) return 'electric';
  if (/lpg|gāze|газ/.test(s)) return 'lpg';
  if (/petrol|benz|бензин|gasoline|otto/.test(s)) return 'petrol';
  return null;
}
function normGear(s) {
  s = String(s || '').toLowerCase();
  if (/automat|automāt|автомат|dsg|tiptronic|steptronic/.test(s)) return 'automatic';
  if (/manual|manuāl|механ|ручн|handschalt|schalt|mehānisk/.test(s)) return 'manual';
  return null;
}
function parseKm(v) {
  v = String(v || '');
  const m = v.match(/(\d{1,3}(?:[ ., ]\d{3})+|\d+(?:[.,]\d+)?)\s*(тыс\.?|tūkst\.?|tkm|k\b)?/i);
  if (!m) return null;
  let n = toNum(m[1]);
  if (n == null) return null;
  if (m[2] && n < 2000) n *= 1000;
  return Math.round(n);
}
function parseYear(v) {
  const m = String(v || '').match(/\b(19[89]\d|20[0-3]\d)\b/);
  return m ? parseInt(m[1], 10) : null;
}
function vinIn(text) {
  const re = /\b([A-HJ-NPR-Z0-9]{17})\b/g;
  let m;
  while ((m = re.exec(String(text || '').toUpperCase()))) {
    const s = m[1];
    if ((s.match(/\d/g) || []).length >= 5 && (s.match(/[A-Z]/g) || []).length >= 4) return s;
  }
  return null;
}
function parseText(text) {
  const t = String(text || '');
  const out = {};
  const P = t.match(/(?<![\d.,])(\d{1,3}(?:[ ., ]\d{3})+|\d{3,6})\s*(?:€|eur\b|euro)/i) || t.match(/(?:€|eur)\s*(\d{1,3}(?:[ ., ]\d{3})+|\d{3,6})/i) ||
    t.match(/(?:cena|цена|price|preis)[:\s]*(\d{1,3}(?:[ ., ]\d{3})+|\d{3,6})/i);
  if (P) { const n = toNum(P[1]); if (n >= 300 && n <= 500000) out.price = n; }
  const K = t.match(/(?:nobraukums|пробег|mileage|kilometerstand|l[aä]bis[oõ]it)[^0-9]{0,12}(\d{1,3}(?:[ ., ]\d{3})+|\d+)\s*(тыс|tūkst|tkm)?/i) ||
    t.match(/(?<![\d.,])(\d{1,3}(?:[ ., ]\d{3})+|\d{2,7})\s*(тыс\.?\s*)?(?:km|км|tkm)\b/i);
  if (K) { let n = toNum(K[1]); if (n != null) { if (K[2] && n < 2000) n *= 1000; if (n >= 0 && n <= 1500000) out.km = Math.round(n); } }
  const Y = t.match(/(?:gads|год выпуска|year|baujahr|erstzulassung|first registration|registreerimine|aasta|izlaiduma)[^0-9]{0,20}(?:\d{1,2}[\/.\-])?(19[89]\d|20[0-3]\d)/i) || t.match(/\b(19[89]\d|20[0-2]\d)\b/);
  if (Y) out.year = parseInt(Y[1], 10);
  const v = vinIn(t); if (v) out.vin = v;
  const f = fuelEarliest(t.slice(0, 3000)); if (f) out.fuel = f;
  const g = normGear(t); if (g) out.gearbox = g;
  return out;
}

/* ---------------- JSON-LD / Next.js data ---------------- */
function jsonLd(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try { const j = JSON.parse(m[1].trim()); (function flat(x) { if (Array.isArray(x)) x.forEach(flat); else if (x && typeof x === 'object') { out.push(x); if (x['@graph']) flat(x['@graph']); if (x.itemListElement) flat(x.itemListElement); if (x.item) flat(x.item); } })(j); } catch (e) { /* ignore */ }
  }
  return out;
}
function nextData(html) {
  const m = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}
function pick(o, path) { let c = o; for (let i = 0; i < path.length; i++) { if (c == null) return undefined; c = c[path[i]]; } return c; }
function itemFromObj(o, base) {
  if (!o || typeof o !== 'object') return null;
  let price = pick(o, ['tracking', 'price']);
  if (price == null) price = pick(o, ['price', 'priceRaw']);
  if (price == null && o.price && typeof o.price === 'object') price = o.price.priceFormatted || o.price.value || o.price.amount;
  if (price == null && o.offers) price = o.offers.price || (o.offers[0] && o.offers[0].price);
  if (price == null && (typeof o.price === 'number' || typeof o.price === 'string')) price = o.price;
  price = toNum(price);
  if (!(price >= 300 && price <= 500000)) return null;
  let km = pick(o, ['tracking', 'mileage']);
  if (km == null) km = pick(o, ['vehicle', 'mileageInKm']);
  if (km == null) km = o.mileageInKm != null ? o.mileageInKm : (o.mileage != null ? o.mileage : pick(o, ['mileageFromOdometer', 'value']));
  if (km != null && typeof km === 'object') km = km.value != null ? km.value : null;
  km = km == null ? null : parseKm(String(km));
  let vdFuel = null, vdYear = null;
  if (Array.isArray(o.vehicleDetails)) {
    // AutoScout24 card details: [{iconName:'mileage_road', data:'154,752 km'}, {iconName:'calendar', data:'06/2018'}, ...]
    o.vehicleDetails.forEach(function (d) {
      if (!d || typeof d !== 'object') return;
      const n = String(d.iconName || d.icon || d.name || '').toLowerCase(), v = d.data != null ? d.data : d.value;
      if (/mileage|road|odometer|speedometer/.test(n) && (km == null || km === 0)) km = parseKm(String(v));
      else if (/calendar|registration/.test(n) && vdYear == null) vdYear = parseYear(String(v));
      else if (/gas|fuel/.test(n) && !vdFuel) vdFuel = normFuel(String(v));
    });
  }
  if (km == null || km === 0) {
    let mm; try { mm = JSON.stringify(o).match(/"(?:mileage\w*|mileageInKm|odometer\w*)"\s*:\s*"?([\d.,\s]{3,12})/i); } catch (e) { mm = null; }
    if (mm) { const k2 = parseKm(mm[1]); if (k2 != null && k2 > 0) km = k2; }
  }
  let year = pick(o, ['tracking', 'firstRegistration']);
  if (year == null) year = pick(o, ['vehicle', 'firstRegistrationDate']);
  if (year == null) year = o.firstRegistration || o.productionDate || o.vehicleModelDate || o.dateVehicleFirstRegistered || o.year;
  year = parseYear(year) || vdYear;
  const href = o.url || o.href || pick(o, ['link', 'url']);
  const title = [pick(o, ['vehicle', 'make']) || o.make, pick(o, ['vehicle', 'model']) || o.model, pick(o, ['vehicle', 'modelVersionInput']) || o.name].filter(Boolean).join(' ');
  return { price: Math.round(price), km: km, year: year, url: href ? absUrl(href, base) : null, title: strip(title || ''), fuel: normFuel(pick(o, ['vehicle', 'fuelType']) || o.fuelType || '') || vdFuel };
}
function walkListings(node, base, out, depth) {
  if (!node || depth > 14) return;
  if (Array.isArray(node)) {
    if (node.length && node.every(function (x) { return x && typeof x === 'object'; })) {
      const items = [];
      node.forEach(function (x) { if (x.price != null || x.tracking || x.offers) { const it = itemFromObj(x, base); if (it) items.push(it); } });
      if (items.length >= Math.max(2, node.length * 0.5)) { items.forEach(function (i) { out.push(i); }); return; }
    }
    node.forEach(function (x) { walkListings(x, base, out, depth + 1); });
    return;
  }
  if (typeof node === 'object') Object.keys(node).forEach(function (k) { walkListings(node[k], base, out, depth + 1); });
}

/* ---------------- site parsers ---------------- */
const SS_LABELS = [
  ['make', /^(marka|марка|make|brand)$/], ['model', /^(modelis|модель|model)$/], ['year', /^(izlaiduma gads|год выпуска|year|year of issue|year of manufacture)$/],
  ['engine', /^(dzin[eē]js|dzin[eē]ja tips|motors|двигатель|мотор|тип двигателя|engine|engine type|type of engine|motor)$/], ['gearbox', /^([aā]trumk[aā]rba|коробка передач|коробка|transmission|gearbox|gear box)$/],
  ['mileage', /^(nobraukums|пробег|mileage|run|odometer)$/], ['color', /^(kr[aā]sa|цвет|colou?r)$/], ['body', /^(virsb[uū]ves tips|тип кузова|body type)$/],
  ['vin', /^(vin|vin kods|vin код|vin code)$/],
  /* motorcycles and quad bikes: engine size in cm3 ("Объём двигателя, cm3" / "Motora tilpums, cm3" / "Engine volume, cm3") */
  ['cc', /^(объ[её]м двигателя|motora tilpums|dzin[eē]ja tilpums|engine volume)$/]
];
/* The ad text sits in #msg_div_msg together with the photo gallery (nested divs), so we cannot stop at the first </div>.
   Take everything up to the options table (or the footer markers) instead. */
function ssDescription(html) {
  const m = /id=["']msg_div_msg["'][^>]*>/i.exec(html);
  if (!m) return '';
  const start = m.index + m[0].length;
  let end = start + 30000;
  [/<table[^>]*class=["'][^"']*options_list/i, /class=["']ads_opt_name["']/i, /id=["']msg_div_msg_end/i, /class=["'](?:msg_footer|ads_contacts|d1)["']/i, /id=["']contacts_table/i].forEach(function (re) {
    const sub = html.slice(start, end); const x = re.exec(sub);
    if (x && x.index > 40) end = start + x.index;
  });
  return strip(html.slice(start, end)).slice(0, 8000);
}
function parseSsListing(html, url) {
  const L = {};
  const re = /<td[^>]*class="ads_opt_name"[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*class="ads_opt"[^>]*>([\s\S]*?)<\/td>/gi;
  let m;
  while ((m = re.exec(html))) {
    const label = strip(m[1]).replace(/[:,].*$/, '').trim().toLowerCase();
    const val = strip(m[2]);
    SS_LABELS.forEach(function (p) { if (p[1].test(label) && !L[p[0]]) L[p[0]] = val; });
  }
  const pm = html.match(/class="ads_price"[^>]*>([\s\S]*?)<\/(?:td|span|div)>/i);
  const price = pm ? toNum(strip(pm[1])) : null;
  const desc = ssDescription(html);
  const eng = parseEngine(L.engine || '');
  const m2 = url.match(/\/msg\/[a-z]{2}\/transport\/cars\/([^/]+)\/([^/]+)\//);
  const listing = {
    make: L.make || null, model: L.model || null, year: parseYear(L.year), mileage_km: L.mileage ? parseKm(L.mileage) : null,
    asking_price: price, fuel: eng.fuel || normFuel(L.engine) || fuelEarliest(desc.slice(0, 1200)) || null, engine_l: eng.engine_l || null, gearbox: normGear(L.gearbox), color: L.color || null,
    model_raw: L.model || null, body: L.body || null, vin: vinIn(L.vin || desc), description: desc.slice(0, 8000),
    lpg: hasLpg(L.engine || '') || hasLpg(desc.slice(0, 3000))
  };
  if (listing.fuel && listing.fuel !== 'petrol' && listing.fuel !== 'lpg' && !hasLpg(L.engine || '')) listing.lpg = false;
  listing.src = { make: L.make ? 'table' : 'text', model: (L.model || (L.make && listing.model && L.make.toLowerCase().indexOf(String(listing.model).toLowerCase()) > -1)) ? 'table' : 'text', year: L.year ? 'table' : null, mileage_km: L.mileage ? 'table' : null,
    asking_price: price ? 'table' : null, gearbox: L.gearbox ? 'table' : null, fuel: (eng.fuel || normFuel(L.engine)) ? 'table' : (listing.fuel ? 'text' : null), vin: L.vin ? 'table' : (listing.vin ? 'text' : null) };
  const OTHER_MAKE = /^((other|others)( brands?| makes?)?|cit[sai]s?( markas?)?|citi|(другая|другие|прочие|прочее|иная)( марк[аи])?|—|-)$/i;
  if (!listing.make || OTHER_MAKE.test(listing.make)) {
    const pageTitle = strip((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    let g = guessMakeModel(listing.model || '');
    if (!g.make) g = guessMakeModel(pageTitle);
    if (!g.make) g = guessMakeModel(desc.slice(0, 500));
    if (g.make) { listing.make = g.make; listing.model = g.model || listing.model; } else listing.make = null;
  }
  const nm = cleanMakeModel(listing.make, listing.model); listing.make = nm.make; listing.model = nm.model;
  if (listing.make && !listing.model && /\s/.test(listing.make)) { const sp = listing.make.trim().split(/\s+/); listing.make = sp[0]; listing.model = sp.slice(1).join(' '); }
  /* ss.lv puts make and model together in the 'Marka' row, so a model taken from it is table data */
  if (listing.model && listing.src.make === 'table' && L.make && L.make.toLowerCase().indexOf(String(listing.model).toLowerCase().split(' ')[0]) > -1) listing.src.model = 'table';
  if (!listing.vin) listing.src.vin = null;
  const dt = ssDates(html); listing.posted = dt.posted; listing.updated = dt.updated; listing.ss_id = dt.id;
  const loc = ssLocation(html); listing.place = loc.place; listing.address = loc.address; listing.geo = loc.geo;
  listing.removed = !price && !L.year && !L.mileage;
  const m3 = url.match(/\/msg\/[a-z]{2}\/transport\/cars\/others\/[^/]+\.html/i);
  /* motorcycles and quad bikes (ss.lv "Мото транспорт"): the make is the last level of the category, there is no model level */
  const mv = ssMotoOf(url);
  if (mv) {
    listing.vtype = mv.vtype;
    const cc = parseInt(String(L.cc || '').replace(/\D/g, ''), 10); listing.cc = cc >= 30 && cc <= 3000 ? cc : null;
    listing.engine_l = null; listing.fuel = /elektr|electr|электр/i.test(L.cc || '') ? 'electric' : null; listing.lpg = false; listing.src.fuel = null;
    if (listing.mileage_km == null) { listing.mileage_km = motoKm(desc); if (listing.mileage_km != null) listing.src.mileage_km = 'text'; }
    return { listing: listing, hints: { ss_others: mv.make === 'other', ss_path: '/ru/transport/moto-transport/' + mv.sub + '/' + mv.make + '/', ss_vtype: mv.vtype, ss_make: mv.make, ss_model: null } };
  }
  return { listing: listing, hints: { ss_others: !!m3, ss_path: m3 ? '/ru/transport/cars/others/' : m2 ? '/ru/transport/cars/' + m2[1] + '/' + m2[2] + '/' : null, ss_make: m2 ? m2[1] : null, ss_model: m2 ? m2[2] : null } };
}
/* ss.lv contacts block: 'Place' (city or region) and, for some sellers, 'Address' with map coordinates */
function ssLocation(html) {
  const out = { place: null, address: null, geo: null };
  const re = /<td[^>]*class="ads_contacts_name"[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi; let m;
  while ((m = re.exec(html))) {
    const lab = strip(m[1]).replace(/:$/, '').trim().toLowerCase();
    if (/^(vieta|место|place)$/.test(lab) && !out.place) out.place = strip(m[2]).slice(0, 80) || null;
    if (/^(adrese|адрес|address)$/.test(lab) && !out.address) {
      out.address = strip(m[2]).slice(0, 120) || null;
      const c = m[2].match(/[?&]c=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/);
      if (c) { const la = parseFloat(c[1]), lo = parseFloat(c[2]); if (la > 50 && la < 60 && lo > 15 && lo < 32) out.geo = { lat: Math.round(la * 1e5) / 1e5, lon: Math.round(lo * 1e5) / 1e5 }; }
    }
  }
  return out;
}
/* ss.lv: the contacts script path carries the date the ad was first published; the footer shows the last raise date */
function ssDates(html) {
  const p = html.match(/\/js\/[a-z]{2}\/(20\d{2}-\d{2}-\d{2})\//);
  const u = html.match(/(?:Datums|Date|Дата):\s*(\d{2})\.(\d{2})\.(20\d{2})\s+(\d{2}:\d{2})/);
  const id = html.match(/value=['"](\d{6,})_\d+/);
  return { posted: p ? p[1] : null, updated: u ? u[3] + '-' + u[2] + '-' + u[1] + 'T' + u[4] : null, id: id ? id[1] : null };
}
/* ss.lv takes an ad off its lists 21 days after the last raise ("Дата:" in the footer), but the page itself stays open for months and looks
   like any other ad. Measured on 28 Dec 2026: the oldest ads in the lists of Audi A6, Volvo XC60, BMW 320 and Škoda Karoq were raised on 7-8 Dec,
   while pages raised in October still opened with a price. A day of margin covers the time zone and an ad raised a moment ago.
   Returns the time the ad left the lists, or null while it is still on sale (or the date is unknown). */
const SS_AD_DAYS = 21;
function ssExpired(updated, now) {
  const t = updated ? Date.parse(updated + ':00Z') : NaN; if (isNaN(t)) return null;
  const end = t + SS_AD_DAYS * 86400000;
  return now > end + 86400000 ? end : null;
}
/* ss.lv motorcycles and quad bikes: /msg/ru/transport/moto-transport/motorcycles/honda/xxxx.html, .../quadrocycles/cfmoto/xxxx.html */
function ssMotoOf(url) {
  const m = String(url || '').match(/ss\.(?:com|lv)\/(?:msg\/)?[a-z]{2}\/transport\/moto-transport\/(motorcycles|quadrocycles)\/([a-z0-9\-]+)\//i);
  return m ? { sub: m[1].toLowerCase(), make: m[2].toLowerCase(), vtype: /^quad/i.test(m[1]) ? 'quad' : 'moto' } : null;
}
/* mileage of a motorcycle from the ad text ("Nobraukums 23000", "19 000 km", "пробег 12 тыс."); null when not said */
function motoKm(text) {
  const t = String(text || '').slice(0, 3000).replace(/\u00a0/g, ' ');
  let m = t.match(/(?:nobraukum\w*|пробег\w*|mileage|odometer)\s*[:\-–]?\s*(?:ir\s*|~\s*)?(\d{1,3}(?:[ .]\d{3})+|\d{1,6})\s*(тыс\.?|t[uū]kst\.?|k\b)?/i);
  if (m) { let n = parseInt(m[1].replace(/\D/g, ''), 10); if (m[2]) n *= 1000; if (n >= 10 && n < 400000) return n; }
  m = t.match(/(\d{1,3}(?:[ .]\d{3})+|\d{3,6})\s*(?:km|км)\b/i);
  if (m) { const n = parseInt(m[1].replace(/\D/g, ''), 10); if (n >= 100 && n < 400000) return n; }
  return null;
}
/* ss.lv list of motorcycles or quad bikes: columns model, year, cm3, price (no mileage column) */
function parseSsMotoList(html, base) {
  const items = [];
  const rows = html.match(/<tr[^>]+id="tr_\d+"[\s\S]*?<\/tr>/gi) || [];
  rows.forEach(function (row) {
    const link = row.match(/<a[^>]+href="(\/(?:msg|[a-z]{2}\/msg)\/[^"]+)"/i);
    const cells = (row.match(/<td[^>]*class="msga2-o[^"]*"[^>]*>[\s\S]*?<\/td>/gi) || []).map(strip);
    if (cells.length < 3) return;
    const price = toNum(String(cells[cells.length - 1]).replace(/\/.*$/, ''));
    const year = parseYear(cells[1]);
    const cc = parseInt(String(cells[2] || '').replace(/\D/g, ''), 10);
    if (!(price >= 300 && price <= 200000) || !year) return;
    const dm = row.match(/<div class=["']?d1["']?>([\s\S]*?)<\/div>/i), desc = dm ? strip(dm[1]) : '';
    let img = null; const im = row.match(/<img[^>]+(?:data-src|src)=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/i);
    if (im) { const u = absUrl(im[1].replace(/&amp;/g, '&'), base); if (u && imgAllowed(u) && !/(logo|icon|noimage|placeholder|sprite)/i.test(u)) img = u; }
    items.push({ price: Math.round(price), km: motoKm(desc), year: year, cc: cc >= 30 && cc <= 3000 ? cc : null, model_raw: cells[0] || null, url: link ? absUrl(link[1], base) : null, title: ((cells[0] || '') + (desc ? ' · ' + desc : '')).slice(0, 160), fuel: null, engine_l: null, img: img });
  });
  return items;
}
/* which motorcycles of the make are this model: words of the model name (Z800, CRF, Hornet, 1250), then engine size within 15%.
   Too few: the same engine size in the whole make; still too few: the whole make, and the answer says so (matchBy). */
const MOTO_NOISE = { atv: 1, quad: 1, moto: 1, motorcycle: 1, motocikls: 1, kvadracikls: 1, kvadricikls: 1, utv: 1, eps: 1, abs: 1, new: 1 };
function motoPick(items, model, cc) {
  const c = function (x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ''); };
  const toks = String(model || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(function (t) { return t && !MOTO_NOISE[t] && (t.length >= 3 || (/\d/.test(t) && /[a-z]/.test(t))); });
  const whole = c(model);
  const ccOk = function (i, tol) { return !cc || !i.cc || Math.abs(i.cc - cc) <= cc * tol; };
  const byModel = items.filter(function (i) { const t = c(i.model_raw) || c(String(i.title).split(' · ')[0]); if (!t) return false; if (whole.length >= 2 && (t === whole || t.indexOf(whole) === 0 || (whole.indexOf(t) === 0 && t.length >= 3))) return true; return toks.some(function (k) { return t.indexOf(k) > -1; }); });
  const m1 = byModel.filter(function (i) { return ccOk(i, 0.15); });
  if (m1.length >= 3) return { items: m1, matchBy: 'model' };
  if (cc) { const m2 = items.filter(function (i) { return i.cc && Math.abs(i.cc - cc) <= cc * 0.1; }); if (m2.length >= 3) return { items: m2, matchBy: 'cc' }; }
  if (m1.length) return { items: m1, matchBy: 'model' };
  return { items: items, matchBy: 'make' };
}
const SS_MOTO_ALIAS = { motorcycles: { 'cfmoto': 'cf-moto', 'moto-guzzi': 'motto-guzzi', 'harley': 'harley-davidson' }, quadrocycles: { 'cf-moto': 'cfmoto', 'brp': 'can-am', 'can-am-brp': 'can-am' } };
async function hMotoComps(env, q, make, model) {
  let path = q.get('ssPath') || '';
  let mv = /^\/[a-z]{2}\/transport\/moto-transport\/(motorcycles|quadrocycles)\/([a-z0-9\-]+)\/$/i.exec(path);
  if (!mv) {
    const sub = q.get('vtype') === 'quad' ? 'quadrocycles' : 'motorcycles';
    let mk = slugify(make); mk = (SS_MOTO_ALIAS[sub] || {})[mk] || mk;
    if (!mk) return json(env, { ok: false, error: 'need_model', message: 'Make is required.' });
    path = '/ru/transport/moto-transport/' + sub + '/' + mk + '/'; mv = /^\/[a-z]{2}\/transport\/moto-transport\/(motorcycles|quadrocycles)\/([a-z0-9\-]+)\/$/i.exec(path);
  }
  const vtype = /^quad/i.test(mv[1]) ? 'quad' : 'moto';
  let base = 'https://www.ss.com' + path, others = mv[2] === 'other';
  const fetchAll = function (b, n) { const us = [b]; for (let k = 2; k <= n; k++) us.push(b + 'page' + k + '.html'); return Promise.all(us.map(function (u) { return getPage(u, 900).catch(function (e) { return { status: 0, text: '', url: u }; }); })); };
  let pages = await fetchAll(base, 8);
  /* a make without its own category on ss.lv is under "Другие" */
  if (!others && pages[0].status === 404) { others = true; base = 'https://www.ss.com/ru/transport/moto-transport/' + mv[1] + '/other/'; pages = await fetchAll(base, 8); }
  const first = pages[0], b = blockedBy(first);
  if (b) return json(env, { ok: false, source: 'ss', error: 'blocked', message: 'ss.com refused the server request (' + b + ').', searchUrl: base });
  if (first.status === 404 || !/id="tr_/.test(first.text)) return json(env, { ok: false, source: 'ss', error: first.status === 404 ? 'not_found' : 'parse_failed', message: first.status === 404 ? 'Category not found for this make.' : 'No ads found on the page.', searchUrl: base, vtype: vtype });
  let all = [];
  pages.forEach(function (p) { if (p.status === 200) all = all.concat(parseSsMotoList(p.text, p.url)); });
  all = dedupe(all);
  if (others && make) all = filterOthers(all, make, model);
  const cc = parseInt(q.get('ccm') || '', 10) || null;
  const pk = motoPick(all, model, cc);
  return json(env, { ok: pk.items.length > 0, source: 'ss', region: 'LV', label: 'ss.com', vtype: vtype, matchBy: pk.matchBy, makeTotal: all.length, searchUrl: base, items: pk.items, pages: pages.filter(function (p) { return p.status === 200; }).length, error: pk.items.length ? null : 'parse_failed', message: pk.items.length ? null : 'Page loaded but no ads were recognised.' });
}
function parseSsList(html, base) {
  const items = [];
  const rows = html.match(/<tr[^>]+id="tr_\d+"[\s\S]*?<\/tr>/gi) || [];
  rows.forEach(function (row) {
    if (/id="tr_(bnr|b)\b/i.test(row.slice(0, 40))) return;
    const link = row.match(/<a[^>]+href="(\/(?:msg|[a-z]{2}\/msg)\/[^"]+)"/i);
    const tds = (row.match(/<td[\s\S]*?<\/td>/gi) || []).map(strip).filter(Boolean);
    let price = null, year = null, km = null, eng = null;
    for (let i = tds.length - 1; i >= 0; i--) { if (/[€]|eur/i.test(tds[i]) && /\d/.test(tds[i])) { price = toNum(tds[i].replace(/\/.*$/, '')); break; } }
    tds.forEach(function (c) {
      if (year == null && /^(19[89]\d|20[0-3]\d)$/.test(c)) year = parseInt(c, 10);
      else if (km == null && /^\d[\d ]*\s*(тыс\.?|tūkst\.?)$/i.test(c)) km = parseKm(c);
      else if (eng == null && /^\d[.,]\d\s*[A-Za-zА-Яа-я]?$/.test(c)) eng = c;
    });
    if (km == null) tds.forEach(function (c) { if (km == null && /^\d{4,7}$/.test(c) && parseInt(c, 10) !== year) km = parseInt(c, 10); });
    if (!(price >= 300 && price <= 500000) || !year) return;
    const e = parseEngine(eng || '');
    let title = '';
    (row.match(/<a[^>]+href="\/(?:msg|[a-z]{2}\/msg)\/[^"]+"[^>]*>[\s\S]*?<\/a>/gi) || []).forEach(function (h) { const t = strip(h); if (t.length > title.length) title = t; });
    if (km == null) { const tk = title.match(/(\d{1,3}(?:[ \u00a0.]\d{3})+|\d{4,6})\s*(?:km|км)\b/i); if (tk) { const n = parseInt(tk[1].replace(/\D/g, ''), 10); if (n >= 1000 && n < 1500000) km = n; } }
    let img = null; const im = row.match(/<img[^>]+(?:data-src|src)=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/i);
    if (im) { const u = absUrl(im[1].replace(/&amp;/g, '&'), base); if (u && imgAllowed(u) && !/(logo|icon|noimage|placeholder|sprite)/i.test(u)) img = u; }
    items.push({ price: Math.round(price), km: km, year: year, url: link ? absUrl(link[1], base) : null, title: title.slice(0, 160), fuel: e.fuel || null, engine_l: e.engine_l || null, img: img });
  });
  return items;
}

/* autoplius.lt list: each ad is an <a class="announcement-item"> block */
/* engine power in kW written in a text: "110 kW", "110 kW (150 hp)", or horse power alone ("150 hp", "150 PS", "150 ZS", "150 л.с.") */
function powerKwIn(t) {
  t = String(t || ''); let m = t.match(/(?:^|[^\d.,])(\d{2,4})\s*kw\b/i); if (m) { const k = +m[1]; return k >= 25 && k <= 900 ? k : null; }
  m = t.match(/(?:^|[^\d.,])(\d{2,4})\s*(?:hp|bhp|ps|zs|ks|cv|ch|pk|к\.?\s?с\.?|л\.?\s?с\.?)(?![a-zа-я])/i); if (m) { const h = +m[1]; return h >= 35 && h <= 1200 ? Math.round(h / 1.35962) : null; }
  return null;
}
function parseAutopliusList(html, base) {
  const items = [];
  const re = /<a\s+href="(https?:\/\/[a-z.]*autoplius\.lt\/ads\/[^"]+?\.html)"\s+class="announcement-item[^"]*"/gi;
  const starts = []; let m;
  while ((m = re.exec(html))) starts.push({ i: m.index, url: m[1] });
  starts.forEach(function (s, k) {
    const block = html.slice(s.i, k + 1 < starts.length ? starts[k + 1].i : s.i + 9000);
    const pm = block.match(/announcement-pricing-info[\s\S]*?<strong[^>]*>\s*((?:[\d\s.,]|&nbsp;|&#160;)+)\s*(?:&euro;|€)/i);
    const price = pm ? toNum(pm[1]) : null;
    if (!(price >= 300 && price <= 500000)) return;
    const t = block.match(/class="announcement-title"[^>]*>([\s\S]*?)<\/div>/i);
    const head = block.match(/class="announcement-title-parameters"[\s\S]*?<\/div>\s*<\/div>/i);
    const headSpans = head ? (head[0].match(/<span[^>]*>([\s\S]*?)<\/span>/gi) || []).map(strip) : [];
    let year = null; headSpans.forEach(function (x) { const y = x.match(/^(19[89]\d|20[0-3]\d)(?:-\d{2})?$/); if (y && !year) year = parseInt(y[1], 10); });
    const pb = block.match(/class="announcement-parameters-block"[\s\S]*?<\/div>\s*<\/div>/i);
    const ps = pb ? (pb[0].match(/<span[^>]*>([\s\S]*?)<\/span>/gi) || []).map(strip) : [];
    let km = null, fuel = null, gear = null, eng = null;
    ps.forEach(function (x) {
      if (km == null && /^\d[\d\s]*\s*km$/i.test(x)) km = parseKm(x);
      else if (!fuel && normFuel(x)) fuel = normFuel(x);
      else if (!gear && /automat|manual|mechan/i.test(x)) gear = /automat/i.test(x) ? 'automatic' : 'manual';
      else if (!eng && /\d[.,]\d\s*l/i.test(x)) eng = x;
    });
    const im = block.match(/(?:data-src|src)="(https:\/\/autoplius-img\.dgn\.lt\/[^"]+?\.(?:jpe?g|png|webp))"/i);
    const title = [t ? strip(t[1]) : '', headSpans.filter(function (x) { return !/^\d{4}(-\d{2})?$/.test(x); }).join(' '), eng || ''].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    items.push({ price: Math.round(price), km: km, year: year, url: s.url, title: title.slice(0, 160), fuel: fuel, gear: gear, img: im ? im[1] : null, power_kw: powerKwIn(ps.join(' ')) });
  });
  return items;
}
function parseAs24List(html, base) {
  const items = [];
  const re = /<article\b[^>]*data-guid=["'][^"']+["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const g = function (n) { const x = tag.match(new RegExp('data-' + n + '=["\']([^"\']*)["\']', 'i')); return x ? x[1] : null; };
    const price = toNum(g('price'));
    if (!(price >= 300)) continue;
    const endIdx = html.indexOf('</article>', m.index);
    const body = endIdx > -1 ? html.slice(m.index + tag.length, Math.min(endIdx, m.index + tag.length + 12000)) : '';
    let full = '';
    const h2 = body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (h2) full = strip(h2[1]);
    if (!full) { const al = body.match(/<a[^>]+href="[^"]*\/offers\/[^"]*"[^>]*>([\s\S]*?)<\/a>/i); if (al) full = strip(al[1]); }
    let img = null; const ims = body.match(/https:\/\/[a-z0-9.-]*autoscout24\.(?:net|com|de)\/[^"'\s<>]+\.(?:jpe?g|png|webp)/i);
    if (ims && imgAllowed(ims[0]) && !/(logo|icon|placeholder)/i.test(ims[0])) img = ims[0].replace(/&amp;/g, '&');
    const mmTitle = [g('make'), g('model')].filter(Boolean).join(' ');
    const title0 = (full && full.length > mmTitle.length ? full : (mmTitle + (full ? ' ' + full : ''))).slice(0, 200);
    items.push({ price: Math.round(price), km: g('mileage') != null ? parseKm(g('mileage')) : null, year: parseYear(g('first-registration')), url: g('guid') ? base.replace(/\/lst.*$/, '') + '/offers/' + g('guid') : null,
      title: title0, img: img, fuel: ({ b: 'petrol', d: 'diesel', e: 'electric', l: 'lpg' })[String(g('fuel-type') || '').toLowerCase()] || normFuel(g('fuel-type')),
      power_kw: powerKwIn((strip(body).match(/\d{2,4}\s*kW\b[^)]{0,20}\)?/i) || [''])[0]) });
  }
  if (items.length) return items;
  const nd = nextData(html);
  if (nd) walkListings(nd, base, items, 0);
  return items;
}
function parseGenericList(html, base) {
  let items = [];
  const nd = nextData(html);
  if (nd) walkListings(nd, base, items, 0);
  if (!items.length) {
    jsonLd(html).forEach(function (o) {
      if (o.offers || o.price) { const it = itemFromObj(o, base); if (it) items.push(it); }
    });
  }
  if (!items.length) items = parseAs24List(html, base).concat(parseSsList(html, base));
  if (!items.length) {
    // last resort: look around every price in the visible text
    const text = strip(html);
    const re = /(?<![\d.,])(\d{1,3}(?:[ .]\d{3})+|\d{4,6})\s*€/g;
    let m;
    while ((m = re.exec(text)) && items.length < 80) {
      const price = toNum(m[1]);
      if (!(price >= 500 && price <= 300000)) continue;
      const ctx = text.slice(Math.max(0, m.index - 260), m.index + 60);
      const yr = ctx.match(/\b(20[0-2]\d|199\d)\b/);
      const km = ctx.match(/(?<![\d.,])(\d{1,3}(?:[ .]\d{3})+|\d{4,6})\s*km/i);
      if (yr) items.push({ price: price, km: km ? toNum(km[1]) : null, year: parseInt(yr[1], 10), url: null, title: '', fuel: null, weak: true });
    }
  }
  return dedupe(items);
}
function dedupe(items) {
  const seen = {};
  return items.filter(function (i) { const id = String(i.url || '').match(/\/([a-z0-9]{4,})\.html?(?:$|[?#])/i) || String(i.url || '').match(/\/offers\/([^/?#]+)/i); const k = id ? 'id:' + id[1].toLowerCase() : (i.url || '') + '|' + i.price + '|' + i.km + '|' + i.year; if (seen[k]) return false; seen[k] = 1; return true; });
}
/* AutoScout24 detail page: everything is in the __NEXT_DATA__ JSON */
function parseAs24Listing(html, url) {
  const nd = nextData(html); const L = nd && pick(nd, ['props', 'pageProps', 'listingDetails']);
  if (!L || !L.vehicle) return null;
  const v = L.vehicle, raw = v.rawData || {};
  const fc = String((v.fuelCategory && v.fuelCategory.raw) || (raw.fuels && raw.fuels.fuelCategory && raw.fuels.fuelCategory.raw) || '').toUpperCase();
  const ff = String((v.fuelCategory && v.fuelCategory.formatted) || '') + ' ' + String((v.primaryFuel && v.primaryFuel.formatted) || '');
  let fuel = { B: 'petrol', D: 'diesel', E: 'electric', L: 'lpg', C: 'petrol', '2': 'hybrid', '3': 'hybrid' }[fc] || null;
  if (/electric\s*\/\s*(gasoline|diesel)|hybrid|elektro\s*\/\s*(benzin|diesel)/i.test(ff)) fuel = 'hybrid';
  if (!fuel) fuel = normFuel(ff);
  const tt = String(v.transmissionType || '').toLowerCase();
  const gearbox = /auto|semi/.test(tt) ? 'automatic' : /manu|schalt/.test(tt) ? 'manual' : normGear(tt);
  const ccm = parseFloat(v.rawDisplacementInCCM || v.rawCylinderCapacity || 0);
  const price = (L.prices && L.prices.public && L.prices.public.priceRaw) || (L.prices && L.prices.dealer && L.prices.dealer.priceRaw) || null;
  const yr = String(v.firstRegistrationDateRaw || (raw.productionDate && raw.productionDate.raw) || '').slice(0, 4);
  const loc = L.location || {};
  const dmg = raw.condition && raw.condition.damage || {};
  const cf = L.vehicleReport && L.vehicleReport.carfax;
  const desc = strip(String(L.description || '').replace(/<\/(li|p|div|br)>/gi, '. ')).slice(0, 8000);
  const listing = {
    make: v.make || null, model: (v.model && v.modelGroup && /er$|series|serie|klasse|class|-reihe/i.test(v.modelGroup) && v.model !== v.modelGroup ? v.model : (v.modelGroup || v.model)) || null, model_raw: [v.model, v.modelVersionInput].filter(Boolean).join(' ') || null,
    year: /^\d{4}$/.test(yr) ? parseInt(yr, 10) : null, mileage_km: v.mileageInKmRaw != null ? Math.round(v.mileageInKmRaw) : null,
    asking_price: price ? Math.round(price) : null, fuel: fuel === 'lpg' ? 'petrol' : fuel, lpg: fuel === 'lpg', gearbox: gearbox,
    engine_l: ccm > 400 ? Math.round(ccm / 100) / 10 : null, power_kw: v.rawPowerInKw || null, drive: driveNorm(v.driveTrain || (raw.driveTrain)), body: v.bodyType || null, color: null,
    vin: null, description: desc,
    posted: L.createdTimestampWithOffset ? String(L.createdTimestampWithOffset).slice(0, 10) : null, updated: null,
    place: [loc.zip, loc.city].filter(Boolean).join(' ') + (loc.countryCode ? ', ' + loc.countryCode : '') || null,
    address: [loc.street, [loc.zip, loc.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null,
    geo: loc.latitude && loc.longitude ? { lat: Math.round(loc.latitude * 1e5) / 1e5, lon: Math.round(loc.longitude * 1e5) / 1e5 } : null,
    dealer: !!(L.seller && L.seller.isDealer), seller_name: L.seller && (L.seller.companyName || L.seller.contactName) || null,
    accident: v.hadAccident === true || dmg.isCurrentlyDamaged === true ? true : (dmg.accidentFree === true || v.hadAccident === false ? false : null),
    repaired_damage: dmg.hasRepairedDamages === true, owners: v.noOfPreviousOwners || null,
    warranty: L.warrantyExists ? (L.warranty || true) : null,
    report_url: cf && (cf.reportUrlEn || cf.reportUrlDe || cf.reportUrlFr) || null, report_name: cf ? 'Carfax' : null
  };
  listing.src = { make: 'table', model: 'table', year: listing.year ? 'table' : null, mileage_km: listing.mileage_km != null ? 'table' : null, asking_price: listing.asking_price ? 'table' : null,
    fuel: listing.fuel ? 'table' : null, gearbox: listing.gearbox ? 'table' : null, vin: null };
  const nm = cleanMakeModel(listing.make, listing.model); listing.make = nm.make; listing.model = nm.model || listing.model;
  const images = (L.images || []).filter(function (u) { return typeof u === 'string'; }).map(function (u) { return u.replace(/\/\d+x\d+\.webp$/, '/720x540.webp'); }).slice(0, 30);
  return { listing: listing, image: images[0] || null, images: images, title: [v.make, v.model, v.modelVersionInput].filter(Boolean).join(' '), hints: {} };
}
/* autoportaal.ee (Estonia): every listing carries schema.org Product data (make, model, year, km, VIN, price) */
function apProducts(html) {
  const out = [], re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi; let m;
  const walk = function (o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (o['@type'] === 'Product' || o['@type'] === 'Car') out.push(o); Object.keys(o).forEach(function (k) { const v = o[k]; if (v && typeof v === 'object' && k !== 'offers' && k !== 'brand') walk(v); }); } };
  while ((m = re.exec(html))) { try { walk(JSON.parse(m[1])); } catch (e) { } }
  return out;
}
function driveNorm(x) { const s = String((x && x.formatted) || x || ''); return /all|four|4x4|4wd|awd|allrad/i.test(s) ? 'awd' : /front|vorder/i.test(s) ? 'fwd' : /rear|hinter/i.test(s) ? 'rwd' : null; }
function apFuel(f) { const s = String(f || '').toLowerCase(); return /plug|hybrid|hübriid/.test(s) ? 'hybrid' : /diesel|diisel/.test(s) ? 'diesel' : /electr|elekter/.test(s) ? 'electric' : /lpg|cng|gaas|gas/.test(s) ? 'lpg' : /petrol|bensiin|gasoline/.test(s) ? 'petrol' : null; }
function apItem(o) {
  const off = (Array.isArray(o.offers) ? o.offers[0] : o.offers) || {};
  const price = parseFloat(off.price), eng = o.vehicleEngine || {}, disp = eng.engineDisplacement && parseFloat(eng.engineDisplacement.value), kw = eng.enginePower && parseFloat(eng.enginePower.value);
  const km = o.mileageFromOdometer && o.mileageFromOdometer.value != null ? Math.round(parseFloat(o.mileageFromOdometer.value)) : null;
  const yr = parseInt(o.vehicleModelDate || o.modelDate || String(o.dateVehicleFirstRegistered || '').slice(0, 4), 10) || null;
  const tr = String(o.vehicleTransmission || '').toLowerCase();
  const desc = String(o.description || ''); const tm = desc.match(/auto\s+(.+?),\s*\d{4},/i);
  const img = Array.isArray(o.image) ? o.image[0] : (typeof o.image === 'string' ? o.image : null);
  return { price: price > 0 ? Math.round(price) : null, km: km, year: yr, url: off.url || o.url || null, title: (tm ? tm[1] : o.name || '').slice(0, 120) + (o.vehicleConfiguration ? ' · ' + String(o.vehicleConfiguration).split(',').slice(0, 2).join(',') : ''),
    fuel: apFuel(o.fuelType || eng.fuelType), gear: /auto/.test(tr) ? 'automatic' : /manu/.test(tr) ? 'manual' : null, img: img || null,
    engine_l: disp > 0 && disp < 10 ? disp : null, power_kw: kw || null, vin: o.vehicleIdentificationNumber || null, drive: driveNorm(o.driveWheelConfiguration),
    make: o.brand && o.brand.name || null, model: o.model || null, name: o.name || null };
}
function parseApList(html) {
  const th = {}, re = /id="aimg(\d+)"[^>]*?\ssrc="([^"]+)"/g; let m; while ((m = re.exec(html))) th[m[1]] = m[2];
  return apProducts(html).map(apItem).filter(function (i) { return i.url && i.price >= 300 && i.price <= 500000; }).map(function (i) { const id = (i.url.match(/\/(\d+)$/) || [])[1]; if (id && th[id]) i.img = th[id]; return i; });
}
function parseApListing(html, url) {
  const ps = apProducts(html); if (!ps.length) return null;
  const id = (url.match(/\/(\d+)(?:[?#]|$)/) || [])[1];
  const o = ps.filter(function (x) { const off = (Array.isArray(x.offers) ? x.offers[0] : x.offers) || {}; return id && String(off.url || '').indexOf('/' + id) > -1; })[0] || ps[0];
  const it = apItem(o), t = strip(html);
  const loc = (html.match(/class="location"[^>]*>([\s\S]*?)<\/div>/i) || [])[1];
  const sel = (t.match(/Müüja:\s*(.+?)\s+(?:[A-ZÕÄÖÜ][a-zõäöü]+,\s*Eesti|Telefon)/) || [])[1];
  const li = t.indexOf('Lisainfo'); const extra = li > -1 ? t.slice(li + 8, li + 1500).replace(/\s+(Mootorsõidukimaks|Registreerimistasu|Aastamaks)[\s\S]*$/, '') : '';
  const listing = { make: it.make, model: it.model, model_raw: (String(o.description || '').match(/auto\s+(.+?),\s*\d{4},/i) || [])[1] || it.name, year: it.year, mileage_km: it.km, asking_price: it.price,
    fuel: it.fuel === 'lpg' ? 'petrol' : it.fuel, lpg: it.fuel === 'lpg', gearbox: it.gear, engine_l: it.engine_l, power_kw: it.power_kw, drive: it.drive, body: o.bodyType || null, color: o.color || null,
    vin: it.vin && /^[A-HJ-NPR-Z0-9]{17}$/.test(it.vin) ? it.vin : null, description: (String(o.description || '') + '. ' + extra).slice(0, 8000), posted: null, updated: null,
    place: loc ? strip(loc) : null, address: null, geo: null, dealer: /(?:^|[\s,(])(?:OÜ|AS|SIA|UAB)(?=$|[\s,.)])/.test(sel || ''), seller_name: sel || null, accident: null, repaired_damage: false, owners: null, warranty: null };
  listing.src = { make: 'table', model: 'table', year: listing.year ? 'table' : null, mileage_km: listing.mileage_km != null ? 'table' : null, asking_price: listing.asking_price ? 'table' : null, fuel: listing.fuel ? 'table' : null, gearbox: listing.gearbox ? 'table' : null, vin: listing.vin ? 'table' : null };
  const nm = cleanMakeModel(listing.make, listing.model); listing.make = nm.make; listing.model = nm.model || listing.model;
  const images = (Array.isArray(o.image) ? o.image : []).filter(function (u) { return typeof u === 'string'; }).slice(0, 30);
  return { listing: listing, image: images[0] || null, images: images, title: listing.model_raw || it.name, hints: {} };
}
/* auto24 (auto24.ee / .lv / .lt, every language): one database, the same page. The main table rows carry fixed classes
   (field-month_and_year, field-mootorvoimsus ...), so they are read by class, never by the label text.
   "-location" says where the car really is: an ad on auto24.lv is often a car standing in Estonia. */
const A24_COUNTRY = [['EE', /igaunij|eesti|эстони|estonia|estij/i], ['LV', /latvij|läti|латви|latvia/i], ['LT', /lietuv|leedu|литв|lithuania/i],
  ['FI', /somij|soome|финлянд|finland|suomi|suomij/i], ['SE', /zviedrij|rootsi|швеци|sweden|švedij/i], ['DE', /vācij|saksamaa|германи|germany|vokietij/i],
  ['PL', /polij|poola|польш|poland|lenkij/i], ['NL', /nīderland|holland|нидерланд|netherlands|nyderland/i], ['BE', /beļģij|belgia|бельги|belgium|belgij/i], ['FR', /francij|prantsus|франци|france|prancūzij/i]];
function a24Country(s) { s = String(s || ''); for (let i = 0; i < A24_COUNTRY.length; i++) if (A24_COUNTRY[i][1].test(s)) return A24_COUNTRY[i][0]; return null; }
function a24Fuel(s) { s = String(s || '').toLowerCase(); if (/plug|pistik/.test(s)) return 'hybrid'; if (/hübriid|hibrīd|hibrid|гибрид|hybrid/.test(s)) return 'hybrid'; if (/diisel|d[iī]zel|дизел|diesel/.test(s)) return 'diesel'; if (/elekt|электр/.test(s)) return 'electric'; if (/gaas|gāz|газ|lpg|cng|dujos/.test(s)) return 'lpg'; if (/bensiin|benz|бензин|petrol|gasoline/.test(s)) return 'petrol'; return null; }
function a24Gear(s) { s = String(s || '').toLowerCase(); if (/autom|автомат|dsg|variator|вариатор|cvt/.test(s)) return 'automatic'; if (/manu|käsi|mehān|механ|ручн|mechanin/.test(s)) return 'manual'; return null; }
function a24Drive(s) { s = String(s || '').toLowerCase(); if (/neliveo|nelikvedu|pilnpiedz|полн|four|all|4x4|awd|visų/.test(s)) return 'awd'; if (/esivedu|priekš|передн|front|priekin/.test(s)) return 'fwd'; if (/tagavedu|aizmug|задн|rear|galin/.test(s)) return 'rwd'; return null; }
function parseA24Listing(html, url) {
  const tbl = (html.match(/<table class="main-data">([\s\S]*?)<\/table>/i) || [])[1];
  if (!tbl) return null;
  const F = {}; const re = /<tr class="field-([a-z_0-9]+)">([\s\S]*?)<\/tr>/gi; let m;
  while ((m = re.exec(tbl))) { const v = m[2].match(/<span class="value">([\s\S]*?)<\/span>/i); F[m[1]] = strip(v ? v[1] : m[2].replace(/<td class="label">[\s\S]*?<\/td>/i, '')); }
  const yr = (F.month_and_year || '').match(/(19[5-9]\d|20[0-3]\d)/);
  const eng = F.mootorvoimsus || '';
  const ccm = (html.match(/(\d{3,4})\s*(?:<span class="-unit">)?\s*cm(?:&sup3;|³|3)/i) || [])[1];
  const el = (eng.match(/(?:^|\s)(\d{1,2}[.,]\d)(?:\s|$|kw|l)/i) || [])[1];
  const kw = (eng.match(/(\d{2,4})\s*kW/i) || [])[1];
  let engine_l = el ? parseFloat(el.replace(',', '.')) : null;
  if (!engine_l && ccm && +ccm >= 500 && +ccm <= 8000) engine_l = Math.round(+ccm / 100) / 10;
  const price = toNum((F.hind || '').replace(/eur.*$/i, ''));
  const fuelRaw = a24Fuel(F.kytus);
  const loc = strip((html.match(/<div class="-location">([\s\S]*?)<\/div>/i) || [])[1] || '');
  const status = strip((html.match(/<div class="-status">([\s\S]*?)<\/div>/i) || [])[1] || '');
  const og = meta(html, 'og:description') || '';
  const country = a24Country(loc.replace(/^[^:]*:/, '')) || a24Country((og.match(/-\s*[^-]*$/) || [''])[0]);
  const other = strip((html.match(/<div class="-user_other">([\s\S]*?)<\/div>/i) || [])[1] || '');
  const equip = []; const eq = (html.match(/class="section vEquipment[\s\S]*?(?=<h2 class="commonSubtitle"|$)/i) || [''])[0]; const ire = /<li class="item[^"]*">([^<]+)/g; let im;
  while ((im = ire.exec(eq)) && equip.length < 150) equip.push(dec(im[1]).trim());
  const title = strip((html.match(/<h1 class="commonSubtitle">([\s\S]*?)<div/i) || [])[1] || meta(html, 'og:title') || '');
  const crumbs = []; const cre = /class="b-breadcrumbs__item">([^<]+)</g; let cm; while ((cm = cre.exec(html))) crumbs.push(dec(cm[1]).trim());
  let make = crumbs[1] || null, model = crumbs[2] || null;
  if (!make || !model) { const gm = guessMakeModel(title); make = make || gm.make; model = model || gm.model; }
  const listing = {
    make: make, model: model, model_raw: title.replace(/^\s*\S+\s+/, '') || model, year: yr ? parseInt(yr[1], 10) : null,
    mileage_km: F.labisoit ? parseKm(F.labisoit) : null, asking_price: price >= 100 && price <= 2000000 ? Math.round(price) : null,
    fuel: fuelRaw === 'lpg' ? 'petrol' : fuelRaw, lpg: fuelRaw === 'lpg' || /bensiin\s*\+\s*gaas|benzīns\s*\+\s*gāze|бензин\s*\+\s*газ/i.test(F.kytus || ''),
    gearbox: a24Gear(F.kaigukast_kaikudega), engine_l: engine_l > 0.5 && engine_l < 10 ? engine_l : null, power_kw: kw ? parseInt(kw, 10) : null,
    drive: a24Drive(F.vedavsild), body: F.keretyyp || null, color: F.varvus || null, vin: null,
    description: [other, equip.length ? equip.join(', ') : ''].filter(Boolean).join('. ').slice(0, 8000),
    posted: null, updated: null, place: loc.replace(/^[^:]*:\s*/, '') || null, address: null, geo: null,
    country: country, registered_in: a24Country(status), dealer: false, seller_name: null, accident: null, repaired_damage: false, owners: null, warranty: null
  };
  listing.src = { make: 'table', model: 'table', year: listing.year ? 'table' : null, mileage_km: listing.mileage_km != null ? 'table' : null, asking_price: listing.asking_price ? 'table' : null,
    fuel: listing.fuel ? 'table' : null, gearbox: listing.gearbox ? 'table' : null, vin: null };
  const nm = cleanMakeModel(listing.make, listing.model); listing.make = nm.make; listing.model = nm.model || listing.model;
  const images = []; const gre = /class="vImages__item[^"]*" href="(https:\/\/[^"]+\.jpe?g)"/gi; let gm2; while ((gm2 = gre.exec(html)) && images.length < 30) if (images.indexOf(gm2[1]) < 0) images.push(gm2[1]);
  const ogi = meta(html, 'og:image'); if (ogi && images.indexOf(ogi) < 0) images.unshift(ogi);
  return { listing: listing, image: images[0] || null, images: images, title: title, hints: {} };
}
function parseGenericListing(html, url) {
  const L = { make: null, model: null, year: null, mileage_km: null, asking_price: null, fuel: null, gearbox: null, color: null, body: null, vin: null, description: '' };
  let image = meta(html, 'og:image');
  const nd = nextData(html);
  const ld = jsonLd(html).filter(function (o) { return /Car|Vehicle|Product/i.test(String(o['@type'])); })[0];
  if (ld) {
    const it = itemFromObj(ld, url);
    if (it) { L.asking_price = it.price; L.mileage_km = it.km; L.year = it.year; }
    L.vin = ld.vehicleIdentificationNumber ? vinIn(ld.vehicleIdentificationNumber) : null;
    L.fuel = normFuel(ld.fuelType || ''); L.gearbox = normGear(ld.vehicleTransmission || ''); L.color = ld.color || null; L.body = ld.bodyType || null;
    const gm = guessMakeModel((ld.brand && (ld.brand.name || ld.brand)) ? (ld.brand.name || ld.brand) + ' ' + (ld.model || ld.name || '') : (ld.name || ''));
    L.make = gm.make; L.model = ld.model && typeof ld.model === 'string' ? ld.model : gm.model;
    if (!image && ld.image) image = Array.isArray(ld.image) ? ld.image[0] : (ld.image.url || ld.image);
  }
  if (nd) {
    const found = [];
    walkListings(nd, url, found, 0);
  }
  const title = meta(html, 'og:title') || (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [0, ''])[1];
  const text = strip(html).slice(0, 60000);
  const tx = parseText(text.slice(0, 12000));
  if (!L.make) { const gm = guessMakeModel(strip(title)); L.make = gm.make; L.model = gm.model; }
  if (L.asking_price == null) { const pm = parseText(strip(title) + ' ' + (meta(html, 'og:description') || '')); L.asking_price = pm.price || tx.price || null; }
  if (L.mileage_km == null) L.mileage_km = tx.km != null ? tx.km : null;
  if (L.year == null) L.year = tx.year || null;
  if (!L.vin) L.vin = tx.vin || null;
  if (!L.fuel) L.fuel = fuelEarliest(strip(title) + ' ' + (meta(html, 'og:description') || '')) || tx.fuel || null;
  if (!L.gearbox) L.gearbox = tx.gearbox || null;
  L.description = (meta(html, 'og:description') || '').slice(0, 600);
  return { listing: L, image: image ? absUrl(image, url) : null, title: strip(title || '') };
}


/* ---------------- photos ---------------- */
const IMG_HOSTS = [
  /(^|\.)copart\.com$/, /(^|\.)iaai\.com$/, /(^|\.)vincheck\.it\.com$/,
  /(^|\.)ss\.(com|lv)$/, /(^|\.)autoscout24\.(net|com|de)$/, /(^|\.)autoplius\.lt$/, /(^|\.)dgn\.lt$/, /(^|\.)auto24\.(ee|lv|lt)$/,
  /(^|\.)olxcdn\.com$/, /(^|\.)classistatic\.de$/, /(^|\.)autoportaal\.ee$/, /(^|\.)autovit\.ro$/, /(^|\.)img-bcg\.eu$/, /(^|\.)autogidas\.lt$/, /(^|\.)autouncle\.com$/, /(^|\.)pkw\.net$/, /(^|\.)kleinanzeigen\.de$/
];
function imgAllowed(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && IMG_HOSTS.some(function (re) { return re.test(x.hostname); }); } catch (e) { return false; }
}
function collectImages(html, base) {
  const out = [], seen = {};
  function add(u) {
    if (!u) return;
    u = absUrl(String(u).replace(/&amp;/g, '&'), base);
    if (!u || !imgAllowed(u)) return;
    if (/(logo|icon|sprite|banner|avatar|flag|noimage|placeholder)/i.test(u) || /\/img\/m\//i.test(u) || /-\d{2,3}x\d{2,3}\.png$/i.test(u)) return;
    // ss.com: thumbnails (.t.jpg, .th2.jpg, .th.jpg) -> large (.800.jpg)
    const big = u.replace(/\.(?:th2|th|t|\d{2,3})\.(jpe?g|png)(\?.*)?$/i, '.800.$1');
    const key = big.replace(/\.\d{2,4}\.(jpe?g|png)$/i, '');
    if (seen[key]) return; seen[key] = 1; out.push(big);
  }
  let m; const re = /(?:src|data-src|data-original|href|content)=["']([^"']+\.(?:jpe?g|png)(?:\?[^"']*)?)["']/gi;
  while ((m = re.exec(html)) && out.length < 40) add(m[1]);
  const re2 = /https?:\/\/i\.ss\.(?:com|lv)\/gallery\/[^"'\s<>)\\]+?\.(?:jpe?g|png)/gi;
  while ((m = re2.exec(html)) && out.length < 40) add(m[0]);
  const og = meta(html, 'og:image'); if (og) add(og);
  return out.slice(0, 20);
}
async function hImg(env, q) {
  const url = q.get('url');
  if (!url || !imgAllowed(url)) return json(env, { ok: false, error: 'bad_url' }, 400);
  const r = await fetch(url, { headers: { 'user-agent': UA, 'referer': new URL(url).origin + '/', 'accept': 'image/avif,image/webp,image/*,*/*;q=0.8' }, cf: { cacheTtl: 86400, cacheEverything: true } });
  const ct = r.headers.get('content-type') || '';
  const len = parseInt(r.headers.get('content-length') || '0', 10);
  if (!r.ok || !/^image\//i.test(ct)) return json(env, { ok: false, error: 'not_image', status: r.status }, 502);
  if (len > 6000000) return json(env, { ok: false, error: 'too_large' }, 413);
  const buf = await r.arrayBuffer();
  if (buf.byteLength > 6000000) return json(env, { ok: false, error: 'too_large' }, 413);
  return new Response(buf, { status: 200, headers: Object.assign({ 'content-type': ct, 'cache-control': 'public, max-age=86400' }, cors(env)) });
}

/* ---------------- generation of the car from its photos ----------------
   Asked only by the app, and only when the year of a car is the first year of a new body (a 2018 A6 can be the old C7 or the new C8) and the ad
   does not say which. Two photos of the ad go to a vision model of Cloudflare Workers AI (free daily allowance; when it is used up or the AI binding is not
   switched on, the answer is simply ok:false and the app goes on without it). The model chooses between the two neighbouring generations, the second
   photo with the options in the opposite order (a model likes the first or the last option); an answer counts only when both photos agree. It is a hint,
   never a fact, and the app says so. The answer is kept in the Cloudflare cache, so the same ad costs nothing the second time. */
const PG_MODELS = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/meta/llama-3.2-11b-vision-instruct'];   // the stronger one first, the other when it is refused or gone
const PG_MAX_BYTES = 3500000;
function pgGens(s) {
  const out = []; String(s || '').split('|').forEach(function (x) {
    const m = /^([A-Za-z0-9][\w .\-]{0,11})~(\d{4})$/.exec(x.trim());
    if (m && +m[2] >= 1990 && +m[2] <= 2035 && out.length < 4) out.push({ name: m[1].trim(), year: +m[2] });
  });
  return out.length >= 2 ? out : null;
}
function pgSniff(b) {   // the type from the first bytes: the site's header is not trusted
  if (b.length > 12 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}
function pgB64(b) { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(s); }
async function pgImage(url) {
  if (!imgAllowed(url)) return null;
  const r = await fetch(url, { headers: { 'user-agent': UA, 'referer': new URL(url).origin + '/', 'accept': 'image/jpeg,image/png,image/webp,image/*;q=0.8' }, cf: { cacheTtl: 86400, cacheEverything: true } });
  if (!r.ok) return null;
  const len = parseInt(r.headers.get('content-length') || '0', 10); if (len > PG_MAX_BYTES) return null;
  const b = new Uint8Array(await r.arrayBuffer()); if (b.length > PG_MAX_BYTES) return null;
  const mime = pgSniff(b); return mime ? { mime: mime, bytes: b } : null;
}
function pgPrompt(make, model, year, gens, reversed) {
  const names = gens.map(function (g) { return g.name; }); if (reversed) names.reverse();
  const list = gens.map(function (g) { return g.name + ' (on sale from ' + g.year + ')'; }).join(', ');
  return 'This is a photo from a used-car advertisement. The car is a ' + make + ' ' + model + ' first registered in ' + year + '. The model has these generations: ' + list +
    '. Look at the headlights, grille, bumpers, tail lights and the shape of the body and tell which generation the car in the photo is. ' +
    'If the photo does not show the outside of the car (interior, engine, documents, a detail) or you cannot tell, answer unknown. Answer with one word only: ' + names.join(', ') + ' or unknown.';
}
async function pgAsk(env, img, prompt) {
  const dataUrl = 'data:' + img.mime + ';base64,' + pgB64(img.bytes);
  const first = { messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }], max_tokens: 12 };
  const second = { prompt: prompt, image: Array.from(img.bytes), max_tokens: 12 };   // the other input form, tried when the first is refused
  for (const model of PG_MODELS) {
    let agreeTried = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      let licence = false;
      for (const input of [first, second]) {
        try {
          const r = await env.AI.run(model, input); const t = r && (r.response != null ? r.response : r.description != null ? r.description : r.result && r.result.response);
          if (typeof t === 'string' && t.trim()) return { text: t, model: model };
        } catch (e) {
          if (!agreeTried && /agree|licen[cs]e|5016/i.test(String(e && e.message || e))) { agreeTried = true; licence = true; try { await env.AI.run(model, { prompt: 'agree' }); } catch (x) { } break; }   // a model asks once for its licence: accept it, then ask again
        }
      }
      if (!licence) break;
    }
  }
  return null;
}
function pgPick(text, gens) {   // exactly one of the offered names in the answer, else nothing
  const t = String(text || '').toLowerCase(); let hit = null, n = 0;
  gens.forEach(function (g) { const re = new RegExp('(^|[^a-z0-9])' + g.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])'); if (re.test(t)) { hit = g.name; n++; } });
  return n === 1 ? hit : null;
}
/* the votes of the photos -> one generation or none: photos that cannot tell (interior, a detail) say nothing; the rest must agree, and a generation wins
   only with at least 2 votes and a lead of 2 (2-0, 3-1, 4-1; not 1-0, not 2-1) */
function pgDecide(votes) {
  const n = {}; votes.forEach(function (v) { if (v) n[v] = (n[v] || 0) + 1; });
  const names = Object.keys(n).sort(function (a, b) { return n[b] - n[a]; });
  if (!names.length) return null;
  const top = n[names[0]], second = names.length > 1 ? n[names[1]] : 0;
  return top >= 2 && top - second >= 2 ? names[0] : null;
}
async function hPhotoGen(env, q, ctx) {
  const gens = pgGens(q.get('gens')), clean = function (x) { return String(x || '').replace(/[^\w .\-+]/g, '').slice(0, 30); };
  const make = clean(q.get('make')), model = clean(q.get('model')), year = parseInt(q.get('year'), 10);
  const imgs = ['img', 'img2', 'img3', 'img4'].map(function (k) { return q.get(k); }).filter(Boolean);
  if (!gens || !make || !model || !(year >= 1990 && year <= 2035) || imgs.length < 2 || imgs.some(function (u, i) { return !imgAllowed(u) || imgs.indexOf(u) !== i; })) return json(env, { ok: false, error: 'bad_request' }, 400);
  if (!env || !env.AI || typeof env.AI.run !== 'function') return json(env, { ok: false, error: 'no_ai' });
  const key = 'https://carscout-cache.invalid/photogen?' + [make, model, year, gens.map(function (g) { return g.name + g.year; }).join(',')].concat(imgs).map(encodeURIComponent).join('&');
  const store = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  if (store) { try { const hit = await store.match(new Request(key)); if (hit) { const j = await hit.json(); j.cached = true; return json(env, j); } } catch (e) { } }
  const pics = await Promise.all(imgs.map(function (u) { return pgImage(u).catch(function () { return null; }); }));
  const usable = pics.map(function (p, i) { return p ? { p: p, i: i } : null; }).filter(Boolean);
  if (usable.length < 2) return json(env, { ok: false, error: 'image_unavailable' });
  const votes = [], used = []; let failed = 0;
  for (const u of usable) {
    const a = await pgAsk(env, u.p, pgPrompt(make, model, year, gens, u.i % 2 === 1));   // the options in the opposite order for every second photo
    if (a == null) { failed++; if (failed >= 2 || !votes.length) break; continue; }
    votes.push(pgPick(a.text, gens)); used.push(a.model);
  }
  if (!votes.length) return json(env, { ok: false, error: 'ai_failed' });   // not cached: the allowance may come back tomorrow
  const gen = pgDecide(votes);
  const out = { ok: true, gen: gen, votes: votes, model: used[0] };
  if (store) { try { const res = new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=' + (gen ? 2592000 : 86400) } }); const p = store.put(new Request(key), res); if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p; } catch (e) { } }
  return json(env, out);
}

/* an ad page (from the server's own request, or from the user's browser through /api/import) -> the reader that fits the site */
function readAdHtml(text, pageUrl, host, url) {
  let res, parser;
  if (/(^|\.)ss\.(com|lv)$/.test(host) && /\/msg\//.test(url)) {
    res = parseSsListing(text, pageUrl); parser = 'ss';
    const g = parseGenericListing(text, pageUrl);
    res.image = g.image; res.title = g.title;
    Object.keys(g.listing).forEach(function (k) { if (k === 'fuel') return; if (res.listing[k] == null || res.listing[k] === '') res.listing[k] = g.listing[k]; });
  } else if (/(^|\.)autoscout24\.[a-z.]+$/.test(host) && (res = parseAs24Listing(text, pageUrl))) { parser = 'as24';
  } else if (/(^|\.)autoportaal\.ee$/.test(host) && (res = parseApListing(text, pageUrl))) { parser = 'autoportaal';
  } else if (/(^|\.)auto24\.(ee|lv|lt)$/.test(host) && (res = parseA24Listing(text, pageUrl))) { parser = 'auto24';
  } else if (/(^|\.)autouncle\.de$/.test(host) && (res = parseAuListing(text, pageUrl))) { parser = 'autouncle';
  } else if (/(^|\.)kleinanzeigen\.de$/.test(host) && (res = parseKaListing(text, pageUrl))) { parser = 'kleinanzeigen';
  } else if (/(^|\.)pkw\.de$/.test(host) && (res = parsePkwListing(text, pageUrl))) { parser = 'pkw';
  } else { res = parseGenericListing(text, pageUrl); parser = 'generic'; res.hints = {}; }
  return { res: res, parser: parser };
}

/* ---------------- a page the user opened in their own browser ----------------
   Sites like autoplius.lt, autogidas.lt, auto24, autouncle.de, kleinanzeigen.de and pkw.de refuse requests from servers (kleinanzeigen.de also forbids them in its terms: see NO_SERVER_FETCH). The user can open such a page in their own browser
   (answering any "are you human" question themselves) and press the CarScout bookmark: the page they see is sent here only to be read
   with the same readers as above. Nothing is fetched from the site, nothing is stored: the result goes back to the user's browser. */
const IMPORT_MAX = 6000000;
function importRegion(host) { return /\.lt$/.test(host) ? 'LT' : /\.ee$/.test(host) ? 'EE' : /\.lv$/.test(host) || /(^|\.)ss\.com$/.test(host) ? 'LV' : /\.de$/.test(host) ? 'DE' : /\.pl$/.test(host) ? 'PL' : null; }
async function hImport(env, request) {
  const len = parseInt(request.headers.get('content-length') || '0', 10);
  if (len > IMPORT_MAX) return json(env, { ok: false, error: 'too_big' }, 413);
  let body; try { const t = await request.text(); if (t.length > IMPORT_MAX) return json(env, { ok: false, error: 'too_big' }, 413); body = JSON.parse(t); } catch (e) { return json(env, { ok: false, error: 'bad_request' }, 400); }
  const url = String(body && body.url || ''), html = String(body && body.html || '');
  if (!url || !allowed(url) || html.length < 200) return json(env, { ok: false, error: 'bad_request' }, 400);
  const host = new URL(url).hostname, region = importRegion(host);
  let items = [], label = host.replace(/^(www|en|ru|lt|m)\./, '');
  if (/(^|\.)autoplius\.lt$/.test(host)) items = parseAutopliusList(html, url);
  else if (/(^|\.)autogidas\.lt$/.test(host)) items = parseAgList(html);
  else if (/(^|\.)auto24\.(ee|lv|lt)$/.test(host)) items = parseA24List(html).map(function (i) { return Object.assign({}, i, { url: i.url.replace('https://www.auto24.ee/soidukid/', 'https://' + host + '/' + (/\.lv$/.test(host) ? 'lietoti' : /\.lt$/.test(host) ? 'naudoti' : 'soidukid') + '/') }); });
  else if (/(^|\.)ss\.(com|lv)$/.test(host) && !/\/msg\//.test(url)) items = parseSsList(html, url);
  else if (/(^|\.)autoportaal\.ee$/.test(host)) items = parseApList(html);
  else if (/(^|\.)autouncle\.de$/.test(host) && !/\/d\/\d+/.test(new URL(url).pathname)) items = parseAuList(html);   // an ad page also shows similar cars: it is one ad, not a list
  if (items.length >= 3) return json(env, { ok: true, kind: 'list', source: label, region: region, url: url, items: items.slice(0, 200) });
  const rd = readAdHtml(html, url, host, url), L = rd.res.listing;
  const filled = ['make', 'model', 'year', 'mileage_km', 'asking_price'].filter(function (k) { return L[k] != null; }).length;
  if (filled < 2) {
    /* what the page had, so a screenshot of the message is enough to fix a reader when a site changes its markup */
    const cnt = function (re) { return (html.match(re) || []).length; };
    const diag = 'b' + Math.round(html.length / 1024) + 'k a' + cnt(/announcement-item/g) + ' g' + cnt(/list-item-new/g) + ' r' + cnt(/result-row/g) + ' j' + cnt(/application\/ld\+json/g) + ' e' + cnt(/€|&euro;/g) + ' n' + items.length;
    return json(env, { ok: false, error: 'parse_failed', kind: items.length ? 'list' : 'ad', source: label, n: items.length, diag: diag, message: 'Could not read this page.' });
  }
  return json(env, { ok: true, kind: 'ad', source: host, region: region, parser: rd.parser, url: url, listing: L, image: rd.res.image || null, images: rd.res.images || collectImages(html, url), title: rd.res.title || null, hints: rd.res.hints || {} });
}

/* Sites whose terms forbid automated access: the server never opens their pages itself, whoever pastes the link. The user opens the page in their own browser and presses the
   CarScout bookmark (POST /api/import reads the HTML they send). kleinanzeigen.de: Nutzungsbedingungen section 5 no. 1 (read 30 Oct 2026).
   Read 28 Dec 2026: autogidas.lt, Naudojimo taisykles 2.2 (robots and programs may not collect the content); otomoto.pl, Regulamin 3.15 (any use of the content
   needs the consent of Grupa OLX, passing the data on in another service is forbidden). */
const NO_SERVER_FETCH = [/(^|\.)kleinanzeigen\.de$/, /(^|\.)autogidas\.lt$/, /(^|\.)otomoto\.pl$/];
function bookmarkOnly(u) { try { const h = new URL(u).hostname; return NO_SERVER_FETCH.some(function (re) { return re.test(h); }); } catch (e) { return false; } }
function bookmarkOnlyReply(env, u) {
  return json(env, { ok: false, error: 'bookmark_only', source: new URL(u).hostname, message: new URL(u).hostname + ' does not allow automated reading, so the server does not open it. Use a screenshot or the text of the ad (on a computer: the CarScout bookmark).' });
}

/* ---------------- handlers ---------------- */
/* autoportaal.ee closed single ad pages to servers in Dec 2026 (bot check), its lists still open. The page is not forced: when CarScout has already seen
   this ad in a list during the last 30 days, the few facts from that list are returned ("fromMemory" = the day it was seen). */
async function apFromMemory(env, url) {
  const id = adKey(url); if (!id || !(await memInit(env))) return null;
  const a = await env.DB.prepare('SELECT title, yr, lp, lkm, lt, gone FROM ads WHERE id = ?1').bind(id).first();
  if (!a || a.gone || !(a.lp > 0) || Date.now() - a.lt > 30 * 86400000) return null;
  const pt = String(a.title || '').split(' · '), w = pt[0].trim().split(/\s+/), two = /^(land rover|alfa romeo|aston martin)/i.test(pt[0]) ? 2 : 1;
  const nm = cleanMakeModel(w.slice(0, two).join(' '), w.slice(two).join(' ')); if (!nm.make || !nm.model) return null;
  const en = (pt[1] || '').match(/^(\d\.\d)/), kw = (pt[1] || '').match(/(\d{2,3})\s*kW/);
  const L = { make: nm.make, model: nm.model, model_raw: w.slice(two).join(' '), year: a.yr, mileage_km: a.lkm, asking_price: a.lp, fuel: null, gearbox: null, engine_l: en ? +en[1] : null, power_kw: kw ? +kw[1] : null, vin: null, description: '', posted: null, updated: null, country: 'EE' };
  L.src = { make: 'table', model: 'table', year: a.yr ? 'table' : null, mileage_km: a.lkm != null ? 'table' : null, asking_price: 'table' };
  return { ok: true, error: null, message: null, source: 'autoportaal.ee', parser: 'autoportaal', fromMemory: new Date(a.lt).toISOString().slice(0, 10), listing: L, image: null, images: [], title: a.title, hints: {} };
}
async function hListing(env, q, ctx) {
  const url = q.get('url');
  if (!url || !allowed(url)) return json(env, { ok: false, error: 'bad_url', message: 'Link missing or site not supported.' }, 400);
  if (bookmarkOnly(url)) return bookmarkOnlyReply(env, url);
  const host = new URL(url).hostname;
  /* an ss.com ad is kept only 2 minutes: dealers edit the price and lift the ad often, and a 10-minute copy showed the old price (daily check, 20 Oct) */
  const p = await getPage(url, /(^|\.)ss\.(com|lv)$/.test(host) ? 120 : 600);
  const b = blockedBy(p);
  if (b) { const mem = /(^|\.)autoportaal\.ee$/.test(host) ? await apFromMemory(env, url).catch(function () { return null; }) : null; if (mem) return json(env, mem); }
  if (b) return json(env, { ok: false, error: 'blocked', message: 'The site refused the server request (' + b + ').', diag: { status: p.status, bytes: p.text.length } });
  if (p.status === 404) { later(ctx, memGone(env, url)); return json(env, { ok: false, error: 'not_found', message: 'Listing page not found (removed or wrong link).' }); }
  const rd = readAdHtml(p.text, p.url, host, url), res = rd.res, parser = rd.parser;
  const L = res.listing;
  if (parser === 'ss' && L.removed) { later(ctx, memGone(env, url)); } 
  if (parser === 'ss' && L.removed) return json(env, { ok: false, error: 'not_found', removed: true, message: 'The listing was removed or has expired.', source: host, parser: parser, listing: L });
  const filled = ['make', 'model', 'year', 'mileage_km', 'asking_price'].filter(function (k) { return L[k] != null; }).length;
  /* an ss.lv page that still opens but has left the lists: the facts are returned with "expired", so the app can say it, and the memory is not told it is on sale */
  const exp = parser === 'ss' ? ssExpired(L.updated, Date.now()) : null;
  if (exp) { if (!L.vtype) later(ctx, memExpired(env, url, L, exp)); }
  /* motorcycles and quad bikes are not kept in the car memory (price history, time on sale are for cars) */
  else if (filled >= 3 && L.asking_price > 0 && adKey(url) && !L.vtype) later(ctx, memSave(env, [{ id: adKey(url), src: parser, mk: memNorm(L.make), md: memNorm(L.model), yr: L.year || null, vin: L.vin || null, title: String(res.title || '').slice(0, 90), p: Math.round(L.asking_price), km: L.mileage_km != null ? Math.round(L.mileage_km) : null, posted: L.posted || null, u: parser === 'ss' ? String(url).slice(0, 220) : null, cat: parser === 'ss' ? ssCat(url) : null }]));
  return json(env, { ok: filled >= 2, error: filled >= 2 ? null : 'parse_failed', message: filled >= 2 ? null : 'Could not read the main fields from this page.', source: host, parser: parser,
    expired: exp ? new Date(exp).toISOString().slice(0, 10) : undefined, listing: L, image: res.image || null, images: res.images || collectImages(p.text, p.url), title: res.title || null, hints: res.hints || {}, diag: { status: p.status, bytes: p.text.length, filled: filled } });
}

function filterOthers(items, make, model) {
  const w = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); };
  const has = function (t, s) { return !!s && (' ' + w(t) + ' ').indexOf(' ' + s + ' ') > -1; };
  const mk = w(make), md = w(model);
  const byModel = items.filter(function (i) { return md && has(i.title, md); });
  if (byModel.length >= 3) return byModel;
  return items.filter(function (i) { return (md && has(i.title, md)) || has(i.title, mk) || (mk === 'gwm' && (has(i.title, 'great wall') || has(i.title, 'ora'))); });
}
const SS_ALIAS = {"audi": {"a6-allroad": "allroad"}, "bmw": {"i": "i-series", "x": "x-series"}, "chevrolet": {"suburban": "saburban"}, "chrysler": {"lebaron": "le-baron"}, "citroen": {"c4-picasso": "c4picasso", "xsara-picasso": "xsarapicasso"}, "fiat": {"grande-punto": "grandepunto"}, "ford": {"c-max": "focusc-max"}, "lexus": {"ls": "lls"}, "mercedes-benz": {"cl": "cl-class", "cla": "cla-class", "clk": "clk-class", "cls": "cls-class", "gl": "gl-clase", "gla": "gla-class", "glb": "glb-class", "glc": "glc-class", "gle": "gle-class", "glk": "glk-clase", "gls": "gls-class", "ml": "ml-class", "sl": "sl-class", "slk": "slk-class"}, "mini": {"cooper-s": "coopers"}, "mitsubishi": {"l200": "l-200", "lancer-evolution": "evolution", "pajero-pinin": "pajeropinin"}, "nissan": {"almera-tino": "almeratino", "king-cab": "kingcab", "terrano": "terrano-ii"}, "opel": {"kadett": "kadet"}, "renault": {"grand-scenic": "grandscenic"}, "skoda": {"enyaq": "enyaq-iv"}, "subaru": {"tribeca": "b9tridelle"}, "toyota": {"rav4": "rav-4"}, "volkswagen": {"beetle": "new-beetle"}, "volvo": {"xc40": "xc-40"}};
/* models that have no category of their own on ss.com: [the category they are listed in, what the ad text says] */
const SS_WITHIN = { volkswagen: { 'tiguan-allspace': ['tiguan', /all[\s\-]?space|ол+[\s\-]?спейс/i], 'tiguan-all-space': ['tiguan', /all[\s\-]?space|ол+[\s\-]?спейс/i] } };
const SS_GEN = {
  golf: { 'golf-4': [1997, 2004], 'golf-5': [2003, 2009], 'golf-6': [2008, 2013], 'golf-7': [2012, 2020], 'golf-8': [2019, 2030], 'golf-variant': [1993, 2030] },
  passat: { 'passat-b5': [1996, 2005], 'passat-b6': [2005, 2011], 'passat-b7': [2010, 2015], 'passat-b8': [2014, 2030], 'passat-variant': [1988, 2030] }
};
/* Only the years the person asked for (the car finder). ss.com keeps a list filter on its own side, tied to a cookie:
   POST the years to <category>/filter/ once, then read <category>/filter/pageN.html with the same cookie. robots.txt of
   ss.com does not disallow /filter/ (it disallows the sort links, which are not used). Any doubt -> null, and the caller
   reads the plain category pages as before: a filter that was not applied (years outside the range come back), a refusal,
   an empty answer. The pages are not cached: the content depends on the cookie. */
async function fetchSsYears(base, yf, yt, maxPages, info) {
  const why = function (s) { if (info) info.why = s; return null; };
  try {
    const url = base + 'filter/';
    const hdr = { 'user-agent': UA, 'accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9,lv;q=0.8,ru;q=0.7' };
    const jar = {};
    const take = function (resp) {
      const sc = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : (resp.headers.get('set-cookie') ? [resp.headers.get('set-cookie')] : []);
      sc.forEach(function (c) { const m = String(c).match(/^\s*([^=;\s]+)=([^;]*)/); if (m) jar[m[1]] = m[2]; });
    };
    const cookie = function () { return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; '); };
    const withCookie = function (extra) { const c = cookie(); return Object.assign({}, hdr, extra || {}, c ? { 'cookie': c } : {}); };
    /* ss.com ties the filter to a session cookie that must exist BEFORE the filter is posted: a POST without it is answered with a
       redirect to the plain, unfiltered category. So: open the category first (that gives the cookie), then post. If the answer still
       is not the filter page, the cookie of that answer is in the jar and the post is repeated once. */
    take(await fetch(base, { headers: withCookie(), redirect: 'manual' }));
    const body = 'topt%5B18%5D%5Bmin%5D=' + yf + '&topt%5B18%5D%5Bmax%5D=' + yt;
    let r = null, cur = url;
    for (let attempt = 0; attempt < 2; attempt++) {
      cur = url;
      r = await fetch(url, { method: 'POST', headers: withCookie({ 'content-type': 'application/x-www-form-urlencoded', 'referer': url }), body: body, redirect: 'manual' });
      take(r);
      for (let hop = 0; hop < 3 && r.status >= 300 && r.status < 400 && r.headers.get('location'); hop++) {
        const next = new URL(r.headers.get('location'), cur).href;
        if (!/^https:\/\/www\.ss\.(com|lv)\//.test(next)) return why('redirect to ' + next.slice(0, 60));
        cur = next;
        r = await fetch(next, { headers: withCookie(), redirect: 'manual' });
        take(r);
      }
      if (r.status === 200 && /\/filter\/$/.test(cur)) break;
    }
    if (r.status !== 200) return why('post answer ' + r.status);
    const first = { status: 200, url: url, text: (await r.text()).slice(0, 3000000) };
    if (!/id="tr_\d/.test(first.text)) return why('no ads in the answer');
    if (!/\/filter\/$/.test(cur)) return why('answer is not the filter page (' + cur.replace(/^https:\/\/www\.ss\.(com|lv)/, '').slice(0, 50) + ')');
    let last = 1; const re = /filter\/page(\d+)\.html/g; let m;
    while ((m = re.exec(first.text))) last = Math.max(last, parseInt(m[1], 10));
    last = Math.min(last, maxPages);
    const rest = [];
    for (let k = 2; k <= last; k++) rest.push(k);
    const more = await Promise.all(rest.map(function (k) {
      const u = url + 'page' + k + '.html';
      return fetch(u, { headers: withCookie(), redirect: 'follow' }).then(function (x) { return x.text().then(function (t) { return { status: x.status, url: u, text: t.slice(0, 3000000) }; }); }).catch(function (e) { return { status: 0, text: '', url: u }; });
    }));
    const pages = [first].concat(more);
    let n = 0, ok = 0;
    pages.forEach(function (p) { if (p.status === 200) parseSsList(p.text, p.url).forEach(function (i) { n++; if (i.year >= yf && i.year <= yt) ok++; }); });
    if (!n || ok < n * 0.8) return why('filter not applied (' + ok + ' of ' + n + ' in the years)');
    return pages;
  } catch (e) { return why('error ' + String(e && e.message || e).slice(0, 60)); }
}
async function hComps(env, q, ctx) {
  const source = q.get('source');
  const cm = cleanMakeModel(q.get('make') || '', q.get('model') || '');
  const make = cm.make || '', model = cm.model || '';
  const year = parseInt(q.get('year') || '', 10) || null;
  const yf = parseInt(q.get('yfrom') || '', 10) || (year ? year - 1 : null), yt = parseInt(q.get('yto') || '', 10) || (year ? year + 1 : null);
  if (source === 'ss' && (/^(moto|quad)$/.test(q.get('vtype') || '') || /\/transport\/moto-transport\//.test(q.get('ssPath') || ''))) return hMotoComps(env, q, make, model);
  if (source === 'ss') {
    let path = q.get('ssPath');
    let others = !!path && /^\/[a-z]{2}\/transport\/cars\/others\/$/i.test(path);
    let within = null;
    if (!others && (!path || !/^\/[a-z]{2}\/transport\/cars\/[a-z0-9\-]+\/[a-z0-9\-]+\/$/i.test(path))) {
      const mk0 = slugify(make); let mk = mk0; if (mk === 'mercedes-benz') mk = 'mercedes'; if (mk === 'vw') mk = 'volkswagen';
      let md = slugify(model);
      /* names from the app's make/model picker that ss.com spells differently */
      const al = SS_ALIAS[mk0 === 'vw' ? 'volkswagen' : mk0]; if (al && al[md]) md = al[md];
      /* a model ss.com keeps inside another category (no Tiguan Allspace of its own): read that category, keep the ads that name the model */
      const wi = (SS_WITHIN[mk] || {})[md]; if (wi) { md = wi[0]; within = wi[1]; }
      if (mk === 'bmw' && /^i(\d|x)/.test(md)) md = 'i-series';
      if (mk === 'mazda' && /^\d$/.test(md)) md = 'mazda' + md;
      if (/^bmw$/.test(mk) && /^\d{3}[a-z]*$/.test(md)) md = md.slice(0, 3);
      if (mk === 'toyota' && md === 'rav4') md = 'rav-4';
      if (mk === 'mercedes') { const mm2 = md.match(/^([a-z]{1,4})-?(\d{2,3})(?!\d)/); if (mm2) md = mm2[1] + mm2[2]; }
      if (!mk || !md) return json(env, { ok: false, error: 'need_model', message: 'Make and model are required.' });
      path = '/ru/transport/cars/' + mk + '/' + md + '/';
    }
    let base = 'https://www.ss.com' + path;
    const fetchSs0 = function (b, n) { const us = [b]; for (let k = 2; k <= n; k++) us.push(b + 'page' + k + '.html'); return Promise.all(us.map(function (u) { return getPage(u, 900).catch(function (e) { return { status: 0, text: '', url: u, err: String(e) }; }); })); };
    const fetchSs = fetchSs0;
    /* the finder asks for the years it wants (yfilter=1): then only those years are read; otherwise, or if that fails, the first pages of the category */
    let yearsOnly = null; const yInfo = {};
    if (!others && q.get('yfilter') === '1' && yf && yt && yf <= yt && yf >= 1950 && yt <= 2035) yearsOnly = await fetchSsYears(base, yf, yt, 8, yInfo);
    let pages = yearsOnly || await fetchSs(base, others || within ? 8 : 5);
    /* ss.lv splits some models into generations (golf-7, passat-b8 ...): pick the ones for this year */
    if (!others && (pages[0].status === 404 || !/id="tr_\d/.test(pages[0].text))) {
      const mkPath = path.replace(/[^/]+\/$/, ''), mdSlug = path.split('/').filter(Boolean).pop();
      const mp = await getPage('https://www.ss.com' + mkPath, 3600).catch(function () { return { status: 0, text: '' }; });
      const subs = []; const re = new RegExp('href="' + mkPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(' + mdSlug.replace(/[^a-z0-9\-]/g, '') + '-[a-z0-9\-]+)/"', 'g'); let mm;
      while ((mm = re.exec(mp.text))) if (subs.indexOf(mm[1]) < 0) subs.push(mm[1]);
      const G = SS_GEN[mdSlug] || {};
      let pick = subs.filter(function (x) { const g = G[x]; return g ? (!year || (year >= g[0] - 1 && year <= g[1] + 1)) : !/plus|sportsvan|van$|alltrack|cc$/.test(x) && !Object.keys(G).length; });
      if (!pick.length) pick = subs.filter(function (x) { return !G[x] && !/plus|sportsvan/.test(x); }).slice(0, 3);
      pick = pick.slice(0, 3);
      if (pick.length) {
        const sets = await Promise.all(pick.map(function (x) { return fetchSs('https://www.ss.com' + mkPath + x + '/', 3); }));
        pages = [].concat.apply([], sets); base = 'https://www.ss.com' + mkPath + pick[0] + '/';
      }
    }
    /* A make that ss.com does not have as its own category (for example GWM or other Chinese brands) is listed under "Others". */
    if (!others && pages[0].status === 404) {
      others = true; base = 'https://www.ss.com/ru/transport/cars/others/'; pages = await fetchSs(base, 8);
    }
    const first = pages[0];
    const b = blockedBy(first);
    if (b) return json(env, { ok: false, source: 'ss', error: 'blocked', message: 'ss.com refused the server request (' + b + ').', searchUrl: base });
    if (first.status === 404 || !/id="tr_/.test(first.text)) return json(env, { ok: false, source: 'ss', error: first.status === 404 ? 'not_found' : 'parse_failed', message: first.status === 404 ? 'Category not found for this make/model.' : 'No ads found on the page.', searchUrl: base, diag: { status: first.status } });
    let items = [];
    pages.forEach(function (p) { if (p.status === 200) items = items.concat(parseSsList(p.text, p.url)); });
    items = dedupe(items);
    if (others) items = filterOthers(items, make, model);
    if (within) { items = items.filter(function (i) { return within.test(String(i.title || '')); }); if (!items.length) return json(env, { ok: false, source: 'ss', error: 'not_found', message: 'No ads naming this model in the ss.com category.', searchUrl: base }); }
    later(ctx, memSave(env, memRowsFromItems(items, make, model, 'ss')));
    return json(env, { ok: items.length > 0, source: 'ss', region: 'LV', label: 'ss.com', searchUrl: base, items: items, yearsOnly: !!yearsOnly, yearsWhy: yearsOnly ? undefined : (yInfo.why || undefined), pages: pages.filter(function (p) { return p.status === 200; }).length, error: items.length ? null : 'parse_failed', message: items.length ? null : 'Page loaded but no ads were recognised.' });
  }
  if (source === 'as24de' || source === 'as24') {
    const CY = { D: 'DE', B: 'BE', NL: 'NL', F: 'FR', A: 'AT', I: 'IT', L: 'LU' };
    const cy = source === 'as24de' ? 'D' : String(q.get('cy') || 'D').toUpperCase();
    if (!CY[cy]) return json(env, { ok: false, error: 'bad_source', message: 'Unknown country.' }, 400);
    const srcName = 'as24' + CY[cy].toLowerCase();
    let mk = slugify(make); if (mk === 'mercedes') mk = 'mercedes-benz'; if (mk === 'vw') mk = 'volkswagen';
    let md = as24Model(mk, slugify(model));
    if (mk === 'gwm' && /^ora/.test(md)) { mk = 'ora'; md = ''; }
    if (!mk || (!md && mk !== 'ora')) return json(env, { ok: false, error: 'need_model', message: 'Make and model are required.' });
    const fuelCode = { diesel: 'D', petrol: 'B', electric: 'E', lpg: 'L' }[q.get('fuel')] || '';
    const f = (fuelCode ? '&fuel=' + fuelCode : '') + (yf ? '&fregfrom=' + yf : '') + (yt ? '&fregto=' + yt : '');
    const trim = String(q.get('trim') || '').replace(/[^A-Za-z0-9 \-+&]/g, '').trim().slice(0, 30);
    const mkUrlV = function (p, tv) { return 'https://www.autoscout24.com/lst/' + mk + (md ? '/' + md : '') + '?atype=C&cy=' + cy + '&damaged_listing=exclude&desc=0' + f + (tv ? '&version=' + encodeURIComponent(tv) : '') + '&sort=standard&ustate=N%2CU&page=' + p; };
    const fetchSet = function (tv) { return Promise.all([1, 2, 3].map(function (n) { return getPage(mkUrlV(n, tv), 900).catch(function (e) { return { status: 0, text: '', url: mkUrlV(n, tv) }; }); })); };
    let usedTrim = '';
    let pages = await fetchSet(trim);
    if (trim && pages[0].status === 200 && !blockedBy(pages[0]) && parseAs24List(pages[0].text, 'https://www.autoscout24.com/lst/').length >= 3) usedTrim = trim;
    else if (trim) pages = await fetchSet('');
    const mkUrl = function (p) { return mkUrlV(p, usedTrim); };
    const b = blockedBy(pages[0]);
    const search = mkUrl(1);
    if (b) return json(env, { ok: false, source: srcName, error: 'blocked', message: 'AutoScout24 refused the server request (' + b + ').', searchUrl: search });
    if (pages[0].status === 404) return json(env, { ok: false, source: srcName, error: 'not_found', message: 'Make/model not found on AutoScout24.', searchUrl: search });
    let items = [];
    pages.forEach(function (p) { if (p.status === 200) items = items.concat(parseAs24List(p.text, 'https://www.autoscout24.com/lst/')); });
    items = dedupe(items);
    if (/\/lst\//.test(pages[0].url || '') === false || (pages[0].url || '').toLowerCase().indexOf('/lst/' + mk) === -1) return json(env, { ok: false, source: srcName, error: 'not_found', message: 'AutoScout24 redirected away from this make/model.', searchUrl: search });
    try { if (md && new URL(pages[0].url || search).pathname.replace(/\/+$/, '').toLowerCase() === '/lst/' + mk) return json(env, { ok: false, source: srcName, error: 'not_found', message: 'AutoScout24 does not know this model name.', searchUrl: search }); } catch (e) { }
    if (year && items.length >= 10) {
      const inY = items.filter(function (i) { return i.year == null || (i.year >= (yf || year - 1) && i.year <= (yt || year + 1)); }).length;
      if (inY / items.length < 0.5) return json(env, { ok: false, source: srcName, error: 'filters_ignored', message: 'AutoScout24 did not apply the model/year filters.', searchUrl: search });
    }
    /* an unknown model name can quietly give the whole make: then most titles do not mention the model */
    if (md && items.length >= 10) {
      const ww = function (x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ''); };
      const fam = ww(model), mkw = ww(make), tok = fam.replace(/(series|class|klasse)$/, '');
      const hit = items.filter(function (i) { const t = ww(i.title).replace(mkw, ''); return (tok && t.indexOf(tok) > -1) || modelFamilyOk(mkw, fam, t); }).length;
      if (tok && hit / items.length < 0.3) return json(env, { ok: false, source: srcName, error: 'not_found', message: 'AutoScout24 does not know this model name.', searchUrl: search });
    }
    if (usedTrim) items.forEach(function (i) { i.trimMatch = usedTrim; });
    later(ctx, memSave(env, memRowsFromItems(items, make, model, 'as24')));
    return json(env, { ok: items.length > 0, source: srcName, region: CY[cy], label: 'AutoScout24 (' + CY[cy] + ')', searchUrl: search, trimFilter: usedTrim || null, items: items, error: items.length ? null : 'parse_failed', message: items.length ? null : 'Page loaded but no ads were recognised.' });
  }
  if (source === 'autoplius') {
    let mk = slugify(make); if (mk === 'vw') mk = 'volkswagen'; if (mk === 'mercedes') mk = 'mercedes-benz';
    const md = slugify(model);
    if (!mk || !md) return json(env, { ok: false, error: 'need_model', message: 'Make and model are required.' });
    const yq = (yf ? '&make_date_from=' + yf : '') + (yt ? '&make_date_to=' + yt : '');
    const mkUrl = function (p) { return 'https://en.autoplius.lt/ads/used-cars/' + mk + '/' + md + '?' + yq.slice(1) + (p > 1 ? '&page_nr=' + p : ''); };
    let pages = await Promise.all([1, 2].map(function (n) { return getPage(mkUrl(n), 3600).catch(function (e) { return { status: 0, text: '', url: mkUrl(n) }; }); }));
    if (blockedBy(pages[0])) { await new Promise(function (r) { setTimeout(r, 1200); }); pages = [await getPage(mkUrl(1), 3600).catch(function () { return { status: 0, text: '', url: mkUrl(1) }; })]; }
    const search = mkUrl(1), b = blockedBy(pages[0]);
    if (b) return json(env, { ok: false, source: 'autoplius', error: 'blocked', message: 'autoplius.lt refused the server request (' + b + ').', searchUrl: search });
    if (pages[0].status === 404 || (pages[0].url || '').toLowerCase().indexOf('/' + mk + '/' + md) === -1) return json(env, { ok: false, source: 'autoplius', error: 'not_found', message: 'Make/model not found on autoplius.lt.', searchUrl: search });
    let items = [];
    pages.forEach(function (p) { if (p.status === 200) items = items.concat(parseAutopliusList(p.text, p.url)); });
    items = dedupe(items);
    later(ctx, memSave(env, memRowsFromItems(items, make, model, 'autoplius')));
    return json(env, { ok: items.length > 0, source: 'autoplius', region: 'LT', label: 'autoplius.lt', searchUrl: search, items: items, error: items.length ? null : 'parse_failed', message: items.length ? null : 'No ads found on the page.' });
  }
  if (source === 'autoportaal') {
    if (!make || !model) return json(env, { ok: false, error: 'need_model', message: 'Make and model are required.' });
    const apMk = /^mercedes/i.test(make) ? 'Mercedes-Benz' : /^vw$/i.test(make) ? 'Volkswagen' : make;
    /* autoportaal.ee has no "5 Series" or "E-Class" in its model search: take the make and keep that model line */
    const apFam = (/^bmw$/i.test(make) && /^\d\s*series$/i.test(model)) || (/^mercedes/i.test(make) && /^[a-z]{1,3}-?class$/i.test(model));
    const mkUrl = function (p) { return 'https://autoportaal.ee/et/kasutatud-autod?make=' + encodeURIComponent(apMk) + (apFam ? '' : '&model=' + encodeURIComponent(/^mazda$/i.test(make) ? model.replace(/^mazda\s*/i, '') : model)) + (yf ? '&year_min=' + yf : '') + (yt ? '&year_max=' + yt : '') + (p > 1 ? '&page=' + p : ''); };
    const pages = await Promise.all([1, 2, 3, 4].map(function (n) { return getPage(mkUrl(n), 1800).catch(function () { return { status: 0, text: '', url: mkUrl(n) }; }); }));
    const search = mkUrl(1), b = blockedBy(pages[0]);
    if (b) return json(env, { ok: false, source: 'autoportaal', error: 'blocked', message: 'autoportaal.ee refused the server request (' + b + ').', searchUrl: search });
    let items = [];
    pages.forEach(function (p) { if (p.status === 200) items = items.concat(parseApList(p.text)); });
    items = dedupe(items);
    const w = function (x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); };
    const mw = w(model), mkw = w(apMk);
    items = items.filter(function (i) { return (!i.make || w(i.make) === mkw || w(i.make).indexOf(mkw) === 0 || mkw.indexOf(w(i.make)) === 0) && (!i.model || w(i.model) === mw || w(i.model).indexOf(mw) === 0 || modelFamilyOk(mkw, mw, w(i.model))); });
    if (year && items.length >= 10) {
      const inY = items.filter(function (i) { return i.year == null || (i.year >= (yf || year - 1) && i.year <= (yt || year + 1)); }).length;
      if (inY / items.length < 0.5) return json(env, { ok: false, source: 'autoportaal', error: 'filters_ignored', message: 'autoportaal.ee did not apply the model/year filters.', searchUrl: search });
    }
    items.forEach(function (i) { delete i.make; delete i.model; delete i.name; });
    later(ctx, memSave(env, memRowsFromItems(items, make, model, 'autoportaal')));
    return json(env, { ok: items.length > 0, source: 'autoportaal', region: 'EE', label: 'autoportaal.ee', searchUrl: search, items: items, error: items.length ? null : 'parse_failed', message: items.length ? null : 'No ads found for this make/model.' });
  }
  if (source === 'auto24') {
    /* auto24 search needs its own make and model numbers: read them from its own search form (cached for a day).
       ab[]= is where the car stands: -1 Estonia, -2 Latvia, -3 Lithuania (the same database is shown on .ee/.lv/.lt). */
    const LOC = { EE: -1, LV: -2, LT: -3 }, cc = String(q.get('cc') || 'EE').toUpperCase();
    if (!LOC[cc]) return json(env, { ok: false, error: 'bad_source', message: 'Unknown country.' }, 400);
    if (!make || !model) return json(env, { ok: false, error: 'need_model', message: 'Make and model are required.' });
    const B = 'https://www.auto24.ee/kasutatud/nimekiri.php?a=101102';
    const p0 = await getPage(B, 86400).catch(function () { return { status: 0, text: '' }; });
    const bl0 = blockedBy(p0); if (bl0) return json(env, { ok: false, source: 'auto24' + cc.toLowerCase(), error: 'blocked', message: 'auto24 refused the server request (' + bl0 + ').', searchUrl: B });
    const mkId = a24Pick(a24Options(p0.text, 'b'), make, true);
    if (!mkId) return json(env, { ok: false, source: 'auto24' + cc.toLowerCase(), error: 'not_found', message: 'Make not found on auto24.', searchUrl: B });
    const p1 = await getPage(B + '&b=' + mkId, 86400).catch(function () { return { status: 0, text: '' }; });
    const mdId = a24Pick(a24Options(p1.text, 'bw[]'), model, false);
    const mkUrl = function (k) { return B + '&b=' + mkId + (mdId ? '&bw=' + mdId : '&c=' + encodeURIComponent(model)) + (yf ? '&f1=' + yf : '') + (yt ? '&f2=' + yt : '') + '&ab%5B%5D=' + LOC[cc] + (k ? '&ak=' + k : ''); };
    const pages = await Promise.all([0, 50].map(function (k) { return getPage(mkUrl(k), 1800).catch(function () { return { status: 0, text: '', url: mkUrl(k) }; }); }));
    const search = mkUrl(0), b = blockedBy(pages[0]), src = 'auto24' + cc.toLowerCase();
    if (b) return json(env, { ok: false, source: src, error: 'blocked', message: 'auto24 refused the server request (' + b + ').', searchUrl: search });
    let items = [];
    pages.forEach(function (p) { if (p.status === 200) items = items.concat(parseA24List(p.text)); });
    items = dedupe(items);
    /* with no model number the free-text filter may be loose: keep the rows that name the model */
    if (!mdId) { const w = function (x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }, mw = w(model).replace(/(series|seeria|class|klass)$/, ''); items = items.filter(function (i) { return mw && w(i.title).indexOf(mw) > -1; }); }
    later(ctx, memSave(env, memRowsFromItems(items, make, model, 'auto24')));
    return json(env, { ok: items.length > 0, source: src, region: cc, label: 'auto24 (' + cc + ')', searchUrl: search.replace('www.auto24.ee', cc === 'LV' ? 'www.auto24.lv' : cc === 'LT' ? 'www.auto24.lt' : 'www.auto24.ee'), modelId: mdId || null, items: items, error: items.length ? null : 'parse_failed', message: items.length ? null : 'No ads found for this make/model.' });
  }
  if (source === 'autogidas') {
    if (!make || !model) return json(env, { ok: false, error: 'need_model', message: 'Make and model are required.' });
    const agMk = /^mercedes/i.test(make) ? 'Mercedes-Benz' : /^vw$/i.test(make) ? 'Volkswagen' : make;
    const mkUrl = function (p) { return 'https://autogidas.lt/skelbimai/automobiliai/?f_1=' + encodeURIComponent(agMk) + '&f_model_14=' + encodeURIComponent(model) + (yf ? '&f_41=' + yf : '') + (yt ? '&f_42=' + yt : '') + (p > 1 ? '&page=' + p : ''); };
    /* its terms forbid programs (see NO_SERVER_FETCH): only the address is given, the user opens it and presses the bookmark */
    return json(env, { ok: false, source: 'autogidas', error: 'bookmark_only', message: 'autogidas.lt does not allow automated reading, so the server does not open it.', searchUrl: mkUrl(1) });
  }
  return json(env, { ok: false, error: 'bad_source', message: 'Unknown source.' }, 400);
}
/* auto24 search form: the options of one <select name="..."> as [{v, t, group}] ("(kõik)" = the whole model line) */
function a24Options(html, name) {
  const i = String(html || '').indexOf('name="' + name + '"'); if (i < 0) return [];
  const s = html.slice(i, html.indexOf('</select>', i)); const out = []; const re = /<option[^>]*value="(\d+)"[^>]*>([^<]+)<\/option>/g; let m;
  while ((m = re.exec(s))) { const t = dec(m[2]).trim(); out.push({ v: m[1], t: t.replace(/\s*\((?:kõik|visi|все|all|visi)\)\s*$/i, ''), group: /\((?:kõik|visi|все|all)\)/i.test(t) }); }
  return out;
}
function a24Norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/mercedes-benz/, 'mercedesbenz').replace(/\b(series|seeria|serija|class|klass|klase|klasse)\b/g, '').replace(/[^a-z0-9]+/g, ''); }
function a24Pick(opts, name, isMake) {
  let n = a24Norm(name); if (isMake) { if (n === 'mercedes') n = 'mercedesbenz'; if (n === 'vw') n = 'volkswagen'; }
  if (!n) return null;
  const hit = opts.filter(function (o) { return a24Norm(o.t) === n; });
  return hit.length ? (hit.filter(function (o) { return o.group; })[0] || hit[0]).v : null;
}
/* auto24 result rows: title (make model engine), year, mileage, fuel, gearbox, drive, price */
function parseA24List(html) {
  const out = []; const parts = String(html || '').split('<div class="result-row');
  for (let k = 1; k < parts.length; k++) {
    const r = parts[k].slice(0, 6000);
    const id = (r.match(/href="\/(?:soidukid|lietoti|naudoti|used|vehicles)\/(\d+)/) || [])[1]; if (!id) continue;
    const title = strip((r.match(/<a href="[^"]+" class="main">([\s\S]*?)<\/a>/) || [])[1] || '');
    const ex = (r.match(/<div class="extra">([\s\S]*?)<\/div>/) || [])[1] || '';
    const sp = function (c) { const m = ex.match(new RegExp('<span class="' + c + '[^"]*">([\\s\\S]*?)</span>')); return m ? strip(m[1]) : ''; };
    const price = toNum(strip((r.match(/<span class="price">([\s\S]*?)<\/span>/) || [])[1] || '').replace(/[€\s]|&euro;/g, ''));
    const eng = strip((r.match(/<span class="engine">([\s\S]*?)<\/span>/) || [])[1] || '');
    const el = (eng.match(/(\d{1,2}[.,]\d)/) || [])[1];
    const yr = parseInt(sp('year'), 10);
    const fu = a24Fuel(sp('fuel'));
    if (!(price >= 300 && price <= 500000)) continue;
    out.push({ price: Math.round(price), km: sp('mileage') ? parseKm(sp('mileage')) : null, year: yr >= 1950 && yr <= 2035 ? yr : null, url: 'https://www.auto24.ee/soidukid/' + id, title: title.slice(0, 160),
      fuel: fu === 'lpg' ? 'petrol' : fu, gear: a24Gear(sp('transmission')), drive: a24Drive(sp('drive')), engine_l: el ? parseFloat(el.replace(',', '.')) : null,
      img: (r.match(/<img class="thumb" src="([^"]+)"/) || [])[1] || null });
  }
  return out;
}
/* autogidas.lt cards: <article class="list-item-new" data-price>, title, parameters (year, fuel, km, gearbox, "2.0 L / 130 kW") */
function parseAgList(html) {
  const out = []; const parts = String(html || '').split(/<article\b[^>]*class="list-item-new/);
  for (let k = 1; k < parts.length; k++) {
    const r = parts[k].slice(0, 12000);
    const price = parseFloat((r.match(/data-price="([\d.]+)"/) || [])[1]);
    const href = (r.match(/href="(\/skelbimas\/[^"]+\.html)"/) || [])[1];
    if (!href || !(price >= 300 && price <= 500000)) continue;
    const title = strip((r.match(/<h2 class="item-title">([\s\S]*?)<\/h2>/) || [])[1] || '');
    const ps = []; const re = /<span class="parameter-value">([\s\S]*?)<\/span>/g; let m; while ((m = re.exec(r))) ps.push(strip(m[1]));
    let year = null, km = null, fuel = null, gear = null, engine_l = null, power = null;
    ps.forEach(function (p) {
      let x;
      if (!year && (x = p.match(/^(19[5-9]\d|20[0-3]\d)(?:-\d{2})?\s*m\.?$/))) year = parseInt(x[1], 10);
      else if (km == null && /\bkm\b/i.test(p) && !/km\/h/i.test(p)) km = parseKm(p);
      else if (!engine_l && (x = p.match(/(\d{1,2}[.,]\d)\s*L/i))) { engine_l = parseFloat(x[1].replace(',', '.')); const kw = p.match(/(\d{2,4})\s*kW/i); if (kw) power = parseInt(kw[1], 10); }
      else if (!fuel && /dyzel|benzin|elektr|hibrid|dujos/i.test(p)) { fuel = /dyzel/i.test(p) ? 'diesel' : /hibrid/i.test(p) ? 'hybrid' : /elektr/i.test(p) ? 'electric' : 'petrol'; }
      else if (!gear && /automat|mechanin/i.test(p)) gear = /automat/i.test(p) ? 'automatic' : 'manual';
    });
    out.push({ price: Math.round(price), km: km, year: year, url: 'https://autogidas.lt' + href, title: (title + (engine_l ? ' ' + engine_l.toFixed(1) : '')).slice(0, 160), fuel: fuel, gear: gear, engine_l: engine_l, power_kw: power,
      img: (r.match(/<img[^>]+src="(https:\/\/img\.autogidas\.lt\/[^"]+)"/) || [])[1] || null });
  }
  return out;
}

/* autouncle.de (Germany): an aggregator that collects dealer ads from many German sites. It refuses servers, so its pages come
   only through the CarScout bookmark (/api/import). The class names on the site are hashed and change, so a card is read by what it says, not by class:
   the link /de/d/<id>-..., the <h3> ("Gebraucht (2022) BMW M3 Competition Edition 510 PS | Superpreis"), the facts list ("Jul 2022", "66.200 km", "3.0L Benzin",
   "Automatik", "510 PS (375 kW)") and the first price before the labels of AutoUncle's own verdict ("Unter dem Marktpreis", "Preisänderung", "Tage inseriert":
   the amount after them is a saving, not the price). New cars ("Neu (2026) ...") are left out: the app compares used cars. */
const AU_BASE = 'https://www.autouncle.de';
function auFuel(s) {
  s = String(s || '');
  if (/(?:elektr|electr)\w*\s*[\/+]\s*(benzin|diesel|petrol)|(benzin|diesel|petrol)\s*[\/+]\s*(?:elektr|electr)|plug-?in|mild|hybrid/i.test(s)) return 'hybrid';
  const f = normFuel(s);
  return f === 'lpg' ? null : f;
}
function auPower(ps, kw) { kw = parseInt(kw, 10); ps = parseInt(ps, 10); return kw > 0 ? kw : ps > 0 ? Math.round(ps * 0.7355) : null; }
function parseAuList(html) {
  const out = [], seen = {}, parts = String(html || '').split(/<article\b/i);
  for (let k = 1; k < parts.length; k++) {
    let r = parts[k]; const end = r.indexOf('</article>'); if (end > -1) r = r.slice(0, end); r = r.slice(0, 60000);
    const link = r.match(/<a\b[^>]*href="(\/(?:de|en)\/d\/(\d+)-[^"#?]*)"/i);
    if (!link || seen[link[2]]) continue;
    const h3 = r.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i), head = h3 ? strip(h3[1]) : '';
    if (!head || /^(?:Neu|New)\b/.test(head)) continue;
    const lis = []; const lre = /<li\b[^>]*>([\s\S]*?)<\/li>/gi; let m; while ((m = lre.exec(r))) lis.push(strip(m[1]));
    const cut = r.search(/(?:Unter|Über|Ueber)\s+dem\s+Marktpreis|Preis(?:änderung|entwicklung|verlauf)|Tage\s+inseriert|(?:Below|Above)\s+market|Price\s+(?:change|history)|Days\s+listed/i), top = cut > 0 ? r.slice(0, cut) : r;
    const pm = top.match(/(\d{1,3}(?:\.\d{3})+|\d{3,6})(?:&nbsp;|&#160;| |\s)*(?:€|&euro;)/), price = pm ? toNum(pm[1]) : null;
    if (!(price >= 300 && price <= 500000)) continue;
    let year = parseInt((head.match(/\((19[5-9]\d|20[0-3]\d)\)/) || [])[1], 10) || null, km = null, fuel = null, gear = null, engine_l = null, kw = null, ps = null;
    lis.forEach(function (t) {
      let x;
      if (!year && (x = t.match(/^[A-Za-zÄäÖöÜü]{3,4}\.?\s+(19[5-9]\d|20[0-3]\d)$/))) year = parseInt(x[1], 10);
      else if (km == null && (x = t.match(/^(\d[\d.]*)\s*km$/i))) km = toNum(x[1]);
      else if (/\bkW\b|\bPS\b|\bHP\b/.test(t) && !/CO2|L\/100/i.test(t)) { if ((x = t.match(/\((\d{2,4})\s*kW\)/))) kw = x[1]; if ((x = t.match(/(\d{2,4})\s*(?:PS|HP)\b/))) ps = x[1]; }
      else if (!fuel && (x = t.match(/^(?:(\d[.,]\d)\s*L\s+)?(Benzin|Diesel|Elektro\w*|Hybrid\w*|Plug-?in\S*|Mild\S*|Erdgas|Autogas|LPG|Wasserstoff|Petrol|Electric|Hydrogen|CNG)\b(.*)$/i))) { if (x[1]) engine_l = parseFloat(x[1].replace(',', '.')); fuel = auFuel(x[2] + x[3]); }
      else if (!gear && /^(Automatik|Halbautomatik|Schaltgetriebe|Schaltung|Manuell|Automatic|Semi-automatic|Manual)/i.test(t)) gear = /^(Automatik|Halbautomatik|Automatic|Semi-automatic)/i.test(t) ? 'automatic' : 'manual';
    });
    seen[link[2]] = 1;
    out.push({ price: Math.round(price), km: km, year: year, url: AU_BASE + link[1], title: head.replace(/^(?:Gebraucht|Neu|Used|New)\s*\(\d{4}\)\s*/i, '').replace(/\s*\|\s*[^|]+$/, '').slice(0, 160), fuel: fuel, gear: gear, engine_l: engine_l, power_kw: auPower(ps, kw), drive: null,
      img: (r.match(/<img[^>]+src="(https:\/\/images\.autouncle\.com\/[^"]+)"/i) || [])[1] || null });
  }
  return out;
}
/* an autouncle.de ad page: the schema.org Product/Vehicle in its JSON-LD carries make, model, year, mileage, price, fuel, gearbox, power and where the car is */
function auVehicle(html) {
  let found = null; const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi; let m;
  const walk = function (o) {
    if (found) return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    const t = [].concat(o['@type'] || []); if (t.indexOf('Vehicle') > -1 || t.indexOf('Car') > -1) { found = o; return; }
    Object.keys(o).forEach(function (k) { const v = o[k]; if (v && typeof v === 'object' && k !== 'offers' && k !== 'brand') walk(v); });
  };
  while ((m = re.exec(html)) && !found) { try { walk(JSON.parse(m[1])); } catch (e) { } }
  return found;
}
function parseAuListing(html, url) {
  const o = auVehicle(html); if (!o) return null;
  const off = (Array.isArray(o.offers) ? o.offers[0] : o.offers) || {}, eng = o.vehicleEngine || {}, pw = eng.enginePower || {}, disp = eng.engineDisplacement && parseFloat(eng.engineDisplacement.value);
  const price = toNum(off.price), km = o.mileageFromOdometer && o.mileageFromOdometer.value != null ? Math.round(toNum(o.mileageFromOdometer.value)) : null;
  const kw = pw.additionalProperty && /kW/i.test(String(pw.additionalProperty.unitText || pw.additionalProperty.name || '')) ? pw.additionalProperty.value : null;
  const adr = (off.availableAtOrFrom && off.availableAtOrFrom.address) || {};
  const make = o.brand && o.brand.name || null, name = String(o.name || '');
  const raw = name.replace(/^(?:Gebraucht|Neu|Used|New)\s+\d{4}\s+/i, '').replace(make ? new RegExp('^' + make.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+', 'i') : /^$/, '').replace(o.color ? new RegExp('\\s+in\\s+' + String(o.color).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') : /^$/, '').trim();
  const listing = { make: make, model: o.model || null, model_raw: raw || null, year: parseInt(o.vehicleModelDate, 10) || null, mileage_km: km, asking_price: price > 0 ? Math.round(price) : null,
    fuel: auFuel(o.fuelType), lpg: false, gearbox: normGear(o.vehicleTransmission), engine_l: disp > 0 && disp < 10 ? Math.round(disp * 10) / 10 : null, power_kw: auPower(pw.value, kw), drive: null, body: o.bodyType || null, color: o.color || null,
    vin: null, description: String(o.description || '').slice(0, 8000), posted: null, updated: null,
    place: [adr.postalCode, adr.addressLocality].filter(Boolean).join(' ') + (adr.addressCountry ? ', ' + adr.addressCountry : '') || null, address: null, geo: null, country: adr.addressCountry || 'DE',
    dealer: null, seller_name: null, accident: null, repaired_damage: false, owners: null, warranty: null };
  listing.src = { make: 'table', model: 'table', year: listing.year ? 'table' : null, mileage_km: listing.mileage_km != null ? 'table' : null, asking_price: listing.asking_price ? 'table' : null, fuel: listing.fuel ? 'table' : null, gearbox: listing.gearbox ? 'table' : null, vin: null };
  const nm = cleanMakeModel(listing.make, listing.model); listing.make = nm.make; listing.model = nm.model || listing.model;
  const im = o.image; const images = (Array.isArray(im) ? im : [im]).map(function (x) { return typeof x === 'string' ? x : x && x.url; }).filter(function (u) { return typeof u === 'string' && imgAllowed(u); }).slice(0, 30);
  return { listing: listing, image: images[0] || null, images: images, title: listing.model_raw || name, hints: {} };
}

/* kleinanzeigen.de (Germany, private and dealer ads; AutoUncle sends people there): refuses servers, so only through the bookmark (/api/import), ad pages only.
   An ad page keeps its facts in #viewad-details as pairs "label <span>value</span>" (Marke, Modell, Kilometerstand, Erstzulassung, Kraftstoffart, Getriebe,
   Leistung, Fahrzeugtyp, Außenfarbe, Fahrzeugzustand), the price in #viewad-price ("19.000 € VB", VB = negotiable), the place in #viewad-locality and
   "Gewerblicher Nutzer" / "Privater Nutzer" for the seller. A page that is not a car ad (no Marke / Kilometerstand) gives null and the generic reader takes over. */
function kaPairs(html) {
  /* the site serves two markups for the same block (seen on 29 Oct 2026, one ad, two loads): the older <li class="addetailslist--detail">Label<span class="...value">Value</span></li>
     and the newer Tailwind one <li><span>Label</span><span>Value</span></li>. Both are read from the block #viewad-details: with two spans the first is the label and
     the last the value; with one span the label is the text before it. */
  const out = {}, at = html.search(/id="viewad-details"/i); if (at < 0) return out;
  const blk = html.slice(at, at + 14000), re = /<li\b[^>]*>([\s\S]*?)<\/li>/gi; let m;
  while ((m = re.exec(blk))) {
    const sp = Array.from(m[1].matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)); if (!sp.length) continue;
    const label = sp.length > 1 ? strip(sp[0][1]) : strip(m[1].slice(0, sp[0].index)), value = strip(sp[sp.length - 1][1]);
    if (label && value && !(label in out)) out[label] = value;
  }
  return out;
}
function parseKaListing(html, url) {
  const det = kaPairs(html); if (!det.Marke && !det.Kilometerstand) return null;
  const pr = html.match(/id="viewad-price"[^>]*>([\s\S]*?)<\/(?:h\d|div|span|p)>/i), price = pr ? toNum(strip(pr[1]).replace(/VB|€/gi, '')) : null;
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i), title = h1 ? strip(h1[1]).replace(/^(?:(?:Reserviert|Gelöscht|Verkauft)\s*•\s*)+/i, '').trim() : '';
  const loc = html.match(/id="viewad-locality"[^>]*>([\s\S]*?)<\/(?:span|div|p)>/i), desc = html.match(/id="viewad-description-text"[^>]*>([\s\S]*?)<\/(?:p|div)>/i), text = strip(html);
  const ccm = /ccm|cm³/i.test(det.Hubraum || '') ? toNum(det.Hubraum) : null, fuel = auFuel(det.Kraftstoffart), owners = parseInt(det['Anzahl der Fahrzeughalter'] || det['Fahrzeughalter'], 10) || null;
  const ps = (String(det.Leistung || '').match(/(\d{2,4})\s*PS/) || [])[1], kw = (String(det.Leistung || '').match(/(\d{2,4})\s*kW/) || [])[1];
  const listing = { make: det.Marke || null, model: det.Modell || null, model_raw: title || null, year: parseYear(det.Erstzulassung), mileage_km: det.Kilometerstand ? parseKm(det.Kilometerstand) : null, asking_price: price > 0 ? Math.round(price) : null,
    fuel: fuel, lpg: /gas|lpg/i.test(det.Kraftstoffart || ''), gearbox: normGear(det.Getriebe), engine_l: ccm > 400 ? Math.round(ccm / 100) / 10 : null, power_kw: auPower(ps, kw), drive: null, body: det.Fahrzeugtyp || null, color: det['Außenfarbe'] || null,
    vin: null, description: desc ? strip(desc[1]).slice(0, 8000) : '', posted: null, updated: null, place: loc ? strip(loc[1]) : null, address: null, geo: null, country: 'DE',
    dealer: /Gewerblicher Nutzer/.test(text) ? true : /Privater Nutzer/.test(text) ? false : null, seller_name: null,
    accident: /^Unbeschädigt/i.test(det.Fahrzeugzustand || '') ? false : /^Beschädigt/i.test(det.Fahrzeugzustand || '') ? true : null, repaired_damage: false, owners: owners, warranty: null };
  listing.src = { make: 'table', model: 'table', year: listing.year ? 'table' : null, mileage_km: listing.mileage_km != null ? 'table' : null, asking_price: listing.asking_price ? 'table' : null, fuel: listing.fuel ? 'table' : null, gearbox: listing.gearbox ? 'table' : null, vin: null };
  const nm = cleanMakeModel(listing.make, listing.model); listing.make = nm.make; listing.model = nm.model || listing.model;
  /* the photos: the large size ($_59) of every gallery picture of the ad (<img src>, or "contentUrl" in the older markup); og:image is the site logo in the newer markup */
  const images = []; const add = function (u) { u = String(u || '').replace(/&amp;/g, '&'); if (u && !/logo|static\.kleinanzeigen/i.test(u) && imgAllowed(u) && images.indexOf(u) < 0) images.push(u); };
  let m; const re = /(?:src="|"contentUrl"\s*:\s*")(https:\/\/img\.kleinanzeigen\.de\/api\/v1\/prod-ads\/images\/[^"\s]+?\?rule=\$_59\.[A-Za-z]+)"/g; while ((m = re.exec(html)) && images.length < 30) add(m[1]);
  if (!images.length) add(meta(html, 'og:image'));
  return { listing: listing, image: images[0] || null, images: images, title: title || null, hints: {} };
}

/* pkw.de (suche.pkw.de, Germany, dealer ads; AutoUncle sends people there): only through the bookmark too. An ad page has the facts as pairs
   <div class="specs-details__content-item"><div class="label">..</div><div class="value">..</div></div>, the price in <div class="full-price">€ 19.990,-</div>
   and in the meta tags ("... in Bergisch Gladbach: € 19990 ,- | 165700 km | 2019-05-01 | Diesel – Bei PKW.de"), which also work when only the first HTML of the
   page is there. Result pages are drawn by script and are not read. */
function pkwSpecs(html) {
  const out = {}, re = /<div\b[^>]*specs-details__content-item[^>]*>\s*<div\b[^>]*class="label"[^>]*>([\s\S]*?)<\/div>\s*<div\b[^>]*class="value"[^>]*>([\s\S]*?)<\/div>/gi; let m;
  while ((m = re.exec(html))) { const k = strip(m[1]); if (k && !(k in out)) out[k] = strip(m[2]); }
  return out;
}
function parsePkwListing(html, url) {
  const sp = pkwSpecs(html), desc = meta(html, 'og:description') || meta(html, 'description') || '', ogt = meta(html, 'og:title') || '';
  const dm = desc.match(/€\s*([\d.]+)\s*,-\s*\|\s*(\d[\d.]*)\s*km\s*\|\s*(\d{4})-\d{2}-\d{2}\s*\|\s*([^|–]+?)\s*(?:–|$)/);
  const fp = html.match(/class="[^"]*full-price[^"]*"[^>]*>([\s\S]*?)<\/div>/i), fpm = fp ? strip(fp[1]).match(/€\s*([\d.]+)/) : null;
  const price = toNum(fpm ? fpm[1] : dm ? dm[1] : null);
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i), tm = ogt.match(/^(.+?)\s+als\s+(.+?)\s+in\s+(.+?)\s+für\s/);
  const name = (h1 ? strip(h1[1]) : '') || (tm ? tm[1] : '');
  const km = sp.Kilometerstand ? parseKm(sp.Kilometerstand) : dm ? parseKm(dm[2]) : null, year = parseYear(sp.Erstzulassung) || (dm ? parseInt(dm[3], 10) : null);
  if (!name || !(price > 0) || (km == null && !year)) return null;
  const fuelTxt = sp.Kraftstoffart || (dm ? dm[4] : ''), ccm = /ccm|cm³/i.test(sp.Hubraum || '') ? toNum(sp.Hubraum) : null, kw = (String(sp.Leistung || '').match(/(\d{2,4})\s*kW/) || [])[1], ps = (String(sp.Leistung || '').match(/(\d{2,4})\s*PS/) || [])[1];
  const mm = guessMakeModel(name), fuel = auFuel(fuelTxt);
  const listing = { make: mm.make, model: mm.model, model_raw: name, year: year, mileage_km: km, asking_price: Math.round(price), fuel: fuel, lpg: /gas|lpg/i.test(fuelTxt), gearbox: normGear(sp.Getriebe), engine_l: ccm > 400 ? Math.round(ccm / 100) / 10 : null,
    power_kw: auPower(ps, kw), drive: null, body: tm ? tm[2] : null, color: sp.Farbe || null, vin: null, description: '', posted: null, updated: null, place: tm ? tm[3] + ', DE' : null, address: null, geo: null, country: 'DE',
    dealer: /Händler/.test(html) ? true : null, seller_name: null, accident: null, repaired_damage: false, owners: parseInt(sp['Anzahl der Fahrzeughalter'], 10) || null, warranty: null };
  listing.src = { make: 'table', model: 'table', year: listing.year ? 'table' : null, mileage_km: listing.mileage_km != null ? 'table' : null, asking_price: 'table', fuel: listing.fuel ? 'table' : null, gearbox: listing.gearbox ? 'table' : null, vin: null };
  const nm = cleanMakeModel(listing.make, listing.model); listing.make = nm.make; listing.model = nm.model || listing.model;
  const images = []; const add = function (u) { u = String(u || '').replace(/&amp;/g, '&'); if (u && imgAllowed(u) && images.indexOf(u) < 0) images.push(u); };
  add(meta(html, 'og:image')); let m; const re = /https:\/\/images\.pkw\.net\/[^"'\s<>)]+?-640x480_[a-f0-9]+\.(?:jpe?g|png|webp)/g; while ((m = re.exec(html)) && images.length < 30) add(m[0]);
  return { listing: listing, image: images[0] || null, images: images, title: name, hints: {} };
}

/* ss.lv seller: number of views and every other ad with the same phone number.
   ss.lv puts these into a small script that loads with the page; it needs the page's cookies and browser-like headers. */
function cookieJar(jar, r) {
  const all = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : (r.headers.get('set-cookie') ? r.headers.get('set-cookie').split(/,(?=\s*[A-Za-z_]+=)/) : []);
  all.forEach(function (c) { const kv = String(c).split(';')[0].trim(); const i = kv.indexOf('='); if (i > 0) jar[kv.slice(0, i)] = kv.slice(i + 1); });
  return jar;
}
function jarStr(jar) { return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; '); }
async function hSeller(env, q, ctx) {
  const url = q.get('url');
  if (!url || !allowed(url) || !/(^|\.)ss\.(com|lv)$/.test(new URL(url).hostname) || !/\/msg\//.test(url)) return json(env, { ok: false, error: 'bad_url', message: 'Only ss.lv / ss.com listing links are supported.' }, 400);
  const origin = new URL(url).origin, jar = {};
  const H = { 'user-agent': UA, 'accept-language': 'lv,en;q=0.9,ru;q=0.8' };
  const r1 = await fetch(url, { headers: Object.assign({ accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, H), redirect: 'follow' });
  cookieJar(jar, r1); const html = await r1.text();
  const dt = ssDates(html);
  const sm = html.match(/id="contacts_js"\s+src="([^"]+)"/);
  if (!sm) return json(env, { ok: false, error: 'no_contacts', message: 'The seller block was not found on the page.', posted: dt.posted, updated: dt.updated });
  const js = origin + dec(sm[1]);
  let txt = '';
  for (let k = 0; k < 3 && !/ADS_STAT/.test(txt); k++) {
    const r2 = await fetch(js, { headers: Object.assign({ accept: '*/*', referer: url, cookie: jarStr(jar), 'sec-fetch-dest': 'script', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-origin' }, H) });
    cookieJar(jar, r2); txt = await r2.text();
  }
  const st = txt.match(/ADS_STAT=\[([-\d,\s]+)\]/), lk = txt.match(/OPEN_STAT_LNK="([^"]+)"/);
  if (!st) return json(env, { ok: false, error: 'no_stats', message: 'ss.lv did not return the seller data.', posted: dt.posted, updated: dt.updated });
  const a = st[1].split(',').map(function (x) { return parseInt(x, 10); });
  const out = { ok: true, posted: dt.posted, updated: dt.updated, views: a[4] > 0 ? a[4] : null, phoneLinked: a[0] >= 0, emailLinked: a[3] >= 0, items: [], searchUrl: null };
  if (lk) later(ctx, memSeller(env, url, lk[1]));
  if (lk && a[0] >= 0) {
    const lang = (url.match(/\/msg\/([a-z]{2})\//) || [])[1] || 'lv';
    const su = origin + '/' + lang + '/search-result/?t=' + encodeURIComponent(lk[1]);
    out.searchUrl = su;
    const r3 = await fetch(su, { headers: Object.assign({ accept: 'text/html,*/*;q=0.8', referer: url, cookie: jarStr(jar) }, H) });
    const sh = await r3.text();
    const links = {}; (sh.match(/href="\/msg\/[a-z]{2}\/[^"]+\.html"/g) || []).forEach(function (h) { links[h.slice(6, -1)] = 1; });
    out.adsTotal = Object.keys(links).length;
    out.carAds = Object.keys(links).filter(function (h) { return /\/transport\/cars\//.test(h); }).length;
    out.cats = {}; Object.keys(links).forEach(function (h) { const c = (h.match(/^\/msg\/[a-z]{2}\/([^/]+\/[^/]+)\//) || [])[1] || 'other'; out.cats[c] = (out.cats[c] || 0) + 1; });
    out.items = parseSsList(sh, su).filter(function (i) { return /\/transport\/cars\//.test(i.url || ''); }).map(function (i) { const m = (i.url || '').match(/\/cars\/([^/]+)\/([^/]+)\//); i.mk = m ? m[1] : null; i.md = m ? m[2] : null; return i; }).slice(0, 120);
  }
  return json(env, out);
}

/* Salvage / insurance auction history by VIN (Copart, IAAI) from the public pages of vincheck.it.com */
function vcText(h) { return strip(String(h).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')).replace(/\s+/g, ' '); }
function parseVcLot(html, url) {
  const t = vcText(html);
  const g = function (re) { const m = t.match(re); return m ? m[1].trim() : null; };
  const odo = g(/Odometer\s+([\d,]+)\s*mi/i), price = g(/Price\s+Sold for \$([\d,]+)/i) || g(/sold for \$([\d,]+)/i);
  const photos = []; const re = /img\/auction\?u=([^"'&\s]+)/g; let m;
  while ((m = re.exec(html)) && photos.length < 24) { try { const u = decodeURIComponent(m[1]); if (/^https:\/\//.test(u) && photos.indexOf(u) < 0) photos.push(u); } catch (e) { } }
  return { url: url, lot: g(/Lot #\s*(\d+)/i), source: g(/Source\s+([A-Z]{3,10})/), date: g(/Sale date\s+(\d{4}-\d{2}-\d{2})/i), damage: g(/Primary damage\s+([A-Z][A-Z &\/\-]+?)\s+(?:Secondary|Title|Has keys)/), damage2: g(/Secondary damage\s+([A-Z][A-Z &\/\-]+?)\s+(?:Title|Has keys)/),
    title: g(/Title document\s+(.+?)\s+Has keys/i), keys: g(/Has keys\s+(Yes|No)/i), location: g(/Location\s+(.+?)\s+Sale date/i), odometer_mi: odo ? parseInt(odo.replace(/,/g, ''), 10) : null,
    price_usd: price ? parseInt(price.replace(/,/g, ''), 10) : null, retail_usd: (function () { const r = g(/estimated retail \(undamaged\) value is \$([\d,]+)/i); return r ? parseInt(r.replace(/,/g, ''), 10) : null; })(), photos: photos };
}
async function hVinHistory(env, q) {
  const vin = String(q.get('vin') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return json(env, { ok: false, error: 'bad_vin' }, 400);
  const base = 'https://vincheck.it.com';
  const p = await getPage(base + '/vin/' + vin, 86400).catch(function () { return { status: 0, text: '' }; });
  if (p.status === 404 || (p.status === 200 && p.text.indexOf(vin) < 0)) return json(env, { ok: true, vin: vin, found: false, source: 'vincheck.it.com' });
  if (p.status !== 200) return json(env, { ok: false, vin: vin, error: blockedBy(p) ? 'blocked' : 'unavailable', status: p.status });
  const t = vcText(p.text);
  const n = parseInt((t.match(/Auction records\s+(\d+)/i) || t.match(/with (\d+) auction record/i) || [])[1] || '0', 10);
  const lotLinks = []; const re = /href="(\/auctions\/lot\/\d+[^"]*)"/g; let m;
  while ((m = re.exec(p.text))) if (lotLinks.indexOf(m[1]) < 0) lotLinks.push(m[1]);
  if (!n && !lotLinks.length) return json(env, { ok: true, vin: vin, found: false, source: 'vincheck.it.com' });
  const lots = [];
  for (const l of lotLinks.slice(0, 3)) {
    const lp = await getPage(base + l, 86400).catch(function () { return { status: 0, text: '' }; });
    if (lp.status === 200) lots.push(parseVcLot(lp.text, base + l));
  }
  const summary = { title: (t.match(/decodes to an? (\d{4} [^,(]+)/) || [])[1] || null, damage: (t.match(/primary damage ([A-Z][A-Z &\/\-]+?),/) || [])[1] || null };
  return json(env, { ok: true, vin: vin, found: true, records: n || lots.length, summary: summary, lots: lots, page: base + '/vin/' + vin, source: 'vincheck.it.com' });
}

async function hSearch(env, q) {
  const url = q.get('url');
  if (!url || !allowed(url)) return json(env, { ok: false, error: 'bad_url', message: 'Link missing or site not supported.' }, 400);
  if (bookmarkOnly(url)) return bookmarkOnlyReply(env, url);
  const p = await getPage(url, 900);
  const b = blockedBy(p);
  const host = new URL(url).hostname;
  if (b) return json(env, { ok: false, error: 'blocked', message: 'The site refused the server request (' + b + ').', source: host, searchUrl: url });
  let items;
  if (/(^|\.)ss\.(com|lv)$/.test(host)) items = parseSsList(p.text, p.url);
  else items = parseGenericList(p.text, p.url);
  const weak = items.length && items.every(function (i) { return i.weak; });
  return json(env, { ok: items.length > 0, source: host, label: host, searchUrl: url, items: items.slice(0, 200), weak: !!weak, error: items.length ? null : 'parse_failed', message: items.length ? (weak ? 'Rough reading: check the numbers.' : null) : 'No ads recognised on this page.' });
}

async function hDebug(env, q) {
  const url = q.get('url');
  if (!url || !allowed(url)) return json(env, { ok: false, error: 'bad_url' }, 400);
  if (bookmarkOnly(url)) return bookmarkOnlyReply(env, url);
  const p = await getPage(url, 60);
  return json(env, {
    ok: true, status: p.status, finalUrl: p.url, bytes: p.text.length, blocked: blockedBy(p),
    hasNextData: !!nextData(p.text), jsonLdTypes: jsonLd(p.text).map(function (o) { return o['@type']; }).filter(Boolean).slice(0, 10),
    ssRows: (p.text.match(/<tr[^>]+id="tr_\d+"/gi) || []).length, as24Articles: (p.text.match(/<article\b[^>]*data-guid/gi) || []).length,
    parsedItems: parseGenericList(p.text, p.url).length, sample: parseGenericList(p.text, p.url).slice(0, 4),
    firstArticle: ((p.text.match(/<article\b[^>]*>/i) || [''])[0]).slice(0, 700),
    mileageSnippets: (p.text.match(/.{0,60}mileage.{0,90}/gi) || []).slice(0, 6),
    textStart: strip(p.text).slice(0, 500),
    around: (function () { const f = q.get('find'); if (!f) return null; const i = p.text.indexOf(f); if (i < 0) return 'not found'; const n = Math.min(parseInt(q.get('len') || '4000', 10) || 4000, 12000); return p.text.slice(Math.max(0, i - n / 2), i + n / 2); })()
  });
}

/* ================= CarScout memory (Cloudflare D1, optional binding DB) =================
   Remembers listings it has seen: price and mileage over time, VIN, a hash of the ss.lv seller link, and when an ad disappeared.
   Public listing data only; the seller link is stored as a one-way hash. */
let MEM_READY = false;
async function memInit(env) {
  if (!env || !env.DB) return false; if (MEM_READY) return true;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS ads(id TEXT PRIMARY KEY, src TEXT, mk TEXT, md TEXT, yr INT, vin TEXT, seller TEXT, title TEXT, ft INT, fp INT, fkm INT, lt INT, lp INT, lkm INT, n INT DEFAULT 1, gone INT, posted TEXT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS ads_vin ON ads(vin)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS ads_seller ON ads(seller)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS ads_mm ON ads(mk, md, yr)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS hist(id TEXT, t INT, p INT, km INT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS hist_id ON hist(id)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS watch(code TEXT PRIMARY KEY, data TEXT, t INT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)'),
    /* trk: when CarScout first read the whole list of an ss.com category (make/model). Ads first seen later than that
       (plus a margin) were born while we were watching, so their time on the market is known; the ads that were already
       there on the first day are not counted (their real age is unknown). */
    env.DB.prepare('CREATE TABLE IF NOT EXISTS trk(src TEXT, cat TEXT, t INT, PRIMARY KEY(src, cat))')
  ]);
  try { await env.DB.prepare('ALTER TABLE watch ADD COLUMN chat INTEGER').run(); } catch (e) { }
  try { await env.DB.prepare('ALTER TABLE watch ADD COLUMN lang TEXT').run(); } catch (e) { }
  /* ads: u = the ad address (ss.com only), cat = its ss.com category, ck = last time we asked the site whether it is still
     there, gc = the first time the page looked removed (a second look at least an hour later confirms it), sd = the last raise date
     the page showed (the ad was certainly on sale then) */
  let have = null;
  try { have = ((await env.DB.prepare('PRAGMA table_info(ads)').all()).results || []).map(function (c) { return c.name; }); } catch (e) { }
  for (const c of [['u', 'TEXT'], ['cat', 'TEXT'], ['ck', 'INT'], ['gc', 'INT'], ['sd', 'INT']]) {
    if (have && have.indexOf(c[0]) >= 0) continue;
    try { await env.DB.prepare('ALTER TABLE ads ADD COLUMN ' + c[0] + ' ' + c[1]).run(); } catch (e) { }
  }
  try { await env.DB.prepare('CREATE INDEX IF NOT EXISTS ads_alive ON ads(gone, lt)').run(); } catch (e) { }
   try { await env.DB.prepare("CREATE INDEX IF NOT EXISTS ads_alive_ss ON ads(lt) WHERE gone IS NULL AND src = 'ss' AND u IS NOT NULL").run(); } catch (e) { }
  MEM_READY = true; return true;
}
function adKey(url) {
  const u = String(url || '');
  let m = u.match(/ss\.(?:com|lv)\/msg\/(?:[a-z]{2}\/)?[^?#]*?\/([a-z0-9]{4,})\.html/i); if (m) return 'ss:' + m[1].toLowerCase();
  m = u.match(/autoplius\.lt\/[^?#]*?-(\d{5,})\.html/i); if (m) return 'ap:' + m[1];
  m = u.match(/autoscout24\.[a-z.]+\/(?:offers|angebote|annonces|offres|aanbod|ofertas|anuncios|annunci)\/[^?#]*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i); if (m) return 'as:' + m[1].toLowerCase();
  m = u.match(/autoportaal\.ee\/[a-z]{2}\/(?:kasutatud-autod|used-cars|poderzhannye-avtomobili)\/(\d+)/i); if (m) return 'ee:' + m[1];
  return null;
}
function memNorm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/mercedes-benz/, 'mercedes').replace(/[^a-z0-9]+/g, ''); }
function later(ctx, p) { const q = Promise.resolve(p).catch(function () { }); if (ctx && ctx.waitUntil) ctx.waitUntil(q); return q; }
/* ss.com category of an ad address: "volkswagen/golf-7" (ads under "others" have none) */
function ssCat(url) {
  const m = String(url || '').match(/ss\.(?:com|lv)\/msg\/[a-z]{2}\/transport\/cars\/([a-z0-9\-]+)\/([a-z0-9\-]+)\/[a-z0-9]+\.html/i);
  return m ? (m[1] + '/' + m[2]).toLowerCase() : null;
}
/* another car under the same address: the year differs by 2 or more, or the mileage fell by a third while the price changed by more than 30% */
const SS_REUSED = "SELECT a.id FROM json_each(?1) j JOIN ads a ON a.id = j.value->>'id' WHERE a.src = 'ss' AND (ABS(a.yr - (j.value->>'yr')) >= 2 OR (a.lkm > 20000 AND (j.value->>'km') < a.lkm * 0.67 AND a.lp > 0 AND ABS((j.value->>'p') - a.lp) > a.lp * 0.3))";
async function memSave(env, rows) {
  if (!rows.length || !(await memInit(env))) return;
  const now = Date.now(), js = JSON.stringify(rows.slice(0, 300));
  const st = [
    /* ss.com gives the short address of a removed ad to another car later. The old row is then set aside under its own name, with its price history,
       and the new car starts from zero: otherwise the app would show "the price fell from 14 900 to 1 350 €" for two different cars. */
    env.DB.prepare("UPDATE hist SET id = id || '~' || ?2 WHERE id IN (" + SS_REUSED + ")").bind(js, now),
    env.DB.prepare("UPDATE ads SET id = id || '~' || ?2, gone = COALESCE(gone, ?2), u = NULL WHERE id IN (" + SS_REUSED + ")").bind(js, now),
    env.DB.prepare("INSERT INTO hist(id, t, p, km) SELECT j.value->>'id', ?2, j.value->>'p', j.value->>'km' FROM json_each(?1) j LEFT JOIN ads a ON a.id = j.value->>'id' WHERE a.id IS NULL OR a.lp IS NOT (j.value->>'p') OR (j.value->>'km' IS NOT NULL AND a.lkm IS NOT (j.value->>'km'))").bind(js, now),
    env.DB.prepare("INSERT INTO ads(id, src, mk, md, yr, vin, title, ft, fp, fkm, lt, lp, lkm, n, posted, u, cat) SELECT j.value->>'id', j.value->>'src', j.value->>'mk', j.value->>'md', j.value->>'yr', j.value->>'vin', j.value->>'title', ?2, j.value->>'p', j.value->>'km', ?2, j.value->>'p', j.value->>'km', 1, j.value->>'posted', j.value->>'u', j.value->>'cat' FROM json_each(?1) j WHERE true " +
      "ON CONFLICT(id) DO UPDATE SET lt = excluded.lt, lp = excluded.lp, lkm = COALESCE(excluded.lkm, ads.lkm), n = ads.n + 1, gone = NULL, gc = NULL, vin = COALESCE(ads.vin, excluded.vin), posted = COALESCE(ads.posted, excluded.posted), yr = COALESCE(ads.yr, excluded.yr), u = COALESCE(ads.u, excluded.u), cat = COALESCE(ads.cat, excluded.cat) " +
      "WHERE excluded.lp IS NOT ads.lp OR (excluded.lkm IS NOT NULL AND excluded.lkm IS NOT ads.lkm) OR excluded.lt - ads.lt > 259200000 OR ads.gone IS NOT NULL OR (ads.vin IS NULL AND excluded.vin IS NOT NULL) OR (ads.posted IS NULL AND excluded.posted IS NOT NULL) OR (ads.u IS NULL AND excluded.u IS NOT NULL)").bind(js, now)
  ];
  /* a whole category list (not a single ad): remember when we started watching that category */
  if (rows.length >= 5) st.unshift(env.DB.prepare("INSERT OR IGNORE INTO trk(src, cat, t) SELECT DISTINCT j.value->>'src', j.value->>'cat', ?2 FROM json_each(?1) j WHERE j.value->>'src' = 'ss' AND j.value->>'cat' IS NOT NULL").bind(js, now));
  await env.DB.batch(st);
}
function memRowsFromItems(items, make, model, src) {
  const mk = memNorm(make), md = memNorm(model), out = [];
  (items || []).forEach(function (i) { const id = adKey(i.url); if (!id || !(i.price > 0)) return; out.push({ id: id, src: src, mk: mk, md: md, yr: i.year || null, vin: i.vin || null, title: String(i.title || '').slice(0, 90), p: Math.round(i.price), km: i.km != null ? Math.round(i.km) : null, posted: null, u: src === 'ss' ? String(i.url).slice(0, 220) : null, cat: src === 'ss' ? ssCat(i.url) : null }); });
  return out;
}
/* the page of an ad that has left the lists was opened: remember when it left (unless the address already belongs to another car) */
async function memExpired(env, url, L, end) {
  const id = adKey(url); if (!id || !(await memInit(env))) return;
  const x = await env.DB.prepare('SELECT id, yr, ft, lt, ck, gone FROM ads WHERE id = ?1').bind(id).first();
  if (!x || x.gone) return;
  await goneAt(env, x, L.year, end, Date.now()).run();
}
/* lt of an ad that was only found "alive" by the old check (lt = ck) says nothing: the raise date is the last time it was surely on sale */
function goneAt(env, x, pageYear, end, now) {
  const other = x.yr != null && pageYear != null && Math.abs(x.yr - pageYear) >= 2;
  const raised = end - SS_AD_DAYS * DAY_MS;
  /* another (older) ad is shown at this address: ours was removed some time after we last saw it */
  if (other || end < x.ft) return env.DB.prepare('UPDATE ads SET gone = ?2, ck = ?2, lt = CASE WHEN ck IS NOT NULL AND lt = ck THEN ft ELSE lt END WHERE id = ?1 AND gone IS NULL').bind(x.id, now);
  const seen = x.ck != null && x.lt === x.ck ? 0 : x.lt;
  return env.DB.prepare('UPDATE ads SET gone = ?2, ck = ?3, sd = ?4, lt = ?5 WHERE id = ?1 AND gone IS NULL').bind(x.id, Math.max(end, seen), now, raised, Math.max(x.ft, raised, seen));
}
async function memGone(env, url) { const id = adKey(url); if (!id || !(await memInit(env))) return; await env.DB.prepare('UPDATE ads SET gone = ?2 WHERE id = ?1 AND gone IS NULL').bind(id, Date.now()).run(); }
async function memSeller(env, url, token) {
  const id = adKey(url); if (!id || !token || !(await memInit(env))) return;
  const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('carscout:' + token)))).slice(0, 10).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  await env.DB.prepare('UPDATE ads SET seller = ?2 WHERE id = ?1').bind(id, h).run();
}
/* ---------------- did the ad leave the site? (ss.com only) ----------------
   The daily walk re-reads the first pages of every model, but an ad that is not on those pages any more may simply have
   moved deeper. So every few minutes the cron opens a few ads that were not seen for 4+ days and asks the site itself.
   A page that looks removed must look removed twice (an hour or more apart) before the ad counts as gone.
   A page that opens normally but was last raised more than 21 days ago is off the lists (see ssExpired): one look is enough,
   and the time it left is known from that date.
   "Gone" means gone from the site: sold or taken down, the site does not say which. */
const DAY_MS = 86400000, ALIVE_STALE = 4 * DAY_MS, ALIVE_RETRY = 3600000, ALIVE_BATCH = 8, COHORT_MARGIN = 2 * DAY_MS, MIN_EVENTS = 8, MIN_GROUP_EVENTS = 6;
function ssState(p) {
  if (blockedBy(p)) return 'unknown';
  if (p.status === 404 || p.status === 410) return 'gone';
  if (p.status !== 200) return 'unknown';
  if (/class="ads_price"|class="ads_opt_name"/i.test(p.text)) return ssExpired(ssDates(p.text).updated, Date.now()) ? 'expired' : 'alive';
  if (!/\/msg\//.test(p.url || '')) return 'gone';
  return p.text.length > 2000 ? 'gone' : 'unknown';
}
/* the model year on an ss.com ad page */
function ssYear(html) { const m = html.match(/id="tdo_18"[^>]*>\s*(?:<[^>]+>\s*)*((?:19|20)\d{2})/); return m ? +m[1] : null; }
async function aliveTick(env, force) {
  if (!(await memInit(env))) return { ok: false, error: 'no_db' };
  const now = Date.now();
  if (!force) { const last = +(await kvGet(env, 'alive_at') || 0); if (now - last < 60000) return { ok: true, skipped: true }; }
  await kvSet(env, 'alive_at', now);
  const pickSql = "SELECT id, u, gc, yr, ft, lt, ck FROM ads%IDX% WHERE gone IS NULL AND src = 'ss' AND u IS NOT NULL AND lt < ?1 AND (ck IS NULL OR ck < ?2) ORDER BY lt LIMIT ?3";
  let r;
  try { r = await env.DB.prepare(pickSql.replace('%IDX%', ' INDEXED BY ads_alive_ss')).bind(now - ALIVE_STALE, now - ALIVE_RETRY, ALIVE_BATCH).all(); }
  catch (e) { r = await env.DB.prepare(pickSql.replace('%IDX%', '')).bind(now - ALIVE_STALE, now - ALIVE_RETRY, ALIVE_BATCH).all(); }
  const rows = r.results || []; if (!rows.length) return { ok: true, idle: true };
  const res = await Promise.all(rows.map(async function (x) {
    if (!allowed(x.u)) return { x: x, s: 'unknown' };
    try { const p = await getPage(x.u, 60), s = ssState(p), o = { x: x, s: s }; if (s === 'alive' || s === 'expired') { o.sd = Date.parse(ssDates(p.text).updated + ':00Z') || null; o.yr = ssYear(p.text); if (s === 'alive' && x.yr != null && o.yr != null && Math.abs(x.yr - o.yr) >= 2) o.s = 'other'; } return o; } catch (e) { return { x: x, s: 'unknown' }; }
  }));
  const out = { ok: true, checked: res.length, alive: 0, gone: 0, first: 0, unknown: 0 }, st = [];
  res.forEach(function (o) {
    if (o.s === 'alive') { out.alive++; st.push(env.DB.prepare('UPDATE ads SET lt = ?2, ck = ?2, gc = NULL, sd = ?3 WHERE id = ?1 AND gone IS NULL').bind(o.x.id, now, o.sd)); }
    else if (o.s === 'expired' || o.s === 'other') { out.gone++; st.push(goneAt(env, o.x, o.yr, (o.sd || now) + SS_AD_DAYS * DAY_MS, now)); }
    else if (o.s === 'gone') {
      if (o.x.gc && now - o.x.gc >= ALIVE_RETRY && now - o.x.gc < 3 * DAY_MS) { out.gone++; st.push(env.DB.prepare('UPDATE ads SET gone = ?2, ck = ?3 WHERE id = ?1 AND gone IS NULL').bind(o.x.id, o.x.gc, now)); }
      else { out.first++; st.push(env.DB.prepare('UPDATE ads SET gc = ?2, ck = ?2 WHERE id = ?1').bind(o.x.id, now)); }
    } else { out.unknown++; st.push(env.DB.prepare('UPDATE ads SET ck = ?2 WHERE id = ?1').bind(o.x.id, now)); }
  });
  await env.DB.batch(st);
  return out;
}

/* ---------------- housekeeping: forget what is no longer useful ----------------
   Once a day (the cron checks, a stored time keeps it to one run) the worker removes old rows, so the database and the
   price history queries do not grow for ever. What is kept, and why:
   - ads of ss.com, and any ad with a VIN: 365 days after they were last seen or went off sale (the time-on-sale figures and
     the "this VIN was seen before" check need months of history);
   - ads of other sites (only used for price trends): 120 days;
   - the price history rows of a removed ad go with it (never rows of an ad that stays);
   - phone messages nobody collected: 14 days.
   Searches and subscriptions are not touched. Every run is capped (a free D1 database allows 100 000 rows written a day,
   a deleted row and each of its index entries count), so an old backlog is cleared over several days, not at once.
   The ad rows are picked through the ads_alive index (gone, lt), so the run does not read the whole table. */
const GC_EVERY = 23 * 3600000, GC_LONG = 365 * 86400000, GC_SHORT = 120 * 86400000, GC_INBOX = 14 * 86400000, GC_SESS = 180 * 86400000, GC_BATCH = 3000;
async function dbCleanup(env, force) {
  if (!(await memInit(env))) return { ok: false, error: 'no_db' };
  const now = Date.now();
  if (!force) { const last = +(await kvGet(env, 'gc_at') || 0); if (now - last < GC_EVERY) return { ok: true, skipped: true }; }
  await kvSet(env, 'gc_at', now);
  const out = { ok: true, ads: 0, hist: 0, inbox: 0 };
  /* a: ads that went off sale (index range on gone); b: ads never marked gone but not seen for a long time (gone IS NULL, range on lt).
     "keep long" ads (ss.com or with a VIN) need the older cut-off, the others the shorter one. */
  const pickGone = "SELECT id FROM ads WHERE gone IS NOT NULL AND gone < ?1 AND (gone < ?2 OR (COALESCE(src, '') <> 'ss' AND vin IS NULL)) LIMIT ?3";
  const pickLost = "SELECT id FROM ads WHERE gone IS NULL AND lt < ?1 AND (lt < ?2 OR (COALESCE(src, '') <> 'ss' AND vin IS NULL)) LIMIT ?3";
  for (const sql of [pickGone, pickLost]) {
    const rows = ((await env.DB.prepare(sql).bind(now - GC_SHORT, now - GC_LONG, GC_BATCH).all()).results || []).map(function (r) { return r.id; });
    if (!rows.length) continue;
    const js = JSON.stringify(rows);
    const res = await env.DB.batch([
      env.DB.prepare('DELETE FROM hist WHERE id IN (SELECT value FROM json_each(?1))').bind(js),
      env.DB.prepare('DELETE FROM ads WHERE id IN (SELECT value FROM json_each(?1))').bind(js)
    ]);
    out.hist += (res[0] && res[0].meta && res[0].meta.changes) || 0; out.ads += (res[1] && res[1].meta && res[1].meta.changes) || 0;
  }
  try { const r = await env.DB.prepare('DELETE FROM pinbox WHERE t < ?1').bind(now - GC_INBOX).run(); out.inbox = (r && r.meta && r.meta.changes) || 0; } catch (e) { }
  try { await env.DB.prepare('DELETE FROM eu WHERE t < ?1').bind(now - 14 * 86400000).run(); } catch (e) { }   // open price data kept for a day, thrown away after 14
  try { const r = await env.DB.prepare('DELETE FROM sess WHERE t < ?1').bind(now - GC_SESS).run(); out.sess = (r && r.meta && r.meta.changes) || 0; } catch (e) { }   // the table exists only after the first sign-in   // the table exists only after the first phone subscription
  return out;
}

/* ---------------- how long cars stay on sale: measured, with the cars still on sale counted correctly ---------------- */
function medOf(a) { if (!a.length) return null; const b = a.slice().sort(function (x, y) { return x - y; }), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; }
/* Kaplan-Meier: obs = [{t: days on sale, ev: true when the ad left the site, false when it was still there when last seen}].
   Counting only the ads that already left would make every car look quicker to sell than it is. */
function kmCurve(obs) {
  const o = obs.filter(function (x) { return x.t > 0 && isFinite(x.t); }).sort(function (a, b) { return a.t - b.t; });
  const pts = []; let risk = o.length, S = 1, ev = 0;
  for (let i = 0; i < o.length;) {
    let j = i, d = 0; while (j < o.length && o[j].t === o[i].t) { if (o[j].ev) d++; j++; }
    if (d) { S *= 1 - d / risk; ev += d; pts.push([o[i].t, S]); }
    risk -= j - i; i = j;
  }
  const upTo = function (T) { let s = 1; for (let k = 0; k < pts.length; k++) { if (pts[k][0] <= T) s = pts[k][1]; else break; } return s; };
  const left = function (T) { return o.filter(function (x) { return x.t >= T; }).length >= 5 ? Math.round((1 - upTo(T)) * 100) : null; };
  let med = null; for (let k = 0; k < pts.length; k++) if (pts[k][1] <= 0.5) { med = Math.round(pts[k][0] * 10) / 10; break; }
  return { n: o.length, events: ev, med: med, p14: left(14), p30: left(30), p60: left(60) };
}
/* rows: ss ads of one model (any age); trk: { category: time we started watching it }.
   Only ads born while we were watching count; an ad that vanished and came back as the same car (same year, mileage and
   text) is one long sale, not a sale and a new car. Price groups compare the FIRST asking price with the typical first price
   of the same year, without a mileage correction. */
function lifeStats(rows, trk, now) {
  rows = rows.slice().sort(function (a, b) { return a.ft - b.ft; });
  const key = function (r) { return r.yr != null && r.fkm != null && r.title ? r.yr + '|' + r.fkm + '|' + String(r.title).toLowerCase() : null; };
  const last = {}, prev = {}, nxt = {};
  rows.forEach(function (r) { const k = key(r); if (!k) return; const a = last[k]; if (a && a.gone != null && r.ft >= a.lt - DAY_MS && r.ft - a.gone <= 30 * DAY_MS) { prev[r.id] = a; nxt[a.id] = r; } last[k] = r; });
  const chains = [];
  rows.forEach(function (r) { if (prev[r.id]) return; const c = [r]; let x = r; while (nxt[x.id] && c.length < 12) { x = nxt[x.id]; c.push(x); } chains.push(c); });
  const yrFp = {}; rows.forEach(function (r) { if (r.yr != null && r.fp > 0) (yrFp[r.yr] = yrFp[r.yr] || []).push(r.fp); });
  const ref = function (y) { let a = yrFp[y] || []; if (a.length < 5) a = a.concat(yrFp[y - 1] || [], yrFp[y + 1] || []); return a.length >= 5 ? medOf(a) : null; };
  const all = [], grp = { cheap: [], mid: [], dear: [] }, drops = []; let since = null;
  chains.forEach(function (c) {
    const f = c[0], l = c[c.length - 1], t0 = trk[f.cat];
    if (!t0 || f.ft < t0 + COHORT_MARGIN) return;
    const pd = f.posted ? Date.parse(f.posted) : NaN;
    if (!isNaN(pd) && pd + DAY_MS < t0) return;
    const start = !isNaN(pd) ? Math.min(f.ft, pd + DAY_MS / 2) : f.ft;
    const ev = l.gone != null, end = ev ? Math.min(l.gone, (l.lt + l.gone) / 2) : l.sd && l.ck === l.lt ? Math.max(l.sd, f.ft) : l.lt;
    /* it left somewhere between the last sighting and "gone": when that gap is over a month the time is a guess, not a measurement */
    if (ev && l.gone - l.lt > 31 * DAY_MS) return;
    const t = (end - start) / DAY_MS; if (!(t > 0)) return;
    since = since == null ? t0 : Math.min(since, t0);
    const o = { t: t, ev: ev }; all.push(o);
    if (ev && f.fp > 0 && l.lp > 0) drops.push((l.lp - f.fp) / f.fp * 100);
    const m = f.yr != null ? ref(f.yr) : null;
    if (m && f.fp > 0) { const rel = f.fp / m; grp[rel < 0.94 ? 'cheap' : rel > 1.06 ? 'dear' : 'mid'].push(o); }
  });
  const k = kmCurve(all), out = { n: k.n, events: k.events, since: since == null ? null : Math.floor((now - since) / DAY_MS) };
  if (k.events >= MIN_EVENTS) { out.days = k.med; out.p14 = k.p14; out.p30 = k.p30; out.p60 = k.p60; out.drop = medOf(drops); }
  const g = {}; ['cheap', 'mid', 'dear'].forEach(function (n) { const kk = kmCurve(grp[n]); if (kk.events >= MIN_GROUP_EVENTS) g[n] = { n: kk.n, events: kk.events, days: kk.med, p30: kk.p30 }; });
  if (Object.keys(g).length) out.groups = g;
  return out;
}
async function hMemory(env, q) {
  if (!(await memInit(env))) return json(env, { ok: false, error: 'no_db', message: 'Memory is not connected.' });
  const out = { ok: true };
  const url = q.get('url'), id = adKey(url), vinQ = String(q.get('vin') || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
  let me = null;
  if (id) {
    me = await env.DB.prepare('SELECT * FROM ads WHERE id = ?1').bind(id).first();
    if (me) { const h = await env.DB.prepare('SELECT t, p, km FROM hist WHERE id = ?1 ORDER BY t LIMIT 40').bind(id).all(); out.self = { first: { t: me.ft, p: me.fp, km: me.fkm }, last: { t: me.lt, p: me.lp, km: me.lkm }, seen: me.n, hist: h.results || [] }; }
  }
  const vin = vinQ.length === 17 ? vinQ : (me && me.vin) || null;
  if (vin) { const r = await env.DB.prepare('SELECT id, src, title, ft, fp, fkm, lt, lp, lkm, gone FROM ads WHERE vin = ?1 AND id IS NOT ?2 ORDER BY ft LIMIT 10').bind(vin, id).all(); out.vin = r.results || []; }
  if (me && me.seller) { const r = await env.DB.prepare('SELECT id, src, title, yr, ft, fp, fkm, lt, lp, lkm, gone FROM ads WHERE seller = ?1 AND id IS NOT ?2 AND mk = ?3 AND md = ?4 AND (yr IS NULL OR ?5 IS NULL OR ABS(yr - ?5) <= 1) ORDER BY ft LIMIT 10').bind(me.seller, id, me.mk, me.md, me.yr).all(); out.seller = r.results || []; }
  const mk = memNorm(q.get('make') || (me && me.mk)), md = memNorm(q.get('model') || (me && me.md)), yr = parseInt(q.get('year') || (me && me.yr) || '', 10) || null;
  if (mk && md) {
    const r = await env.DB.prepare("SELECT id, yr, fp, lp, fkm, ft, lt, gone, posted, cat, title, ck, sd FROM ads WHERE src = 'ss' AND mk = ?1 AND md = ?2 AND (?3 IS NULL OR yr IS NULL OR ABS(yr - ?3) <= 2) ORDER BY ft DESC LIMIT 4000").bind(mk, md, yr).all();
    const rows = r.results || [], cats = Object.keys(rows.reduce(function (a, x) { if (x.cat) a[x.cat] = 1; return a; }, {})), tk = {};
    if (cats.length) {
      const qs = env.DB.prepare("SELECT cat, t FROM trk WHERE src = 'ss' AND cat IN (" + cats.map(function () { return '?'; }).join(',') + ')');
      ((await qs.bind.apply(qs, cats).all()).results || []).forEach(function (x) { tk[x.cat] = x.t; });
    }
    const tot = await env.DB.prepare('SELECT COUNT(*) AS n FROM ads WHERE mk = ?1 AND md = ?2').bind(mk, md).first();
    const ls = lifeStats(rows, tk, Date.now());
    out.market = Object.assign({ tracked: tot ? tot.n : 0, sold: ls.events }, ls);
  }
  return json(env, out);
}

/* Telegram alerts: the app stores its watch list (favourite ads and saved searches) under a random code;
   the scheduled GitHub job reads it by that code and sends the messages. */
function watchCode(q) { const c = String(q.get('code') || ''); return /^[a-z0-9]{16,40}$/.test(c) ? c : null; }
async function hWatchSave(env, q, request) {
  const code = watchCode(q); if (!code) return json(env, { ok: false, error: 'bad_code' }, 400);
  if (!(await memInit(env))) return json(env, { ok: false, error: 'no_db' });
  const txt = await request.text(); if (txt.length > 30000) return json(env, { ok: false, error: 'too_big' }, 413);
  let d; try { d = JSON.parse(txt); } catch (e) { return json(env, { ok: false, error: 'bad_json' }, 400); }
  const clean = {
    lang: /^(ru|en|lv)$/.test(d.lang) ? d.lang : 'en', off: !!d.off,
    favs: (Array.isArray(d.favs) ? d.favs : []).filter(function (f) { return f && allowed(f.url); }).slice(0, 20).map(function (f) { return { url: String(f.url).slice(0, 400), title: String(f.title || '').slice(0, 80), price: +f.price || null }; }),
    hunts: (Array.isArray(d.hunts) ? d.hunts : []).slice(0, 5).map(function (h) { return { key: String(h.key || '').slice(0, 300), name: String(h.name || '').slice(0, 120), p: h.p && typeof h.p === 'object' ? h.p : {} }; })
  };
  await env.DB.prepare('INSERT INTO watch(code, data, t) VALUES(?1, ?2, ?3) ON CONFLICT(code) DO UPDATE SET data = excluded.data, t = excluded.t').bind(code, JSON.stringify(clean), Date.now()).run();
  return json(env, { ok: true, favs: clean.favs.length, hunts: clean.hunts.length });
}
async function hWatchGet(env, q) {
  const code = watchCode(q); if (!code) return json(env, { ok: false, error: 'bad_code' }, 400);
  if (!(await memInit(env))) return json(env, { ok: false, error: 'no_db' });
  const r = await env.DB.prepare('SELECT data, t FROM watch WHERE code = ?1').bind(code).first();
  if (!r) return json(env, { ok: false, error: 'not_found' });
  let d = {}; try { d = JSON.parse(r.data); } catch (e) { }
  return json(env, Object.assign({ ok: true, t: r.t }, d));
}

/* Telegram: the worker reads the bot chat (getUpdates) to link "/start CODE" to a chat at once and answers right away.
   It needs the TG_TOKEN secret (Cloudflare > Worker > Settings > Variables and Secrets). */
const TGT = {
  ru: { linked: '✅ CarScout подключён. Буду присылать снижение цен в избранном и новые выгодные машины из ваших сохранённых поисков. Отключить: /stop', stop: 'Уведомления отключены. Подключить снова можно в приложении CarScout.', help: 'Чтобы подключить уведомления, откройте CarScout → «Избранное» или «Выгодные» → «Подключить Telegram».' },
  lv: { linked: '✅ CarScout pieslēgts. Sūtīšu cenu samazinājumus izlasē un jaunus izdevīgus auto no jūsu saglabātajām meklēšanām. Atslēgt: /stop', stop: 'Paziņojumi atslēgti. Pieslēgt atkal var lietotnē CarScout.', help: 'Lai pieslēgtu paziņojumus, atveriet CarScout → «Izlase» vai «Izdevīgie» → «Pieslēgt Telegram».' },
  en: { linked: '✅ CarScout is connected. I will send price drops in your favourites and new good deals from your saved searches. To turn off: /stop', stop: 'Alerts are off. You can turn them on again in the CarScout app.', help: 'To turn on alerts, open CarScout → “Favourites” or “Deals” → “Connect Telegram”.' }
};
async function tgApi(env, method, body) {
  const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  return r.json();
}
async function kvGet(env, k) { const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?1').bind(k).first(); return r ? r.v : null; }
async function kvSet(env, k, v) { await env.DB.prepare('INSERT INTO kv(k, v) VALUES(?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v)).run(); }
async function tgPoll(env, force) {
  if (!env.TG_TOKEN || !(await memInit(env))) return { ok: false, error: 'no_tg' };
  const now = Date.now(), last = +(await kvGet(env, 'tg_poll_at') || 0);
  if (!force && now - last < 2500) return { ok: true, skipped: true };
  await kvSet(env, 'tg_poll_at', now);
  const off = +(await kvGet(env, 'tg_offset') || 0);
  const up = await tgApi(env, 'getUpdates', { offset: off + 1, timeout: 0, allowed_updates: ['message'] });
  if (!up.ok) return { ok: false, error: 'tg', message: up.description };
  let max = off, n = 0;
  for (const u of up.result || []) {
    max = Math.max(max, u.update_id); const m = u.message; if (!m || !m.text || !m.chat) continue;
    const lc = (m.from && m.from.language_code) || '', lang = /^ru/.test(lc) ? 'ru' : /^lv/.test(lc) ? 'lv' : 'en';
    const mm = m.text.match(/^\/start(?:\s+([a-z0-9]{16,40}))?/i);
    if (mm && mm[1]) {
      const code = mm[1].toLowerCase();
      await env.DB.prepare("INSERT INTO watch(code, data, t, chat, lang) VALUES(?1, '{}', ?2, ?3, ?4) ON CONFLICT(code) DO UPDATE SET chat = excluded.chat, lang = excluded.lang").bind(code, now, m.chat.id, lang).run();
      await tgApi(env, 'sendMessage', { chat_id: m.chat.id, text: TGT[lang].linked }); n++;
    } else if (mm) await tgApi(env, 'sendMessage', { chat_id: m.chat.id, text: TGT[lang].help });
    else if (/^\/stop/i.test(m.text)) { await env.DB.prepare('UPDATE watch SET chat = NULL WHERE chat = ?1').bind(m.chat.id).run(); await tgApi(env, 'sendMessage', { chat_id: m.chat.id, text: TGT[lang].stop }); }
  }
  if (max > off) await kvSet(env, 'tg_offset', max);
  return { ok: true, linked: n };
}
async function tgAuth(env, request) {
  if (!env.TG_TOKEN) return false;
  const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('carscout-subs:' + env.TG_TOKEN)))).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  return (request.headers.get('x-carscout-auth') || '') === h;
}
async function hTgStatus(env, q) {
  const code = watchCode(q); if (!code) return json(env, { ok: false, error: 'bad_code' }, 400);
  if (!env.TG_TOKEN) return json(env, { ok: false, error: 'no_tg' });
  await tgPoll(env, false).catch(function () { });
  const r = await env.DB.prepare('SELECT chat FROM watch WHERE code = ?1').bind(code).first();
  return json(env, { ok: true, linked: !!(r && r.chat) });
}
async function hTgSubs(env, request) {
  if (!(await tgAuth(env, request))) return json(env, { ok: false, error: 'auth' }, 403);
  await tgPoll(env, true).catch(function () { });
  const r = await env.DB.prepare('SELECT code, chat, lang, data FROM watch WHERE chat IS NOT NULL LIMIT 200').all();
  return json(env, { ok: true, subs: (r.results || []).map(function (x) { let d = {}; try { d = JSON.parse(x.data || '{}'); } catch (e) { } return Object.assign({ code: x.code, chat: x.chat, lang: d.lang || x.lang || 'en' }, d); }) });
}
async function hTgLink(env, q, request) {
  if (!(await tgAuth(env, request))) return json(env, { ok: false, error: 'auth' }, 403);
  const code = watchCode(q), chat = parseInt(q.get('chat') || '', 10); if (!code || !chat) return json(env, { ok: false, error: 'bad' }, 400);
  if (!(await memInit(env))) return json(env, { ok: false, error: 'no_db' });
  await env.DB.prepare("INSERT INTO watch(code, data, t, chat) VALUES(?1, '{}', ?2, ?3) ON CONFLICT(code) DO UPDATE SET chat = excluded.chat").bind(code, Date.now(), chat).run();
  return json(env, { ok: true });
}

/* Price index of a model: weekly median of the asking prices of the ads that were on sale that week,
   and the change of the very same ads over 4 weeks (not affected by which cars happen to be listed). */
async function hTrend(env, q) {
  if (!(await memInit(env))) return json(env, { ok: false, error: 'no_db' });
  const mk = memNorm(q.get('make')), md = memNorm(q.get('model')), yr = parseInt(q.get('year') || '', 10) || null;
  if (!mk || !md) return json(env, { ok: false, error: 'need_model' }, 400);
  const DAY = 86400000, WEEK = 7 * DAY, now = Date.now(), from = now - 13 * WEEK;
  const r = await env.DB.prepare('SELECT a.id, a.ft, a.lt, a.gone, h.t, h.p FROM ads a JOIN hist h ON h.id = a.id WHERE a.mk = ?1 AND a.md = ?2 AND (?3 IS NULL OR a.yr IS NULL OR ABS(a.yr - ?3) <= 1) AND a.lt > ?4 ORDER BY h.t LIMIT 8000').bind(mk, md, yr, from).all();
  const ads = {}; (r.results || []).forEach(function (x) { const a = ads[x.id] || (ads[x.id] = { ft: x.ft, lt: x.lt, gone: x.gone, h: [] }); if (x.p > 0) a.h.push([x.t, x.p]); });
  const priceAt = function (a, t) { let p = null; for (const e of a.h) { if (e[0] <= t) p = e[1]; else break; } return p; };
  const med = function (v) { if (!v.length) return null; const b = v.slice().sort(function (x, y) { return x - y; }); const k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const ids = Object.keys(ads), weeks = [];
  for (let w = 12; w >= 0; w--) {
    const we = now - w * WEEK, ws = we - WEEK, ps = [];
    ids.forEach(function (id) { const a = ads[id]; if (a.ft <= we && a.lt >= ws && !(a.gone && a.gone < ws)) { const p = priceAt(a, we); if (p) ps.push(p); } });
    weeks.push({ end: we, n: ps.length, med: ps.length ? Math.round(med(ps)) : null });
  }
  /* the same ads: price now against 4 weeks ago */
  const t0 = now - 4 * WEEK, rel = [];
  ids.forEach(function (id) { const a = ads[id]; if (a.ft <= t0 && a.lt >= now - 7 * DAY && !a.gone) { const p0 = priceAt(a, t0), p1 = priceAt(a, now); if (p0 && p1) rel.push(p1 / p0 - 1); } });
  /* price cuts in the last 30 days */
  let active = 0, cut = 0; const cuts = [];
  ids.forEach(function (id) { const a = ads[id]; if (a.lt < now - 30 * DAY || a.gone) return; active++; const p0 = priceAt(a, now - 30 * DAY) || (a.h[0] && a.h[0][1]), p1 = priceAt(a, now); if (p0 && p1 && p1 < p0 - 50) { cut++; cuts.push((p1 - p0) / p0 * 100); } });
  return json(env, { ok: true, weeks: weeks, same: rel.length >= 5 ? { n: rel.length, pct: Math.round(med(rel) * 1000) / 10 } : { n: rel.length, pct: null },
    cuts: { active: active, n: cut, avg: cuts.length ? Math.round(med(cuts) * 10) / 10 : null }, tracked: ids.length });
}

/* "Find me a car": standing searches with Web Push notifications.
   The app subscribes the phone (VAPID), sends its searches here; the worker re-checks one search × market × model
   per tick (cron and the GitHub job call /api/push/tick), remembers what it has already seen, and on a new matching car
   stores a short message in the inbox and wakes the phone with an empty push; the service worker then reads the inbox. */
const PUSH_SUB = 'https://digitalcreatorhub.github.io/carscout/';
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const PZ_EVERY = 15 * 60000, PZ_FRESH_DAYS = 7;
const PZ_SRC = { LV: ['ss', null, 'ss.lv'], LT: ['autoplius', null, 'autoplius.lt'], EE: ['autoportaal', null, 'autoportaal.ee'], DE: ['as24', 'D', 'AutoScout24 DE'] };
const PZ_BAD = /bojāt|bojāj|avārij|avarēj|avarēt|avarij|avarii|sasist|pēc trieciena|rezerves daļ|uz daļām|на запчаст|бит(?:ая|ый|ое|ой|ую)(?![а-яё])|после (?:дтп|аварии|удара)|был[аио]? в (?:дтп|аварии)|аварийн|поврежд|damaged|damage\b|crashed|accident|for parts|unfall|beschädigt|hagelschaden|salvage|daužt|kahjustat|не на ходу|nav uz ceļa/i;
/* phrases that say the car is NOT damaged ("bez avārijām", "без аварий", "unfallfrei"): cut out before looking for damage words */
const PZ_OKPH = /bez\s+(?:avārij|bojājum|bojā[jļ])\w*|nav\s+(?:bojāt|bojāj|avārij|avarē|biju(?:si|sī|šas|sas)?\s+avārij|bijis\s+avārij)\w*|nebija?\s+avārij\w*|neavarē\w*|без\s+(?:дтп|аварий|аварии|повреждений|ударов)\w*|(?:повреждений|аварий|дтп)\s+нет|не\s+был[аио]?\s+в\s+(?:дтп|аварии|авариях)|в\s+(?:дтп|авариях?)\s+не\s+был\w*|не\s*(?:битая|битый|битое|бит)(?![а-яё])|unfallfrei|ohne\s+unfall\w*|unbeschädigt|(?:no|without)\s+(?:damage|accident)s?\w*|accident[\s-]?free|undamaged|be\s+avarij\w*|nedaužt\w*|avariivaba|avariideta/gi;
const pzIsBad = function (t) { return PZ_BAD.test(String(t || '').replace(PZ_OKPH, ' ')); };
/* the list shows only the start of an ad, and sellers often write about the accident further down: a new match is opened and its
   whole text is read (and the site's own accident fields: AutoScout24 "had an accident" / "repaired damage"). true = damaged,
   false = clean, null = could not read the page (the ad stays) */
async function pzAdBad(url) { const r = await pzAdRead(url, []); return r ? r.bad : null; }
async function pzAdRead(url, trims) {
  try {
    if (!url || !allowed(url) || bookmarkOnly(url)) return null;
    const pg = await getPage(url, 600); if (blockedBy(pg) || pg.status !== 200) return null;
    const rd = readAdHtml(pg.text, pg.url, new URL(url).hostname, url), L = rd.res && rd.res.listing; if (!L) return null;
    const t = [rd.res.title, L.model_raw, L.description].join(' ');
    return { bad: L.accident === true || L.repaired_damage === true || pzIsBad(t), trim: pzTrimHit(t, trims) };
  } catch (e) { return null; }
}
const PZT = {
  ru: { one: 'Новая машина по вашей заявке', many: function (n) { return n + ' новых машины по вашей заявке'; }, from: 'от', cheaper: function (d) { return 'на ' + d + '% дешевле рынка'; }, km: 'км' },
  lv: { one: 'Jauns auto pēc jūsu pieprasījuma', many: function (n) { return n + ' jauni auto pēc jūsu pieprasījuma'; }, from: 'no', cheaper: function (d) { return 'par ' + d + '% lētāk nekā tirgū'; }, km: 'km' },
  en: { one: 'A new car for your search', many: function (n) { return n + ' new cars for your search'; }, from: 'from', cheaper: function (d) { return d + '% below the market'; }, km: 'km' }
};
let PUSH_READY = false, VAPID = null;
async function pushInit(env) {
  if (!(await memInit(env))) return false; if (PUSH_READY) return true;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS psub(code TEXT PRIMARY KEY, ep TEXT, sub TEXT, lang TEXT, t INT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS psub_ep ON psub(ep)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pfind(code TEXT, fid TEXT, part TEXT, p TEXT, seen TEXT, base INT DEFAULT 0, at INT DEFAULT 0, nowc INT, fresh TEXT, PRIMARY KEY(code, fid, part))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS pfind_at ON pfind(at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pinbox(code TEXT, t INT, data TEXT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS pinbox_code ON pinbox(code)')
  ]);
  PUSH_READY = true; return true;
}
function b64u(buf) { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function vapid(env) {
  if (VAPID) return VAPID; if (!(await pushInit(env))) return null;
  const read = async function () { const r = await env.DB.prepare("SELECT v FROM kv WHERE k = 'vapid'").first(); try { return r ? JSON.parse(r.v) : null; } catch (e) { return null; } };
  let d = await read();
  if (!d) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const nd = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)) };
    await env.DB.prepare("INSERT INTO kv(k, v) VALUES('vapid', ?1) ON CONFLICT(k) DO NOTHING").bind(JSON.stringify(nd)).run();
    d = (await read()) || nd;   /* two first calls at once: both use the one that was stored */
  }
  VAPID = { key: await crypto.subtle.importKey('jwk', d.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']), pub: d.pub };
  return VAPID;
}
function pushEndpointOk(ep) { try { const u = new URL(ep); return u.protocol === 'https:' && PUSH_HOSTS.some(function (re) { return re.test(u.hostname); }); } catch (e) { return false; } }
async function pushSend(env, sub) {
  const v = await vapid(env); if (!v || !sub || !pushEndpointOk(sub.endpoint)) return 0;
  const enc = function (s) { return b64u(new TextEncoder().encode(s)); };
  const h = enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), p = enc(JSON.stringify({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PUSH_SUB }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, new TextEncoder().encode(h + '.' + p));
  const r = await fetch(sub.endpoint, { method: 'POST', headers: { 'TTL': '86400', 'Urgency': 'high', 'Authorization': 'vapid t=' + h + '.' + p + '.' + b64u(sig) + ', k=' + v.pub }, body: '' });
  return r.status;
}
function pushCode(q) { const c = String(q.get('code') || ''); return /^[a-z0-9]{16,40}$/.test(c) ? c : null; }
function pzClean(p) {
  p = p && typeof p === 'object' ? p : {}; const s = function (x, n) { return String(x || '').replace(/[<>]/g, '').trim().slice(0, n || 40); }, n = function (x) { x = parseInt(x, 10); return x > 0 && x < 1e8 ? x : null; };
  const en = function (x, a) { return a.indexOf(x) > -1 ? x : ''; }, mk = {};
  Object.keys(PZ_SRC).forEach(function (k) { mk[k] = p.mk && p.mk[k] ? 1 : 0; });
  /* engine size range in litres: swapped if the wrong way round, ignored for electric cars */
  const fuel = en(p.fuel, ['petrol', 'diesel', 'hybrid', 'electric']), ne = function (x) { x = parseFloat(x); return x >= 0.5 && x <= 10 ? Math.round(x * 10) / 10 : null; };
  let ef = ne(p.engf), et = ne(p.engt); if (ef && et && ef > et) { const sw = ef; ef = et; et = sw; } if (fuel === 'electric') { ef = null; et = null; }
  /* engine power range in horse power, swapped if the wrong way round */
  const nh = function (x) { x = parseInt(x, 10); return x >= 30 && x <= 1500 ? x : null; };
  let hf = nh(p.hpf), ht = nh(p.hpt); if (hf && ht && hf > ht) { const sw = hf; hf = ht; ht = sw; }
  /* the app sends the model lines to fetch in fam (searches saved earlier only have models) and, per line, the exact models to keep in vs */
  const fam = Array.isArray(p.fam) && p.fam.length ? p.fam : p.models, vs = {};
  if (p.vs && typeof p.vs === 'object') Object.keys(p.vs).slice(0, 4).forEach(function (k) { const a = Array.isArray(p.vs[k]) ? p.vs[k].map(function (x) { return s(x, 24); }).filter(Boolean).slice(0, 12) : []; if (a.length) vs[s(k)] = a; });
  const trims = (Array.isArray(p.trims) ? p.trims : []).map(function (x) { return s(x, 24); }).filter(Boolean).slice(0, 4);
  return { make: s(p.make), models: (Array.isArray(fam) ? fam : []).map(function (x) { return s(x); }).filter(Boolean).slice(0, 3), vs: vs, yf: n(p.yf), yt: n(p.yt), kmax: n(p.kmax), pmax: n(p.pmax),
    fuel: fuel, engf: ef, engt: et, hpf: hf, hpt: ht, trims: trims, gear: en(p.gear, ['automatic', 'manual']), drive: en(p.drive, ['awd', 'fwd', 'rwd']), body: en(p.body, ['wagon', 'sedan', 'hatch', 'suv', 'van', 'coupe']), mk: mk, cheap: !!p.cheap, nobad: p.nobad !== false };
}
function pzBody(t) {
  t = String(t || '').toLowerCase();
  if (/universāl|универсал|wagon|kombi\b|touring|avant|variant|estate|sports ?tourer|shooting brake|allroad|alltrack|\bsw\b/.test(t)) return 'wagon';
  if (/apvidus|внедорож|кроссов|\bsuv\b|crossover|4x4/.test(t)) return 'suv';
  if (/minivens|минивэн|\bvan\b|mpv/.test(t)) return 'van';
  if (/hečbek|hatchback|хэтчбек|хетчбек/.test(t)) return 'hatch';
  if (/sedan|седан|limousine|saloon/.test(t)) return 'sedan';
  if (/kupej|купе|coupe|coupé|cabrio|kabriolet|кабриолет|roadster/.test(t)) return 'coupe';
  return null;
}
function pzDrive(i) { if (i.drive) return i.drive; const t = String((i.title || '') + ' ' + (i.model_raw || '')); return /quattro|xdrive|4motion|4matic|\bawd\b|4x4|4wd|all.?wheel|allrad|\bq4\b|e-four|pilnpiedz|полный привод/i.test(t) ? 'awd' : null; }
/* engine size of an ad: the listing field, else a "2.0 TDI"-style number in the title (same reading as the app) */
/* a trim asked for ("R-Line"): R-Line also as "R Line", "Rline", "R-Līnija", "Р-лайн"; any other as typed, spaces and dashes optional */
function pzTrimRe(n) {
  n = String(n || '').trim(); if (!n) return null;
  if (/^r[\s\-]?line$/i.test(n)) return /(?:^|[^a-z0-9])r[\s\-]?l[iī]n(?:e|ija|ijas)?(?![a-z0-9])|(?:^|[^а-яё])р[\s\-]?(?:лайн|лин)(?![а-яё])/i;
  return new RegExp('(?:^|[^a-z0-9а-яё])' + n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s\-]+/g, '[\\s\\-]?') + '(?![a-z0-9а-яё])', 'i');
}
function pzTrimHit(t, trims) { if (!trims || !trims.length) return true; return trims.some(function (n) { const re = pzTrimRe(n); return re && re.test(String(t || '')); }); }
/* engine power of an ad in horse power: the listing field (kW), else what the title says */
function pzHp(i) { const k = i.power_kw > 20 && i.power_kw < 1000 ? +i.power_kw : powerKwIn(i.title); return k ? Math.round(k * 1.35962) : null; }
function pzEng(i) { if (i.engine_l > 0.5 && i.engine_l < 10) return +i.engine_l; const m = String(i.title || '').match(/(?:^|[^\d.,])([0-7][.,]\d)(?:\s*(?:l\b|л|tsi|tfsi|tdi|tdci|cdi|crdi|d-4d|dci|hdi|ecoboost|puretech|i\b|d\b)|\s|$)/i); return m ? parseFloat(m[1].replace(',', '.')) : null; }
/* "E 300" matches "E300", "E-300", "E 300 d 4MATIC" but not "GLE 300" or "E 3000" (same reading as the app) */
function pzVarOk(text, vs) {
  const t = String(text || '').toLowerCase();
  return vs.some(function (v) { const tk = String(v).toLowerCase().trim().split(/\s+/); if (tk.length > 1 && tk[tk.length - 1] === 'amg') tk.pop(); return new RegExp('(?:^|[^a-z0-9])' + tk.map(function (x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('[\\s-]?') + '(?![0-9])').test(t); });
}
/* what an ad says about its model: the title, and the category in its ss.com link (/cars/mercedes/e350/...), which names the variant even when the title does not */
function pzVarText(i) { const m = String(i.url || '').match(/\/transport\/cars\/[^/]+\/([^/]+)\//); return String((i.title || '') + ' ' + (i.model_raw || '') + ' ' + (m ? m[1] : '')); }
function pzMatches(items, p, model) {
  const med = function (a) { if (!a.length) return null; const b = a.slice().sort(function (x, y) { return x - y; }); const k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const all = items.filter(function (i) { return i && i.url && i.price >= 500; }), out = [];
  all.forEach(function (i) {
    if ((p.yf || p.yt) && !i.year) return; if (p.yf && i.year < p.yf) return; if (p.yt && i.year > p.yt) return;
    if (p.pmax && i.price > p.pmax) return; if (p.kmax && i.km != null && i.km > p.kmax) return;
    if (p.fuel && i.fuel && (i.fuel === 'lpg' ? 'petrol' : i.fuel) !== p.fuel) return; if (p.gear && i.gear && i.gear !== p.gear) return;
    const t = (i.title || '') + ' ' + (i.model_raw || '');
    if (p.nobad && pzIsBad(t)) return;
    const vl = p.vs && model ? p.vs[model] : null; if (vl && vl.length && !pzVarOk(pzVarText(i), vl)) return;
    if (p.drive) { const dv = pzDrive(i); if (dv && (p.drive === 'awd' ? dv !== 'awd' : dv === 'awd')) return; }
    if (p.body) { const b = pzBody(t); if (b && b !== p.body) return; }
    if (p.engf || p.engt) { const e = pzEng(i); if (e != null && ((p.engf && e < p.engf - 0.05) || (p.engt && e > p.engt + 0.05))) return; }
    if (p.hpf || p.hpt) { const h = pzHp(i); if (h != null && ((p.hpf && h < p.hpf - 3) || (p.hpt && h > p.hpt + 3))) return; }
    const near = all.filter(function (x) { return x.year && i.year && Math.abs(x.year - i.year) <= 1; }).map(function (x) { return x.price; });
    const est = near.length >= 4 ? med(near) : med(all.map(function (x) { return x.price; })), d = est ? Math.round((i.price / est - 1) * 100) : 0;
    if (p.cheap && !(d <= -5)) return;
    out.push(Object.assign({}, i, { d: d, trimOk: pzTrimHit(t, p.trims) }));
  });
  return out;
}
async function hPushKey(env) { const v = await vapid(env); return v ? json(env, { ok: true, key: v.pub }) : json(env, { ok: false, error: 'no_db' }); }
async function hPushSub(env, q, request) {
  const code = pushCode(q); if (!code) return json(env, { ok: false, error: 'bad_code' }, 400);
  if (!(await pushInit(env))) return json(env, { ok: false, error: 'no_db' });
  const txt = await request.text(); if (txt.length > 20000) return json(env, { ok: false, error: 'too_big' }, 413);
  let d; try { d = JSON.parse(txt); } catch (e) { return json(env, { ok: false, error: 'bad_json' }, 400); }
  if (d.off) { await env.DB.batch([env.DB.prepare('DELETE FROM psub WHERE code = ?1').bind(code), env.DB.prepare('DELETE FROM pfind WHERE code = ?1').bind(code), env.DB.prepare('DELETE FROM pinbox WHERE code = ?1').bind(code)]); return json(env, { ok: true, off: true }); }
  const sub = d.sub && typeof d.sub === 'object' ? { endpoint: String(d.sub.endpoint || ''), keys: d.sub.keys && typeof d.sub.keys === 'object' ? { p256dh: String(d.sub.keys.p256dh || '').slice(0, 200), auth: String(d.sub.keys.auth || '').slice(0, 60) } : {} } : null;
  if (!sub || !pushEndpointOk(sub.endpoint) || sub.endpoint.length > 800) return json(env, { ok: false, error: 'bad_sub' }, 400);
  const lang = /^(ru|en|lv)$/.test(d.lang) ? d.lang : 'en', now = Date.now();
  /* every search becomes one row per market and model, so each tick does a single site request */
  const rows = [];
  (Array.isArray(d.finds) ? d.finds : []).slice(0, 5).forEach(function (f) {
    const fid = String(f && f.id || ''); if (!/^[a-z0-9]{6,20}$/.test(fid)) return; const p = pzClean(f.p); if (!p.make || !p.models.length) return;
    Object.keys(PZ_SRC).forEach(function (m) { if (p.mk[m]) p.models.forEach(function (md) { rows.push({ fid: fid, part: m + '|' + md, p: JSON.stringify(p) }); }); });
  });
  const keep = rows.slice(0, 30), js = JSON.stringify(keep);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO psub(code, ep, sub, lang, t) VALUES(?1, ?2, ?3, ?4, ?5) ON CONFLICT(code) DO UPDATE SET ep = excluded.ep, sub = excluded.sub, lang = excluded.lang, t = excluded.t').bind(code, sub.endpoint, JSON.stringify(sub), lang, now),
    env.DB.prepare("DELETE FROM pfind WHERE code = ?1 AND (fid || '#' || part) NOT IN (SELECT (j.value->>'fid') || '#' || (j.value->>'part') FROM json_each(?2) j)").bind(code, js),
    env.DB.prepare("INSERT INTO pfind(code, fid, part, p, seen, base, at) SELECT ?1, j.value->>'fid', j.value->>'part', j.value->>'p', '[]', 0, 0 FROM json_each(?2) j WHERE true ON CONFLICT(code, fid, part) DO UPDATE SET p = excluded.p").bind(code, js)
  ]);
  return json(env, { ok: true, parts: keep.length });
}
async function hPushFinds(env, q) {
  const code = pushCode(q); if (!code) return json(env, { ok: false, error: 'bad_code' }, 400);
  if (!(await pushInit(env))) return json(env, { ok: false, error: 'no_db' });
  const r = await env.DB.prepare('SELECT fid, part, base, at, nowc, fresh FROM pfind WHERE code = ?1').bind(code).all();
  const by = {}, lim = Date.now() - PZ_FRESH_DAYS * 86400000;
  (r.results || []).forEach(function (x) {
    const f = by[x.fid] || (by[x.fid] = { id: x.fid, at: 0, now: 0, base: true, fresh: [] });
    f.at = Math.max(f.at, x.at || 0); f.base = f.base && !!x.base; f.now += x.nowc || 0;
    let fr = []; try { fr = JSON.parse(x.fresh || '[]'); } catch (e) { } f.fresh = f.fresh.concat(fr.filter(function (i) { return i.t > lim; }));
  });
  return json(env, { ok: true, finds: Object.keys(by).map(function (k) { const f = by[k]; f.fresh.sort(function (a, b) { return b.t - a.t; }); f.fresh = f.fresh.slice(0, 12); return f; }) });
}
async function hPushInbox(env, request) {
  if (!(await pushInit(env))) return json(env, { ok: false, error: 'no_db' });
  let d = {}; try { d = JSON.parse(await request.text()); } catch (e) { }
  const ep = String(d.ep || ''); if (!ep) return json(env, { ok: true, items: [] });
  const s = await env.DB.prepare('SELECT code FROM psub WHERE ep = ?1').bind(ep).first(); if (!s) return json(env, { ok: true, items: [] });
  const r = await env.DB.prepare('SELECT t, data FROM pinbox WHERE code = ?1 ORDER BY t DESC LIMIT 5').bind(s.code).all();
  await env.DB.prepare('DELETE FROM pinbox WHERE code = ?1').bind(s.code).run();
  return json(env, { ok: true, items: (r.results || []).map(function (x) { try { return JSON.parse(x.data); } catch (e) { return null; } }).filter(Boolean) });
}
async function pushTick(env, ctx) {
  if (!(await pushInit(env))) return { ok: false, error: 'no_db' };
  const now = Date.now();
  const r = await env.DB.prepare('SELECT f.code, f.fid, f.part, f.p, f.seen, f.base, f.at, f.fresh, s.sub, s.lang FROM pfind f JOIN psub s ON s.code = f.code WHERE f.at < ?1 ORDER BY f.at LIMIT 1').bind(now - PZ_EVERY).first();
  if (!r) return { ok: true, idle: true };
  const claim = await env.DB.prepare('UPDATE pfind SET at = ?4 WHERE code = ?1 AND fid = ?2 AND part = ?3 AND at = ?5').bind(r.code, r.fid, r.part, now, r.at).run();
  if (claim && claim.meta && claim.meta.changes === 0) return { ok: true, busy: true };
  let p = {}; try { p = JSON.parse(r.p); } catch (e) { }
  const cut = r.part.indexOf('|'), mkt = r.part.slice(0, cut), model = r.part.slice(cut + 1), src = PZ_SRC[mkt];
  if (!src || !p.make) return { ok: true, skip: r.part };
  const yf = p.yf || (p.yt ? p.yt - 3 : ''), yt = p.yt || (p.yf ? p.yf + 3 : ''), mid = yf && yt ? Math.round((yf + yt) / 2) : '';
  const qs = new URLSearchParams({ source: src[0], make: p.make, model: model, year: String(mid || ''), yfrom: String(yf || ''), yto: String(yt || ''), fuel: p.fuel || '' }); if (src[1]) qs.set('cy', src[1]);
  let j = {}; try { j = await (await hComps(env, qs, ctx)).json(); } catch (e) { j = { ok: false, error: 'worker_error' }; }
  if (!j.ok) return { ok: true, part: r.part, error: j.error || 'failed' };
  const match = pzMatches(j.items || [], p, model), idOf = function (i) { return adKey(i.url) || String(i.url).slice(0, 200); };
  let seen = []; try { seen = JSON.parse(r.seen || '[]'); } catch (e) { }
  const was = new Set(seen); let fresh = r.base ? match.filter(function (i) { return !was.has(idOf(i)); }) : [], nBad = 0;
  /* "no damaged cars": the new ones are checked on their own page before anyone is told about them (they stay in seen, so they are opened once) */
  /* a trim: a new match whose list text does not name it is opened, and kept only when its whole text does */
  const need = fresh.filter(function (i) { return p.nobad || !i.trimOk; }).slice(0, 10), got = await Promise.all(need.map(function (i) { return pzAdRead(i.url, p.trims); })), rd = new Map();
  need.forEach(function (i, k) { rd.set(i, got[k]); });
  let nTrim = 0, nByPage = 0;
  fresh = fresh.filter(function (i) { const x = rd.get(i); if (p.nobad && x && x.bad) { nBad++; return false; } if (!i.trimOk) { if (x && x.trim) { nByPage++; return true; } nTrim++; return false; } return true; });
  const ids = match.map(idOf); seen = ids.concat(seen.filter(function (x) { return ids.indexOf(x) < 0; })).slice(0, 1500);
  let fr = []; try { fr = JSON.parse(r.fresh || '[]'); } catch (e) { }
  const lim = now - PZ_FRESH_DAYS * 86400000;
  fr = fresh.slice(0, 10).map(function (i) { return { id: idOf(i), url: String(i.url).slice(0, 400), title: String(i.title || '').slice(0, 80), price: Math.round(i.price), year: i.year || null, km: i.km != null ? Math.round(i.km) : null, img: i.img ? String(i.img).slice(0, 400) : null, src: src[2], d: i.d, t: now }; })
    .concat(fr.filter(function (i) { return i.t > lim; })).slice(0, 15);
  await env.DB.prepare('UPDATE pfind SET seen = ?4, base = 1, nowc = ?5, fresh = ?6 WHERE code = ?1 AND fid = ?2 AND part = ?3').bind(r.code, r.fid, r.part, JSON.stringify(seen), Math.max(0, match.filter(function (i) { return i.trimOk; }).length + nByPage - nBad), JSON.stringify(fr)).run();
  if (!fresh.length) return { ok: true, part: r.part, base: !r.base, n: match.length, fresh: 0, bad: nBad, trim: nTrim };
  const T = PZT[r.lang] || PZT.en, best = fresh.slice().sort(function (a, b) { return a.d - b.d; })[0];
  const line = function (i) { return [Math.round(i.price).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' €', i.year, i.km != null ? Math.round(i.km).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ' + T.km : null, src[2]].filter(Boolean).join(' · ') + (i.d <= -3 ? ' · ' + T.cheaper(-i.d) : ''); };
  const msg = fresh.length === 1 ? { title: T.one, body: String(best.title || p.make + ' ' + model).slice(0, 70) + '\n' + line(best), url: String(best.url).slice(0, 400), img: best.img || null, tag: 'cs-' + r.fid }
    : { title: T.many(fresh.length), body: (p.make + ' ' + model).slice(0, 60) + ' — ' + T.from + ' ' + Math.round(Math.min.apply(null, fresh.map(function (i) { return i.price; }))).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' €\n' + line(best), url: null, img: best.img || null, tag: 'cs-' + r.fid };
  await env.DB.prepare('INSERT INTO pinbox(code, t, data) VALUES(?1, ?2, ?3)').bind(r.code, now, JSON.stringify(msg)).run();
  let st = 0; try { st = await pushSend(env, JSON.parse(r.sub)); } catch (e) { st = -1; }
  if (st === 404 || st === 410) await env.DB.batch([env.DB.prepare('DELETE FROM psub WHERE code = ?1').bind(r.code), env.DB.prepare('DELETE FROM pfind WHERE code = ?1').bind(r.code), env.DB.prepare('DELETE FROM pinbox WHERE code = ?1').bind(r.code)]);
  return { ok: true, part: r.part, n: match.length, fresh: fresh.length, push: st };
}
async function hPushTick(env, ctx) { return json(env, await pushTick(env, ctx)); }

/* ---------------- accounts: sign in with Google, one stored copy of the person's lists ----------------
   Why: favourites and "my searches" live in the browser of one device; with an account the same lists show on a second phone
   and on a computer. Sign-in is Google's: the page gets a signed ID token from Google, this server checks the signature against
   Google's public keys, the audience (our client id, GOOGLE_CLIENT_ID in wrangler.toml, not a secret) and the expiry, and then gives
   the page its own random session token (only its hash is stored). No passwords exist here. Without GOOGLE_CLIENT_ID the whole
   thing is off. What is stored per account: the lists named in SYNC_KEYS, each with the time of its last change; the newer change
   of a list wins. Phone-alert and Telegram settings belong to a device and are not part of it. */
const SYNC_KEYS = ['carscout_favs', 'carscout_finds', 'carscout_hunt', 'carscout_insp', 'carscout_hist'];
const SYNC_KEY_MAX = 60000, SYNC_TOTAL_MAX = 240000, SESS_MS = 180 * 86400000, GJWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
let ACCT_READY = false, GJWKS = null, GJWKS_AT = 0;
async function acctInit(env) {
  if (!(await memInit(env))) return false; if (ACCT_READY) return true;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS acct(uid TEXT PRIMARY KEY, email TEXT, name TEXT, data TEXT, t INT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS sess(h TEXT PRIMARY KEY, uid TEXT, t INT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS sess_uid ON sess(uid)')
  ]);
  ACCT_READY = true; return true;
}
function b64uBytes(s) {
  s = String(s || '').replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a;
}
async function sha256hex(s) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  let o = ''; for (let i = 0; i < d.length; i++) o += (d[i] < 16 ? '0' : '') + d[i].toString(16); return o;
}
async function googleKeys(force) {
  const now = Date.now(); if (!force && GJWKS && now - GJWKS_AT < 3600000) return GJWKS;
  const r = await fetch(GJWKS_URL); if (!r.ok) throw new Error('keys ' + r.status);
  const j = await r.json(); GJWKS = (j && j.keys) || []; GJWKS_AT = now; return GJWKS;
}
/* a Google ID token (RS256 JWT) -> { uid, email, name } or { err } */
async function googleVerify(env, token) {
  const cid = env && env.GOOGLE_CLIENT_ID; if (!cid) return { err: 'auth_off' };
  token = String(token || ''); const p = token.split('.');
  if (p.length !== 3 || token.length > 4000) return { err: 'bad_token' };
  let h, c;
  try { const dec8 = new TextDecoder(); h = JSON.parse(dec8.decode(b64uBytes(p[0]))); c = JSON.parse(dec8.decode(b64uBytes(p[1]))); } catch (e) { return { err: 'bad_token' }; }
  if (!h || h.alg !== 'RS256' || !h.kid || !c) return { err: 'bad_token' };
  let keys = await googleKeys(false), jwk = keys.filter(function (k) { return k.kid === h.kid; })[0];
  if (!jwk) { keys = await googleKeys(true); jwk = keys.filter(function (k) { return k.kid === h.kid; })[0]; }
  if (!jwk) return { err: 'bad_token' };
  let ok = false;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uBytes(p[2]), new TextEncoder().encode(p[0] + '.' + p[1]));
  } catch (e) { ok = false; }
  if (!ok) return { err: 'bad_token' };
  const now = Math.floor(Date.now() / 1000);
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') return { err: 'bad_token' };
  if (c.aud !== cid || !(c.exp > now - 30) || (c.iat && c.iat > now + 300)) return { err: 'bad_token' };
  if (!(c.email_verified === true || c.email_verified === 'true') || !c.sub) return { err: 'bad_token' };
  return { uid: 'g:' + String(c.sub).slice(0, 60), email: String(c.email || '').slice(0, 200), name: String(c.name || '').slice(0, 100) };
}
function bearerToken(request) { const m = String(request.headers.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9_-]{20,100})$/); return m ? m[1] : ''; }
async function sessUser(env, request) {
  const t = bearerToken(request); if (!t) return null;
  const h = await sha256hex(t);
  const r = await env.DB.prepare('SELECT s.uid AS uid, a.email AS email FROM sess s JOIN acct a ON a.uid = s.uid WHERE s.h = ?1 AND s.t > ?2').bind(h, Date.now() - SESS_MS).first();
  return r ? { uid: r.uid, email: r.email, h: h } : null;
}
async function hAuthConfig(env) { return json(env, { ok: true, clientId: (env && env.GOOGLE_CLIENT_ID) || '' }); }
async function hAuthGoogle(env, request) {
  if (!(await acctInit(env))) return json(env, { ok: false, error: 'no_db' });
  let d = {}; try { d = JSON.parse((await request.text()).slice(0, 8000)); } catch (e) { }
  let v; try { v = await googleVerify(env, d.credential); } catch (e) { return json(env, { ok: false, error: 'auth_unavailable' }, 503); }
  if (v.err === 'auth_off') return json(env, { ok: false, error: 'auth_off' }, 503);
  if (v.err) return json(env, { ok: false, error: v.err }, 401);
  const raw = b64u(crypto.getRandomValues(new Uint8Array(32))), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO acct(uid, email, name, data, t) VALUES(?1, ?2, ?3, \'{}\', ?4) ON CONFLICT(uid) DO UPDATE SET email = excluded.email, name = excluded.name').bind(v.uid, v.email, v.name, now),
    env.DB.prepare('INSERT INTO sess(h, uid, t) VALUES(?1, ?2, ?3)').bind(await sha256hex(raw), v.uid, now)
  ]);
  return json(env, { ok: true, token: raw, email: v.email, name: v.name });
}
async function hAuthLogout(env, request) {
  if (!(await acctInit(env))) return json(env, { ok: true });
  const u = await sessUser(env, request); if (u) await env.DB.prepare('DELETE FROM sess WHERE h = ?1').bind(u.h).run();
  return json(env, { ok: true });
}
async function hAuthDelete(env, request) {
  if (!(await acctInit(env))) return json(env, { ok: false, error: 'no_db' });
  const u = await sessUser(env, request); if (!u) return json(env, { ok: false, error: 'auth' }, 401);
  await env.DB.batch([env.DB.prepare('DELETE FROM sess WHERE uid = ?1').bind(u.uid), env.DB.prepare('DELETE FROM acct WHERE uid = ?1').bind(u.uid)]);
  return json(env, { ok: true });
}
function syncParse(s) { try { const o = JSON.parse(s || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } }
async function hSyncGet(env, request) {
  if (!(await acctInit(env))) return json(env, { ok: false, error: 'no_db' });
  const u = await sessUser(env, request); if (!u) return json(env, { ok: false, error: 'auth' }, 401);
  const r = await env.DB.prepare('SELECT data FROM acct WHERE uid = ?1').bind(u.uid).first();
  return json(env, { ok: true, email: u.email, data: syncParse(r && r.data) });
}
/* the page sends the lists that changed on this device; per list the newer change wins; the answer is the whole stored copy */
async function hSyncPost(env, request) {
  if (!(await acctInit(env))) return json(env, { ok: false, error: 'no_db' });
  const u = await sessUser(env, request); if (!u) return json(env, { ok: false, error: 'auth' }, 401);
  const raw = await request.text(); if (raw.length > SYNC_TOTAL_MAX * 1.5) return json(env, { ok: false, error: 'too_big' }, 413);
  let d = {}; try { d = (JSON.parse(raw) || {}).data || {}; } catch (e) { return json(env, { ok: false, error: 'bad_request' }, 400); }
  const maxT = Date.now() + 86400000, inc = {};
  SYNC_KEYS.forEach(function (k) { const x = d[k]; if (x && typeof x.v === 'string' && x.v.length <= SYNC_KEY_MAX && typeof x.t === 'number' && isFinite(x.t) && x.t > 0) inc[k] = { v: x.v, t: Math.min(Math.round(x.t), maxT) }; });
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await env.DB.prepare('SELECT data, t FROM acct WHERE uid = ?1').bind(u.uid).first();
    const cur = syncParse(row && row.data); let changed = false;
    Object.keys(inc).forEach(function (k) { if (!cur[k] || !(cur[k].t >= inc[k].t)) { cur[k] = inc[k]; changed = true; } });
    if (!changed) return json(env, { ok: true, data: cur });
    const out = JSON.stringify(cur); if (out.length > SYNC_TOTAL_MAX) return json(env, { ok: false, error: 'too_big' }, 413);
    const now = Date.now() > ((row && row.t) || 0) ? Date.now() : ((row && row.t) || 0) + 1;
    const res = await env.DB.prepare('UPDATE acct SET data = ?2, t = ?3 WHERE uid = ?1 AND t = ?4').bind(u.uid, out, now, (row && row.t) || 0).run();
    if (!res || !res.meta || res.meta.changes !== 0) return json(env, { ok: true, data: cur });   /* two devices writing at once: the other one won the row, read again and merge again */
  }
  return json(env, { ok: false, error: 'busy' }, 409);
}

/* ================= open price data for Europe =================
   No car site is read here. Two sources that allow everyone to use their figures:
   - EuroCarIndex (eurocarindex.com): documented public API without a key; medians of dealer asking prices in AT, BE, DE, ES, FR, IT, NL, PT and all eight together.
     Licence of the statistics: CC BY 4.0 (terms read on 28 Dec 2026): name the source, link to the page used. Its "API is not for crawling" (robots.txt): one question per
     check of a car, the answer is kept a day, nothing is collected in advance.
   - Eurostat, HICP "second-hand motor cars" (CP07112): the official monthly price index per country, free to reuse with the source named.
   Answers are kept in D1 (table eu) a day / a week; when a source does not answer, the last answer (up to 14 days) is used and says its own date. */
const ECI = 'https://eurocarindex.com', ECI_CC = { AT: 1, BE: 1, DE: 1, ES: 1, FR: 1, IT: 1, NL: 1, PT: 1, EU: 1 };
const EU_UA = 'CarScout/1.9 (+https://digitalcreatorhub.github.io/carscout/)';
const EU_DAY = 86400000, EU_STALE = 14 * EU_DAY;
const EST_URL = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?format=JSON&lang=EN&geo=LV&geo=DE&geo=EU27_2020&coicop18=CP07112&unit=I25&sinceTimePeriod=2016-01';
let EU_READY = false;
async function euInit(env) {
  if (!(await memInit(env))) return false; if (EU_READY) return true;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS eu(k TEXT PRIMARY KEY, v TEXT, t INT)').run(); EU_READY = true; return true;
}
/* fn() -> data or null; keeps good answers, falls back to the last good one */
async function euCached(env, key, ttl, fn) {
  const db = await euInit(env).catch(function () { return false; }), now = Date.now(); let old = null;
  if (db) { try { const r = await env.DB.prepare('SELECT v, t FROM eu WHERE k = ?1').bind(key).first(); if (r) { old = { v: JSON.parse(r.v), t: r.t }; if (now - r.t < ttl) return old.v; } } catch (e) { } }
  let v = null; try { v = await fn(); } catch (e) { }
  if (v) { if (db) { try { await env.DB.prepare('INSERT INTO eu(k, v, t) VALUES(?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t').bind(key, JSON.stringify(v), now).run(); } catch (e) { } } return v; }
  return old && now - old.t < EU_STALE ? old.v : null;
}
/* the model names EuroCarIndex uses are model lines: "520" -> "5 Series", "C220" -> "C-Class", "Golf 7" -> "Golf" */
function eciModel(make, model) {
  const mk = String(make || '').toLowerCase(); let m = String(model || '').trim(), x;
  if (/^bmw/.test(mk)) { if ((x = m.match(/^([1-8])\d{2}/))) return x[1] + ' Series'; if ((x = m.match(/^([1-8])[\s-]*(?:series|serie|reihe|er\b)/i))) return x[1] + ' Series'; }
  if (/^mercedes/.test(mk)) { if ((x = m.match(/^([a-z]{1,3})[\s-]?(?:\d{2,3}|class|klasse|klass)/i))) { const l = x[1].toUpperCase(); return l === 'ML' ? 'M-Class' : l.length === 1 ? l + '-Class' : l; } }
  if (/^lexus/.test(mk) && (x = m.match(/^([a-z]{2})[\s-]?\d{3}/i))) return x[1].toUpperCase();
  if (/^mazda/.test(mk)) m = m.replace(/^mazda[\s-]*/i, '');
  const w = m.split(/\s+/), vw = /^(?:volkswagen|vw)$/.test(mk);   // a number after the name is a generation only for Volkswagen (Golf 7), not for "Model 3"
  while (w.length > 1 && (/^(?:variant|combi|kombi|avant|sw|touring|wagon|estate|sedan|limousine|limo|sportback|hatchback|tourer|break|grandtour)$/i.test(w[w.length - 1]) || (vw && /^(?:b?\d|mk\d|[ivx]{1,4})$/i.test(w[w.length - 1])))) w.pop();
  return w.join(' ');
}
const ECI_KM = [[25000, 15000], [50000, 38000], [100000, 75000], [150000, 125000], [Infinity, 200000]];
async function eciAsk(body) {
  const r = await fetch(ECI + '/api/v1/tools/get_used_car_prices', { method: 'POST', headers: { 'content-type': 'application/json', 'accept': 'application/json', 'user-agent': EU_UA }, body: JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch (e) { } return { status: r.status, j: j };
}
async function hEurope(env, q) {
  const make = String(q.get('make') || '').trim().slice(0, 40), model = String(q.get('model') || '').trim().slice(0, 40), year = parseInt(q.get('year') || '', 10) || null;
  if (!make || !model || !(year >= 1990 && year <= 2035)) return json(env, { ok: false, error: 'need_model' }, 400);
  const FU = { petrol: 'petrol', diesel: 'diesel', electric: 'bev', phev: 'phev', hev: 'hev', lpg: 'lpg' }, fuel = FU[q.get('fuel')] || '';
  const km = parseInt(q.get('km') || '', 10), kmv = km >= 0 ? ECI_KM.filter(function (b) { return km < b[0]; })[0][1] : null;
  const kw = parseInt(q.get('kw') || '', 10), kwv = kw >= 20 && kw <= 900 ? Math.round(kw / 5) * 5 : null, md = eciModel(make, model);
  const key = ['eci1', make, md, year, fuel, kmv || '', kwv || ''].join('|').toLowerCase(); let why = '';
  const got = await euCached(env, key, EU_DAY, async function () {
    const body = { make: make, model: md, year: year, lang: 'en' }; if (fuel) body.fuel = fuel; if (kmv) body.mileage_km = kmv; if (kwv) body.power_kw = kwv;
    const a = await eciAsk(body);
    if (a.status === 400) return { none: true, sug: ((a.j && a.j.suggestions) || []).slice(0, 5) };
    if (a.status !== 200 || !a.j || !Array.isArray(a.j.results)) { why = 'HTTP ' + a.status; return null; }
    const rows = a.j.results.filter(function (x) { return x && ECI_CC[x.country] && x.stats && x.stats.median > 0; }).map(function (x) {
      const s = x.stats, m = x.matched || {};
      return { cc: x.country, n: s.cars, dealers: s.dealers, p25: s.p25, median: s.median, p75: s.p75, km: s.median_km, firm: !!s.firm, yf: m.years ? m.years.from : null, yt: m.years ? m.years.to : null, fuel: m.fuel || null, kmBand: m.km_band || null, kwBand: m.power_band || null, widened: x.widened || [], url: /^https:\/\/eurocarindex\.com\//.test(x.url || '') ? x.url : null };
    /* a figure for all registration years, or for years far from this car's, says nothing about this car */
    }).filter(function (x) { return x.yf && x.yf >= year - 1 && x.yt <= year + 1; });
    return { name: a.j.name || (make + ' ' + md), date: a.j.data_date || null, url: /^https:\/\/eurocarindex\.com\//.test(a.j.url || '') ? a.j.url : ECI + '/en/prices/', rows: rows };
  });
  if (!got) return json(env, { ok: false, error: 'source_down', message: 'EuroCarIndex did not answer' + (why ? ' (' + why + ')' : '') + '.' });
  if (got.none || !got.rows.length) return json(env, { ok: false, error: 'not_found', model: md, suggestions: got.sug || undefined, message: 'EuroCarIndex has no figure for this model and year.' });
  return json(env, Object.assign({ ok: true, source: 'EuroCarIndex', licence: 'CC BY 4.0' }, got));
}
/* how prices of used cars moved: monthly index, 2025 = 100 */
function estSeries(j) {
  if (!j || !j.value || !j.dimension) return null;
  const g = j.dimension.geo.category.index, t = j.dimension.time.category.index, T = Object.keys(t).sort(function (a, b) { return t[a] - t[b]; }), nT = T.length, out = {};
  Object.keys(g).forEach(function (c) { out[c === 'EU27_2020' ? 'EU' : c] = T.map(function (x) { const v = j.value[g[c] * nT + t[x]]; return v > 0 ? v : null; }); });
  return nT ? { from: T[0], to: T[nT - 1], months: T, series: out, updated: String(j.updated || '').slice(0, 10) } : null;
}
async function hPriceIndex(env) {
  const d = await euCached(env, 'est1', 7 * EU_DAY, async function () { const r = await fetch(EST_URL, { headers: { 'accept': 'application/json', 'user-agent': EU_UA } }); return r.status === 200 ? estSeries(await r.json()) : null; });
  return d ? json(env, Object.assign({ ok: true, source: 'Eurostat', what: 'HICP, second-hand motor cars (CP07112), 2025=100', url: 'https://ec.europa.eu/eurostat/databrowser/view/prc_hicp_minr/default/table' }, d)) : json(env, { ok: false, error: 'source_down', message: 'Eurostat did not answer.' });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });
    const u = new URL(request.url);
    const rk = rlKind(request.method, u.pathname);
    if (rk && !(await rlAllow(env, request, rk))) return tooMany(env);
    if (request.method === 'POST' && u.pathname === '/api/push/sub') { try { return await hPushSub(env, u.searchParams, request); } catch (e) { return json(env, { ok: false, error: 'worker_error', message: String(e && e.message || e) }, 500); } }
    if (request.method === 'POST' && (u.pathname === '/api/auth/google' || u.pathname === '/api/auth/logout' || u.pathname === '/api/auth/delete' || u.pathname === '/api/sync')) {
      try { return await (u.pathname === '/api/auth/google' ? hAuthGoogle(env, request) : u.pathname === '/api/auth/logout' ? hAuthLogout(env, request) : u.pathname === '/api/auth/delete' ? hAuthDelete(env, request) : hSyncPost(env, request)); }
      catch (e) { return json(env, { ok: false, error: 'worker_error', message: String(e && e.message || e) }, 500); }
    }
    if (request.method === 'POST' && u.pathname === '/api/push/inbox') { try { return await hPushInbox(env, request); } catch (e) { return json(env, { ok: false, error: 'worker_error', message: String(e && e.message || e) }, 500); } }
    if (request.method === 'POST' && u.pathname === '/api/import') { try { return await hImport(env, request); } catch (e) { return json(env, { ok: false, error: 'worker_error', message: String(e && e.message || e) }, 500); } }
    if (request.method === 'POST' && u.pathname === '/api/watch') { try { return await hWatchSave(env, u.searchParams, request); } catch (e) { return json(env, { ok: false, error: 'worker_error', message: String(e && e.message || e) }, 500); } }
    if (request.method !== 'GET') return json(env, { ok: false, error: 'method' }, 405);
    try {
      if (u.pathname === '/' || u.pathname === '') return json(env, { ok: true, name: 'CarScout Live worker', version: VERSION, photoAI: !!(env && env.AI && typeof env.AI.run === 'function'), endpoints: ['/api/listing', '/api/import', '/api/seller', '/api/comps', '/api/europe', '/api/priceindex', '/api/memory', '/api/search', '/api/img', '/api/photogen', '/api/debug'] });
      if (u.pathname === '/api/listing') return await hListing(env, u.searchParams, ctx);
      if (u.pathname === '/api/comps') return await hComps(env, u.searchParams, ctx);
      if (u.pathname === '/api/europe') return await hEurope(env, u.searchParams);
      if (u.pathname === '/api/priceindex') return await hPriceIndex(env);
      if (u.pathname === '/api/memory') return await hMemory(env, u.searchParams);
      if (u.pathname === '/api/trend') return await hTrend(env, u.searchParams);
      if (u.pathname === '/api/watch') return await hWatchGet(env, u.searchParams);
      if (u.pathname === '/api/push/key') return await hPushKey(env);
      if (u.pathname === '/api/auth/config') return await hAuthConfig(env);
      if (u.pathname === '/api/sync') return await hSyncGet(env, request);
      if (u.pathname === '/api/push/finds') return await hPushFinds(env, u.searchParams);
      if (u.pathname === '/api/push/tick') return await hPushTick(env, ctx);
      if (u.pathname === '/api/alive/tick') return json(env, await aliveTick(env, false));
      if (u.pathname === '/api/tg/status') return await hTgStatus(env, u.searchParams);
      if (u.pathname === '/api/tg/subs') return await hTgSubs(env, request);
      if (u.pathname === '/api/tg/link') return await hTgLink(env, u.searchParams, request);
      if (u.pathname === '/api/search') return await hSearch(env, u.searchParams);
      if (u.pathname === '/api/seller') return await hSeller(env, u.searchParams, ctx);
      if (u.pathname === '/api/vinhist') return await hVinHistory(env, u.searchParams);
      if (u.pathname === '/api/debug') return await hDebug(env, u.searchParams);
      if (u.pathname === '/api/img') return await hImg(env, u.searchParams);
      if (u.pathname === '/api/photogen') return await hPhotoGen(env, u.searchParams, ctx);
      return json(env, { ok: false, error: 'not_found' }, 404);
    } catch (e) {
      return json(env, { ok: false, error: 'worker_error', message: String(e && e.message || e) }, 500);
    }
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(tgPoll(env, true).catch(function () { })); ctx.waitUntil(pushTick(env, ctx).catch(function () { })); ctx.waitUntil(aliveTick(env, false).catch(function () { })); ctx.waitUntil(dbCleanup(env, false).catch(function () { })); }
};
