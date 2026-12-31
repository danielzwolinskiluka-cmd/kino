// Pobiera repertuar Kinepolis i Plazy z serwisu Cinema City i zapisuje site/data.json.
import fs from 'node:fs/promises';

const API = 'https://www.cinema-city.pl/pl/data-api-service/v1/quickbook/10103';
const CINEMAS = [
  { id: '1081', name: 'Kinepolis' },
  { id: '1078', name: 'Plaza' },
];
const CACHE = 'cache/films.json';
const DETAILS_MAX_AGE_DAYS = 7;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const FORMATS = {
  imax: 'IMAX', '4dx': '4DX', screenx: 'ScreenX', '3d': '3D',
  'infinity-vision': 'Infinity Vision', vip: 'VIP', 'dolby-atmos': 'Dolby Atmos', recliners: 'Komfort',
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Najwyżej kilka zapytań naraz: szybciej, a bez obciążania serwisów.
async function pool(items, worker, size = 4) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await worker(queue.shift());
  }));
}

async function get(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'pl-PL,pl;q=0.9' },
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i >= tries) throw new Error(`${url}: ${e.message}`);
      await sleep(2000 * i);
    }
  }
}
const api = async path => JSON.parse(await get(`${API}/${path}?attr=&lang=pl_PL`)).body;
const allow = (url, prefix) => (typeof url === 'string' && url.startsWith(prefix) ? url : null);

// Zwraca null dla seansów bez polskiej wersji (np. ukraiński dubbing): te pomijamy.
function version(e) {
  const a = e.attributeIds;
  const dub = a.find(x => x.startsWith('dubbed-lang-'))?.slice(12);
  if (dub === 'pl') return 'dubbing';

  const voice = e.languages?.voiceover ?? [];
  if (voice.includes('pl') || (a.includes('voiceover') && !voice.length)) return 'lektor';
  if (a.includes('subbed')) return 'napisy';
  if (a.includes('original-lang-pl')) return 'polski';
  if (dub || a.some(x => x.startsWith('original-lang-'))) return null;
  return 'oryginal';
}

async function details(film) {
  const html = await get(film.link);
  const m = html.match(/var filmDetails = (\{.*\});\s*$/m);
  if (!m) throw new Error(`brak szczegółów na ${film.link}`);
  const d = JSON.parse(m[1]);
  const labels = {};
  for (const [, k, v] of html.matchAll(/"attr\.([\w-]+)": "([^"]*)"/g)) labels[k] = v;
  return {
    fetched: new Date().toISOString().slice(0, 10),
    synopsis: (d.synopsis || '').trim(),
    countries: (d.releaseCountry || '').split(/[,/]/).map(s => s.trim()).filter(Boolean),
    directors: d.directors || '',
    cast: d.cast || '',
    genres: (d.categoriesAttributes || []).map(g => labels[g] || null).filter(Boolean),
  };
}

// --- Oceny z Filmwebu ---
const FW = 'https://www.filmweb.pl/api/v1';
const RATING_MAX_AGE_H = 12;
const norm = s => (s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const fw = async path => { await sleep(250); return JSON.parse(await get(`${FW}/${path}`, 2)); };

// Dopasowanie wymaga zgodnego roku i tytułu: identycznego albo zawierającego się
// w drugim, ale wtedy także wspólnego aktora. Lepszy brak oceny niż cudza.
async function findOnFilmweb(name, year, cast) {
  const { searchHits = [] } = await fw(`live/search?query=${encodeURIComponent(name)}&pageSize=8`);
  const actors = new Set((cast || '').split(',').map(norm).filter(Boolean));
  let best = null;
  for (const h of searchHits.filter(h => h.type === 'film')) {
    const common = (h.filmMainCast || []).some(p => actors.has(norm(p.name)));
    const info = await fw(`film/${h.id}/info`);
    if (!info.year || Math.abs(info.year - Number(year)) > 1) continue;
    const titles = [h.matchedTitle, info.title, info.originalTitle].map(norm).filter(Boolean);
    const wanted = norm(name);
    const same = titles.includes(wanted);
    const partial = titles.some(t => Math.min(t.length, wanted.length) > 5 && (` ${t} `.includes(` ${wanted} `) || ` ${wanted} `.includes(` ${t} `)));
    if (!same && !(partial && common)) continue;
    const score = (same ? 2 : 0) + (common ? 1 : 0);
    if (!best || score > best.score) best = { score, id: h.id, title: info.title, year: info.year };
    if (score === 3) break;
  }
  return best && { id: best.id, title: best.title, year: best.year };
}

async function rating(name, year, cast, old) {
  if (old && (Date.now() - Date.parse(old.checked)) / 36e5 < RATING_MAX_AGE_H) return old;
  try {
    const hit = old?.id ? old : await findOnFilmweb(name, year, cast);
    const checked = new Date().toISOString();
    if (!hit) return { checked };
    const r = await fw(`film/${hit.id}/rating`).catch(e => { if (/HTTP 404|JSON/.test(e.message)) return {}; throw e; });
    return { checked, id: hit.id, title: hit.title, year: hit.year, rate: r.rate ? Math.round(r.rate * 10) / 10 : null, votes: r.count || 0 };
  } catch (e) {
    console.warn(`Filmweb, ${name}: ${e.message}`);
    return old;
  }
}

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
const until = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
const films = {};
const shows = [];

for (const c of CINEMAS) {
  const { dates } = await api(`dates/in-cinema/${c.id}/until/${until}`);
  await pool(dates.filter(d => d >= today), async date => {
    const body = await api(`film-events/in-cinema/${c.id}/at-date/${date}`);
    for (const f of body.films) films[f.id] ??= f;
    for (const e of body.events.filter(version)) {
      shows.push({
        id: e.id, film: e.filmId, cinema: c.id, day: e.businessDay,
        time: e.eventDateTime.slice(0, 16),
        version: version(e),
        formats: Object.keys(FORMATS).filter(k => e.attributeIds.includes(k)).map(k => FORMATS[k]),
        room: (e.auditorium || '').replace(/^Sala(?=\d)/, 'Sala '),
        free: typeof e.availabilityRatio === 'number' ? Math.round(e.availabilityRatio * 100) : null,
        sold: !!e.soldOut,
        url: e.compositeBookingLink?.blockOnlineSales ? null : allow(e.bookingLink, 'https://tickets.cinema-city.pl/'),
      });
    }
  });
}
// Pusty wynik oznacza awarię źródła: lepiej zostawić poprzednią wersję strony.
for (const c of CINEMAS) if (!shows.some(s => s.cinema === c.id)) throw new Error(`Brak seansów: ${c.name}`);

const cache = await fs.readFile(CACHE, 'utf8').then(JSON.parse).catch(() => ({}));
const nextCache = {};
const out = {};
await pool(new Set(shows.map(s => s.film)), async id => {
  const f = films[id];
  if (!f) return;
  let d = cache[id];
  if (!d || (Date.now() - Date.parse(d.fetched)) / 864e5 > DETAILS_MAX_AGE_DAYS) {
    try { d = await details(f); } catch (e) { console.warn(e.message); }
  }
  const name = f.name.replace(/\s+ukraiński dubb\w*$/i, '');
  const fwb = await rating(name.replace(/^Ladies Night\s*[-–]\s*/i, ''), f.releaseYear, d?.cast, cache[id]?.filmweb);
  if (d) nextCache[id] = { ...d, filmweb: fwb };
  const poster = allow(f.posterLink, 'https://www.cinema-city.pl/');
  out[id] = {
    name: name === f.name ? name : `${name} (ukraiński dubbing)`,
    length: f.length || null, year: f.releaseYear || '',
    poster: poster?.replace(/\.jpg$/, '-sm2x.jpg') ?? null,
    posterLarge: poster?.replace(/\.jpg$/, '-md2x.jpg') ?? null,
    trailer: allow(f.videoLink, 'https://'), link: allow(f.link, 'https://www.cinema-city.pl/'),
    synopsis: d?.synopsis ?? '', countries: d?.countries ?? [], directors: d?.directors ?? '',
    cast: d?.cast ?? '', genres: d?.genres ?? [],
    rating: fwb?.id ? {
      rate: fwb.rate, votes: fwb.votes,
      url: `https://www.filmweb.pl/film/${encodeURIComponent(fwb.title.replace(/[\s/?#]+/g, '+')).replace(/%2B/g, '+')}-${fwb.year}-${fwb.id}`,
    } : null,
  };
});

// Część polskich filmów nie ma w repertuarze oznaczonego języka.
for (const s of shows) if (s.version === 'oryginal' && out[s.film]?.countries.join() === 'Polska') s.version = 'polski';

await fs.mkdir('cache', { recursive: true });
await fs.writeFile(CACHE, JSON.stringify(Object.fromEntries(Object.entries(nextCache).sort()), null, 1) + '\n');
await fs.writeFile('site/data.json', JSON.stringify({
  updated: new Date().toISOString(), cinemas: CINEMAS, films: out,
  shows: shows.filter(s => out[s.film]).sort((a, b) => a.time.localeCompare(b.time)),
}));
console.log(`Filmy: ${Object.keys(out).length}, seanse: ${shows.length}`);
