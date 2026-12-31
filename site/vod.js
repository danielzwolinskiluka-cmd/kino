'use strict';
(() => {
  const PAGE = 30;            // tyle tytułów naraz, reszta po dotknięciu „Pokaż więcej”
  const TRUSTED_VOTES = 500;  // przy mniejszej liczbie głosów ocena jest mało wiarygodna
  const KINDS = { '': 'Wszystko', film: 'Filmy', serial: 'Seriale', doc: 'Dokumenty' };
  const VIEWS = { rate: 'Najlepsze', top: 'Top 10', added: 'Nowości' };
  const KIDS_GENRES = ['Familijny', 'Dla dzieci', 'Baśń'];
  const ADULT_GENRES = ['Animacja dla dorosłych', 'Horror', 'Erotyczny'];
  const DOC_GENRES = /^Dokument|dokumentaln/i;
  const AUDIO = 'Po polsku (dubbing lub lektor)', SUBS = 'Polskie napisy';
  const LOCAL = 'Polskie', FOREIGN = 'Zagraniczne';
  const KIDS = 'Dla dzieci';
  const YEARS = [['2026 i nowsze', 2026, 9999], ['2025', 2025, 2025], ['2020–2024', 2020, 2024], ['2010–2019', 2010, 2019], ['2000–2009', 2000, 2009], ['Starsze', 0, 1999]];
  const KEYS = ['kids', 'lang', 'made', 'genre', 'country', 'year'];
  const state = { service: '', kind: '', view: 'rate', q: '', ...Object.fromEntries(KEYS.map(k => [k, new Set()])) };
  try { state.service = localStorage.getItem('v-service') || ''; } catch {}
  let data = null, shown = PAGE, loadedAt = 0;

  const regions = new Intl.DisplayNames(['pl'], { type: 'region' });
  const OLD = { SU: 'ZSRR', CS: 'Czechosłowacja', XC: 'Czechosłowacja', YU: 'Jugosławia', DD: 'NRD', US: 'USA' };
  const country = code => { if (OLD[code]) return OLD[code]; try { return regions.of(code) ?? code; } catch { return code; } };

  function prepare(t) {
    t.lands = t.countries.map(country);
    t.polish = t.countries.includes('PL');
    t.doc = t.genres.some(g => DOC_GENRES.test(g));
    t.kids = (!!t.family || t.genres.some(g => KIDS_GENRES.includes(g))) && !t.genres.some(g => ADULT_GENRES.includes(g));
    t.hay = norm([t.title, t.original, ...t.directors, ...t.cast].join(' '));
  }
  // Serwisy, o które chodzi: wybrany albo wszystkie, w których jest tytuł.
  const where = t => (state.service ? t.on.filter(s => s === state.service) : t.on);
  const has = (t, s, flag) => !!t.lang?.[s]?.includes(flag);
  const speaks = (t, s) => t.polish || has(t, s, 'a');

  const TESTS = {
    kids: t => t.kids,
    lang: (t, v) => where(t).some(s => (v === AUDIO ? speaks(t, s) : has(t, s, 'n'))),
    made: (t, v) => (v === LOCAL ? t.polish : t.countries.length > 0 && !t.polish),
    genre: (t, v) => t.genres.includes(v),
    country: (t, v) => t.lands.includes(v),
    year: (t, v) => { const y = YEARS.find(x => x[0] === v); return t.year >= y[1] && t.year <= y[2]; },
  };
  function matches(t, words) {
    const on = where(t);
    if (!on.length) return false;
    if (state.kind === 'doc' ? !t.doc : state.kind && t.kind !== state.kind) return false;
    if (state.view !== 'rate' && !on.some(s => t[state.view]?.[s])) return false;
    for (const k of KEYS) if (state[k].size && ![...state[k]].some(v => TESTS[k](t, v))) return false;
    return words.every(w => t.hay.includes(w));
  }
  const words = () => norm(state.q).split(/\s+/).filter(Boolean);

  function results() {
    const w = words();
    const list = data.titles.filter(t => matches(t, w));
    const best = t => Math.min(...where(t).map(s => t.top?.[s] ?? 999));
    const newest = t => where(t).map(s => t.added?.[s] ?? '').sort().at(-1);
    const trusted = t => (!t.rate ? 0 : t.votes < TRUSTED_VOTES ? 1 : 2);
    const byRate = (a, b) => trusted(b) - trusted(a) || (b.rate ?? 0) - (a.rate ?? 0) || b.votes - a.votes;
    return list.sort({
      rate: byRate,
      top: (a, b) => best(a) - best(b) || b.votes - a.votes,
      added: (a, b) => newest(b).localeCompare(newest(a)) || b.votes - a.votes,
    }[state.view]);
  }

  const meta = t => [t.kind === 'serial' ? 'Serial' : 'Film', t.year, t.genres.join(', '), t.lands.slice(0, 3).join(', '), t.kind === 'film' ? length(t.length) : '']
    .filter(Boolean).map(esc).join(' · ');
  const stars = t => (t.rate ? `<p class="rating"><b>★ ${t.rate.toLocaleString('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</b> Filmweb, ${t.votes.toLocaleString('pl-PL')} ${plural(t.votes, 'głos', 'głosy', 'głosów')}</p>` : '');
  function voices(t, s) {
    if (t.polish) return has(t, s, 'n') ? 'polska produkcja, napisy' : 'polska produkcja';
    if (!t.lang?.[s] && t.lang?.[s] !== '') return 'język nieznany';
    const list = [has(t, s, 'a') && 'po polsku', has(t, s, 'n') && 'napisy'].filter(Boolean);
    return list.join(', ') || 'bez polskiej wersji';
  }
  const services = (t, ids) => `<div class="on">${data.services.filter(s => ids.includes(s.id)).map(s => {
    const since = state.view === 'added' && t.added?.[s.id] ? `, od ${fmtDay(t.added[s.id], { day: 'numeric', month: 'short' })}` : '';
    const url = s.id === 'netflix' ? `https://www.netflix.com/search?q=${encodeURIComponent(t.title)}` : s.url;
    return `<a class="s-${esc(s.id)}" href="${esc(url)}" target="_blank" rel="noopener" aria-label="Otwórz ${esc(s.name)}: ${esc(t.title)}"><b>${esc(s.name)}</b><span>${esc(voices(t, s.id))}${since}</span></a>`;
  }).join('')}</div>`;

  // Top 10: osobna lista filmów i seriali każdego serwisu, z miejscem na liście.
  function charts(list) {
    return data.services.filter(s => !state.service || s.id === state.service).flatMap(s => ['film', 'serial'].map(kind => {
      const own = list.filter(t => t.kind === kind && t.top?.[s.id]).sort((a, b) => a.top[s.id] - b.top[s.id]);
      return own.length ? `<h2 class="chart s-${esc(s.id)}">${esc(s.name)}: ${kind === 'film' ? 'filmy' : 'seriale'}</h2>${own.map(t => card(t, s.id)).join('')}` : '';
    })).join('') + '<p class="hint">Popularność dnia według Filmwebu. Może się różnić od listy w samym serwisie.</p>';
  }
  const card = (t, chart) => `<article class="film">
    <button type="button" class="poster" data-title="${esc(t.id)}" aria-label="Opis: ${esc(t.title)}">${t.poster ? `<img src="${esc(t.poster)}" alt="" loading="lazy">` : ''}</button>
    <div><h2>${chart ? `<span class="place">${t.top[chart]}.</span> ` : ''}${esc(t.title)}</h2><p class="meta">${meta(t)}</p>${stars(t)}
    <button type="button" class="more" data-title="${esc(t.id)}">Opis i zwiastun</button></div>${services(t, chart ? [chart] : where(t))}</article>`;

  function renderTools() {
    const row = (id, name, items) => { $(id).innerHTML = items.map(([v, l]) => `<button type="button" data-${name}="${esc(v)}" aria-pressed="${state[name] === v}">${esc(l)}</button>`).join(''); };
    row('v-service', 'service', [['', 'Wszystkie'], ...data.services.map(s => [s.id, s.name])]);
    row('v-kind', 'kind', Object.entries(KINDS));
    row('v-view', 'view', Object.entries(VIEWS));
    // „Dla dzieci” jest zawsze pod ręką, pozostałe filtry pokazują się po wybraniu.
    $('v-active').innerHTML = `<button type="button" class="kids" data-key="kids" data-value="${KIDS}" aria-pressed="${state.kids.size > 0}">${KIDS}</button>`
      + KEYS.slice(1).flatMap(k => [...state[k]].map(v => `<button type="button" class="pill" data-key="${k}" data-value="${esc(v)}" aria-label="Usuń filtr ${esc(v)}">${esc(v)} ✕</button>`)).join('');
  }
  const label = n => {
    const [one, few, many] = { film: ['film', 'filmy', 'filmów'], serial: ['serial', 'seriale', 'seriali'] }[state.kind] ?? ['tytuł', 'tytuły', 'tytułów'];
    return `${n} ${plural(n, one, few, many)}`;
  };
  function renderList() {
    const list = results(), n = list.length;
    $('v-count').textContent = n ? label(n) : '';
    if (n) {
      $('v-list').innerHTML = state.view === 'top' ? charts(list) : list.slice(0, shown).map(t => card(t)).join('')
        + (n > shown ? `<button type="button" class="button wide" data-more>Pokaż więcej (${n - shown})</button>` : '');
      return;
    }
    const was = state.view;
    state.view = 'rate';
    const all = results().length;
    state.view = was;
    $('v-list').innerHTML = `<p class="note">Nic nie pasuje do tych wyborów.${was !== 'rate' && all
      ? `<button type="button" class="button" data-view="rate">Szukaj w całym katalogu (${all})</button>`
      : '<button type="button" class="button" data-reset>Wyczyść filtry</button>'}</p>`;
  }
  function render() {
    renderTools();
    renderList();
    const age = Math.floor((Date.now() - Date.parse(data.updated)) / 864e5);
    $('v-updated').textContent = age < 1 ? 'Lista z dzisiaj' : age < 2 ? 'Lista z wczoraj' : `Lista sprzed ${age} dni`;
    $('v-updated').classList.toggle('old', age > 3);
  }

  function openTitle(id) {
    const t = data.titles.find(x => x.id === id);
    const large = t.poster?.replace(/\.\d+\.webp$/, '.10.webp');   // największy udostępniany rozmiar
    $('v-title').innerHTML = `<div class="bar"><h2 id="v-title-name">${esc(t.title)}</h2><button type="button" data-close>Zamknij</button></div>
      <div class="body"><div class="intro">${large ? `<img src="${esc(large)}" alt="Plakat">` : '<span></span>'}<div><p>${meta(t)}</p>${stars(t)}
      ${t.original && t.original !== t.title ? `<p>Tytuł oryginalny: ${esc(t.original)}</p>` : ''}${t.directors.length ? `<p>Reżyseria: ${esc(t.directors.join(', '))}</p>` : ''}</div></div>
      <p class="synopsis">${t.about ? esc(t.about) : 'Brak opisu.'}</p>${t.cast.length ? `<p>Obsada: ${esc(t.cast.join(', '))}</p>` : ''}
      <div class="links"><a class="button main" href="https://www.filmweb.pl${esc(t.link)}" target="_blank" rel="noopener">Zwiastun i więcej na Filmwebie</a></div>
      <h2>Gdzie obejrzeć</h2>${services(t, t.on)}<p class="hint">„Po polsku” oznacza dubbing albo lektora. Źródło danych ich nie rozróżnia.</p></div>`;
    $('v-title').showModal();
    $('v-title').scrollTop = 0;
  }

  function renderFilters() {
    const w = words();
    const available = (k, v) => {
      const chosen = state[k];
      state[k] = new Set([v]);
      const any = data.titles.some(t => matches(t, w));
      state[k] = chosen;
      return any;
    };
    const pill = (k, v) => { const on = state[k].has(v); return `<button type="button" class="pill" data-key="${k}" data-value="${esc(v)}" aria-pressed="${on}"${!on && !available(k, v) ? ' disabled' : ''}>${esc(v)}</button>`; };
    const group = (title, k, values, hint = '') => `<fieldset><legend>${title}</legend><div class="pills">${values.map(v => pill(k, v)).join('')}</div>${hint}</fieldset>`;
    const count = f => Object.entries(data.titles.flatMap(f).reduce((m, x) => { m[x] = (m[x] ?? 0) + 1; return m; }, {}));
    const names = (f, min) => count(f).filter(([, n]) => n >= min).map(([x]) => x).sort((a, b) => a.localeCompare(b, 'pl'));
    const n = results().length, top = $('v-filters').scrollTop;
    $('v-filters').innerHTML = `<div class="bar"><h2 id="v-filters-name">Filtry</h2><button type="button" data-close>Zamknij</button></div><div class="body">
      ${group('Dla kogo', 'kids', [KIDS])}
      ${group('Język', 'lang', [AUDIO, SUBS], '<p class="hint">Źródło danych nie rozróżnia dubbingu i lektora.</p>')}
      ${group('Produkcja', 'made', [LOCAL, FOREIGN])}
      ${group('Rok', 'year', YEARS.map(y => y[0]))}
      ${group('Gatunek', 'genre', names(t => t.genres, 3))}
      ${group('Kraj produkcji', 'country', names(t => t.lands, 5))}
      </div><div class="actions"><button type="button" class="button" data-reset>Wyczyść</button><button type="button" class="button main" data-close>${n ? `Pokaż ${label(n)}` : 'Brak wyników'}</button></div>`;
    $('v-filters').scrollTop = top;
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !data || !b.closest('#view-vod, #v-title, #v-filters')) return;
    const { dataset: d } = b;
    if ('close' in d) return;                      // zamykanie okien obsługuje app.js
    if (d.title) return openTitle(d.title);
    if (b.id === 'v-open-filters') { renderFilters(); return $('v-filters').showModal(); }
    if ('more' in d) { shown += PAGE; return renderList(); }
    if ('service' in d) { state.service = d.service; try { localStorage.setItem('v-service', d.service); } catch {} }
    else if ('kind' in d) state.kind = d.kind;
    else if (d.view) state.view = d.view;
    else if (d.key) state[d.key].has(d.value) ? state[d.key].delete(d.value) : state[d.key].add(d.value);
    else if ('reset' in d) {
      for (const k of KEYS) state[k].clear();
      state.q = $('v-q').value = '';
      if (!b.closest('dialog')) { state.kind = ''; state.view = 'rate'; }
    } else return;
    const { key, value } = d;
    shown = PAGE;
    render();
    if ($('v-filters').open) {
      renderFilters();
      [...$('v-filters').querySelectorAll('.pill')].find(p => p.dataset.key === key && p.dataset.value === value)?.focus({ preventScroll: true });
    }
  });
  $('v-q').addEventListener('input', e => { state.q = e.target.value.trim(); shown = PAGE; if (data) renderList(); });
  $('v-q').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

  async function load() {
    try {
      const r = await fetch('vod.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      const fresh = await r.json();
      fresh.titles.forEach(prepare);
      if (!fresh.services.some(s => s.id === state.service)) state.service = '';
      data = fresh;
      loadedAt = Date.now();
      render();
    } catch {
      if (data) return;
      $('v-list').innerHTML = '<p class="note">Nie udało się wczytać filmów. Sprawdź połączenie z internetem.<button type="button" class="button" id="v-retry">Spróbuj ponownie</button></p>';
      $('v-retry').onclick = load;
    }
  }
  // Dane są spore, więc pobieramy je dopiero po wejściu do tego działu.
  const visit = () => { if (location.hash === '#w-domu' && Date.now() - loadedAt > 60 * 6e4) load(); };
  addEventListener('hashchange', visit);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) visit(); });
  visit();
})();
