// Filmy i seriale z Netflix, HBO Max i Disney+: lista, oceny i opisy z Filmwebu,
// polskie audio i napisy z Upflix. Listy odświeżamy raz dziennie, a szczegóły
// uzupełniamy porcjami i pamiętamy w cache/vod.json. Wynik: site/vod.json.
import fs from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const FW = 'https://www.filmweb.pl';
const UF = 'https://upflix.pl';
const CACHE = 'cache/vod.json';
const OUT = 'site/vod.json';
const UA = 'KinoRepertuar/1.0';
const SERVICES = [
  { id: 'netflix', name: 'Netflix', filmweb: 'netflix', provider: '2', upflix: 'netflix', url: 'https://www.netflix.com' },
  { id: 'max', name: 'HBO Max', filmweb: 'max', provider: '1', upflix: 'hbomax', url: 'https://www.hbomax.com' },
  { id: 'disney', name: 'Disney+', filmweb: 'disney', provider: '42', upflix: 'disney', url: 'https://www.disneyplus.com' },
];
const PAGES = { film: 10, serial: 4 };
const YEARS = 3;                 // dodatkowo listy z tylu ostatnich lat
const LIST_AGE_H = 20;
const LANG_AGE_DAYS = 30;        // co ile sprawdzamy ponownie język i dostępność w Upflix
const MISS_AGE_DAYS = 10;        // co ile ponawiamy tytuły nieznalezione w Upflix
const BUDGET_S = Number(process.env.VOD_BUDGET_S ?? 90);

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
const days = d => (d ? (Date.parse(today) - Date.parse(d)) / 864e5 : Infinity);
const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bdquo: '„', hellip: '…', oslash: 'ø', Oslash: 'Ø', szlig: 'ß', aelig: 'æ', AElig: 'Æ', times: '×', sup2: '²', middot: '·', deg: '°', frac12: '½' };
const MARKS = { acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327', ring: '\u030a', caron: '\u030c' };
const entity = (m, n) => { const x = n.match(/^([A-Za-z])(acute|grave|circ|uml|tilde|cedil|ring|caron)$/); return ENT[n] ?? (x ? (x[1] + MARKS[x[2]]).normalize('NFC') : m); };
const text = s => (s ?? '').replace(/<[^>]+>/g, '').replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&(\w+);/g, entity).replace(/\s+/g, ' ').trim();

const last = {};
async function get(url, gap, full = false) {
  const host = new URL(url).host;
  for (let i = 1; ; i++) {
    await sleep(Math.max(0, (last[host] ?? 0) + gap - Date.now()));
    last[host] = Date.now();
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404 || r.status === 410) return null;
      if (r.status === 403 || r.status === 429) throw Object.assign(new Error(`${host}: HTTP ${r.status}`), { stop: true });
      if (!r.ok) throw new Error(`${host}: HTTP ${r.status}`);
      const body = await r.text();
      return full ? { url: r.url, body } : body;
    } catch (e) {
      // Prośba serwisu o przerwę kończy pracę do następnego uruchomienia.
      if (e.stop || i >= 3) throw Object.assign(e, { stop: true });
      await sleep(3000 * i);
    }
  }
}
const filmweb = path => get(`${FW}${path}`, 500);

// --- Listy ---
async function lists(old) {
  const titles = {};
  const entry = (kind, id) => (titles[`${kind}-${id}`] ??= { ...old[`${kind}-${id}`], on: {}, top: undefined, added: undefined });
  const year = Number(today.slice(0, 4));
  for (const s of SERVICES) {
    for (const kind of ['film', 'serial']) {
      const base = `/ranking/vod/${s.filmweb}/${kind}`;
      const paths = [...Array.from({ length: PAGES[kind] }, (_, i) => (i ? `${base}?page=${i + 1}` : base)),
        ...Array.from({ length: YEARS }, (_, i) => `${base}/${year - i}`)];
      for (const path of paths) {
        const cards = ((await filmweb(path)) ?? '').split('<div class="rankingCard RankingCard').slice(1);
        for (const c of cards) {
          const id = c.match(/data-id="(\d+)"/)?.[1];
          const name = c.match(/data-title="([^"]*)"/)?.[1];
          if (!id || !name || !c.includes(`data-entity-name="${kind}"`)) continue;
          const t = entry(kind, id);
          t.on[s.id] = 1;
          t.title = text(name);
          t.original = text(c.match(/rankingCard__originalTitleText">([^<]*)/)?.[1]) || undefined;
          t.year = Number(c.match(/data-year="(\d+)"/)?.[1]);
          t.link = c.match(/href="(\/(?:film|serial)\/[^"]+-\d+)"/)?.[1];
          t.poster = c.match(/https:\/\/fwcdn\.pl\/fpo\/[^"]+\.webp/)?.[0];
          t.rate = Number(c.match(/itemprop="ratingValue">([\d,.]+)/)?.[1]?.replace(',', '.')) || null;
          t.votes = Number(c.match(/itemprop="ratingCount" content="(\d+)"/)?.[1]) || 0;
        }
        if (cards.length < 50 && path.includes('?page=')) break;
      }
    }
    // „Top dnia” danego serwisu
    const html = (await filmweb(`/vod/popular/${s.filmweb}`)) ?? '';
    for (const section of html.split(/(?=<section )/).filter(x => /^<section [^>]*vodPopularSection/.test(x) && x.slice(0, 400).includes(`data-provider-name="${s.filmweb}"`))) {
      const kind = section.match(/data-entity-name="(film|serial)"/)?.[1];
      if (!kind) continue;
      const cards = Object.fromEntries([...section.matchAll(/href="(\/(?:film|serial)\/[^"\/]+-(\d+))" class="simplePoster__link" title="([^"]*)"[\s\S]*?src="(https:\/\/fwcdn\.pl\/fpo\/[^"]+)"/g)]
        .map(m => [m[2], { link: m[1], title: text(m[3]), poster: m[4] }]));
      // Pierwsze pozycje są gotowymi kartami, dalsze samymi numerami w skrypcie strony.
      const shown = [...section.matchAll(/data-film-id="(\d+)"/g)].map(m => m[1]);
      const rest = [...(section.match(/setSource\("vodPopularFilmIds_[^[]*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/:\s*(\d+)/g)].map(m => m[1]);
      for (const [n, id] of [...new Set([...shown, ...rest])].slice(0, 10).entries()) {
        const t = entry(kind, id);
        if (!t.link && cards[id]) Object.assign(t, cards[id]);
        if (!t.link) {
          const f = JSON.parse((await filmweb(`/api/v1/film/${id}/info`)) || '{}');
          if (!f.title || !f.year) { delete titles[`${kind}-${id}`]; continue; }
          t.title = f.title;
          t.link = `/${kind}/${encodeURIComponent(f.title.replace(/[\s/?#]+/g, '+')).replace(/%2B/g, '+')}-${f.year}-${id}`;
          t.poster = f.posterPath ? `https://fwcdn.pl/fpo${f.posterPath.replace(/\$\.\w+$/, '10.webp')}` : undefined;
        }
        t.on[s.id] = 1;
        (t.top ??= {})[s.id] = n + 1;
      }
    }
  }
  // Nowości: Filmweb pokazuje ostatni tydzień, a my pamiętamy je przez miesiąc.
  for (const s of SERVICES) {
    for (const path of [`/vod/new/films/${s.filmweb}`, `/vod/new/serials/${s.filmweb}`]) {
      for (const item of ((await filmweb(path)) ?? '').split('class="crs__item"').slice(1)) {
        const d = item.match(/data-date-relative="(\d{4})(\d\d)(\d\d)"/);
        const m = item.match(/href="(\/(film|serial)\/[^"\/]+-(\d+))" class="simplePoster__link" title="([^"]*)"[\s\S]*?src="(https:\/\/fwcdn\.pl\/fpo\/[^"]+)"/);
        if (!d || !m) continue;
        const t = entry(m[2], m[3]);
        t.on[s.id] = 1;
        t.link ??= m[1]; t.title ??= text(m[4]); t.poster ??= m[5];
        (t.added ??= {})[s.id] = `${d[1]}-${d[2]}-${d[3]}`;
      }
    }
    for (const [key, t] of Object.entries(titles)) {
      const before = old[key]?.added?.[s.id];
      if (before && t.on[s.id] && !t.added?.[s.id] && days(before) <= 30) (t.added ??= {})[s.id] = before;
    }
  }
  return titles;
}

// --- Szczegóły z Filmwebu ---
async function details(key, t) {
  const id = key.split('-')[1];   // seriale mają w Filmwebie ten sam adres danych co filmy
  const p = JSON.parse((await filmweb(`/api/v1/film/${id}/preview`)) || '{}');
  t.year ||= p.year ?? (Number(t.link.match(/-(\d{4})-\d+$/)?.[1]) || undefined);
  if (t.original === undefined && p.originalTitle?.title && p.originalTitle.title !== t.title) t.original = p.originalTitle.title;
  t.genres = (p.genres ?? []).map(g => g.name?.text).filter(Boolean);
  t.countries = (p.countries ?? []).map(c => c.code).filter(Boolean);
  t.directors = (p.directors ?? []).map(x => x.name).slice(0, 3);
  t.cast = (p.mainCast ?? []).map(x => x.name).slice(0, 6);
  t.length = p.duration || undefined;
  t.about = text(p.plotOrDescriptionSynopsis ?? p.plot?.synopsis ?? '').slice(0, 500);
  if (t.rate === undefined) {
    const r = JSON.parse((await filmweb(`/api/v1/film/${id}/rating`)) || '{}');
    t.rate = r.rate ? Math.round(r.rate * 100) / 100 : null;
    t.votes = r.count ?? 0;
  }
  t.checked = today;
}

// --- Polskie audio i napisy z Upflix ---
const slug = s => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f'’`]/g, '').replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const bare = s => slug(s).split('-').filter(w => !['the', 'a', 'an'].includes(w)).join('-');
async function language(key, t) {
  const kind = key.split('-')[0];
  const names = [...new Set([t.original, t.title].filter(Boolean))];
  const known = new Set(names.map(bare).filter(Boolean));
  // Upflix zapisuje „The Artist” raz jako the-artist, a raz jako artist-the.
  const tries = [...new Set(names.flatMap(n => { const x = slug(n), m = x.match(/^(the|an?)-(.+)$/); return m ? [x, `${m[2]}-${m[1]}`] : [x]; }))].filter(Boolean);
  // Podtytuł po dwukropku bywa pominięty w adresie, a zgodność i tak sprawdzamy niżej.
  if (t.title.includes(':') && slug(t.title.split(':')[0]).length > 5) tries.push(slug(t.title.split(':')[0]));
  const seen = new Set();
  t.lang = {};
  for (const name of tries) {
    const page = await get(`${UF}/${kind}/zobacz/${name}-${t.year}`, 1300, true);
    if (!page || seen.has(page.url)) continue;
    seen.add(page.url);
    // Nieznany adres prowadzi do podobnego, ale innego tytułu, więc sprawdzamy, co dostaliśmy.
    const at = decodeURIComponent(page.url).match(/\/(film|serial)\/zobacz\/(.+)-(\d{4})(?:[?#]|$)/);
    if (!at || at[1] !== kind) continue;
    // Seriale mają tam czasem rok wejścia do Polski zamiast roku premiery.
    if (Math.abs(Number(at[3]) - t.year) > (kind === 'serial' ? 7 : 1)) continue;
    const polish = text(page.body.match(/"@type":"(?:Movie|TVSeries)"[^{}]*?"name":("(?:[^"\\]|\\.)*")/)?.[1]?.replace(/^".*"$/, x => JSON.parse(x)));
    if (!known.has(bare(at[2])) && !(polish && known.has(bare(polish)))) continue;
    const info = text(page.body.match(/GATUNEK[\s\S]{0,1500}?(?:PRODUKCJA|TWÓRCY)/)?.[0]);
    t.family = /Familijny|Dla dzieci/i.test(info) || /tag=(?:dla\+dzieci|filmy\+familijne\+i\+dla\+dzieci)"/.test(page.body) ? 1 : undefined;
    for (const block of page.body.split(/(?=<div id="vod-)/).slice(1)) {
      const s = SERVICES.find(x => block.startsWith(`<div id="vod-${x.upflix}"`));
      const flags = block.match(/<div class="ri([^"]*)">/);
      if (s && flags) t.lang[s.id] = (/\bau\b/.test(flags[1]) ? 'a' : '') + (/\bsu\b/.test(flags[1]) ? 'n' : '');
    }
    break;
  }
  t.langChecked = today;
}

const cache = await fs.readFile(CACHE, 'utf8').then(JSON.parse).catch(() => ({ listed: null, titles: {} }));
let saving = Promise.resolve();
const save = () => (saving = saving.then(write));
const write = async () => {
  await fs.mkdir('cache', { recursive: true });
  // Jeden tytuł w wierszu, żeby zmiany w repozytorium były małe.
  const rows = Object.entries(cache.titles).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, t]) => `${JSON.stringify(k)}:${JSON.stringify(t)}`);
  await fs.writeFile(CACHE, `{"listed":${JSON.stringify(cache.listed)},"titles":{\n${rows.join(',\n')}\n}}\n`);
};

if (!cache.listed || (Date.now() - Date.parse(cache.listed)) / 36e5 >= LIST_AGE_H) {
  try {
    const titles = await lists(cache.titles);
    for (const s of SERVICES) {
      const n = Object.values(titles).filter(t => t.on[s.id]).length;
      if (n < 100) throw new Error(`Podejrzanie krótka lista ${s.name}: ${n}`);
    }
    cache.titles = titles;
    cache.listed = new Date().toISOString();
    await save();
  } catch (e) {
    if (!cache.listed) throw e;
    console.warn(`Zostaje poprzednia lista: ${e.message}`);
  }
}

const end = Date.now() + BUDGET_S * 1000;
const rank = t => (t.added ? 0 : t.top ? 1 : 2) * 1e9 - (t.votes ?? 0);
const entries = Object.entries(cache.titles).sort(([, a], [, b]) => rank(a) - rank(b));
const ready = new Set(entries.filter(([, t]) => t.checked).map(([k]) => k));
let nDetails = 0, nLang = 0, detailsDone = false;
async function fillDetails() {
  for (const [key, t] of entries) {
    if (t.checked) continue;
    if (Date.now() > end) break;
    await details(key, t);
    ready.add(key); nDetails++;
    if (nDetails % 100 === 0) await save();
  }
}
async function fillLanguage() {
  const todo = entries.filter(([, t]) => days(t.langChecked) >= (t.lang && Object.keys(t.lang).length ? LANG_AGE_DAYS : MISS_AGE_DAYS))
    .sort(([, a], [, b]) => (a.langChecked ? 1 : 0) - (b.langChecked ? 1 : 0));
  for (const [key, t] of todo) {
    // Rok i tytuł oryginalny części tytułów znamy dopiero po pobraniu szczegółów.
    while (!ready.has(key) && !detailsDone && Date.now() < end) await sleep(200);
    if (Date.now() > end) break;
    if (!t.year) continue;
    await language(key, t);
    if (++nLang % 50 === 0) await save();
  }
}
await Promise.all([
  fillDetails().catch(e => console.warn(`Szczegóły przerwane: ${e.message}`)).finally(() => { detailsDone = true; }),
  fillLanguage().catch(e => console.warn(`Języki przerwane: ${e.message}`)),
]);
await save();

const titles = Object.entries(cache.titles).filter(([, t]) => t.checked).map(([key, t]) => ({
  id: key, kind: key.split('-')[0], title: t.title, original: t.original, year: t.year, rate: t.rate, votes: t.votes,
  poster: t.poster, link: t.link, genres: t.genres, countries: t.countries, directors: t.directors, cast: t.cast,
  length: t.length, about: t.about, on: Object.keys(t.on), top: t.top, added: t.added, lang: t.lang, family: t.family,
}));
await fs.writeFile(OUT, JSON.stringify({ updated: cache.listed, services: SERVICES.map(({ id, name, url }) => ({ id, name, url })), titles }));
const all = Object.values(cache.titles);
console.log(`Tytuły: ${all.length}, gotowe: ${titles.length}, język znany: ${all.filter(t => t.lang && Object.keys(t.lang).length).length}, `
  + `bez wyniku w Upflix: ${all.filter(t => t.langChecked && !Object.keys(t.lang).length).length}, teraz: ${nDetails} opisów i ${nLang} języków`);
