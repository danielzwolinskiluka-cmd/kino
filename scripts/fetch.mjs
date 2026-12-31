// Pobiera repertuar Kinepolis i Plazy (Cinema City) oraz Heliosa w Gnieźnie i zapisuje site/data.json.
import fs from 'node:fs/promises';
import { CINEMA_CITY, pdfUrl, pdfIn, cinemaCityPrice, parseHelios, heliosPrice } from './prices.mjs';

const API = 'https://www.cinema-city.pl/pl/data-api-service/v1/quickbook/10103';
const CINEMAS = [
  { id: '1081', name: 'Kinepolis' },
  { id: '1078', name: 'Plaza' },
];
const HELIOS = { id: 'helios', name: 'Helios Gniezno', short: 'Helios', prices: 'https://helios.pl/gniezno/kino-helios/cennik' };
const HELIOS_API = 'https://restapi.helios.pl/api';
const HELIOS_CINEMA = '2129a02f-c5cc-4da2-9293-daacd11c07ca';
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

const stars = r => (r?.id ? {
  rate: r.rate, votes: r.votes,
  url: `https://www.filmweb.pl/film/${encodeURIComponent(r.title.replace(/[\s/?#]+/g, '+')).replace(/%2B/g, '+')}-${r.year}-${r.id}`,
} : null);

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
const until = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
const films = {};
const shows = [];

for (const c of CINEMAS) {
  const list = CINEMA_CITY[c.id];
  const pdf = await get(list.page).then(pdfIn).catch(() => null);
  const changed = !!pdf && pdf !== list.pdf;
  if (changed || !pdf) console.warn(`::warning::Cennik ${c.name}: ${changed ? 'kino podmieniło plik, trzeba poprawić scripts/prices.mjs' : 'nie znaleziono odnośnika'}`);
  c.prices = pdfUrl(pdf ?? list.pdf);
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
        price: cinemaCityPrice(c.id, e.businessDay, e.attributeIds, changed),
        url: e.compositeBookingLink?.blockOnlineSales ? null : allow(e.bookingLink, 'https://tickets.cinema-city.pl/'),
      });
    }
  });
}
// Pusty wynik oznacza awarię źródła: lepiej zostawić poprzednią wersję strony.
for (const c of CINEMAS) if (!shows.some(s => s.cinema === c.id)) throw new Error(`Brak seansów: ${c.name}`);

// --- Helios Gniezno ---
const heliosFilms = {};
const GENRES = { 'science fiction': 'Sci-Fi', biograficzny: 'Biografia', koncert: 'Wydarzenie muzyczne' };
const hel = async path => { await sleep(200); return JSON.parse(await get(`${HELIOS_API}/${path}`)); };
function heliosVersion(text) {
  if (/ukr/i.test(text)) return null;
  return /dub/i.test(text) ? 'dubbing' : /lek/i.test(text) ? 'lektor' : /nap/i.test(text) ? 'napisy' : 'oryginal';
}
function heliosFilm(m, name) {
  const image = [...(m.posters ?? []), ...(m.pictures ?? [])].find(u => u?.startsWith('https://movies.helios.pl/')) ?? null;
  const video = m.trailers?.[0]?.match(/youtu.*\/([\w-]{11})$/)?.[1];
  return {
    name: name.trim(), length: m.duration || null, year: m.yearOfProduction || '', poster: image && encodeURI(image),
    trailer: video ? `https://www.youtube.com/watch?v=${video}` : null,
    details: {
      fetched: new Date().toISOString().slice(0, 10), synopsis: (m.description || '').trim(),
      countries: (m.country || '').replace('Republika Czeska', 'Czechy').split(',').map(s => s.trim()).filter(s => s && s !== 'Inne'),
      directors: (m.director || '').trim(), cast: (m.filmCast || '').replace(/\s+,/g, ',').trim(),
      genres: (m.genres ?? []).map(g => g.name.trim()).filter(g => g !== 'różne').map(g => GENRES[g] ?? g[0].toUpperCase() + g.slice(1)),
    },
  };
}
async function helios() {
  const prices = await get(HELIOS.prices).then(parseHelios).catch(e => { console.warn(`::warning::Cennik Helios: ${e.message}`); return null; });
  const range = `dateTimeFrom=${today}T00:00:00&dateTimeTo=${until}T23:59:59`;
  const [screenings, events, rooms] = [await hel(`cinema/${HELIOS_CINEMA}/screening?${range}`), await hel(`cinema/${HELIOS_CINEMA}/event?${range}`), await hel(`cinema/${HELIOS_CINEMA}/screen`)];
  const room = Object.fromEntries(rooms.map(r => [r.id, r.name]));
  const found = [], movies = {}, ids = {};
  // Film grany też w Poznaniu ma być jedną pozycją, więc łączymy po tytule i roku.
  const film = async id => ids[id] ??= await (async () => {
    const m = movies[id] ??= await hel(`movie/${id}`);
    const same = Object.values(films).find(f => norm(f.name) === norm(m.title) && (!m.yearOfProduction || !f.releaseYear || Math.abs(m.yearOfProduction - f.releaseYear) <= 1));
    if (same) return same.id;
    heliosFilms[`h-${id}`] = heliosFilm(m, m.title);
    return `h-${id}`;
  })();
  const add = (filmId, x, id, from, kind, print, count) => {
    if (!kind) return;
    const late = Number(from.slice(11, 13)) < 4;   // seans po północy należy do poprzedniego wieczoru
    const seats = x.maxOccupancy, sold = seats > 0 && x.audience >= seats;
    found.push({
      id, film: filmId, cinema: HELIOS.id, time: from.slice(0, 16),
      day: late ? new Date(Date.parse(from.slice(0, 10)) - 864e5).toISOString().slice(0, 10) : from.slice(0, 10),
      version: kind, formats: /3D/i.test(print) ? ['3D'] : [], room: room[x.screenId] ?? '',
      free: seats > 0 && x.audience != null ? Math.max(0, Math.round((1 - x.audience / seats) * 100)) : null, sold,
      price: heliosPrice(prices, x, from.slice(0, 10), count),
      url: `https://bilety.helios.pl/screen/${encodeURIComponent(id)}?cinemaId=${HELIOS_CINEMA}`,
    });
  };
  for (const x of screenings) add(await film(x.movieId), x, x.id, x.screeningTimeFrom, heliosVersion(`${x.speakingType} ${x.release}`), x.printType);
  for (const x of events) {
    // Pokaz jednego filmu dopisujemy do tego filmu, a maraton jest osobną pozycją.
    const items = x.items ?? [], one = items.length === 1 && items[0].movieId;
    const id = one ? await film(one) : `h-${x.id}`;
    if (!one) heliosFilms[id] = heliosFilm(x, x.name);
    let kind = heliosVersion(`${items.map(i => i.speakingType).join(' ')} ${x.release}`);
    if (!one && kind === 'oryginal' && items.length) {
      const all = [];
      for (const i of items) all.push(movies[i.movieId] ??= await hel(`movie/${i.movieId}`));
      if (all.every(m => m.country?.trim() === 'Polska')) kind = 'polski';
    }
    add(id, x, x.screeningId, x.timeFrom, kind, items[0]?.printType ?? '', items.length);
  }
  if (!found.length) throw new Error('brak seansów');
  return found;
}
let heliosOk = false;
try { shows.push(...await helios()); heliosOk = true; } catch (e) { console.warn(`Helios: ${e.message}`); }

const cache = await fs.readFile(CACHE, 'utf8').then(JSON.parse).catch(() => ({}));
const nextCache = {};
const out = {};
await pool(new Set(shows.map(s => s.film)), async id => {
  const h = heliosFilms[id];
  if (h) {
    const d = h.details;
    const fwb = await rating(h.name, h.year, d.cast, cache[id]?.filmweb);
    nextCache[id] = { fetched: d.fetched, filmweb: fwb };
    const { fetched, ...info } = d;
    out[id] = { name: h.name, length: h.length, year: h.year, poster: h.poster, posterLarge: h.poster, trailer: h.trailer, link: 'https://helios.pl/gniezno/kino-helios/repertuar', ...info, rating: stars(fwb) };
    return;
  }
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
    rating: stars(fwb),
  };
});

// Część polskich filmów nie ma w repertuarze oznaczonego języka.
for (const s of shows) if (s.version === 'oryginal' && out[s.film]?.countries.join() === 'Polska') s.version = 'polski';

await fs.mkdir('cache', { recursive: true });
await fs.writeFile(CACHE, JSON.stringify(Object.fromEntries(Object.entries(nextCache).sort()), null, 1) + '\n');
await fs.writeFile('site/data.json', JSON.stringify({
  updated: new Date().toISOString(), cinemas: heliosOk ? [...CINEMAS, HELIOS] : CINEMAS, films: out,
  shows: shows.filter(s => out[s.film]).sort((a, b) => a.time.localeCompare(b.time)),
}));
console.log(`Filmy: ${Object.keys(out).length}, seanse: ${shows.length}, w tym Helios: ${shows.filter(s => s.cinema === HELIOS.id).length}`);
