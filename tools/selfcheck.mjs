// CarScout daily self-check: reads real fresh ads through the live worker and checks that every field is read.
// Runs in GitHub Actions (free). On failure it opens or updates an issue, so GitHub e-mails the repo owner.
const W = process.env.WORKER || 'https://carscout.pmax70095.workers.dev';
const H = { origin: 'https://digitalcreatorhub.github.io' };
const fails = [], oks = [], warns = [];
const get = async (path, params, ms = 60000) => {
  const u = W + path + '?' + new URLSearchParams(params);
  for (let k = 0; k < 2; k++) {
    try { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(ms) }); return await r.json(); }
    catch (e) { if (k) return { ok: false, error: 'fetch: ' + e.message }; await new Promise(r => setTimeout(r, 3000)); }
  }
};
const bad = (what, detail) => fails.push(`- **${what}**: ${detail}`);
const good = (what) => oks.push(`- ${what}`);
const fuelOf = f => f === 'lpg' ? 'petrol' : f;

// 1. ss.lv / ss.com: fresh ads from several makes, each read in LV, RU and EN and by its phone link (m.ss.com); the list row is the reference
const CATS = ['volkswagen', 'toyota', 'bmw', 'audi', 'skoda', 'mercedes', 'volvo', 'others'];
let adsChecked = 0;
for (const cat of CATS) {
  const list = await get('/api/search', { url: `https://www.ss.com/ru/transport/cars/${cat}/` });
  if (!list.ok || !(list.items || []).length) { bad(`ss.com list ${cat}`, list.error || 'no items'); continue; }
  const pick = list.items.filter(i => i.url && /\/msg\//.test(i.url)).slice(0, cat === 'others' ? 1 : 2);
  for (const it of pick) {
    const id = it.url.replace(/^.*\/msg\/[a-z]{2}\//, '');
    const vars = { lv: 'https://www.ss.lv/msg/lv/' + id, ru: 'https://www.ss.com/msg/ru/' + id, en: 'https://www.ss.com/msg/en/' + id, phone: 'https://m.ss.com/msg/lv/' + id };
    const got = {}, priceOff = [], kmOff = [];
    for (const [lang, url] of Object.entries(vars)) {
      const j = await get('/api/listing', { url });
      if (!j.listing) { bad(`ss ${lang} ${url}`, j.error || 'no listing'); continue; }
      const l = j.listing; got[lang] = l;
      const miss = ['make', 'model', 'year', 'asking_price', 'fuel', 'gearbox', 'posted'].filter(k => l[k] == null || l[k] === '');
      if (cat !== 'others' && l.mileage_km == null && it.km != null) miss.push('mileage_km');
      if (miss.length) bad(`ss ${lang} ${url}`, 'not read: ' + miss.join(', '));
      if (it.year && l.year && it.year !== l.year) bad(`ss ${lang} ${url}`, `year ${l.year}, list says ${it.year}`);
      if (it.price && l.asking_price && Math.abs(it.price - l.asking_price) > 1) priceOff.push([lang, url, l.asking_price]);
      if (it.km && l.mileage_km && Math.abs(it.km - l.mileage_km) > 1000) kmOff.push([lang, url, l.mileage_km]);
      if (it.fuel && l.fuel && fuelOf(it.fuel) !== fuelOf(l.fuel) && !(it.fuel === 'petrol' && l.fuel === 'hybrid')) bad(`ss ${lang} ${url}`, `fuel ${l.fuel}, engine column says ${it.fuel}`);
      adsChecked++;
    }
    const langs = Object.keys(got);
    /* an ad edited (and lifted) minutes before the check can still show its old price in one cached copy for a moment: that is a warning,
       not a reader error. "Edited" = the newest change date any of the pages shows is less than 30 minutes old (Riga time). */
    const ago = (u) => { if (!u) return Infinity; return Math.min(...['+02:00', '+03:00'].map(o => Math.abs(Date.now() - Date.parse(String(u).replace(' ', 'T') + o))).filter(x => x === x)); };
    const edited = langs.some(l => ago(got[l].updated) < 30 * 60e3);
    for (const [lang, url, p] of priceOff) { if (edited) warns.push(`- ss ${lang} ${url}: price ${p}, list says ${it.price} (the ad was edited minutes before the check)`); else bad(`ss ${lang} ${url}`, `price ${p}, list says ${it.price}`); }
    for (const [lang, url, km] of kmOff) { if (edited) warns.push(`- ss ${lang} ${url}: mileage ${km}, list says ${it.km} (the ad was edited minutes before the check)`); else bad(`ss ${lang} ${url}`, `mileage ${km}, list says ${it.km}`); }
    for (const k of ['make', 'model', 'year', 'mileage_km', 'asking_price', 'fuel', 'gearbox', 'lpg']) {
      const vals = [...new Set(langs.map(l => JSON.stringify(got[l][k])))];
      if (vals.length > 1) ((k === 'asking_price' || k === 'mileage_km') && edited ? warns.push(`- ss languages differ ${id}: ${k} (the ad was edited minutes before the check): ` + langs.map(l => l + '=' + JSON.stringify(got[l][k])).join(' ')) : bad(`ss languages differ ${id}`, `${k}: ` + langs.map(l => l + '=' + JSON.stringify(got[l][k])).join(' ')));
    }
  }
}
good(`ss: ${adsChecked} ad pages read (LV/RU/EN and phone links)`);

// 1b. ss.lv motorcycles and quad bikes: the make list is read through /api/comps (moto columns: model, year, cm3, price), then one fresh ad
for (const [vtype, sub, mk, model] of [['moto', 'motorcycles', 'Honda', ''], ['moto', 'motorcycles', 'Yamaha', ''], ['quad', 'quadrocycles', 'CFMOTO', '']]) {
  const j = await get('/api/comps', { source: 'ss', make: mk, model, vtype });
  const its = (j.items || []);
  if (!j.ok || its.length < 5) { bad(`ss.lv ${sub} ${mk}`, j.error || `only ${its.length} ads read`); continue; }
  const noCc = its.filter(i => !i.cc).length, noYear = its.filter(i => !i.year).length;
  if (noCc > its.length * 0.3 || noYear) bad(`ss.lv ${sub} ${mk}`, `${its.length} ads, engine size missing in ${noCc}, year missing in ${noYear}`);
  else good(`ss.lv ${sub} ${mk}: ${its.length} ads with year and cm3`);
  const it = its.find(i => i.url && /\/msg\//.test(i.url));
  if (!it) continue;
  const a = await get('/api/listing', { url: it.url }), l = a.listing || {};
  const miss = ['make', 'model', 'year', 'asking_price', 'cc'].filter(k => l[k] == null || l[k] === '');
  if (l.vtype !== vtype) miss.push('vtype ' + l.vtype);
  if (!(a.hints && a.hints.ss_path === `/ru/transport/moto-transport/${sub}/${String(it.url).split('/')[8]}/`)) miss.push('ss_path ' + (a.hints && a.hints.ss_path));
  if (miss.length) bad(`ss.lv ${sub} ad ${it.url}`, 'not read: ' + miss.join(', '));
  else if (it.cc && l.cc !== it.cc) bad(`ss.lv ${sub} ad ${it.url}`, `cm3 ${l.cc}, list says ${it.cc}`);
  else good(`ss.lv ${sub} ad read: ${l.make} ${l.model} ${l.year}, ${l.cc} cm3`);
}

// 2. seller data (views + other ads by phone)
{
  const list = await get('/api/search', { url: 'https://www.ss.com/ru/transport/cars/volkswagen/' });
  const it = (list.items || [])[0];
  if (it) { let s = await get('/api/seller', { url: it.url });
    /* the seller block takes three requests to ss.com; one of them failing now and then is not a reader error: try once more */
    if (!s.ok || s.views == null) { await new Promise(r => setTimeout(r, 4000)); s = await get('/api/seller', { url: it.url }); } if (!s.ok || s.views == null) bad('ss seller', s.error || 'no views'); else good(`ss seller: views ${s.views}, ${s.phoneLinked ? 'cars ' + s.carAds : 'no phone link (other ads hidden by seller)'}`); }
}

// 3. comparables on ss.lv
const MODELS = [['Volkswagen', 'Golf', 2018, 'petrol'], ['Toyota', 'RAV4', 2019, ''], ['Volkswagen', 'Arteon', 2020, 'diesel']];
const SRC = [['ss', {}]];
for (const [make, model, year, fuel] of MODELS) for (const [source, extra] of SRC) {
  const name = `${source}${extra.cy ? ' ' + extra.cy : ''}${extra.cc ? ' ' + extra.cc : ''} ${make} ${model}`;
  const j = await get('/api/comps', Object.assign({ source, make, model, year, fuel }, extra));
  const its = j.items || [];
  if (!j.ok || its.length < 3) { bad(`comps ${name}`, (j.error || '') + ' items ' + its.length); continue; }
  const full = its.filter(i => i.price > 0 && i.year && i.url).length / its.length;
  const km = its.filter(i => i.km != null).length / its.length;
  if (full < 0.9) bad(`comps ${name}`, `only ${Math.round(full * 100)}% items have price+year+link`);
  else if (km < 0.6) bad(`comps ${name}`, `only ${Math.round(km * 100)}% items have mileage`);
  else good(`comps ${name}: ${its.length}`);
}

// 4. typical prices in Europe (EuroCarIndex, open data) and how prices moved (Eurostat)
for (const [make, model, year, fuel, km] of [['Volkswagen', 'Golf', 2018, 'diesel', 150000], ['Audi', 'A6', 2018, 'diesel', 150000], ['Toyota', 'RAV4', 2019, 'hybrid', 90000]]) {
  const j = await get('/api/europe', { make, model, year, fuel, km }), rows = j.rows || [], eu = rows.find(r => r.cc === 'EU');
  if (!j.ok || rows.length < 4 || !eu) { bad(`Europe ${make} ${model}`, (j.error || '') + ' countries ' + rows.map(r => r.cc).join(',')); continue; }
  const odd = rows.filter(r => !(r.median > 500) || !(r.n >= 1) || (r.p25 && r.p25 > r.median) || (r.p75 && r.p75 < r.median) || r.median > eu.median * 2.5 || r.median < eu.median / 2.5);
  if (odd.length) bad(`Europe ${make} ${model}`, 'strange figures: ' + JSON.stringify(odd).slice(0, 300));
  else if (!j.date || Date.now() - Date.parse(j.date) > 10 * 86400000) bad(`Europe ${make} ${model}`, 'the data are old: ' + j.date);
  else if (!/CC BY 4\.0/.test(j.licence || '') || !/^https:\/\/eurocarindex\.com\//.test(j.url || '')) bad(`Europe ${make} ${model}`, 'no licence or link to the source');
  else good(`Europe ${make} ${model}: ${rows.length - 1} countries, middle price ${eu.median} EUR of ${eu.n} cars, ${j.date}`);
}
{
  const j = await get('/api/priceindex', {}), lv = (j.series || {}).LV || [], last = lv.reduce((a, x, i) => x != null ? i : a, -1), m = (j.months || [])[last];
  if (!j.ok || last < 60) bad('price index', j.error || 'months for Latvia: ' + (last + 1));
  else if (Date.now() - Date.parse(m + '-15') > 120 * 86400000) bad('price index', 'the last month for Latvia is ' + m);
  else good(`price index (Eurostat): Latvia ${lv[last]} in ${m}`);
}

// 5. only what is allowed: the server opens ss.lv and nothing else
{
  const r = [];
  for (const u of ['https://www.autoscout24.de/angebote/x-7b8288ad-32aa-4243-ac68-26c1d325cebe', 'https://autoportaal.ee/et/kasutatud-autod/1', 'https://en.autoplius.lt/ads/x-1.html']) r.push((await get('/api/listing', { url: u })).error);
  for (const s of ['as24', 'autoportaal']) r.push((await get('/api/comps', { source: s, make: 'Volkswagen', model: 'Golf', year: 2018 })).error);
  if (r.join() !== 'bookmark_only,bookmark_only,bookmark_only,bad_source,bad_source') bad('other sites', 'the server should refuse them: ' + r.join()); else good('other car sites are not opened by the server');
}

// 7. names from the make/model picker are found on the sites (a different sample every day)
{
  let cat = null;
  try { const html = await (await fetch('https://digitalcreatorhub.github.io/carscout/?r=' + Date.now(), { signal: AbortSignal.timeout(30000) })).text(); const m = html.match(/var MODEL_CAT=(\{.*?\});\n/); if (m) cat = JSON.parse(m[1]); } catch (e) { }
  if (!cat) bad('picker catalogue', 'MODEL_CAT not found on the live page');
  else {
    const POP = ['Volkswagen', 'Toyota', 'Audi', 'BMW', 'Škoda', 'Mercedes-Benz', 'Volvo', 'Opel', 'Ford', 'Peugeot', 'Renault', 'Nissan', 'Kia', 'Hyundai', 'Mazda', 'Honda', 'Lexus', 'Subaru', 'Tesla', 'Citroën'];
    const day = Math.floor(Date.now() / 86400000), pairs = [];
    POP.forEach((mk, i) => { const ms = (cat[mk] || []).filter(m => !/^\d{2,3}$/.test(m)); if (ms.length) pairs.push([mk, ms[(day + i * 7) % ms.length]]); });
    const sample = pairs.filter((_, i) => (i + day) % 2 === 0).slice(0, 10);
    let found = 0; const miss = [];
    for (const [mk, md] of sample) {
      const r = [];
      for (const [source, extra] of [['ss', {}]]) { const j = await get('/api/comps', Object.assign({ source, make: mk, model: md, year: '' }, extra)); r.push(j.ok && (j.items || []).length ? source : null); }
      if (r.some(Boolean)) found++; else miss.push(`${mk} ${md}`);
    }
    /* a rare model (Toyota Picnic, Tesla Cybertruck) may simply not be on sale today: up to five misses of ten are a note, more mean a broken search */
    if (miss.length > 5) bad('picker names', 'not found on ss.lv: ' + miss.join(', '));
    else if (miss.length) warns.push('- picker names: no ads today for ' + miss.join(', '));
    else good(`picker names: ${found} of ${sample.length} sampled models found`);
  }
}

// 8. "Find me a car" phone notifications: the keys and the checking queue answer
{
  const k = await get('/api/push/key', {}); const t = await get('/api/push/tick', {}, 120000);
  if (!k.ok || !k.key) bad('push key', k.error || 'no key'); else if (!t.ok) bad('push tick', t.error || JSON.stringify(t)); else good('push: key and queue ok' + (t.idle ? ' (nothing to check)' : ' (checked ' + t.part + ')'));
}

// 8b. the memory is learning: ads that left ss.lv are noticed (from October to December 2026 none was, and nobody saw it: every figure about time on sale was silently empty)
{
  const r = [];
  for (const [make, model] of [['Audi', 'A6'], ['Volkswagen', 'Golf'], ['Volvo', 'XC60'], ['BMW', '320'], ['Toyota', 'RAV4'], ['Škoda', 'Octavia']]) { const m = (await get('/api/memory', { make, model })).market || {}; r.push([make + ' ' + model, m.tracked || 0, m.events || 0, m.days]); }
  const ev = r.reduce((a, x) => a + x[2], 0), txt = r.map(x => `${x[0]} ${x[2]} left of ${x[1]}${x[3] != null ? ', median ' + x[3] + ' days' : ''}`).join('; ');
  if (!r.some(x => x[1] > 100)) bad('memory', 'no tracked ads: ' + txt); else if (ev < 10) bad('memory: ads that left ss.lv are not noticed', txt); else good('memory: ' + txt);
}

// 9. the published page is the latest version from the repository
try {
  const fsx = await import('node:fs'); const local = (fsx.readFileSync('index.html', 'utf8').match(/APP_VER = '([^']+)'/) || [])[1];
  const live = ((await (await fetch('https://digitalcreatorhub.github.io/carscout/?r=' + Date.now(), { signal: AbortSignal.timeout(30000) })).text()).match(/APP_VER = '([^']+)'/) || [])[1];
  if (local && live !== local) bad('site version', `live ${live}, repository ${local}`); else good('site version: ' + live);
} catch (e) { warns.push('- site version: ' + e.message); }

const date = new Date().toISOString().slice(0, 10);
const report = `## CarScout self-check ${date}\n\n${fails.length ? `### Problems (${fails.length})\n${fails.join('\n')}\n\n` : '**All checks passed.**\n\n'}${warns.length ? `### Warnings\n${warns.join('\n')}\n\n` : ''}### Passed\n${oks.join('\n')}\n`;
console.log(report);
const fs = await import('node:fs');
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
fs.writeFileSync('selfcheck-report.md', report);
fs.writeFileSync('selfcheck-failed.txt', fails.length ? '1' : '0');
