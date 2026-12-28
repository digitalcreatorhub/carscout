// CarScout daily logic check: opens the live site in a real browser and runs fixed scenarios with known numbers
// (the worker answers are replaced by test data, so the result does not depend on what is on sale today).
// It checks that the conclusions are right for a buyer in Latvia: the market used, "suspiciously cheap" only when it
// is justified, a car abroad compared with its own country, the calculator, the message, the pickers and the modes.
// Run: node tools/logiccheck.mjs   (SITE=file:///…/index.html to check a local build)
import { chromium } from 'playwright';
import fs from 'node:fs';
const SITE = process.env.SITE || 'https://digitalcreatorhub.github.io/carscout/';
const API = 'https://carscout.pmax70095.workers.dev';
const fails = [], oks = [];
const check = (cond, what, detail) => { if (cond) oks.push(`- ${what}`); else fails.push(`- **${what}**: ${detail || 'failed'}`); };

const ssUrl = k => `https://www.ss.com/msg/ru/transport/cars/audi/a6/t${k}abcde.html`;
const asUrl = k => `https://www.autoscout24.de/angebote/audi-a6-avant-1b2c3d4e-1111-2222-3333-4444555566${String(k).padStart(2, '0')}`;
const items = (n, mid, kind) => Array.from({ length: n }, (_, k) => ({ price: Math.round(mid + (k - (n - 1) / 2) * 200), km: 150000 + (k % 5) * 4000 - 8000, year: 2018 + (k % 3) - 1, url: kind === 'ss' ? ssUrl(k) : asUrl(k), title: 'Audi A6 Avant 2.0 TDI', fuel: 'diesel', gear: 'automatic' }));

const mixItems = (n, mid, title, off, yr = 2018) => Array.from({ length: n }, (_, k) => ({ price: Math.round(mid + (k - (n - 1) / 2) * 200), km: 150000 + (k % 5) * 4000 - 8000, year: yr + (k % 3) - 1, url: ssUrl(off + k), title, fuel: 'diesel', gear: 'automatic' }));
const tig = (n, mid, km, title, off) => Array.from({ length: n }, (_, k) => ({ price: Math.round(mid + (k - (n - 1) / 2) * 200), km: km + (k % 5) * 4000, year: 2019 + (k % 3), url: ssUrl(off + k), title, fuel: 'diesel', gear: 'automatic' }));
const TIGUAN = { make: 'Volkswagen', model: 'Tiguan', year: 2020, mileage_km: 67000, asking_price: 25000, fuel: 'diesel', gearbox: 'automatic', engine_l: 2.0, description: 'VW Tiguan R-Line 2.0 TDI DSG', src: {} };
const PHOTOS = ['https://i.ss.com/gallery/6/1/a1.800.jpg', 'https://i.ss.com/gallery/6/1/a2.800.jpg'];
/* real ads of 19 Oct 2026 (ss.lv, autoportaal.ee 2017-2019), Audi A6 diesel/hybrid/petrol 2017+: the case of the user's A6 C8 of 2018 */
const REAL_A6 = {"ss": [{"year": 2017, "fuel": "diesel", "km": 193000, "price": 14950, "engine_l": 2.0, "title": "Auto ar Garantiju. Tikko no Holandes. Firma pārdod Audi A6 Avant S lin", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 211000, "price": 24990, "engine_l": 3.0, "title": "Pārdošanā Audi A6 C7 3.0 Biturbo 240kw. Maksimālākā komplektācija prie", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 280000, "price": 13850, "engine_l": 2.0, "title": "Pardodu Audi A6 2.0 Tdi Quattro S Line Loti laba vizuala un tehniska s", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 286000, "price": 7990, "engine_l": 2.0, "title": "2017. Automāts 110kw. Full Black. Atpakaļskata kamera. Keyless Go. Led", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 293000, "price": 12790, "engine_l": 2.0, "title": "Audi A6, 2.0 dīzelis, 2017.g. , 140kW 6 Pakāpju manuālā pārnesumkārba,", "gear": "automatic"}, {"year": 2017, "fuel": "petrol", "km": 168000, "price": 17000, "engine_l": 1.8, "title": "Pārdodu Audi A6 C7 1.8 Tfsi 140 kW. Degvielas patēriņš uz 100 km/10€.", "gear": "automatic"}, {"year": 2017, "fuel": "petrol", "km": 211000, "price": 14800, "engine_l": 1.8, "title": "Audi A6 Avant 1.8 Tfsi Ultra “S line” Edition. Motors: 1.8i [140kw-190", "gear": "automatic"}, {"year": 2019, "fuel": "diesel", "km": 196000, "price": 27700, "engine_l": 3.0, "title": "Audi A6 C8 Limousine S-line 3.0tdi 210kw quattro Bang&olufsen, Matrix", "gear": "automatic"}, {"year": 2019, "fuel": "petrol", "km": 124000, "price": 27990, "engine_l": 2.0, "title": "S-line Sportpaket Plus 2.0Tfsi/245zs Quattro. Ievests no Vācijas - Aud", "gear": "automatic"}, {"year": 2021, "fuel": "petrol", "km": 154000, "price": 27700, "engine_l": 2.0, "title": "Audi A6 S-line 55 Tfsi e quattro Panorama Memory Acc 367 z/s No Vācija", "gear": "automatic"}, {"year": 2023, "fuel": "petrol", "km": 137000, "price": 31500, "engine_l": 3.0, "title": "Audi A6 Sport 55 Tfsi Quattro S-Line Mhev 3.0 benzīns Vācija, Automāts", "gear": "automatic"}, {"year": 2023, "fuel": "petrol", "km": 137000, "price": 31500, "engine_l": 3.0, "title": "Audi A6 Sport 55 Tfsi Quattro S-Line Mhev 3.0 benzīns Vācija, Automāts", "gear": "automatic"}, {"year": 2023, "fuel": "petrol", "km": 201000, "price": 26990, "engine_l": 2.0, "title": "S-line Sportpaket Plus 2.0Tfsi/367Zs Plug in. Ievests no Vācijas - Aud", "gear": "automatic"}], "autoportaal": [{"year": 2017, "fuel": "diesel", "km": 132830, "price": 19861, "engine_l": 2.0, "title": "Audi A6 Avant 2.0 TDI Ultra S Tronic 190HK /Drag /Värmare · 2.0, 140 k", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 192000, "price": 21990, "engine_l": 3.0, "title": "Audi A6 Allroad · 3.0, 160 kW", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 207067, "price": 16699, "engine_l": 2.0, "title": "Audi A6 Business · 2.0, 140 kW", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 224000, "price": 17000, "engine_l": 3.0, "title": "Audi A6 S Line · 3.0, 160 kW", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 236000, "price": 17990, "engine_l": 2.0, "title": "Audi A6 S-Line · 2.0, 140 kW", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 260000, "price": 13900, "engine_l": 2.0, "title": "Audi A6 · 2.0, 110 kW", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": 283000, "price": 10699, "engine_l": 3.0, "title": "Audi A6 · 3.0, 140 kW", "gear": "automatic"}, {"year": 2017, "fuel": "diesel", "km": null, "price": 13000, "engine_l": 3.0, "title": "Audi A6 · 3.0, 160 kW", "gear": "automatic"}, {"year": 2017, "fuel": "petrol", "km": 155000, "price": 19600, "engine_l": 2.0, "title": "Audi A6 · 2.0, 185 kW", "gear": "automatic"}, {"year": 2017, "fuel": "petrol", "km": 76300, "price": 18900, "engine_l": 1.8, "title": "Audi A6 TFSI · 1.8, 140 kW", "gear": "automatic"}, {"year": 2018, "fuel": "diesel", "km": 126016, "price": 20999, "engine_l": 2.0, "title": "Audi A6 · 2.0, 140 kW", "gear": "automatic"}, {"year": 2018, "fuel": "diesel", "km": 137710, "price": 39136, "engine_l": 3.0, "title": "Audi A6 Avant 50 TDI Q 286HK S-Line /Alpin/360/HuD/B&O/Se Spec · 3.0,", "gear": "automatic"}, {"year": 2018, "fuel": "diesel", "km": 139530, "price": 23532, "engine_l": 2.0, "title": "Audi A6 Avant 40 TDI 204HK Proline /Alpin /Navi · 2.0, 150 kW", "gear": "automatic"}, {"year": 2018, "fuel": "diesel", "km": 191500, "price": 22990, "engine_l": 3.0, "title": "Audi A6 Allroad Design Selection · 3.0, 235 kW", "gear": "automatic"}, {"year": 2018, "fuel": "diesel", "km": 210000, "price": 14999, "engine_l": 2.0, "title": "Audi A6 S-Line · 2.0, 140 kW", "gear": "automatic"}, {"year": 2018, "fuel": "diesel", "km": 220000, "price": 24990, "engine_l": 2.0, "title": "Audi A6 · 2.0, 140 kW", "gear": "automatic"}, {"year": 2018, "fuel": "diesel", "km": 55800, "price": 20900, "engine_l": 2.0, "title": "Audi A6 S-Line · 2.0, 140 kW", "gear": "automatic"}, {"year": 2018, "fuel": "hybrid", "km": 114000, "price": 24999, "engine_l": 3.0, "title": "Audi A6 Quattro S-Line 45 TDI · 3.0, 176 kW", "gear": "automatic"}, {"year": 2018, "fuel": "hybrid", "km": 134916, "price": 29900, "engine_l": 3.0, "title": "Audi A6 Limousine Sport 45 TDI quattro · 3.0, 170 kW", "gear": "automatic"}, {"year": 2018, "fuel": "hybrid", "km": 175500, "price": 25000, "engine_l": 3.0, "title": "Audi A6 · 3.0, 170 kW", "gear": "automatic"}, {"year": 2018, "fuel": "hybrid", "km": null, "price": 32000, "engine_l": 2.0, "title": "Audi A6 · 2.0, 150 kW", "gear": "automatic"}, {"year": 2018, "fuel": "petrol", "km": 203805, "price": 16999, "engine_l": 1.8, "title": "Audi A6 Sport Edition · 1.8, 140 kW", "gear": "automatic"}, {"year": 2019, "fuel": "diesel", "km": 250000, "price": 18000, "engine_l": 2.0, "title": "Audi A6 quattro · 2.0, 150 kW", "gear": "automatic"}, {"year": 2019, "fuel": "diesel", "km": 86590, "price": 42807, "engine_l": 3.0, "title": "Audi A6 Avant 50 TDI Q 286HK S-Line /Pano /B&O /360 /Se Spec · 3.0, 21", "gear": "automatic"}, {"year": 2019, "fuel": "hybrid", "km": 108900, "price": 24900, "engine_l": 2.0, "title": "Audi A6 Quattro · 2.0, 150 kW", "gear": "automatic"}, {"year": 2019, "fuel": "hybrid", "km": 171200, "price": 28000, "engine_l": 2.0, "title": "Audi A6 S-LINE Sport 2.0 150kW · 2.0, 150 kW", "gear": "automatic"}, {"year": 2019, "fuel": "hybrid", "km": 186056, "price": 23499, "engine_l": 3.0, "title": "Audi A6 Quattro 50 TDI MHEV · 3.0, 210 kW", "gear": "automatic"}, {"year": 2019, "fuel": "hybrid", "km": 213000, "price": 27000, "engine_l": 3.0, "title": "Audi A6 · 3.0, 170 kW", "gear": "automatic"}, {"year": 2019, "fuel": "hybrid", "km": 255000, "price": 16299, "engine_l": 2.0, "title": "Audi A6 · 2.0, 150 kW", "gear": "automatic"}, {"year": 2019, "fuel": "hybrid", "km": null, "price": 24999, "engine_l": 2.0, "title": "Audi A6 · 2.0, 150 kW", "gear": "automatic"}, {"year": 2019, "fuel": "hybrid", "km": null, "price": 31990, "engine_l": 3.0, "title": "Audi A6 s-line · 3.0, 210 kW", "gear": "automatic"}]};
const realItems = (arr, host) => arr.map((i, k) => ({ ...i, url: host === 'ss' ? ssUrl(300 + k) : 'https://autoportaal.ee/et/auto/' + (9000 + k) }));
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');   // a 1x1 picture: the test photos
const PHOTOS5 = [...PHOTOS, 'https://i.ss.com/gallery/6/1/a3.800.jpg', 'https://i.ss.com/gallery/6/1/a4.800.jpg', 'https://i.ss.com/gallery/6/1/a5.800.jpg'];
const genItems = (n, mid, yr, km, off) => Array.from({ length: n }, (_, k) => ({ price: Math.round(mid + (k - (n - 1) / 2) * 150), km: km + (k % 4) * 3000, year: yr, url: ssUrl(off + k), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' }));

/* every scenario: the listing, what each market returns, what the app must conclude */
const SCEN = [
  { id: 'lv-fair', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzlvfair.html', price: 15200, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[v.region === 'Латвия', 'a Latvian ad is compared with Latvia', v.region], [/Рыночная цена/.test(v.verdict), 'a fair price is called fair', v.verdict], [!/ваша на 0%/.test(v.body) && /как у вашей/.test(v.body), 'the same mileage as the compared cars is said plainly, not "yours 0% higher" in red', (v.body.match(/Медиана пробега.{0,60}/) || [''])[0]], [!v.fraud, 'no scam warning', v.fraud]] },
  { id: 'lv-very-cheap', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzlvcheap.html', price: 9500, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[/Подозрительно/.test(v.verdict), '39% under the Latvian market with 20 ads is suspicious', v.verdict], [!!v.fraud, 'the scam block shows the price signal', 'no scam block']] },
  /* the Alfa Romeo case of 15 Nov 2026: a dealer ad about leasing (first instalment, advance payment) was called "asks for a prepayment" */
  { id: 'lv-leasing-words', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzlvleas.html', price: 15200, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    desc: 'Audi A6 Avant 2.0 TDI. Возможен лизинг, первый взнос от 10%, аванс вносится в банк, остальное частями. Iespējams līzings, avansa maksājums no 10%. Продаю без предоплаты.',
    expect: v => [[!v.fraud, 'leasing terms (first instalment, advance payment) and "no prepayment" are not a scam signal', v.fraud]] },
  { id: 'lv-prepay-asked', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzlvprep.html', price: 15200, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    desc: 'Audi A6 Avant 2.0 TDI. Машина в пути, для брони нужна предоплата 500 евро, переведите на карту.',
    expect: v => [[!!v.fraud, 'a real request for a prepayment is still a scam signal (the price is fair, so nothing else can raise it)', 'no scam block']] },
  { id: 'lv-cheap-few', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzlvfew.html', price: 10500, comps: { ss: items(6, 15500, 'ss'), D: items(4, 12000, 'as') },
    expect: v => [[!/Подозрительно/.test(v.verdict) && /Ниже рынка/.test(v.verdict), 'with only 6 ads it is "below market", not "suspicious"', v.verdict]] },
  { id: 'de-own-market', url: asUrl(99), cc: 'DE', price: 11000, comps: { ss: items(20, 15500, 'ss'), D: items(24, 11400, 'as') },
    expect: v => [[v.region === 'Германия', 'a German ad is compared with Germany', v.region], [/Рыночная цена|Ниже рынка/.test(v.verdict) && !/Подозрительно/.test(v.verdict), 'a normal German price is not called suspicious', v.verdict],
      [/В Латвии похожие стоят около/.test(v.basis), 'the Latvian price is shown next to it', v.basis], [!v.fraud, 'no scam warning for a German ad', v.fraud],
      [v.msgLang === 'de' && /Lettland/.test(v.msg), 'the message to the seller is in German and says the buyer is from Latvia', v.msgLang + ': ' + v.msg.slice(0, 80)],
      [v.calc === 'k-lv=15500 k-de=11000' || /k-de=11000/.test(v.calc), 'the calculator puts this car on the import side', v.calc],
      [!/csdd\.lv \(|техосмотров \(csdd/.test(v.checks) && /Teil II/.test(v.checks), 'the checklist fits a German car (no csdd history, both German papers)', v.checks.slice(0, 200)]] },
  { id: 'de-few-german', url: asUrl(98), cc: 'DE', price: 10500, comps: { ss: items(20, 15500, 'ss'), D: items(3, 11400, 'as') },
    expect: v => [[!/Подозрительно/.test(v.verdict), 'a German car compared with Latvia is never called suspicious', v.verdict], [/похожих там нашлось мало/.test(v.basis), 'the app says why it compares with Latvia', v.basis], [!v.fraud, 'no scam warning', v.fraud]] },
  /* ss.lv and auto24 (cars standing in Latvia) are one market: pooled, and a car listed on both sites counts once (12 + 10 - 3 = 19) */
  { id: 'lv-ss-plus-auto24', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzlvmix.html', price: 15200,
    comps: { ss: items(12, 15500, 'ss'), a24lv: [...items(12, 15500, 'ss').slice(0, 3).map((i, k) => ({ ...i, url: 'https://www.auto24.ee/soidukid/' + (5000000 + k) })), ...items(7, 15500, 'ss').map((i, k) => ({ ...i, url: 'https://www.auto24.ee/soidukid/' + (5000100 + k) }))] },
    expect: v => [[v.region === 'Латвия', 'a Latvian ad is compared with Latvia', v.region], [/19 похожих/.test(v.basis), 'ss.lv + auto24 pooled, the 3 cars on both sites counted once: 19 ads', v.basis]] },
  /* an auto24.lv link of a car standing in Estonia: the worker says country EE, so Estonia is its own market, Latvia next to it */
  { id: 'a24-lv-link-car-in-ee', url: 'https://www.auto24.lv/lietoti/4361580', price: 11000,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 11000, fuel: 'diesel', gearbox: 'automatic', engine_l: 2.0, country: 'EE', description: 'Audi A6 Avant 2.0 TDI', src: {} },
    comps: { ss: items(20, 15500, 'ss'), ee: items(20, 11400, 'ss').map((i, k) => ({ ...i, url: 'https://autoportaal.ee/et/kasutatud-autod/' + (900 + k) })),
      /* auto24 Estonia also finds this very car (same id on auto24.ee): it must not be counted as a similar car */
      a24ee: [{ price: 11000, km: 150000, year: 2018, url: 'https://www.auto24.ee/soidukid/4361580', title: 'Audi A6 2.0 140kW', fuel: 'diesel', gear: 'automatic', engine_l: 2.0 }] },
    expect: v => [[v.region === 'Эстония', 'a car standing in Estonia (auto24.lv link) is compared with Estonia', v.region],
      [/20 похожих/.test(v.basis), 'the car itself (found again on auto24.ee) is not counted among similar cars: 20 ads, not 21', v.basis],
      [!/Подозрительно/.test(v.verdict), 'a normal Estonian price is not called suspicious because Latvia is dearer', v.verdict], [/В Латвии похожие стоят около/.test(v.basis), 'the Latvian price is shown next to it', v.basis]] },
  /* Audi A6 3.0 BiTDI (two turbos) costs far more than a plain 3.0 TDI. The engine size is the same, so the match has to read the
     variant from the title / text: a BiTDI is compared with BiTDI ads, a plain car with plain ads. */
  { id: 'biturbo-matched', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzbitdi.html', price: 27000,
    listing: { make: 'Audi', model: 'A6', year: 2016, mileage_km: 150000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 BiTDI quattro 313 ZS, S line', src: {} },
    comps: { ss: [...mixItems(8, 21000, 'Audi A6 Avant 3.0 TDI quattro', 0, 2016), ...mixItems(8, 27000, 'Audi A6 Avant 3.0 BiTDI quattro', 20, 2016)] },
    expect: v => [[/8 похожих/.test(v.basis), 'a BiTDI is compared only with the 8 BiTDI ads, not with the plain 3.0 TDI', v.basis], [/Рыночная цена/.test(v.verdict), 'a BiTDI at the BiTDI price is a fair price (not "above market" against plain 3.0 TDI)', v.verdict],
      [!/ориентировочно/i.test(v.verdict + v.basis), 'with 8 matched ads the verdict is not marked approximate', v.verdict]] },
  { id: 'plain-excludes-biturbo', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzplain3.html', price: 21000,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 21000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...mixItems(8, 21000, 'Audi A6 Avant 3.0 TDI quattro', 0), ...mixItems(8, 27000, 'Audi A6 Avant 3.0 BiTDI quattro', 20)] },
    expect: v => [[/8 похожих/.test(v.basis), 'a plain 3.0 TDI is compared with the 8 plain ads, the BiTDI ads are left out', v.basis], [/Рыночная цена/.test(v.verdict), 'a plain 3.0 TDI at the plain price is a fair price', v.verdict]] },
  { id: 'biturbo-few-matching', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzbitdi2.html', price: 27000,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 Biturbo quattro', src: {} },
    comps: { ss: [...mixItems(14, 21000, 'Audi A6 Avant 3.0 TDI quattro', 0), ...mixItems(3, 27000, 'Audi A6 Avant 3.0 BiTDI quattro', 20)] },
    expect: v => [[/ориентировочно/i.test(v.verdict), 'only 3 BiTDI ads: the verdict is marked approximate, not shown as a firm "above market"', v.verdict], [/Ориентировочная оценка/.test(v.basis) && /BiTDI/.test(v.basis), 'the basis says the engine variant is not fully matched', v.basis]] },
  { id: 'few-ads-approximate', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzfewap.html', price: 21000, comps: { ss: items(6, 15500, 'ss') },
    expect: v => [[/ориентировочно/i.test(v.verdict), 'with only 6 similar ads the verdict is marked approximate', v.verdict], [/мало похожих объявлений \(6\)/.test(v.basis), 'and says why: few ads (6)', v.basis]] },
  { id: 'twenty-ads-firm', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zztwenty.html', price: 15200, comps: { ss: items(20, 15500, 'ss') },
    listing: { make: 'Audi', model: 'A5', year: 2018, mileage_km: 150000, asking_price: 15200, fuel: 'diesel', gearbox: 'automatic', engine_l: 2.0, description: 'Audi A5 2.0 TDI', src: {} },
    expect: v => [[!/ориентировочно/i.test(v.verdict + v.basis), 'with 20 similar ads in a narrow range the verdict is not marked approximate', v.verdict]] },
  /* the closest real listings follow the comparison: the same engine variant, and the car's own market first (Latvian ads before German ones) */
  { id: 'near-biturbo-only', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zznear1.html', price: 27000,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 BiTDI quattro 313 ZS', src: {} },
    comps: { ss: [...mixItems(8, 21000, 'Audi A6 Avant 3.0 TDI quattro', 0), ...mixItems(8, 27000, 'Audi A6 Avant 3.0 BiTDI quattro', 20)], D: Array.from({ length: 12 }, (_, k) => ({ price: 17500 + k * 100, km: 150000, year: 2018, url: asUrl(10 + k), title: 'Audi A6 Avant 3.0 TDI S Line Quattro', fuel: 'diesel', gear: 'automatic' })) },
    expect: v => [[/BiTDI/.test(v.near), 'the closest listings of a BiTDI are BiTDI ads', v.near.slice(0, 300)], [!/3\.0 TDI quattro|3\.0 TDI S Line/.test(v.near), 'no plain 3.0 TDI among the closest listings of a BiTDI', v.near.slice(0, 300)], [!/Германия/.test(v.near), 'no German ads when the Latvian market has enough matching ones', v.near.slice(0, 300)]] },
  { id: 'near-plain-without-biturbo', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zznear2.html', price: 21000,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 21000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...mixItems(8, 21000, 'Audi A6 Avant 3.0 TDI quattro', 0), ...mixItems(8, 27000, 'Audi A6 Avant 3.0 BiTDI quattro', 20)] },
    expect: v => [[v.near.length > 0 && !/BiTDI/.test(v.near), 'the closest listings of a plain 3.0 TDI do not include BiTDI ads', v.near.slice(0, 300)]] },
  { id: 'near-no-same-engine', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zznear3.html', price: 27000,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 BiTDI quattro', src: {} },
    comps: { ss: mixItems(12, 21000, 'Audi A6 Avant 3.0 TDI quattro', 0) },
    expect: v => [[v.near === '', 'a BiTDI with no BiTDI ad among the found ones gets no list of "closest" plain cars', v.near.slice(0, 200)]] },
  /* an ad that says it is already sold is not for sale: it must not count among the similar cars */
  { id: 'sold-ads-excluded', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzsold.html', price: 15500,
    comps: { ss: [...mixItems(8, 15500, 'Audi A6 Avant 2.0 TDI', 0), ...mixItems(6, 9000, 'Audi A6 Avant 2.0 TDI | VERKOCHT', 20)] },
    expect: v => [[/8 похожих/.test(v.basis), 'six ads marked "VERKOCHT" (sold) are not counted: 8 similar cars, not 14', v.basis], [/Рыночная цена/.test(v.verdict), 'and they do not pull the fair price down', v.verdict]] },
  /* the year of a change of generation: a 2018 A6 can be the old C7 or the new C8. Nothing in the ad says which, so the comparison mixes both bodies
     and the verdict must say so (not a firm "far above market"); 140 000 km against 280 000 km is a second warning */
  { id: 'gen-change-year', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgen1.html', price: 22200,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro Premium', src: {} },
    comps: { ss: [...Array.from({ length: 6 }, (_, k) => ({ price: 15000 + k * 100, km: 270000 + k * 4000, year: 2017, url: ssUrl(k), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' })), ...Array.from({ length: 6 }, (_, k) => ({ price: 21000 + k * 100, km: 60000 + k * 4000, year: 2019, url: ssUrl(20 + k), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' }))] },
    expect: v => [[/ориентировочно/i.test(v.verdict), 'the year of the generation change: the verdict is marked approximate', v.verdict], [/поколение/.test(v.basis), 'and the basis says the generation (body) is not fully matched', v.basis]] },
  /* the A6 the user keeps sending: the ad names C8 (2018, 140 000 km). In 2017-2019 there is one C8 ad, but C8 of 2020-2022 exist. The way out is the SAME body of
     other years (nearest first), not the old body: the verdict stays, marked approximate, and says the years were widened */
  { id: 'same-body-other-years', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzwide1.html', price: 22200,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 3.0 TDI quattro Premium', src: {} },
    comps: { ss: [...genItems(6, 16300, 2017, 270000, 0), ...genItems(1, 24000, 2019, 120000, 20), ...genItems(4, 27000, 2020, 100000, 30), ...genItems(4, 30000, 2021, 70000, 40), ...genItems(3, 33000, 2022, 40000, 50)] },
    expect: v => [[/9 похожих/.test(v.basis) && /как 2019 год, ±2/.test(v.basis), 'the car (a 2018 C8 = a 2019 model) is compared as a 2019 car with the 9 C8 ads of 2019-2021 (nearest years first, widened only as far as needed), not with the 6 old-body ads', v.basis],
      [!/Оценка неточная/.test(v.verdict) && /ориентировочно/i.test(v.verdict), 'and the verdict stays (approximate), it is not "inexact estimate"', v.verdict],
      [/этого же поколения с разницей до ±2/.test(v.basis) && /поколения/.test(v.notes), 'the reasons and a note say the years were widened within the same generation', v.notes.slice(0, 400) + ' | ' + v.basis]] },
  /* with too few cars of the same body even in nearby years nothing is widened: it stays "inexact estimate" (the old-body ads are not a substitute) */
  { id: 'same-body-too-few-stays-unsure', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzwide2.html', price: 22200,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 3.0 TDI quattro Premium', src: {} },
    comps: { ss: [...genItems(6, 16300, 2017, 270000, 0), ...genItems(1, 24000, 2019, 120000, 20), ...genItems(3, 28000, 2020, 100000, 30)] },
    expect: v => [[/Оценка неточная/.test(v.verdict), 'only 4 C8 ads in all nearby years: not widened, still "inexact estimate"', v.verdict]] },
  /* the user's rule: an A6 C8 registered in 2018 (the first year of C8) is in fact a 2019 model: it is judged as a 2019 car against C8 cars only;
     the 2018 ads without a code (mostly the old C7, high mileage) are left out */
  { id: 'gen-first-year-as-next', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgen5.html', price: 22200,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(6, 16300, 2017, 270000, 0), ...genItems(4, 16800, 2018, 240000, 10), ...genItems(6, 24500, 2019, 110000, 20), ...genItems(2, 26000, 2020, 90000, 30)] },
    expect: v => [[/8 похожих/.test(v.basis) && /C8, как 2019 год/.test(v.basis), 'compared as a 2019 car with the 8 C8 ads of 2019-2020, not with the 2017-2018 old bodies', v.basis],
      [!/Оценка неточная/.test(v.verdict) && v.ring !== '—', 'a verdict is given', v.verdict],
      [/оценивается как 2019 год/.test(v.notes) && /только с C8/.test(v.notes), 'the notes say it is judged as a 2019 car against C8 only', v.notes]] },
  { id: 'gen-first-year-as-next-by-photo', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgen6.html', price: 22200, images: PHOTOS, photo: { ok: true, gen: 'C8', votes: ['C8', 'C8'] },
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(6, 16300, 2017, 270000, 0), ...genItems(4, 16800, 2018, 240000, 10), ...genItems(6, 24500, 2019, 110000, 20), ...genItems(2, 26000, 2020, 90000, 30)] },
    expect: v => [[/8 похожих/.test(v.basis) && /как 2019 год/.test(v.basis), 'the body found on the photos does the same: a 2019 car against 8 C8 ads', v.basis],
      [/кузов определён по фото/.test(v.notes), 'and the notes say the body was recognised from the photos', v.notes]] },
  /* a mild-hybrid diesel listed as "hybrid" (Audi 50 TDI MHEV): it is compared with diesels, not with plug-in petrol hybrids */
  { id: 'mhev-diesel-is-diesel', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzmhev1.html', price: 30000,
    listing: { make: 'Audi', model: 'A6', model_raw: 'A6 Avant 50 TDI quattro MHEV', year: 2020, mileage_km: 100000, asking_price: 30000, fuel: 'hybrid', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant', src: {} },
    comps: { ss: [...Array.from({ length: 10 }, (_, k) => ({ price: 29500 + k * 100, km: 95000 + k * 2000, year: 2020, url: ssUrl(k), title: 'Audi A6 Avant 50 TDI quattro', fuel: 'diesel', gear: 'automatic', engine_l: 3.0 })),
      ...Array.from({ length: 6 }, (_, k) => ({ price: 45000 + k * 100, km: 60000 + k * 2000, year: 2020, url: ssUrl(20 + k), title: 'Audi A6 55 TFSI e quattro plug-in', fuel: 'hybrid', gear: 'automatic', engine_l: 2.0 }))] },
    expect: v => [[/10 похожих/.test(v.basis) && /Рыночная/.test(v.verdict), 'compared with the 10 diesels (fair price), not with the 6 plug-in petrol hybrids', v.basis + ' | ' + v.verdict]] },
  /* the same real market on a phone (390 px): the screen was checked by eye on 20 Oct and these were broken */
  { id: 'ui-phone-real-a6', width: 390, url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzreal2.html', price: 22200, images: PHOTOS, photo: { ok: true, gen: 'C8', votes: ['C8', 'C8'] },
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro Premium', src: {} },
    comps: { ss: realItems(REAL_A6.ss, 'ss'), ee: realItems(REAL_A6.autoportaal, 'ee') },
    expect: v => [[!v.ui.narrow.length, 'a note without an icon ("seller data unavailable", "no obvious pros") spans the row, not one word per line', v.ui.narrow],
      [!v.ui.nearClip, 'the closest-listings table fits the phone (the "vs yours" column is not cut off)', v.ui.nearClip],
      [!v.ui.pageScroll, 'the page does not scroll sideways', v.ui.pageScroll],
      [!v.ui.planOverlap, 'the labels of the negotiation scale do not overlap', v.ui.planOverlap],
      [new Set(v.ui.names).size === v.ui.names.length && /C8/.test(v.ui.names[0] || ''), 'the markets chart shows each country once, the C8 pool the verdict is based on first', v.ui.names],
      [/^Распределение цен C8/i.test(v.hist), 'the price distribution opens on the C8 cars the verdict is based on, not on all bodies in Latvia', v.hist.slice(0, 80)],
      [!/Proline/.test(v.life), 'a 2.0 with almost the same mileage is not shown as "possibly the same car" (this one is a 3.0)', v.life.slice(0, 300)],
      [/Справедливый диапазон 25 650–36 850 €/.test(v.body) && /от 25 650 € до 36 850 €/.test(v.basis), 'the fair range is the same rounded figures in the tile and in the verdict', (v.body.match(/Справедливый диапазон.{0,30}/) || [''])[0] + ' | ' + v.basis.slice(0, 160)]] },
  /* Lithuania refuses the server; the user opened the autoplius search for this car and pressed the CarScout bookmark: those ads (kept in this
     browser) are a Lithuanian market in the comparison, and the panel offers the bookmark for the sites that refused */
  { id: 'import-adds-lithuania', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzimp1.html', price: 15200, comps: { ss: items(20, 15500, 'ss') },
    imports: [{ source: 'autoplius.lt', region: 'LT', url: 'https://en.autoplius.lt/ads/used-cars/audi/a6', mk: 'audi', md: 'a6', items: Array.from({ length: 9 }, (_, k) => ({ price: 14000 + k * 150, km: 150000 + k * 3000, year: 2018, url: 'https://en.autoplius.lt/ads/audi-a6-' + (900 + k) + '.html', title: 'Audi A6 Avant 2.0 TDI', fuel: 'diesel', gear: 'automatic' })) },
      { source: 'autoplius.lt', region: 'LT', url: 'https://en.autoplius.lt/ads/used-cars/bmw/520', mk: 'bmw', md: '520', items: Array.from({ length: 9 }, (_, k) => ({ price: 30000, km: 90000, year: 2018, url: 'https://en.autoplius.lt/ads/bmw-' + k + '.html', title: 'BMW 520d', fuel: 'diesel', gear: 'automatic' })) }],
    expect: v => [[/Литва[^€]*9 объявл/.test(v.markets) && !/30 000 €/.test(v.markets), 'the 9 Audi A6 ads the user brought from autoplius are the Lithuanian market (the BMW search is not used for an Audi)', v.markets.slice(0, 400)],
      [v.region === 'Латвия' && /Рыночная цена/.test(v.verdict), 'the verdict is still based on Latvia (the car is on ss.lv)', v.region + ' | ' + v.verdict],
      [v.srcs.length > 0, 'the sources list says these ads were opened by the user', v.srcs]] },
  /* Europe comes from open data only: the medians per country are shown with their source, date and licence, and next to them how prices moved (Eurostat) */
  { id: 'europe-open-data', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzeu1.html', price: 15200, comps: { ss: items(20, 15500, 'ss'), D: items(40, 12000, 'as'), NL: items(12, 13000, 'as'), I: items(12, 11000, 'as'), EUR: items(90, 12500, 'as') },
    index: { ok: true, source: 'Eurostat', url: 'https://ec.europa.eu/eurostat/', months: Array.from({ length: 61 }, (_, k) => `${2021 + Math.floor((k + 10) / 12)}-${String((k + 10) % 12 + 1).padStart(2, '0')}`), series: { LV: Array.from({ length: 61 }, (_, k) => k === 60 ? 90 : k === 48 ? 100 : k === 24 ? 120 : k === 0 ? 75 : 95), EU: Array.from({ length: 61 }, (_, k) => k === 60 ? null : 100) } },
    expect: v => [[v.region === 'Латвия' && /20 похожих/.test(v.basis), 'an ss.lv car is judged by the Latvian market, Europe is only shown', v.region + ' | ' + v.basis],
      [/Европа, 8 стран/.test(v.markets) && /Германия/.test(v.markets) && /Нидерланды/.test(v.markets) && /Италия/.test(v.markets), 'the markets panel has the countries and Europe as a whole', v.markets.slice(0, 500)],
      [/Источник: EuroCarIndex \(CC BY 4\.0\)/.test(v.markets) && /28 дек/.test(v.markets) && /регистрация не учтены/.test(v.markets), 'the source, the licence and the date are named', v.markets.slice(0, 900)],
      [/Объявлений прочитано 20\b/i.test(v.body) && (v.body.match(/готовая статистика/g) || []).length === 1, 'only real ads are counted as read; the statistics are one line among the sources', (v.body.match(/Объявлений прочитано.{0,20}/i) || [''])[0]],
      [/за год −10,0% (0,0%|–) ≈ 17 200 €/.test(v.markets) && /за 3 года −25,0%/.test(v.markets) && /за 5 лет \+20,0%/.test(v.markets) && /Eurostat, 11\.2026/.test(v.markets), 'how prices moved: the change and what such a car cost then, from the Eurostat index', (v.markets.match(/Как менялись.{0,400}/) || [''])[0]],
      [v.compsAsked.length === 1 && /source=ss/.test(v.compsAsked[0]) && v.europeAsked.length === 1, 'one question to ss.lv and one to the open data, no other site', v.compsAsked.concat(v.europeAsked)],
      [!/AutoScout24|autoplius|autoportaal|auto24|закладк/i.test(v.body), 'no other car site is named', (v.body.match(/.{30}(AutoScout24|autoplius|autoportaal|auto24|закладк).{20}/i) || [])[0]]] },
  /* a car that is rare in Latvia: the verdict comes from the European figures, says so and stays approximate */
  { id: 'europe-rare-in-latvia', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzeu2.html', price: 7000, comps: { ss: items(2, 15500, 'ss'), D: items(40, 12000, 'as'), NL: items(12, 13000, 'as'), EUR: items(90, 12500, 'as') },
    expect: v => [[/Европ/.test(v.region + v.basis), 'with 2 similar ads in Latvia the comparison is with Europe and says so', v.region + ' | ' + v.basis],
      [/мало \(2\)/.test(v.notes) && /ввоз|доставк/i.test(v.notes), 'the notes say how few ads Latvia has and that import costs are not included', v.notes.slice(0, 600)],
      [!/Подозрительно/.test(v.verdict) && !v.fraud, 'a price far below Europe is not called suspicious', v.verdict],
      [/ориентировочно/i.test(v.verdict) && /середина цен 90 таких же машин/.test(v.basis) && /EuroCarIndex/.test(v.basis) && !/объявл\. в Европе|Показать эти/.test(v.basis), 'approximate, and the middle price of a source is not called similar ads', v.verdict + ' | ' + v.basis]] },
  /* the real market of the user's A6 C8 2018, 140 000 km, 22 200 €: Latvia has one C8 diesel (2019), Estonia several (45/50 TDI, some listed as "hybrid" = mild hybrid).
     The car is judged as a 2019 C8 against the C8 cars of Latvia and Estonia; the old C7 bodies are left out */
  { id: 'real-a6-c8-2018', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzreal1.html', price: 22200, images: PHOTOS, photo: { ok: true, gen: 'C8', votes: ['C8', 'C8'] },
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro Premium', src: {} },
    comps: { ss: realItems(REAL_A6.ss, 'ss'), ee: realItems(REAL_A6.autoportaal, 'ee') },
    expect: v => [[!/Оценка неточная/.test(v.verdict) && v.ring !== '—', 'a verdict is given for the real market', v.verdict],
      [/как 2019 год/.test(v.basis) && /C8/.test(v.basis), 'it is compared as a 2019 C8', v.basis],
      [/Латвии и соседних/.test(v.basis) || /Эстони/.test(v.basis), 'with C8 cars of Latvia and Estonia (Latvia alone has one)', v.basis],
      [/Ниже рынка|Рыночная/.test(v.verdict) && /ориентировочно/i.test(v.verdict), 'at 22 200 € a C8 with 140 000 km is below or at the market, approximate', v.verdict],
      [!/(13 850|7 990|12 790|14 950) €/.test(v.near), 'the old C7 ads are not among the closest listings', v.near.slice(0, 400)]] },
  /* the user's Audi A6 2018 (C8): Latvia has 1 car of that body and 6 old ones; Estonia has plenty of the new body. The comparison goes to Estonia, says why and stays approximate */
  { id: 'gen-few-in-latvia-neighbour-has-them', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgen3.html', price: 22200,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 3.0 TDI quattro Premium', src: {} },
    comps: { ss: [...genItems(6, 16300, 2017, 270000, 0), ...genItems(1, 24000, 2019, 120000, 20)], ee: genItems(10, 22600, 2019, 120000, 40).map(i => ({ ...i, url: 'https://www.autoportaal.ee/auto/a6-' + i.price })) },
    expect: v => [[!/Оценка неточная/.test(v.verdict), 'the verdict is given (not "inexact estimate"): 10 cars of the same body exist in Estonia', v.verdict],
      [/11 похожих/.test(v.basis) && /Латвии и соседних/.test(v.basis) && /Эстония 10/.test(v.notes), 'it says it was compared with the 11 C8 ads of Latvia and Estonia (10 of them in Estonia)', v.basis + ' | ' + v.notes],
      [/ориентировочно/i.test(v.verdict) && /соседн/.test(v.notes), 'it is marked approximate and the notes say another country is used and why', v.verdict + ' | ' + v.notes],
      [/поколения \(C8\) в Латвии мало \(1\)/.test(v.notes), 'the notes name the generation and how few there are in Latvia', v.notes]] },
  { id: 'gen-few-everywhere-stays-unsure', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgen4.html', price: 22200,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 3.0 TDI quattro Premium', src: {} },
    comps: { ss: [...genItems(6, 16300, 2017, 270000, 0), ...genItems(1, 24000, 2019, 120000, 20)], ee: genItems(4, 22600, 2019, 120000, 40).map(i => ({ ...i, url: 'https://www.autoportaal.ee/auto/b6-' + i.price })) },
    expect: v => [[/Оценка неточная/.test(v.verdict), 'only 5 cars of that body in Latvia and Estonia together (less than 6): nothing changes, still "inexact estimate"', v.verdict]] },
  /* a car of a definite new generation is compared with that generation only: ads that name the old code are left out */
  { id: 'gen-definite', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgen2.html', price: 27000,
    listing: { make: 'Audi', model: 'A6', year: 2019, mileage_km: 90000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 2.0, description: 'Audi A6 Avant 2.0 TDI', src: {} },
    comps: { ss: [...Array.from({ length: 6 }, (_, k) => ({ price: 15000 + k * 100, km: 250000 + k * 3000, year: 2018, url: ssUrl(k), title: 'Audi A6 C7 Avant 2.0 TDI', fuel: 'diesel', gear: 'automatic' })), ...Array.from({ length: 6 }, (_, k) => ({ price: 26800 + k * 100, km: 80000 + k * 4000, year: 2019, url: ssUrl(20 + k), title: 'Audi A6 Avant 2.0 TDI', fuel: 'diesel', gear: 'automatic' }))] },
    expect: v => [[/6 похожих/.test(v.basis), 'a 2019 A6 (new body) is compared with the 6 new-body ads, the 6 that name the old C7 are left out', v.basis], [/Рыночная цена/.test(v.verdict), 'and at the new-body price it is a fair price', v.verdict]] },
  /* the car the user reported: a 2018 A6 of the NEW body (C8, 140 000 km) found only one ad of its own generation, the rest are old-body cars with twice the
     mileage. Three doubts at once: no verdict, no score and no percentage */
  { id: 'unsure-wrong-generation', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzunsure.html', price: 22200,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 50 TDI quattro Premium', src: {} },
    comps: { ss: [...Array.from({ length: 6 }, (_, k) => ({ price: 16300 + k * 400, km: 270000 + k * 4000, year: 2017, url: ssUrl(k), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' })), { price: 24000, km: 60000, year: 2019, url: ssUrl(20), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' }] },
    expect: v => [[/Оценка неточная/.test(v.verdict) && !/Сильно выше рынка|Выше рынка|Ниже рынка|Рыночная цена/.test(v.verdict), 'with the wrong generation, other mileage and few ads there is no verdict, only "inexact estimate"', v.verdict],
      [v.ring === '–' || /^–/.test(v.ring), 'and no score is shown', v.ring],
      [/Почему оценка неточная/.test(v.basis) && /поколение/.test(v.basis) && /пробег сравниваемых машин/.test(v.basis), 'and the basis lists the reasons (generation, mileage)', v.basis]] },
  /* only the bare "year of a generation change" plus few ads stays an approximate verdict, not an unsure one: nothing shows other cars were compared */
  { id: 'approx-not-unsure', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzapprox.html', price: 21000, comps: { ss: items(6, 15500, 'ss') },
    expect: v => [[/ориентировочно/i.test(v.verdict) && !/Оценка неточная/.test(v.verdict), 'a change year with few ads is "approximate" and keeps its verdict', v.verdict]] },
  /* the photos: only when the year is unclear (first year of a new body) and the ad does not say which body it is. The answer of the neural network is a hint:
     it settles the generation, the verdict stays "approximate" and says it was a photo that decided */
  { id: 'photo-settles-generation', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto1.html', price: 27000, images: PHOTOS, photo: { ok: true, gen: 'C8', votes: ['C8', 'C8'] },
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[v.photoAsked.length === 1 && /gens=C7%7E2011%7CC8%7E2018/.test(v.photoAsked[0]) && /year=2018/.test(v.photoAsked[0]), 'the photos are asked about the two neighbouring generations (C7 / C8) of a 2018 A6', v.photoAsked],
      [/8 похожих/.test(v.basis), 'with C8 settled by the photos the car is compared with the 8 new-body ads, not all 16', v.basis],
      [/по фото|нейросет/.test(v.basis) && /ориентировочно/i.test(v.verdict), 'and the verdict is marked approximate, saying a neural network decided from photos', v.verdict + ' | ' + v.basis],
      [/Рыночная цена/.test(v.verdict), 'at the new-body price the car is a fair price (it was "far above market" against the old body)', v.verdict]] },
  { id: 'photo-up-to-four', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto4.html', price: 27000, images: PHOTOS5, photo: { ok: true, gen: 'C8', votes: ['C8', 'unknown', 'C8', 'C8'] },
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[v.photoAsked.length === 1 && /img=/.test(v.photoAsked[0]) && /img2=/.test(v.photoAsked[0]) && /img3=/.test(v.photoAsked[0]) && /img4=/.test(v.photoAsked[0]) && !/img5=/.test(v.photoAsked[0]), 'with five photos in the ad the first four are sent (more votes, a surer answer), not five', v.photoAsked]] },
  { id: 'photo-unclear', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto2.html', price: 27000, images: PHOTOS, photo: { ok: true, gen: null, votes: ['C7', 'C8'] },
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[v.photoAsked.length === 1, 'asked once', v.photoAsked], [/16 похожих/.test(v.basis) && /поколение \(кузов\) модели определено не полностью/.test(v.basis) && !/по фото/.test(v.basis), 'the photos disagree: nothing is settled, the comparison is as before and says the generation is unclear', v.basis]] },
  { id: 'photo-unavailable', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto3.html', price: 27000, images: PHOTOS,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[v.photoAsked.length === 1 && /16 похожих/.test(v.basis) && v.verdict.length > 0, 'the AI is not available (no_ai): the analysis goes on exactly as without it', v.basis]] },
  { id: 'photo-answer-outside-options', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto4.html', price: 27000, images: PHOTOS, photo: { ok: true, gen: 'C6', votes: ['C6', 'C6'] },
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[/16 похожих/.test(v.basis) && !/по фото/.test(v.basis), 'a generation that was not one of the two offered is ignored', v.basis]] },
  { id: 'photo-not-asked-when-clear', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto5.html', price: 27000, images: PHOTOS,
    listing: { make: 'Audi', model: 'A6', year: 2019, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[v.photoAsked.length === 0, 'a 2019 A6 is clearly the new body: the photos are not asked about', v.photoAsked]] },
  { id: 'photo-not-asked-when-ad-says', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto6.html', price: 27000, images: PHOTOS,
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[v.photoAsked.length === 0, 'the ad itself names C8: the photos are not asked about', v.photoAsked]] },
  /* the photos of the ad can be paged through in the car card: all are listed, the counter follows the arrow, the browser loads them one by one straight from the
     site (the worker is not asked for photos), and a site that refuses them is served through the worker */
  { id: 'photo-gallery', gallery: true, url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgal01.html', price: 15200, images: PHOTOS5, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[v.gal && v.gal.n === 5, 'all five photos of the ad are in the card gallery', JSON.stringify(v.gal)],
      [v.gal && v.gal.cnt === '1 / 5' && v.gal.prevOff, 'it opens on photo 1 of 5 and "previous" is off', JSON.stringify(v.gal)],
      
      [v.pxReq === 0, 'the worker is not asked for any photo: they come straight from the site', v.pxReq],
      [v.gal2 && v.gal2.cnt === '2 / 5' && !v.gal2.prevOff, 'the arrow moves to photo 2 of 5', JSON.stringify(v.gal2)]] },
  /* the browser itself decides how far ahead a lazy photo is loaded (a few screens), so this is checked on a long gallery */
  { id: 'photo-gallery-long', gallery: true, url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgal03.html', price: 15200, images: Array.from({ length: 24 }, (_, k) => `https://i.ss.com/gallery/6/1/b${k}.800.jpg`), comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[v.gal && v.gal.n === 24 && v.imgReq < 24, 'the photos load as they come into view, not all at once', v.imgReq + ' of 24 requested before any swipe']] },
  /* 28 Dec 2026: ss.lv keeps the page of an ad open long after it left the lists; such a link was analysed as a car on sale */
  { id: 'lv-expired', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzexp1.html', price: 15200, extra: { expired: '2026-11-07' }, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[/снято со списков ss\.lv/.test(v.notes) && /снято со списков ss\.lv/.test(v.life), 'a link of an ad that left the lists: the page says it is probably sold, in the notes and in the ad history', v.notes.slice(0, 300) + ' | ' + v.life.slice(0, 300)],
      [/рынк|справедлив/i.test(v.verdict), 'and the price is still analysed', v.verdict]] },
  /* 28 Dec 2026: the browser may give an animation frame a time slightly before the start; the counting price then flashed as "-1 764 EUR" */
  { id: 'count-up', lateClock: true, url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzcnt1.html', price: 15200, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[Array.isArray(v.neg) && !v.neg.length, 'the counting price never flashes a negative number', JSON.stringify(v.neg)]] },
  { id: 'ee-from-memory', url: 'https://autoportaal.ee/et/kasutatud-autod/136048', price: 15200, extra: { fromMemory: '2026-12-20' }, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[/данные взяты из списка/.test(v.notes), 'an autoportaal.ee ad the site does not open: the page says the facts come from a list and from what day', v.notes.slice(0, 300)]] },
  { id: 'photo-gallery-refused', gallery: true, refuse: true, url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzgal02.html', price: 15200, images: PHOTOS5, comps: { ss: items(20, 15500, 'ss'), D: items(20, 12000, 'as') },
    expect: v => [[v.gal && v.gal.n === 5, 'a site that refuses the photos: all five stay in the gallery (served through the worker)', JSON.stringify(v.gal)],
      [v.pxReq >= 1, 'the refused photos are asked from the worker', v.pxReq],
      [v.gal2 && v.gal2.cnt === '2 / 5', 'and the arrow still works', JSON.stringify(v.gal2)]] },
  { id: 'photo-not-asked-without-photos', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzphoto7.html', price: 27000, images: ['https://i.ss.com/gallery/6/1/only1.800.jpg'],
    listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 70000, asking_price: 27000, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 Avant 3.0 TDI quattro', src: {} },
    comps: { ss: [...genItems(8, 16000, 2017, 250000, 0), ...genItems(8, 27000, 2019, 60000, 20)] },
    expect: v => [[v.photoAsked.length === 0, 'with one photo only nothing is asked (two photos are needed to agree)', v.photoAsked]] },
  /* the Tiguan the user reported: only 5 ads of the same trim (R-Line) and their mileage is three times this car's, while the other 10 ads of the same engine fit it.
     The wider group is the better comparison; the trim is named in a note and the verdict is marked approximate (the R-Line premium is not in the figure) */
  { id: 'trim-wide-when-mileage-off', url: 'https://www.ss.com/msg/ru/transport/cars/volkswagen/tiguan/zztig1.html', price: 25000, listing: TIGUAN,
    comps: { ss: [...tig(5, 21500, 185000, 'Volkswagen Tiguan R-Line 2.0 TDI', 0), ...tig(10, 26000, 55000, 'Volkswagen Tiguan 2.0 TDI', 20)] },
    expect: v => [[/15 похожих/.test(v.basis), 'the car is compared with all 15 ads, not the 5 R-Line ads with 3 times the mileage', v.basis],
      [/всеми комплектациями/.test(v.notes) && /R-Line/.test(v.notes), 'a note says it: few R-Line ads with other mileage, so all trims are compared', v.notes],
      [!/Оценка неточная/.test(v.verdict) && /ориентировочно/i.test(v.verdict) && /комплектация \(R-Line\)/.test(v.basis), 'the verdict is not "inexact", only approximate, and names the trim as a reason', v.verdict + ' | ' + v.basis]] },
  /* the Tiguan after that: all the ads of the market have 130-215 thousand km, this car 67 thousand. The generation is clear (2020 = the 2016-2023 body), so
     this is not a doubt about WHICH cars were compared, but only 5 ads are left (the same trim): too few for a price-mileage line, so the price is NOT
     corrected for mileage and the 11% "above" is the mileage speaking. No verdict, the reason says so (before the C5 report this case kept "above market"
     and claimed the price was corrected for mileage, which it was not) */
  { id: 'mileage-outlier-uncorrected-no-verdict', url: 'https://www.ss.com/msg/ru/transport/cars/volkswagen/tiguan/zztig3.html', price: 22900, listing: { ...TIGUAN, mileage_km: 67092, asking_price: 22900 },
    comps: { ss: [...tig(5, 20500, 190000, 'Volkswagen Tiguan R-Line 2.0 TDI', 0), ...tig(10, 21500, 150000, 'Volkswagen Tiguan 2.0 TDI', 20)] },
    expect: v => [[/Оценка неточная/.test(v.verdict) && /Пробег этой машины/.test(v.verdict), 'a low-mileage car among high-mileage ads and no mileage correction: "inexact estimate" with the mileage as the reason', v.verdict],
      [/НЕ поправлена на пробег/.test(v.basis) && !/другое поколение/.test(v.basis) && !/цена поправлена на пробег/.test(v.basis), 'the basis says plainly the price is not corrected for mileage, not "maybe another generation"', v.basis]] },
  /* the price-mileage line exists (12 ads with a clear fall of price with mileage): the price IS corrected for mileage, so the verdict stays, marked approximate */
  { id: 'mileage-outlier-corrected-keeps-verdict', url: 'https://www.ss.com/msg/ru/transport/cars/volkswagen/tiguan/zztig4.html', price: 20000, listing: { ...TIGUAN, mileage_km: 67092, asking_price: 20000 },
    comps: { ss: Array.from({ length: 12 }, (_, k) => ({ price: Math.round(16500 - k * 500 + (k % 2 ? 150 : -150)), km: 150000 + k * 10000, year: 2020, url: ssUrl(120 + k), title: 'Volkswagen Tiguan 2.0 TDI', fuel: 'diesel', gear: 'automatic', engine_l: 2.0 })) },
    expect: v => [[!/Оценка неточная/.test(v.verdict) && /ориентировочно/i.test(v.verdict), 'with a price-mileage line the low-mileage car keeps its verdict, marked approximate', v.verdict],
      [/цена поправлена на пробег/.test(v.basis) && !/НЕ поправлена/.test(v.basis), 'and the basis says the price is corrected for mileage', v.basis]] },
  /* the Citroen C5 the user reported: 2011, 58 thousand km, 6 500 EUR, while the six similar ads all have about 200 thousand km and cost 3 500-4 500.
     Six ads are too few to draw a price-mileage line, so the figure is a plain median and is NOT corrected for mileage: "above market" would be the
     mileage speaking, not the price. No verdict, and the page must not claim the price was corrected for mileage */
  { id: 'low-mileage-uncorrected-no-verdict', url: 'https://www.ss.com/msg/ru/transport/cars/citroen/c5/zzc5low.html', price: 6500,
    listing: { make: 'Citroen', model: 'C5', year: 2011, mileage_km: 57900, asking_price: 6500, fuel: 'petrol', gearbox: 'automatic', engine_l: 1.6, description: 'Citroen C5 1.6 automāts, tikai 58 000 km nobraukums', src: {} },
    comps: { ss: Array.from({ length: 6 }, (_, k) => ({ price: 3500 + k * 200, km: 200000, year: 2011, url: ssUrl(60 + k), title: 'Citroen C5 1.6 THP', fuel: 'petrol', gear: 'automatic', engine_l: 1.6 })) },
    expect: v => [[/Редкий пробег/.test(v.verdict) && !/Выше рынка|Оценка неточная/.test(v.verdict), 'a 15-year-old car with 58 thousand km (3.9 thousand a year) among ads with 200 thousand: "rare low mileage, worth a look", not "above market"', v.verdict],
      [/Балл показывает редкость пробега/.test(v.verdict) && /убедитесь, что пробег настоящий/.test(v.body) && /csdd\.lv/.test(v.body), 'the text says the score is about the mileage, and the page tells to check that the mileage is genuine (csdd.lv)', v.verdict],
      [/7[,.]9/.test(v.ring), 'the score is the rarity of the mileage (3.5 times fewer km than the ads: 7.9)', v.ring],
      [!/Предложить|предложение/.test(v.verdict), 'no counter-offer is built from cars of another mileage', v.verdict]] },
  /* the same old low-mileage car, but asked for more than double the typical price: not a "find" */
  { id: 'low-mileage-double-price-not-rare', url: 'https://www.ss.com/msg/ru/transport/cars/citroen/c5/zzc5dbl.html', price: 9500,
    listing: { make: 'Citroen', model: 'C5', year: 2011, mileage_km: 57900, asking_price: 9500, fuel: 'petrol', gearbox: 'automatic', engine_l: 1.6, description: 'Citroen C5 1.6 automāts', src: {} },
    comps: { ss: Array.from({ length: 6 }, (_, k) => ({ price: 3500 + k * 200, km: 200000, year: 2011, url: ssUrl(100 + k), title: 'Citroen C5 1.6 THP', fuel: 'petrol', gear: 'automatic', engine_l: 1.6 })) },
    expect: v => [[!/Редкий пробег/.test(v.verdict), 'more than double the typical price is not called a rare find', v.verdict]] },
  /* a young car (2020) with low mileage is not "rare for its age" */
  { id: 'young-low-mileage-not-rare', url: 'https://www.ss.com/msg/ru/transport/cars/volkswagen/tiguan/zztig5.html', price: 22900, listing: { ...TIGUAN, mileage_km: 30000, asking_price: 22900 },
    comps: { ss: [...tig(5, 20500, 190000, 'Volkswagen Tiguan R-Line 2.0 TDI', 0), ...tig(10, 21500, 150000, 'Volkswagen Tiguan 2.0 TDI', 20)] },
    expect: v => [[!/Редкий пробег/.test(v.verdict), 'a 6-year-old car is not "rare mileage for its age"', v.verdict]] },
  /* the same the other way round: a car with far more mileage than the ads, cheaper, and nothing corrects for it: not "below market" */
  { id: 'high-mileage-uncorrected-no-verdict', url: 'https://www.ss.com/msg/ru/transport/cars/citroen/c5/zzc5high.html', price: 2500,
    listing: { make: 'Citroen', model: 'C5', year: 2011, mileage_km: 380000, asking_price: 2500, fuel: 'petrol', gearbox: 'automatic', engine_l: 1.6, description: 'Citroen C5 1.6 automāts', src: {} },
    comps: { ss: Array.from({ length: 6 }, (_, k) => ({ price: 3500 + k * 200, km: 150000, year: 2011, url: ssUrl(80 + k), title: 'Citroen C5 1.6 THP', fuel: 'petrol', gear: 'automatic', engine_l: 1.6 })) },
    expect: v => [[/Оценка неточная/.test(v.verdict) && !/Ниже рынка|Подозрительно/.test(v.verdict), 'a car with far more mileage than the ads, no mileage correction: "inexact estimate", not "below market"', v.verdict]] },
  /* the same trim ads fit the mileage: they are used, and the page now SAYS the comparison is with that trim only */
  { id: 'trim-same-says-so', url: 'https://www.ss.com/msg/ru/transport/cars/volkswagen/tiguan/zztig2.html', price: 25000, listing: TIGUAN,
    comps: { ss: [...tig(6, 26500, 60000, 'Volkswagen Tiguan R-Line 2.0 TDI', 0), ...tig(10, 24000, 90000, 'Volkswagen Tiguan 2.0 TDI', 20)] },
    expect: v => [[/6 похожих/.test(v.basis), 'six R-Line ads with fitting mileage are used on their own', v.basis], [/только с той же комплектацией \(R-Line\): 6/.test(v.notes), 'and a note says "only with the same trim (R-Line): 6"', v.notes]] },
  /* any model, known or not: when the compared cars have twice the mileage the verdict says so */
  { id: 'km-mismatch', url: 'https://www.ss.com/msg/ru/transport/cars/audi/a5/zzkm1.html', price: 12000,
    listing: { make: 'Audi', model: 'A5', year: 2018, mileage_km: 90000, asking_price: 12000, fuel: 'diesel', gearbox: 'automatic', engine_l: 2.0, description: 'Audi A5 2.0 TDI', src: {} },
    comps: { ss: Array.from({ length: 12 }, (_, k) => ({ price: 11800 + k * 40, km: 250000 + k * 2000, year: 2018, url: ssUrl(k), title: 'Audi A5 2.0 TDI', fuel: 'diesel', gear: 'automatic' })) },
    expect: v => [[/ориентировочно/i.test(v.verdict) && /пробег найденных машин/.test(v.basis), 'compared cars with 2.8 times the mileage: the verdict is marked approximate and says why', v.verdict + ' | ' + v.basis]] },
];

/* a motorcycle on ss.lv (and the same for quad bikes): compared only with ss.lv motorcycles of the same model and engine size, car-only panels left out */
const motoItems = (n, mid, off) => Array.from({ length: n }, (_, k) => ({ price: Math.round(mid + (k - (n - 1) / 2) * 150), km: k % 3 ? 15000 + (k % 5) * 3000 : null, year: 2018 + (k % 3), cc: 998, model_raw: 'Crf 1000d', url: `https://www.ss.com/msg/ru/transport/moto-transport/motorcycles/honda/m${off + k}xyz.html`, title: 'Crf 1000d · Africa Twin' }));
SCEN.push({ id: 'moto-ss', url: 'https://www.ss.com/msg/ru/transport/moto-transport/motorcycles/honda/zzmoto1.html', price: 8700,
  listing: { make: 'Honda', model: 'Crf 1000d', year: 2019, mileage_km: 21000, asking_price: 8700, cc: 998, vtype: 'moto', fuel: null, description: 'Pārdod Africa Twin, nobraukums 21000', src: {} },
  comps: { ss: motoItems(14, 9600, 0), D: items(20, 12000, 'as') }, ssExtra: { vtype: 'moto', matchBy: 'model' },
  expect: v => { const ss = v.compsAsked.filter(q => /source=ss\b/.test(q)); return [
    [ss.length === 1 && /vtype=moto/.test(ss[0]) && /ccm=998/.test(ss[0]), 'motorcycle: ss.lv is asked for motorcycles with the engine size', JSON.stringify(ss)],
    [v.compsAsked.length === 1, 'motorcycle: no car sites are asked (AutoScout24, autoplius, ...)', JSON.stringify(v.compsAsked)],
    [/ниже рынка|выгодн|дешевле/i.test(v.verdict), 'motorcycle 8 700 € against ~9 600 €: below the market', v.verdict],
    [/мотоциклами той же модели/.test(v.notes) && /998/.test(v.notes) && /похожими мотоциклами/.test(v.msg), 'motorcycle: the notes say it was compared with the same model and engine size, the seller message says motorcycles', v.notes.slice(0, 400) + ' | ' + v.msg],
    [!v.panels.some(id => /^(a-weak|a-trims|a-flags|a-checks)$/.test(id)) && !/k-lv/.test(v.calc), 'motorcycle: car-only panels (weak points, trims, car checks, import calculator) are not shown', v.panels.join(',') + ' ' + v.calc],
    [!v.photoAsked.length, 'motorcycle: no car generation photo check', v.photoAsked.join(' ')]]; } });

/* what /api/europe would answer for the lists of a scenario: the median and the middle half; fewer than 5 cars are never published */
const europe = (c) => { const q = (a, k) => a[Math.min(a.length - 1, Math.floor(a.length * k))], rows = [['D', 'DE'], ['NL', 'NL'], ['B', 'BE'], ['F', 'FR'], ['I', 'IT'], ['EUR', 'EU']].filter(x => ((c || {})[x[0]] || []).length >= 5).map(([k, cc]) => { const p = c[k].map(i => i.price).sort((a, b) => a - b), km = c[k].map(i => i.km).sort((a, b) => a - b); return { cc, n: p.length, dealers: p.length, p25: p.length >= 10 ? q(p, 0.25) : null, median: q(p, 0.5), p75: p.length >= 10 ? q(p, 0.75) : null, km: q(km, 0.5), firm: p.length >= 30, yf: 2018, yt: 2018, fuel: 'diesel', kmBand: '100-150k', widened: [], url: 'https://eurocarindex.com/en/prices/audi/a6/' }; });
  return rows.length ? { ok: true, source: 'EuroCarIndex', licence: 'CC BY 4.0', name: 'Audi A6', date: '2026-12-28', url: 'https://eurocarindex.com/en/prices/audi/a6/', rows } : { ok: false, error: 'not_found' }; };
const b = await chromium.launch(process.env.PW_EXEC ? { executablePath: process.env.PW_EXEC } : {});
const errs = [];
for (const sc of SCEN) {
  const ctx = await b.newContext({ viewport: { width: sc.width || 1280, height: 900 }, isMobile: (sc.width || 1280) < 500, hasTouch: (sc.width || 1280) < 500 }); const pg = await ctx.newPage();
  pg.on('pageerror', e => errs.push(sc.id + ': ' + e.message));
  const photoAsked = [], imgReq = [], pxReq = [], compsAsked = [], europeAsked = [];
  await pg.route('**/*', async r => {
    const u = r.request().url();
    /* the photos of the test ads: a 1x1 picture, counted; "refuse" = the site does not give its photos to another page */
    if (/^https:\/\/i\.ss\.com\//.test(u)) { imgReq.push(u); return sc.refuse ? r.abort() : r.fulfill({ status: 200, headers: { 'content-type': 'image/png' }, body: PNG1 }); }
    /* (the small .th2 pictures are the "same car elsewhere" photo search, which has always gone through the worker: not the gallery) */
    if (u.startsWith(API + '/api/img')) { if (!/\.th2\.jpg/.test(decodeURIComponent(u))) pxReq.push(u); return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'image/png' }, body: PNG1 }); }
    if (u.startsWith(API)) {
      const x = new URL(u); let body = { ok: true, version: 'test' };
      if (x.pathname === '/api/listing') body = { ok: true, ...(sc.extra || {}), images: sc.images, title: 'Audi A6 Avant', source: sc.listing ? new URL(sc.url).hostname : sc.cc ? 'autoscout24' : 'ss', parser: sc.listing ? 'auto24' : undefined, listing: sc.listing || { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: sc.price, fuel: 'diesel', gearbox: 'automatic', engine_l: 2.0, description: sc.desc || 'Audi A6 Avant 2.0 TDI', src: {} } };
      else if (x.pathname === '/api/import') body = sc.imp || { ok: false, error: 'test' };
      else if (x.pathname === '/api/photogen') { photoAsked.push(x.searchParams.toString()); body = sc.photo || { ok: false, error: 'no_ai' }; }
      else if (x.pathname === '/api/europe') { europeAsked.push(x.searchParams.toString()); body = europe(sc.comps); }
      else if (x.pathname === '/api/priceindex') body = sc.index || { ok: false, error: 'test' };
      else if (x.pathname === '/api/comps') { compsAsked.push(x.searchParams.toString()); const s = x.searchParams.get('source'), cy = x.searchParams.get('cy'); const its = s === 'ss' ? sc.comps.ss : s === 'as24' ? sc.comps[cy] : s === 'autoportaal' ? sc.comps.ee : s === 'auto24' ? sc.comps['a24' + String(x.searchParams.get('cc')).toLowerCase()] : s === 'autogidas' ? sc.comps.ag : null; body = its ? Object.assign({ ok: true, items: its }, s === 'ss' && sc.ssExtra || {}) : { ok: false, error: 'blocked', searchUrl: sc.blockedSearch && s === 'autoplius' ? 'https://en.autoplius.lt/ads/used-cars/audi/a6' : undefined }; }
      else if (x.pathname !== '/') body = { ok: false, error: 'test' };
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }
    /* the text recognition of the photos (Tesseract from jsdelivr) reads them through the worker on purpose: kept out of the gallery scenarios, they count the gallery's own requests */
    if (sc.gallery && /cdn\.jsdelivr\.net/.test(u)) return r.abort();
    if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
    return r.continue();
  });
  if (sc.lateClock) await pg.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = f => raf(t => f(t - 300)); window.__neg = [];
    new MutationObserver(l => l.forEach(m => { const x = (m.target.textContent || '').trim(); if (/^[-−]\d[\d\s.,]*€$/.test(x)) window.__neg.push(x); })).observe(document, { subtree: true, childList: true, characterData: true }); });
  const more = [['ee', 'EE', 'autoportaal.ee'], ['a24ee', 'EE', 'auto24.ee'], ['a24lv', 'LV', 'auto24.lv']].filter(x => (sc.comps || {})[x[0]]).map(x => ({ source: x[2], region: x[1], url: 'https://' + x[2] + '/' + x[0], mk: 'audi', md: 'a6', items: sc.comps[x[0]] }));
  if (more.length) sc.imports = [...(sc.imports || []), ...more];
  if (sc.imports) await pg.addInitScript(a => { try { localStorage.setItem('carscout_imports', JSON.stringify(a.map(x => ({ ...x, at: Date.now() - 3600e3 })))); } catch (e) { } }, sc.imports);
  await pg.addInitScript(() => { try { localStorage.setItem('carscout_lang', 'ru'); localStorage.setItem('carscout_api', 'https://carscout.pmax70095.workers.dev'); } catch (e) { } });
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now()));
  await pg.waitForTimeout(800);
  await pg.fill('#f-url', sc.url); await pg.click('#btn-go');
  const okV = await pg.waitForSelector('#a-verdict', { timeout: 30000 }).then(() => true, () => false);
  if (!okV) { check(false, sc.id + ': analysis opens', 'no verdict panel'); await ctx.close(); continue; }
  await pg.waitForTimeout(800);
  const t = async (sel, n = 2000) => pg.$eval(sel, (e, n) => (e.value != null && e.tagName === 'TEXTAREA' ? e.value : e.innerText).replace(/\s+/g, ' ').slice(0, n), n).catch(() => '');
  const v = { photoAsked, ring: await t('#a-verdict .ring', 40), verdict: await t('#a-verdict .vk', 200) + ' ' + await t('#a-verdict .vd', 300), region: await t('#a-verdict .am', 60), basis: await t('#a-verdict .vbase', 500), notes: await t('#a-car .anotes', 3000), fraud: await t('#a-fraud', 200), near: await t('#a-near', 3000),
    msg: await t('#msg-text', 400), msgLang: await pg.$eval('#msg-lang', e => e.value).catch(() => ''), calc: await pg.$$eval('#k-lv,#k-de', e => e.map(x => x.id + '=' + x.value).join(' ')).catch(() => ''), checks: await pg.$eval('#a-checks', e => e.textContent.replace(/\s+/g, ' ')).catch(() => '') };
  v.region = v.region.split('·')[0].trim();
  v.markets = await t('#a-markets', 2500); v.srcs = await pg.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').match(/открыто вами[^)]*\)[^.]{0,40}/g) || []);
  v.life = await t('#a-life', 2000); v.hist = await t('#a-hist', 300); v.body = await pg.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  /* the photo gallery of the car card: what is in it, what was loaded, and one step of the arrow */
  const galRead = () => pg.evaluate(() => { const ph = document.querySelector('#a-car .ph'), g = ph && ph.querySelector('.gal'); return g ? { n: g.querySelectorAll('img').length, cnt: (ph.querySelector('.cnt') || {}).textContent || '', prevOff: !!(ph.querySelector('.gnav.prev') || {}).disabled, next: !!ph.querySelector('.gnav.next:not([hidden])') } : null; });
  v.neg = await pg.evaluate(() => window.__neg || null); v.gal = await galRead(); v.imgReq = imgReq.length; v.pxReq = pxReq.length; v.compsAsked = compsAsked; v.europeAsked = europeAsked;
  v.panels = await pg.$$eval('#out section[id]', e => e.map(x => x.id)).catch(() => []);
  if (sc.gallery && v.gal && v.gal.next) { await pg.click('#a-car .gnav.next'); await pg.waitForTimeout(1200); v.gal2 = await galRead(); v.pxReq = pxReq.length; }
  /* layout: things that looked broken on a phone (a note squeezed into the icon column, a clipped table column, overlapping labels, the same country twice) */
  v.ui = await pg.evaluate(() => {
    const box = e => e.getBoundingClientRect(), over = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const narrow = [...document.querySelectorAll('.ls li > .rn')].filter(e => box(e).width > 0 && box(e).width < 120).map(e => e.textContent.slice(0, 40));
    const sc = document.querySelector('#a-near .scroll'), tb = sc && sc.querySelector('table');
    const nearClip = !!(sc && tb && tb.scrollWidth > sc.clientWidth + 2);
    const pt = [...document.querySelectorAll('#a-plan svg text')].map(box); let planOverlap = false;
    for (let i = 0; i < pt.length; i++) for (let j = i + 1; j < pt.length; j++) if (over(pt[i], pt[j])) planOverlap = true;
    const names = [...document.querySelectorAll('#a-markets svg text.tv')].map(e => e.textContent).filter(t => !/€/.test(t));
    return { narrow, nearClip, planOverlap, names, pageScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 };
  });
  for (const [cond, what, detail] of sc.expect(v)) check(cond, sc.id + ': ' + what, detail);
  await ctx.close();
}

/* the CarScout bookmark end to end: on a (fake) autoplius search page the bookmark opens a CarScout tab, the page is passed to it, read by
   /api/import and the car being checked is checked again with those Lithuanian ads */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const posted = [];
  const lt = Array.from({ length: 8 }, (_, k) => ({ price: 14500 + k * 100, km: 150000 + k * 2000, year: 2018, url: 'https://en.autoplius.lt/ads/audi-a6-' + (700 + k) + '.html', title: 'Audi A6 Avant 2.0 TDI', fuel: 'diesel', gear: 'automatic' }));
  await ctx.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith('https://en.autoplius.lt/')) return r.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: '<html><head><title>Audi A6 | autoplius.lt</title></head><body><h1>Audi A6</h1>' + 'ad '.repeat(100) + '</body></html>' });
    if (u.startsWith(API)) {
      const x = new URL(u); let body = { ok: true, version: 'test' };
      if (x.pathname === '/api/import') { posted.push(JSON.parse(r.request().postData() || '{}')); body = { ok: true, kind: 'list', source: 'autoplius.lt', region: 'LT', url: 'https://en.autoplius.lt/ads/used-cars/audi/a6', items: lt }; }
      else if (x.pathname === '/api/listing') body = { ok: true, title: 'Audi A6 Avant', source: 'www.ss.com', listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 15200, fuel: 'diesel', gearbox: 'automatic', src: {} } };
      else if (x.pathname === '/api/comps') body = x.searchParams.get('source') === 'ss' ? { ok: true, items: items(20, 15500, 'ss') } : x.searchParams.get('source') === 'autoplius' ? { ok: false, error: 'blocked', searchUrl: 'https://en.autoplius.lt/ads/used-cars/audi/a6' } : { ok: false, error: 'blocked' };
      else if (x.pathname !== '/') body = { ok: false, error: 'test' };
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }
    if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
    return r.continue();
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('carscout_lang', 'ru'); localStorage.setItem('carscout_api', 'https://carscout.pmax70095.workers.dev'); } catch (e) { } });
  const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push('bookmark: ' + e.message));
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(800);
  await pg.fill('#f-url', 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzbmk1.html'); await pg.click('#btn-go');
  await pg.waitForSelector('#a-verdict', { timeout: 30000 }).catch(() => null); await pg.waitForTimeout(500);
  const btn = await pg.$('#a-markets [data-act="imp-open"]');
  check(!btn, 'bookmark: it is no longer offered in the app', !!btn);
  const code = await pg.evaluate(() => decodeURIComponent(window.__carscout.bmkCode().slice(11)));
  if (btn) { const [tab] = await Promise.all([ctx.waitForEvent('page'), btn.click()]); await tab.close(); }
  const ap = await ctx.newPage(); await ap.goto('https://en.autoplius.lt/ads/used-cars/audi/a6');
  const [cs] = await Promise.all([ctx.waitForEvent('page'), ap.evaluate(code)]);
  cs.on('pageerror', e => errs.push('bookmark tab: ' + e.message));
  await cs.waitForTimeout(2500);
  check(posted.length === 1 && posted[0].url === 'https://en.autoplius.lt/ads/used-cars/audi/a6' && /<h1>Audi A6<\/h1>/.test(posted[0].html || ''), 'bookmark: the page the user sees (its address and its HTML) is passed to the new CarScout tab and sent for reading', posted.map(p => p.url));
  const fake = await cs.evaluate(() => new Promise(res => { window.postMessage({ type: 'carscout-page', url: 'https://evil.example/x', html: '<html>' + 'x'.repeat(300) + '</html>' }, '*'); setTimeout(() => res(true), 800); }));
  check(fake && posted.length === 1, 'bookmark: a page from any other site (or the app itself) is ignored', posted.length);
  await ctx.close();
}

/* the same bookmark on an AD page of the sites AutoUncle links to (pkw.de, kleinanzeigen.de, an autouncle.de ad in English): the page is sent for reading and the car is checked
   like a pasted link, against the German market */
for (const site of [{ name: 'pkw.de', url: 'https://suche.pkw.de/fahrzeuge/details/221549664545189598?au_advert_id=420885525&utm_medium=referral' },
  { name: 'kleinanzeigen.de', url: 'https://www.kleinanzeigen.de/s-anzeige/audi-a6-c8-avant/3521863432-216-6266?au_advert_id=422984715' },
  { name: 'autouncle.de (English page)', url: 'https://www.autouncle.de/en/d/228940901-used-2019-audi-a6-s-line-272-bhp' }]) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const posted = [], u0 = new URL(site.url);
  const car = { make: 'Audi', model: 'A6', year: 2019, mileage_km: 165700, asking_price: 19990, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, power_kw: 200, country: 'DE', place: 'Bergisch Gladbach, DE', description: 'Audi A6 Avant 3.0 TDI', src: {} };
  await ctx.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith(u0.origin + '/')) return r.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: '<html><head><title>Audi A6 Avant</title></head><body><h1>Audi A6 Avant</h1>' + 'ad '.repeat(100) + '</body></html>' });
    if (u.startsWith(API)) {
      const x = new URL(u); let body = { ok: true, version: 'test' };
      if (x.pathname === '/api/import') { posted.push(JSON.parse(r.request().postData() || '{}')); body = { ok: true, kind: 'ad', source: u0.hostname, region: 'DE', parser: 'test', title: 'Audi A6 Avant', listing: car, image: null, images: [], hints: {} }; }
      else if (x.pathname === '/api/comps') { const s = x.searchParams.get('source'); body = s === 'ss' ? { ok: true, items: items(20, 25500, 'ss') } : { ok: false, error: 'blocked' }; }
      else if (x.pathname === '/api/europe') body = europe({ D: items(20, 21000, 'as') });
      else if (x.pathname !== '/') body = { ok: false, error: 'test' };
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }
    if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
    return r.continue();
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('carscout_lang', 'ru'); localStorage.setItem('carscout_api', 'https://carscout.pmax70095.workers.dev'); } catch (e) { } });
  const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push('bookmark ad ' + site.name + ': ' + e.message));
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(800);
  const code = await pg.evaluate(() => decodeURIComponent(window.__carscout.bmkCode().slice(11)));
  const ap = await ctx.newPage(); await ap.goto(site.url);
  const [cs] = await Promise.all([ctx.waitForEvent('page'), ap.evaluate(code)]);
  cs.on('pageerror', e => errs.push('bookmark ad tab ' + site.name + ': ' + e.message));
  const okV = await cs.waitForSelector('#a-verdict', { timeout: 40000 }).then(() => true, () => false); await cs.waitForTimeout(500);
  const reg = await cs.$eval('#a-verdict .am', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
  const bas = await cs.$eval('#a-verdict .vbase', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
  check(posted.length === 1 && posted[0].url === site.url && /<h1>Audi A6 Avant<\/h1>/.test(posted[0].html || ''), `bookmark on a ${site.name} ad: the page the user sees (address and HTML) is sent for reading`, posted.map(p => p.url));
  check(okV && /^Германия/.test(reg) && /таких же машин [^€]*в Германии, источник EuroCarIndex/.test(bas) && /В Латвии похожие стоят около/.test(bas), `bookmark on a ${site.name} ad: the car is checked like a pasted link, against the German market`, reg + ' | ' + bas.slice(0, 200));
  await ctx.close();
}

/* links: the app names only the sites whose links it reads; any other site is said to be unreadable at once, and after a failed check a screenshot is asked for */
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push('links: ' + e.message));
  await pg.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith(API)) { const x = new URL(u); const ss = /ss\.com/.test(x.searchParams.get('url') || '');
      const body = x.pathname === '/' ? { ok: true, version: 'test' } : x.pathname === '/api/listing' ? (ss ? { ok: true, title: 'Audi A6 Avant', source: 'www.ss.com', listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 15200, fuel: 'diesel', gearbox: 'automatic', src: {} } } : { ok: false, error: 'blocked' })
        : x.pathname === '/api/comps' && x.searchParams.get('source') === 'ss' ? { ok: true, items: items(20, 15500, 'ss') } : { ok: false, error: 'blocked', searchUrl: 'https://en.autoplius.lt/ads/used-cars/audi/a6' };
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
    if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
    return r.continue();
  });
  await pg.addInitScript(() => { try { localStorage.setItem('carscout_lang', 'ru'); localStorage.setItem('carscout_api', 'https://carscout.pmax70095.workers.dev'); } catch (e) { } });
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(800);
  const visible = await pg.evaluate(() => document.body.innerText);
  check(!/autoplius|autogidas|auto24|otomoto|mobile\.de|autoscout|autoportaal/i.test(visible) && !/autoplius|otomoto|autoscout|autoportaal/i.test(await pg.evaluate(() => [...document.querySelectorAll('[data-ru]')].map(e => e.getAttribute('data-ru')).join(' '))), 'links: the opened app does not name sites that cannot be read', (visible.match(/.{20}(autoplius|autogidas|auto24|otomoto|mobile\.de|autoscout|autoportaal).{20}/i) || [])[0]);
  const notes = await pg.evaluate(() => ['https://www.ss.com/msg/ru/transport/cars/audi/a6/abcde.html', 'https://ss.lv/msg/ru/transport/cars/audi/a6/abcde.html', 'https://m.ss.lv/msg/lv/transport/cars/audi/a6/abcde.html', 'https://suchen.mobile.de/fahrzeuge/details.html?id=1', 'https://autoplius.lt/skelbimai/audi-a6-1.html', 'https://www.autoscout24.it/annunci/x-7b8288ad-32aa-4243-ac68-26c1d325cebe', 'https://autoportaal.ee/ru/poderzhannye-avtomobili/1'].map(u => window.__carscout.linkNote(u)));
  check(notes.slice(0, 3).every(n => n === '') && notes.slice(3).every(n => /проверить нельзя/.test(n) && /скриншот/.test(n)), 'links: ss.lv passes, other sites are named as unreadable with the way out', notes);
  /* the text recognised from screenshots of the sites whose links cannot be read (Lithuanian and German words, a model code taken for Cyrillic letters, a price in złoty) */
  const rd = await pg.evaluate(() => ['Audi Аб Avant 2.0, universalas\n15 200 €\nPagaminimo data 2018-05\nRida 150 000 km\nKuro tipas Dyzelinas\nAutomatiné', 'Volkswagen Golf VII 1.6 TDI\n11.999 €\nKilometerstand 142.500 km\nGetriebe Schaltgetriebe\nErstzulassung 03/2018', 'Volkswagen Golf 1.4 TSI\n60 000 PLN\nRok produkcji 2018\nPrzebieg 65 000 km', 'Mazda СХ-5 2018', 'Audi Авант 2015'].map(t => { const o = window.__carscout.parseText(t); return [o.make, o.model, o.year, o.km, o.price, o.fuel, o.gearbox].map(x => x == null ? '-' : x).join(' '); }));
  check(rd[0] === 'Audi A6 2018 150000 15200 diesel automatic' && rd[1] === 'Volkswagen Golf 2018 142500 11999 diesel manual' && /^Volkswagen Golf 2018 65000 - /.test(rd[2]) && /^Mazda CX-5 2018/.test(rd[3]) && /^Audi - 2015/.test(rd[4]), 'screenshots: the text of a Lithuanian, a German and a Polish ad is read (złoty is never taken for euros)', rd);
  const start = await pg.$('#st-url');
  if (start && await start.isVisible()) { await pg.fill('#st-url', 'https://suchen.mobile.de/fahrzeuge/details.html?id=1'); check(/mobile\.de/.test(await pg.innerText('#st-warn')) && !(await pg.isVisible('#st-src')), 'links: the first screen says it as soon as the link is pasted', await pg.innerText('#st-warn')); await pg.fill('#st-url', ''); check(!(await pg.isVisible('#st-warn')), 'links: and takes it back when the field is cleared', ''); }
  const run = async v => { await pg.evaluate(x => { const e = document.querySelector('#f-url'); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-go').click(); }, v); await pg.waitForTimeout(500); await pg.waitForFunction(() => !document.querySelector('#btn-go').disabled, null, { timeout: 30000 }).catch(() => { }); await pg.waitForTimeout(500); };
  await run('https://suchen.mobile.de/fahrzeuge/details.html?id=1');
  const st = await pg.innerText('#status'); check(/mobile\.de проверить нельзя/.test(st) && /скриншот/i.test(st) && !/закладк/.test(st), 'links: after a failed check on a phone a screenshot is asked for, not a bookmark', st);
  await run('Audi A6, 15 200 € https://www.ss.com/msg/ru/transport/cars/audi/a6/zzshare.html');
  const okS = await pg.waitForSelector('#a-verdict', { timeout: 30000 }).then(() => true, () => false);
  check(okS && await pg.$eval('#f-url', e => e.value) === 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzshare.html', 'links: a shared "title + address" text is checked by its address', okS);
  await pg.waitForTimeout(600); const all = await pg.evaluate(() => { document.querySelectorAll('details').forEach(d => d.open = true); return document.body.innerText; });
  check(!/autoplius|autogidas|auto24|autoscout|autoportaal/i.test(all), 'links: the report does not list the sites that refused the server', (all.match(/.{30}(autoplius|autogidas|auto24).{30}/i) || [])[0]);
  await ctx.close();
}

/* the site (auto24.lv) does not give the page to the server: the buyer pastes the listing text. The engine size has to be read from
   that text, otherwise the car is compared with every engine of the model and a fair price looks far too low. */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const pg = await ctx.newPage();
  pg.on('pageerror', e => errs.push('pasted-text: ' + e.message));
  const mixed = [...Array.from({ length: 12 }, (_, k) => ({ price: 15300 + k * 40, km: 150000 + (k % 5) * 3000 - 6000, year: 2018 + (k % 3) - 1, url: ssUrl(k), title: 'Audi A6 Avant 2.0 TDI', fuel: 'diesel', gear: 'automatic' })),
    ...Array.from({ length: 12 }, (_, k) => ({ price: 25800 + k * 40, km: 150000 + (k % 5) * 3000 - 6000, year: 2018 + (k % 3) - 1, url: ssUrl(50 + k), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' }))];
  await pg.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith(API)) {
      const x = new URL(u); let body = { ok: true, version: 'test' };
      if (x.pathname === '/api/listing') body = { ok: false, error: 'blocked', message: 'The site refused the server request (HTTP 403).' };
      else if (x.pathname === '/api/comps') body = x.searchParams.get('source') === 'ss' ? { ok: true, items: mixed } : { ok: false, error: 'blocked' };
      else if (x.pathname !== '/') body = { ok: false, error: 'test' };
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }
    if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
    return r.continue();
  });
  await pg.addInitScript(() => { try { localStorage.setItem('carscout_lang', 'ru'); localStorage.setItem('carscout_api', 'https://carscout.pmax70095.workers.dev'); } catch (e) { } });
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(800);
  await pg.fill('#f-url', 'https://www.auto24.lv/lietoti/4361580');
  await pg.evaluate(() => { document.querySelector('#f-text').value = 'Audi A6 Avant 2018\nCena 15200 €\nNobraukums 150000 km\nMotora tilpums 1968 cm3\nDegviela Dīzelis\nPārnesumkārba Automāts\nPatēriņš 5.4 l/100 km'; });
  await pg.click('#btn-go');
  const okP = await pg.waitForSelector('#a-verdict', { timeout: 30000 }).then(() => true, () => false);
  if (!okP) check(false, 'pasted text: analysis opens', 'no verdict panel');
  else {
    await pg.waitForTimeout(800);
    const eng = await pg.$eval('#f-eng', e => e.value).catch(() => '');
    const verdict = await pg.$eval('#a-verdict .vk', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
    check(eng === '2.0', 'pasted text (site blocked): the engine size is read from the text, not left empty', 'f-eng=' + eng);
    check(/Рыночная цена/.test(verdict), 'pasted text (site blocked): 2.0 is compared with 2.0 ads, so a fair price is called fair (not "below market")', verdict);
  }
  /* the same ad without an engine line: fuel consumption (l/100 km) and prices must not be taken for an engine size */
  await pg.evaluate(() => { document.querySelector('#f-text').value = 'Audi A6 Avant 2018\nCena 15.200 €\nNobraukums 150000 km\nDegviela Dīzelis\nPatēriņš 5.4 l/100 km'; });
  await pg.waitForFunction(() => !document.querySelector('#btn-go').disabled, null, { timeout: 30000 }).catch(() => { });
  await pg.click('#btn-go'); await pg.waitForTimeout(500);
  await pg.waitForFunction(() => !document.querySelector('#btn-go').disabled, null, { timeout: 30000 }).catch(() => { });
  await pg.waitForTimeout(500);
  const eng2 = await pg.$eval('#f-eng', e => e.value).catch(() => 'n/a');
  check(eng2 === '', 'pasted text without an engine line: fuel consumption (5.4 l/100 km) and the price are not taken for an engine size', 'f-eng=' + eng2);
  await ctx.close();
}

/* favourites: "Check prices now" has to answer inside the favourites box (the page status line is at the top, out of sight), and a favourite
   that is analysed again gets its verdict refreshed with a date (it was a snapshot of the market of the day it was saved) */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const pg = await ctx.newPage();
  pg.on('pageerror', e => errs.push('favourites: ' + e.message));
  const favs = [0, 1, 2].map(k => ({ id: ssUrl(70 + k), url: ssUrl(70 + k), make: 'Audi', model: 'A6', year: 2018, km: 150000, price: 20000, fuel: 'diesel', fair: 22000, delta: -9.1, verdict: 'good', savedAt: 1, checkedAt: 1, hist: [{ t: 1, p: 20000 }], sel: true }));
  await pg.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith(API)) {
      const x = new URL(u); let body = { ok: true, version: 'test' };
      if (x.pathname === '/api/listing') body = { ok: true, title: 'Audi A6 Avant', source: 'ss', listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 150000, asking_price: 19000, fuel: 'diesel', gearbox: 'automatic', engine_l: 2.0, description: 'Audi A6 Avant 2.0 TDI', src: {} } };
      else if (x.pathname === '/api/comps') body = x.searchParams.get('source') === 'ss' ? { ok: true, items: items(20, 15500, 'ss') } : { ok: false, error: 'blocked' };
      else if (x.pathname !== '/') body = { ok: false, error: 'test' };
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }
    if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
    return r.continue();
  });
  await pg.addInitScript(f => { try { localStorage.setItem('carscout_lang', 'ru'); localStorage.setItem('carscout_api', 'https://carscout.pmax70095.workers.dev'); localStorage.setItem('carscout_favs', JSON.stringify(f)); localStorage.setItem('carscout_favs_at', String(Date.now())); } catch (e) { } }, favs);
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(1200);
  const hasBtn = await pg.waitForSelector('[data-act=fav-recheck]', { timeout: 10000 }).then(() => true, () => false);
  check(hasBtn, 'favourites: the list with the "Check prices now" button is shown', 'no button');
  if (hasBtn) {
    await pg.click('[data-act=fav-recheck]');
    const done = await pg.waitForFunction(() => /Изменения|Проверено/.test((document.getElementById('favstat') || {}).textContent || ''), null, { timeout: 30000 }).then(() => true, () => false);
    const note = await pg.$eval('#favstat', e => e.textContent.replace(/\s+/g, ' ')).catch(() => '');
    check(done && /Изменения: .*Audi A6/.test(note), 'favourites: "Check prices now" answers inside the favourites box (3 cars checked, the price change is named)', note);
    const saved = await pg.evaluate(() => JSON.parse(localStorage.getItem('carscout_favs') || '[]'));
    check(saved.length === 3 && saved.every(f => f.price === 19000), 'favourites: the new price is saved for all 3 cars', JSON.stringify(saved.map(f => f.price)));
  }
  await pg.fill('#f-url', favs[0].url); await pg.click('#btn-go');
  const okF = await pg.waitForSelector('#a-verdict', { timeout: 30000 }).then(() => true, () => false);
  if (!okF) check(false, 'favourites: analysis opens', 'no verdict panel');
  else {
    await pg.waitForTimeout(800);
    const f0 = (await pg.evaluate(() => JSON.parse(localStorage.getItem('carscout_favs') || '[]')))[0] || {};
    check(f0.verdict && f0.verdict !== 'good' && f0.vAt > 1 && f0.vN === 20, 'favourites: a favourite analysed again gets the fresh verdict (not the old "below market") with its date and the number of comparables', JSON.stringify({ v: f0.verdict, vAt: f0.vAt, vN: f0.vN }));
    const row = await pg.$eval('#favs', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
    check(/20 аналог/.test(row) && /на \d\d\.\d\d\)/.test(row), 'favourites: the row shows how many cars it was compared with and the date', row.slice(0, 300));
  }
  await ctx.close();
}

/* a favourite saved as "below market" that is analysed again and now gets "inexact estimate": the stale verdict must be replaced, with no percentage */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const pg = await ctx.newPage();
  pg.on('pageerror', e => errs.push('favourites-unsure: ' + e.message));
  const url = 'https://www.ss.com/msg/ru/transport/cars/audi/a6/zzfavun.html';
  const favs = [{ id: url, url, make: 'Audi', model: 'A6', year: 2018, km: 140000, price: 22200, fuel: 'diesel', fair: 24000, delta: -7.5, verdict: 'good', savedAt: 1, checkedAt: 1, hist: [{ t: 1, p: 22200 }], sel: false }];
  await pg.route('**/*', async r => {
    const u = r.request().url();
    if (u.startsWith(API)) {
      const x = new URL(u); let body = { ok: true, version: 'test' };
      if (x.pathname === '/api/listing') body = { ok: true, title: 'Audi A6 Avant', source: 'ss', listing: { make: 'Audi', model: 'A6', year: 2018, mileage_km: 140000, asking_price: 22200, fuel: 'diesel', gearbox: 'automatic', engine_l: 3.0, description: 'Audi A6 C8 Avant 50 TDI quattro', src: {} } };
      else if (x.pathname === '/api/comps') body = x.searchParams.get('source') === 'ss' ? { ok: true, items: [...Array.from({ length: 6 }, (_, k) => ({ price: 16300 + k * 400, km: 270000 + k * 4000, year: 2017, url: ssUrl(k), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' })), { price: 24000, km: 60000, year: 2019, url: ssUrl(20), title: 'Audi A6 Avant 3.0 TDI quattro', fuel: 'diesel', gear: 'automatic' }] } : { ok: false, error: 'blocked' };
      else if (x.pathname !== '/') body = { ok: false, error: 'test' };
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }
    if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
    return r.continue();
  });
  await pg.addInitScript(f => { try { localStorage.setItem('carscout_lang', 'ru'); localStorage.setItem('carscout_api', 'https://carscout.pmax70095.workers.dev'); localStorage.setItem('carscout_favs', JSON.stringify(f)); localStorage.setItem('carscout_favs_at', String(Date.now())); } catch (e) { } }, favs);
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(1200);
  await pg.fill('#f-url', url); await pg.click('#btn-go');
  const okU = await pg.waitForSelector('#a-verdict', { timeout: 30000 }).then(() => true, () => false);
  if (!okU) check(false, 'favourites-unsure: analysis opens', 'no verdict panel');
  else {
    await pg.waitForTimeout(800);
    const f0 = (await pg.evaluate(() => JSON.parse(localStorage.getItem('carscout_favs') || '[]')))[0] || {};
    check(f0.verdict === 'unsure' && f0.delta == null, 'favourites-unsure: the saved "below market" is replaced by "inexact estimate" without a percentage', JSON.stringify({ v: f0.verdict, d: f0.delta }));
    const row = await pg.$eval('#favs', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
    check(/Оценка неточная/.test(row) && !/Ниже рынка/.test(row), 'favourites-unsure: the favourite row says "inexact estimate", not "below market"', row.slice(0, 300));
  }
  await ctx.close();
}

/* model generations: the table and the reading of a generation from the year and the text */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const pg = await ctx.newPage();
  pg.on('pageerror', e => errs.push('generations: ' + e.message));
  await pg.route('**/*', r => { const u = r.request().url(); if (u.startsWith(API)) return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":true}' }); if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort(); return r.continue(); });
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(800);
  const g = await pg.evaluate(() => { const { genFamily, genOf } = window.__carscoutTest; return {
    fam: [genFamily('Škoda', 'Octavia'), genFamily('BMW', '520d'), genFamily('Mercedes-Benz', 'E 220'), genFamily('Audi', 'A6 allroad'), genFamily('Toyota', 'RAV4'), genFamily('Mazda', 'CX-5'), genFamily('VW', 'Golf 7'), genFamily('Lada', 'Niva')],
    a6: [genOf('audi a6', 2017, ''), genOf('audi a6', 2018, ''), genOf('audi a6', 2019, ''), genOf('audi a6', 2018, 'Audi A6 C7 3.0 TDI'), genOf('audi a6', 2018, 'Audi A6 C8 3.0 TDI'), genOf('audi a6', 2003, '')],
    oct: [genOf('skoda octavia', 2015, 'owner IV in the papers'), genOf('skoda octavia', 2015, 'Octavia III Combi'), genOf('skoda octavia', 2020, '')],
    golf: [genOf('volkswagen golf', 2019, ''), genOf('volkswagen golf', 2020, ''), genOf('volkswagen golf', 2021, '')]
  }; });
  check(JSON.stringify(g.fam) === JSON.stringify(['skoda octavia', 'bmw 5', 'mb e', 'audi a6', 'toyota rav4', 'mazda cx-5', 'volkswagen golf', null]), 'generations: the model families are recognised (Octavia, 520d, E 220, A6 allroad, RAV4, CX-5, VW Golf) and an unknown model has none', JSON.stringify(g.fam));
  check(JSON.stringify(g.a6) === JSON.stringify([{ g: 'C7', amb: false }, { g: 'C8', amb: true }, { g: 'C8', amb: false }, { g: 'C7', amb: false }, { g: 'C8', amb: false }, null]), 'generations: A6 2017 is C7, 2019 is C8, 2018 is unclear unless the ad names C7 or C8, 2003 is not in the table', JSON.stringify(g.a6));
  check(JSON.stringify(g.oct) === JSON.stringify([{ g: 'III', amb: false }, { g: 'III', amb: false }, { g: 'IV', amb: true }]) , 'generations: a stray "IV" in a 2015 text does not turn an Octavia III into a IV; 2020 is the change year', JSON.stringify(g.oct));
  check(JSON.stringify(g.golf) === JSON.stringify([{ g: 'Golf 7', amb: false }, { g: 'Golf 8', amb: true }, { g: 'Golf 8', amb: false }]), 'generations: Golf 7 until 2019, 2020 unclear, Golf 8 from 2021', JSON.stringify(g.golf));
  /* the larger table: more families are recognised by make and model text, and the table itself is sane (years rise, no duplicates, every family reachable) */
  const g2 = await pg.evaluate(() => { const { genFamily, GENS } = window.__carscoutTest; const bad = [];
    for (const k of Object.keys(GENS)) { const L = GENS[k]; for (let i = 0; i < L.length; i++) { if (!(L[i][1] >= 1995 && L[i][1] <= 2026)) bad.push(k + ': year ' + L[i][1]); if (i && L[i][1] <= L[i - 1][1]) bad.push(k + ': years not rising'); if (L.filter(x => x[0] === L[i][0]).length > 1) bad.push(k + ': duplicate ' + L[i][0]); } if (L.length < 2) bad.push(k + ': one generation only'); }
    const probes = { 'audi a7': ['Audi', 'A7 Sportback'], 'bmw 1': ['BMW', '118d'], 'bmw 4': ['BMW', '420d'], 'bmw x3': ['BMW', 'X3 xDrive20d'], 'mb a': ['Mercedes-Benz', 'A 180'], 'mb glc': ['Mercedes-Benz', 'GLC 220 d'], 'mb cla': ['Mercedes', 'CLA 200'], 'toyota corolla': ['Toyota', 'Corolla'], 'renault megane': ['Renault', 'Mégane'], 'kia ceed': ['Kia', "Cee'd"], 'honda civic': ['Honda', 'Civic'], 'mazda 3': ['Mazda', '3'], 'nissan x-trail': ['Nissan', 'X-Trail'], 'land rover range rover sport': ['Land Rover', 'Range Rover Sport'], 'land rover evoque': ['Land Rover', 'Range Rover Evoque'], 'peugeot 3008': ['Peugeot', '3008'], 'peugeot 308': ['Peugeot', '308 SW'], 'dacia duster': ['Dacia', 'Duster'], 'lexus rx': ['Lexus', 'RX 450h'], 'volkswagen polo': ['Volkswagen', 'Polo'] };
    const wrong = []; for (const k of Object.keys(probes)) { const f = genFamily(probes[k][0], probes[k][1]); if (f !== k || !GENS[f]) wrong.push(k + ' -> ' + f); }
    const none = [genFamily('Mazda', '323'), genFamily('Peugeot', '2008'), genFamily('BMW', 'M3'), genFamily('BMW', 'i3'), genFamily('Mercedes-Benz', 'Vito'), genFamily('Audi', 'TT')].filter(x => x !== null);
    return { bad, wrong, none, n: Object.keys(GENS).length }; });
  check(g2.bad.length === 0 && g2.n >= 70, 'generations: the larger table is sane (years rise, no duplicates, 2+ generations each)', JSON.stringify(g2.bad) + ' n=' + g2.n);
  check(g2.wrong.length === 0, 'generations: new families are recognised from the make and model text (BMW 118d / X3, A 180, GLC, CLA, Mégane, Cee\'d, Range Rover Sport...)', JSON.stringify(g2.wrong));
  check(g2.none.length === 0, 'generations: look-alike models are not taken for a family (Mazda 323, Peugeot 2008, BMW M3 / i3, Vito, Audi TT)', JSON.stringify(g2.none));
  await ctx.close();
}

/* computer width: opened "Enter details manually" uses the whole width (it was one narrow column with an empty screen beside it) */
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const pg = await ctx.newPage();
  await pg.route('**/*', r => { const u = r.request().url(); if (u.startsWith(API)) return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":true}' }); if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort(); return r.continue(); });
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(800);
  const m = await pg.evaluate(() => { document.getElementById('intake').classList.add('open'); document.getElementById('manual').open = true; const f = document.getElementById('intake').getBoundingClientRect(), r = document.getElementById('manual').getBoundingClientRect(); return { share: r.width / f.width, h: Math.round(r.height) }; }).catch(e => ({ err: e.message }));
  check(m.share > 0.9 && m.h < 420, 'computer width: the opened manual fields span the form width in columns, not one tall narrow column', JSON.stringify(m));
  await ctx.close();
}

/* the modes and the pickers */
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const pg = await ctx.newPage();
  pg.on('pageerror', e => errs.push('modes: ' + e.message));
  await pg.route('**/*', r => { const u = r.request().url(); if (u.startsWith(API)) return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":true}' }); if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort(); return r.continue(); });
  await pg.goto(SITE + (SITE.startsWith('file:') ? '' : '?r=' + Date.now())); await pg.waitForTimeout(800);
  const btn = await pg.$eval('#btn-go', e => e.textContent).catch(() => '');
  check(/Проверить объявление|Check the listing|Pārbaudīt/.test(btn), 'start screen: the main button checks a listing', btn);
  await pg.tap('#modebar [data-mode=find]'); await pg.waitForTimeout(400);
  check(await pg.$eval('#findbox', e => e.offsetParent !== null).catch(() => false), 'Find me a car: the form opens');
  check(await pg.$eval('#fz-engf', e => e.options.length > 5).catch(() => false) && !!(await pg.$('#fz-engt')), 'agent form: engine size from / to selects are there');
  const engOk = await pg.evaluate(() => fzFilter([{ title: 'Audi A6 2.0 TDI', d: 0 }, { title: 'Audi A6', engine_l: 3.0, d: 0 }, { title: 'Audi A6 1.8', d: 0 }, { title: 'Audi A6 plain', d: 0 }, { title: 'Audi A6 3.5 TFSI', d: 0 }], { engf: 2, engt: 3 }).map(x => x.title).join('|')).catch(e => 'error ' + e.message);
  check(engOk === 'Audi A6 2.0 TDI|Audi A6|Audi A6 plain', 'agent engine size 2.0–3.0 l: keeps matching ads and ads with no stated size, drops 1.8 and 3.5', engOk);
  const badOk = await pg.evaluate(() => { const c = {}; const kept = fzFilter([{ title: 'Audi A6 bez avārijām', d: 0 }, { title: 'Audi A6 Без аварий', d: 0 }, { title: 'Audi A6 unfallfrei', d: 0 }, { title: 'Audi A6 pēc avārijas', d: 0 }, { title: 'Audi A6 на запчасти', d: 0 }, { title: 'Audi A6 clean', d: 0 }], { nobad: true }, x => { Object.assign(c, x); }); return kept.map(x => x.title).join('|') + '#' + c.bad; }).catch(e => 'error ' + e.message);
  check(badOk === 'Audi A6 bez avārijām|Audi A6 Без аварий|Audi A6 unfallfrei|Audi A6 clean#2', 'agent "no damaged cars": ads saying "no accidents" (bez avārijām, без аварий, unfallfrei) stay; real damaged ones go, and the count of removed ads is reported', badOk);
  const drvOk = await pg.evaluate(() => fzFilter([{ title: 'Audi A6 quattro', d: 0 }, { title: 'Audi A6 Avant 3.0 TDI', d: 0 }, { title: 'Audi A6 front-wheel drive', d: 0 }], { drive: 'awd' }).map(x => x.title).join('|') + '#' + fzFilter([{ title: 'Audi A6 quattro', d: 0 }, { title: 'Audi A6 Avant', d: 0 }], { drive: 'fwd' }).map(x => x.title).join('|')).catch(e => 'error ' + e.message);
  check(drvOk === 'Audi A6 quattro|Audi A6 Avant 3.0 TDI#Audi A6 Avant', 'agent drive: an ad that does not mention the drive stays (most ads never say quattro); an ad with another drive goes', drvOk);
  check(await pg.$eval('#fz-hpf', e => e.options.length > 5).catch(() => false) && !!(await pg.$('#fz-hpt')), 'agent form: power from / to (hp) selects are there');
  const hpOk = await pg.evaluate(() => fzFilter([{ title: 'Tiguan 2.0 TDI', power_kw: 110, d: 0 }, { title: 'Tiguan 190 ZS', d: 0 }, { title: 'Tiguan 1.4 TSI', power_kw: 92, d: 0 }, { title: 'Tiguan', d: 0 }, { title: 'Tiguan 240 л.с.', d: 0 }], { hpf: 140, hpt: 200 }).map(x => x.title).join('|')).catch(e => 'error ' + e.message);
  check(hpOk === 'Tiguan 2.0 TDI|Tiguan 190 ZS|Tiguan', 'agent power 140–200 hp: 110 kW (150 hp) and "190 ZS" stay, 92 kW and 240 л.с. go, an ad that does not say its power stays', hpOk);
  /* the app's own requests are answered (the page keeps its functions private, so they cannot be replaced from here) */
  const adText = { a: { ok: true, listing: { description: 'Хорошая машина. После ДТП, крыло менялось.' } }, b: { ok: true, listing: { description: 'Без ДТП, один владелец' } }, c: { ok: true, listing: { accident: true, description: '' } },
    h: { ok: true, listing: { description: 'Tiguan 2.0 TDI, комплектация R-Line, панорама' } }, i: { ok: true, listing: { description: 'Tiguan 2.0 TDI Highline' } } };
  await pg.route(API + '/api/listing*', r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(adText[new URL(r.request().url()).searchParams.get('url')] || { ok: false }) }));
  const descOk = await pg.evaluate(async () => {
    try { const cut = { bad: 0 }; const o = await window.__carscoutTest.fzAdCheck([{ url: 'a', d: -5 }, { url: 'b', d: 1 }, { url: 'c', d: 2 }, { url: 'd', d: 3 }], cut, { nobad: true }); return o.map(x => x.url).join() + '#' + cut.bad; } catch (e) { return 'error ' + e.message; } }).catch(e => 'error ' + e.message);
  check(descOk === 'b,d#2', 'agent "no damaged cars": the whole ad is read (accident written further down, or the site\'s own accident field -> removed and counted; a page that cannot be read -> stays)', descOk);
  check(!!(await pg.$('#fz-trim')), 'agent form: the trim field is there');
  const trimOk = await pg.evaluate(async () => {
    try { const cut = { trim: 0, bad: 0 }; const o = await window.__carscoutTest.fzAdCheck([{ url: 'f', title: 'VW Tiguan R-Line 2.0 TDI', d: 0 }, { url: 'g', title: 'Tiguan Rline DSG', d: 1 }, { url: 'h', title: 'Tiguan 2.0 TDI 4Motion', d: 2 }, { url: 'i', title: 'Tiguan 2.0 TDI', d: 3 }, { url: 'j', title: 'Tiguan Highline', d: 4 }], cut, { make: 'Volkswagen', trims: ['R-Line'] }); return o.map(x => x.url).join() + '#' + cut.trim; } catch (e) { return 'error ' + e.message; } }).catch(e => 'error ' + e.message);
  check(trimOk === 'f,g,h#2', 'agent trim R-Line: "R-Line" and "Rline" in the list stay; an ad that names it only further down is opened and stays; Highline and an unreadable ad without it go', trimOk);
  check(await pg.$eval('#btn-acct', e => e.hidden).catch(() => false), 'account: with no Google client id on the server, the sign-in button is not shown at all');
  const unOk = await pg.evaluate(() => JSON.stringify([acctUnion('carscout_favs', '[{"id":"a"},{"id":"b"}]', '[{"id":"c"},{"id":"a"}]'), acctUnion('carscout_favs', null, '[{"id":"x"}]'), acctUnion('carscout_hunt', '[{"key":"k"}]', null), acctUnion('carscout_insp', '{"u1":{"t":5,"v":1}}', '{"u1":{"t":9,"v":2},"u2":{"t":1}}')])).catch(e => 'error ' + e.message);
  check(unOk === JSON.stringify(['[{"id":"c"},{"id":"a"},{"id":"b"}]', '[{"id":"x"}]', '[{"key":"k"}]', '{"u1":{"t":9,"v":2},"u2":{"t":1}}']), 'account: the first sign-in on a phone merges the two copies of a list (nothing lost, no doubles) and keeps the newer entry of a checklist', unOk);
  const varOk = await pg.evaluate(() => { const mk = document.getElementById('fz-make'), md = document.getElementById('fz-model'); mk.value = 'Mercedes-Benz'; const l = pickList(md, true).all; mk.value = ''; return JSON.stringify([l.includes('E 300'), l.includes('E-Class'), varFamily('Mercedes-Benz', 'E 350'), varOk('Mercedes-Benz E300 2.0', ['E 300']), varOk('Mercedes GLE 300 d', ['E 300']), varOk('Mercedes E 350 CDI', ['E 300'])]); }).catch(e => 'error ' + e.message);
  check(varOk === '[true,true,"E-Class",true,false,false]', 'agent models: exact variants (E 300, E 350 ...) are in the Mercedes list next to the line, belong to E-Class, and filter ads (E300 yes, GLE 300 no, E 350 no for E 300)', varOk);
  await pg.tap('#fz-make'); await pg.waitForTimeout(300);
  const makes = await pg.$$eval('#pickpanel .pk-o', e => e.length).catch(() => 0);
  check(makes > 50, 'make picker lists the makes', makes + ' options');
  await pg.tap('#pickpanel .pk-o[data-v="Audi"]').catch(() => { }); await pg.waitForTimeout(400);
  const models = await pg.$$eval('#pickpanel .pk-o', e => e.map(x => x.textContent)).catch(() => []);
  check(models.includes('A6') && !models.includes('Golf'), 'model picker shows only the models of the chosen make', models.slice(0, 6).join(','));
  await pg.tap('#pickpanel .pk-o[data-v="A6"]').catch(() => { }); await pg.waitForTimeout(400);
  check(!(await pg.$('#pickpanel')) && (await pg.$eval('#fz-model', e => e.value).catch(() => '')) === 'A6', 'the list closes after picking a model');
  check(await pg.$eval('#mode-back', e => !e.hidden && e.offsetParent !== null).catch(() => false), 'a visible "back to checking a listing" button in the agent mode');
  await pg.tap('#mode-back').catch(() => { }); await pg.waitForTimeout(400);
  check(await pg.$eval('#f-url', e => e.offsetParent !== null).catch(() => false) && await pg.$eval('#mode-back', e => e.hidden).catch(() => false), 'the back button returns to the link field');
  await pg.tap('#modebar [data-mode=sell]'); await pg.waitForTimeout(400);
  check(/Оценить|Value my car/.test(await pg.$eval('#btn-go', e => e.textContent).catch(() => '')), 'Value my car: the mode opens');
  await pg.tap('#modebar [data-mode=sell]'); await pg.waitForTimeout(400);
  check(await pg.$eval('#f-url', e => e.offsetParent !== null).catch(() => false), 'a second tap returns to checking a listing');
  await ctx.close();
}
/* auto-update: opening the app compares the published version with the running one. A newer one is picked up by itself (one reload,
   then no loop: the Update button instead); the same version leaves the page alone. Needs http(s), so it is skipped for file:// builds. */
if (!SITE.startsWith('file:')) {
  for (const newer of [false, true]) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' }); const pg = await ctx.newPage(); const navs = [];
    pg.on('framenavigated', f => { if (f === pg.mainFrame()) navs.push(f.url()); });
    await pg.route('**/*', r => {
      const u = r.request().url();
      if (u.startsWith(API)) return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":true}' });
      if (/goatcounter|gc\.zgo\.at|fonts\.g/.test(u)) return r.abort();
      if (newer && u.includes('__upd=1')) return r.fulfill({ status: 200, contentType: 'text/html', body: "<script>var APP_VER = '2099-01-01.1';</script>" });
      return r.continue();
    });
    await pg.goto(SITE + '?r=' + Date.now()); await pg.waitForTimeout(3500);
    const notice = await pg.$('#status [data-act=refresh]');
    if (!newer) check(navs.length === 1 && !notice, 'auto-update: the same published version leaves the page alone', navs.join(' | '));
    else check(navs.length === 2 && /[?&]r=\d+/.test(navs[1]) && !!notice, 'auto-update: a newer published version is loaded by itself once, then no reload loop (the Update button instead)', navs.join(' | ') + (notice ? '' : ' (no button)'));
    await ctx.close();
  }
}
await b.close();
check(!errs.length, 'no script errors on the page', errs.slice(0, 5).join(' | '));

const report = `\n## Logic check (test scenarios in the live app)\n\n${fails.length ? `### Problems (${fails.length})\n${fails.join('\n')}\n\n` : '**All scenarios passed.**\n\n'}### Passed\n${oks.join('\n')}\n`;
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
fs.appendFileSync('selfcheck-report.md', report);
if (fails.length) fs.writeFileSync('selfcheck-failed.txt', '1');
process.exitCode = 0;
