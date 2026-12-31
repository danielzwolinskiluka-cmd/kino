'use strict';
const $ = id => document.getElementById(id);
const GRACE_MIN = 15;      // tyle minut po starcie seans jest jeszcze widoczny
const LOW_FREE = 20;       // % wolnych miejsc, od którego pokazujemy „mało miejsc”
const MIN_VOTES = 100;     // przy mniejszej liczbie głosów ocena jest mało wiarygodna
const VERSIONS = { napisy: 'napisy', dubbing: 'dubbing', lektor: 'lektor', polski: 'po polsku', oryginal: 'oryginał' };
const LANGS = {
  'Po polsku': ['polski'],
  'Z napisami': ['napisy'],
  'Z lektorem': ['lektor'],
  'Dubbing': ['dubbing'],
};

let data = null;
let day = null;
const state = { cinema: '', q: '', lang: new Set(), format: new Set(), genre: new Set(), country: new Set(), sort: 'shows' };
try { state.cinema = localStorage.getItem('cinema') || ''; } catch {}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const norm = s => (s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Godziny seansów są czasem polskim, więc „teraz” też liczymy dla Warszawy.
const warsaw = ms => new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' }).slice(0, 16).replace(' ', 'T');
const today = () => warsaw(Date.now()).slice(0, 10);
const addDay = d => new Date(Date.parse(d + 'T12:00Z') + 864e5).toISOString().slice(0, 10);
const fmtDay = (d, opt) => new Date(d + 'T12:00Z').toLocaleDateString('pl-PL', { timeZone: 'UTC', ...opt });
const upcoming = () => { const min = warsaw(Date.now() - GRACE_MIN * 6e4); return data.shows.filter(s => s.time >= min); };
const plural = (n, one, few, many) => n === 1 ? one : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? few : many;

function matches(s) {
  const f = data.films[s.film];
  if (s.day !== day) return false;
  if (state.cinema && s.cinema !== state.cinema) return false;
  if (state.lang.size && ![...state.lang].some(l => LANGS[l].includes(s.version))) return false;
  if (state.format.size && !s.formats.some(x => state.format.has(x))) return false;
  if (state.genre.size && !f.genres.some(x => state.genre.has(x))) return false;
  if (state.country.size && !f.countries.some(x => state.country.has(x))) return false;
  const hay = norm([f.name, f.directors, f.cast].join(' '));
  return norm(state.q).split(/\s+/).every(w => hay.includes(w));
}

function visibleFilms() {
  const map = new Map();
  for (const s of upcoming()) if (matches(s)) map.has(s.film) ? map.get(s.film).push(s) : map.set(s.film, [s]);
  const list = [...map];
  const name = ([a], [b]) => data.films[a].name.localeCompare(data.films[b].name, 'pl');
  // Najpierw filmy z wiarygodną oceną, potem z garstką głosów, na końcu bez oceny.
  const tier = r => !r?.rate ? 0 : r.votes < MIN_VOTES ? 1 : 2;
  const byRating = ([a], [b]) => {
    const x = data.films[a].rating, y = data.films[b].rating;
    return tier(y) - tier(x) || (y?.rate ?? 0) - (x?.rate ?? 0);
  };
  const by = {
    shows: (a, b) => b[1].length - a[1].length || name(a, b),
    time: (a, b) => a[1][0].time.localeCompare(b[1][0].time) || name(a, b),
    rating: (a, b) => byRating(a, b) || name(a, b),
  };
  return list.sort(by[state.sort]);
}

const length = m => m ? (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`) : '';
const meta = f => [f.genres.join(', '), length(f.length), f.countries.join(', ')].filter(Boolean).map(esc).join(' · ');
function rating(f, link) {
  if (!f.rating?.rate) return '';
  const r = f.rating;
  const text = `<b>★ ${r.rate.toLocaleString('pl-PL', { minimumFractionDigits: 1 })}</b> Filmweb, ${r.votes.toLocaleString('pl-PL')} ${plural(r.votes, 'głos', 'głosy', 'głosów')}`;
  return `<p class="rating">${link ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${text}</a>` : text}</p>`;
}

// Cena przy zakupie dziś: w Heliosie zależy od tego, ile dni zostało do seansu.
const zl = n => `${n.toLocaleString('pl-PL', { minimumFractionDigits: 2 })}\u00a0zł`;
function price(s, full) {
  const p = s.price;
  if (!p) return full ? 'cena na stronie kina' : '';
  const left = Math.max(0, Math.round((Date.parse(s.time.slice(0, 10)) - Date.parse(today())) / 864e5));
  const n = p.steps ? (p.steps.find(([d]) => left >= d) ?? p.steps.at(-1))[1] : p.n;
  return `${p.about ? 'ok. ' : p.from ? 'od ' : ''}${zl(n)}${full && p.u ? `, ulg.\u00a0${zl(p.u)}` : ''}`;
}
function priceNotes(shows) {
  const notes = data.cinemas.filter(c => c.prices && shows.some(s => s.cinema === c.id)).map(c => {
    const own = shows.filter(s => s.cinema === c.id), any = f => own.some(s => s.price && f(s.price)), text = [];
    if (any(p => p.steps)) text.push('cena przy zakupie dziś, im wcześniej kupisz, tym taniej.');
    if (c.id === 'helios') text.push('Przez internet kino dolicza 1,50 zł do biletu.');
    if (any(p => p.from)) text.push('„Od” oznacza zwykły fotel, za wygodniejszy dopłacasz 3–10 zł.');
    if (any(p => p.about)) text.push('„Ok.” oznacza, że cena może być inna niż w cenniku.');
    if (own.some(s => s.formats.includes('3D'))) text.push('Okulary 3D kosztują dodatkowo.');
    return `<li><b>${esc(c.name)}:</b> ${text.join(' ')} <a href="${esc(c.prices)}" target="_blank" rel="noopener">Cennik kina</a></li>`;
  });
  return notes.length ? `<div class="price-notes"><h3>Ceny biletów</h3><p>Ceny pochodzą z cenników kin. Ostateczną zobaczysz przed zapłatą. Bilet ulgowy w Kinepolis i Plazie: dzieci do 12 lat, uczniowie do 19, studenci do 26 i seniorzy od 60 lat.</p><ul>${notes.join('')}</ul></div>` : '';
}

function show(s, full) {
  const started = s.time < warsaw(Date.now());
  const lines = [[VERSIONS[s.version] || s.version, ...s.formats].join(', ')];
  if (full && s.room) lines.push(s.room);
  const cost = price(s, full);
  let seats = '';
  if (s.sold) seats = '<span class="low">wyprzedane</span>';
  else if (started) seats = '<span>już się zaczął</span>';
  else if (s.free !== null && s.free < LOW_FREE) seats = `<span class="low">mało miejsc${full ? ` (ok. ${s.free}%)` : ''}</span>`;
  else if (full && s.free !== null) seats = `<span>wolne ok. ${s.free}%</span>`;
  const inner = `<span class="time">${s.time.slice(11)}</span>${lines.map(l => `<span>${esc(l)}</span>`).join('')}${cost ? `<span class="price">${esc(cost)}</span>` : ''}${seats}`;
  return s.url && !s.sold
    ? `<a class="show${started ? ' off' : ''}" href="${esc(s.url)}" target="_blank" rel="noopener" aria-label="Kup bilet: ${esc(data.films[s.film].name)}, ${s.time.slice(11)}, ${esc([...lines, cost].filter(Boolean).join(', '))}">${inner}</a>`
    : `<div class="show off">${inner}</div>`;
}
const byCinema = (shows, full) => data.cinemas.map(c => {
  const own = shows.filter(s => s.cinema === c.id);
  return own.length ? `<section class="where c${esc(c.id)}"><h3>${esc(c.name)}</h3><div class="shows">${own.map(s => show(s, full)).join('')}</div></section>` : '';
}).join('');

function renderDays() {
  const t = today();
  const days = [...new Set([t, ...upcoming().map(s => s.day)])].filter(d => d >= t).sort();
  if (!days.includes(day)) day = t;
  $('days').innerHTML = days.map(d => {
    const label = d === t ? 'Dziś' : d === addDay(t) ? 'Jutro' : fmtDay(d, { weekday: 'short' });
    return `<button type="button" data-day="${d}" aria-pressed="${d === day}"><b>${label}</b>${fmtDay(d, { day: 'numeric', month: 'short' })}</button>`;
  }).join('');
}

function renderTools() {
  $('cinemas').innerHTML = [{ id: '', name: 'Wszystkie' }, ...data.cinemas]
    .map(c => `<button type="button" data-cinema="${esc(c.id)}" aria-pressed="${state.cinema === c.id}">${esc(c.short ?? c.name)}</button>`).join('');
  const top = state.sort === 'rating';
  $('top-rated').innerHTML = `<button type="button" class="pill" data-key="sort" data-value="${top ? 'shows' : 'rating'}" aria-pressed="${top}">★ Najwyżej oceniane na Filmwebie</button>`;
  $('active').innerHTML = ['lang', 'format', 'genre', 'country'].flatMap(k => [...state[k]].map(v =>
    `<button type="button" class="pill" data-key="${k}" data-value="${esc(v)}" aria-label="Usuń filtr ${esc(v)}">${esc(v)} ✕</button>`)).join('');
}

function renderList() {
  const films = visibleFilms();
  if (films.length) {
    $('list').innerHTML = films.map(([id, shows]) => {
      const f = data.films[id];
      return `<article class="film">
        <button type="button" class="poster" data-film="${esc(id)}" aria-label="Opis filmu ${esc(f.name)}">${f.poster ? `<img src="${esc(f.poster)}" alt="" loading="lazy">` : ''}</button>
        <div><h2>${esc(f.name)}</h2><p class="meta">${meta(f)}</p>${rating(f)}
        <button type="button" class="more" data-film="${esc(id)}">Opis i zwiastun</button></div>
        ${byCinema(shows)}</article>`;
    }).join('');
    return;
  }
  const filtered = state.q || state.cinema || ['lang', 'format', 'genre', 'country'].some(k => state[k].size);
  if (filtered && upcoming().some(s => s.day === day)) {
    $('list').innerHTML = '<p class="note">Tego dnia nic nie pasuje do wyszukiwania.<button type="button" class="button" data-reset>Wyczyść filtry</button></p>';
  } else {
    const next = upcoming().map(s => s.day).filter(d => d > day).sort()[0];
    $('list').innerHTML = `<p class="note">${day === today() ? 'Na dziś to już wszystkie seanse.' : 'Brak seansów tego dnia.'}${next ? `<button type="button" class="button" data-day="${next}">Pokaż ${next === addDay(today()) ? 'jutro' : esc(fmtDay(next, { weekday: 'long', day: 'numeric', month: 'long' }))}</button>` : ''}</p>`;
  }
}

function renderUpdated() {
  const min = Math.round((Date.now() - Date.parse(data.updated)) / 6e4);
  $('updated').textContent = min < 2 ? 'Zaktualizowano przed chwilą' : min < 60 ? `Zaktualizowano ${min} min temu`
    : min < 1440 ? `Zaktualizowano ${Math.round(min / 60)} godz. temu` : `Dane z ${new Date(data.updated).toLocaleDateString('pl-PL')}`;
  $('updated').classList.toggle('old', min > 1440);
}
function render() { renderDays(); renderTools(); renderList(); renderUpdated(); }

function openFilm(id) {
  const f = data.films[id];
  const shows = upcoming().filter(s => s.film === id && s.day === day && (!state.cinema || s.cinema === state.cinema));
  const link = (url, text, cls = '') => url ? `<a class="button ${cls}" href="${esc(url)}" target="_blank" rel="noopener">${text}</a>` : '';
  $('film').innerHTML = `<div class="bar"><h2 id="film-title">${esc(f.name)}</h2><button type="button" data-close>Zamknij</button></div>
    <div class="body"><div class="intro">${f.posterLarge ? `<img src="${esc(f.posterLarge)}" alt="Plakat">` : '<span></span>'}<div>
      <p>${meta(f)}</p>${rating(f, true)}${f.directors ? `<p>Reżyseria: ${esc(f.directors)}</p>` : ''}</div></div>
    <div class="links">${link(f.trailer, 'Zobacz zwiastun', 'main')}${link(f.link, 'Strona filmu')}</div>
    <p class="synopsis">${f.synopsis ? esc(f.synopsis) : 'Kino nie podało jeszcze opisu.'}</p>
    ${f.cast ? `<p>Obsada: ${esc(f.cast)}</p>` : ''}
    <h2>Bilety: ${esc(day === today() ? 'dziś' : fmtDay(day, { weekday: 'long', day: 'numeric', month: 'long' }))}</h2>
    ${byCinema(shows, true)}${priceNotes(shows)}</div>`;
  $('film').showModal();
  $('film').scrollTop = 0;
}

// Czy wartość filtra da jakiś film przy pozostałych wybranych filtrach, dniu, kinie i wyszukiwaniu.
function available(key, value, shows) {
  const chosen = state[key];
  state[key] = new Set([value]);
  const any = shows.some(matches);
  state[key] = chosen;
  return any;
}

function renderFilters() {
  const films = Object.values(data.films);
  const uniq = a => [...new Set(a)].sort((x, y) => x.localeCompare(y, 'pl'));
  const pill = (k, v, label, on, off) => `<button type="button" class="pill" data-key="${k}" data-value="${esc(v)}" aria-pressed="${on}"${off ? ' disabled' : ''}>${esc(label)}</button>`;
  const group = (title, k, values) => values.length ? `<fieldset><legend>${title}</legend><div class="pills">${values.map(v => pill(k, v, v, state[k].has(v), !state[k].has(v) && !available(k, v, shows))).join('')}</div></fieldset>` : '';
  const shows = upcoming().filter(s => s.day === day);
  const n = visibleFilms().length;
  const top = $('filters').scrollTop;
  $('filters').innerHTML = `<div class="bar"><h2 id="filters-title">Filtry</h2><button type="button" data-close>Zamknij</button></div><div class="body">
    <fieldset><legend>Kolejność</legend><div class="pills">${[['shows', 'Najwięcej seansów'], ['time', 'Najbliższa godzina'], ['rating', 'Najwyżej oceniane']].map(([v, l]) => pill('sort', v, l, state.sort === v)).join('')}</div></fieldset>
    ${group('Język', 'lang', Object.keys(LANGS))}
    ${group('Gatunek', 'genre', uniq(films.flatMap(f => f.genres)))}
    ${group('Kraj produkcji', 'country', uniq(films.flatMap(f => f.countries)))}
    ${group('Format i sala', 'format', uniq(data.shows.flatMap(s => s.formats)))}
    </div><div class="actions"><button type="button" class="button" data-reset>Wyczyść</button><button type="button" class="button main" data-close>${n ? `Pokaż ${n} ${plural(n, 'film', 'filmy', 'filmów')}` : 'Brak filmów'}</button></div>`;
  $('filters').scrollTop = top;
}

function setCinema(id) { state.cinema = id; try { localStorage.setItem('cinema', id); } catch {} }

document.addEventListener('click', e => {
  if (e.target.matches('dialog')) return e.target.close();   // dotknięcie tła
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if ('close' in d) return b.closest('dialog').close();
  if (!data || b.closest('[id^="v-"], [id^="t-"], #view-vod, #view-tv')) return;
  if (d.film) return openFilm(d.film);
  if (b.id === 'open-filters') { renderFilters(); return $('filters').showModal(); }
  if (d.day) { day = d.day; scrollTo(0, 0); }
  else if ('cinema' in d) setCinema(d.cinema);
  else if (d.key === 'sort') state.sort = d.value;
  else if (d.key) state[d.key].has(d.value) ? state[d.key].delete(d.value) : state[d.key].add(d.value);
  else if ('reset' in d) {
    for (const k of ['lang', 'format', 'genre', 'country']) state[k].clear();
    state.sort = 'shows'; state.q = $('q').value = '';
    if (!b.closest('dialog')) setCinema('');
  } else return;
  const { key, value } = d;
  render();
  if ($('filters').open) {
    renderFilters();
    [...$('filters').querySelectorAll('.pill')].find(p => p.dataset.key === key && p.dataset.value === value)?.focus({ preventScroll: true });
  }
});
$('q').addEventListener('input', e => { state.q = e.target.value.trim(); if (data) renderList(); });
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

let loadedAt = 0;
async function load() {
  try {
    const r = await fetch('data.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    data = await r.json();
    if (!data.cinemas.some(c => c.id === state.cinema)) state.cinema = '';
    loadedAt = Date.now();
    render();
  } catch {
    if (!data) $('list').innerHTML = '<p class="note">Nie udało się wczytać repertuaru. Sprawdź połączenie z internetem.<button type="button" class="button" onclick="load()">Spróbuj ponownie</button></p>';
  }
}
load();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (Date.now() - loadedAt > 5 * 6e4) load(); else if (data) render();
});
setInterval(() => { if (data && !document.hidden) { renderDays(); renderUpdated(); } }, 6e4);

// Ekran wyboru, kino, filmy w domu albo telewizja: zależnie od końcówki adresu, więc działa też „wstecz”.
function route() {
  const view = { '#kino': 'kino', '#w-domu': 'vod', '#tv': 'tv' }[location.hash] || 'home';
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  for (const v of ['home', 'kino', 'vod', 'tv']) $(`view-${v}`).hidden = v !== view;
  document.title = { home: 'Kino, filmy i telewizja', kino: 'Repertuar kin', vod: 'Filmy w domu', tv: 'Program TV' }[view];
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
