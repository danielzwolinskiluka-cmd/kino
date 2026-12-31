'use strict';
(() => {
  const PAGE = 60;
  const CATS = { '': 'Wszystko', film: 'Filmy', serial: 'Seriale', sport: 'Sport', dzieci: 'Dla dzieci', dokument: 'Dokument', rozrywka: 'Rozrywka', info: 'Informacje', muzyka: 'Muzyka', inne: 'Inne' };
  const WHEN = { now: 'Teraz', evening: 'Wieczór', day: 'Cały dzień', week: '5 dni' };
  const SOON_MIN = 120;
  const state = { day: '', when: 'now', cat: '', sport: '', q: '', mine: false, best: false, fresh: false };
  let mine = new Set();
  try { mine = new Set(JSON.parse(localStorage.getItem('t-channels') || '[]')); state.mine = localStorage.getItem('t-mine') === '1' && mine.size > 0; } catch {}
  const remember = () => { try { localStorage.setItem('t-channels', JSON.stringify([...mine])); localStorage.setItem('t-mine', state.mine ? '1' : '0'); } catch {} };
  let info = null, loadedAt = 0, shown = PAGE;
  const days = {}, notes = {};

  const nowMin = () => Date.now() / 6e4;
  const tvToday = () => warsaw(Date.now() - 5 * 36e5).slice(0, 10);   // po północy trwa jeszcze wczorajszy wieczór
  const clock = min => warsaw(min * 6e4).slice(11, 16);
  const end = p => p.s + p.m;
  // Pełna nazwa kanału pokazuje tylko ten kanał, inaczej szukamy słów w tytułach i nazwach.
  function words() {
    const q = norm(state.q).trim(), exact = info?.channels.findIndex(c => norm(c.name) === q) ?? -1;
    return exact >= 0 ? [exact] : q.split(/\s+/).filter(Boolean);
  }
  const filtered = () => !!(state.cat || words().length);
  const chan = p => info.channels[p.c];

  async function json(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  async function loadDay(d) {
    return days[d] ??= json(`tv-${d}.json`).then(list => list.map((p, i) => ({ ...p, i, day: d, hay: norm([p.t, p.u, p.g, p.p, p.k === 'sport' ? 'sport' : '', info.channels[p.c].name].join(' ')) })))
      .catch(e => { delete days[d]; throw e; });
  }
  const loaded = {};
  async function need() {
    const list = state.when === 'week' ? info.days.filter(d => d >= tvToday()) : [state.day];
    await Promise.all(list.map(async d => { loaded[d] ??= await loadDay(d); }));
  }

  // Audycje z wybranego dnia i pory, przed filtrem kategorii.
  function inTime(when = state.when) {
    const n = nowMin();
    if (when === 'week') return info.days.flatMap(d => loaded[d] ?? []).filter(p => end(p) > n);
    const list = (loaded[state.day] ?? []).filter(p => end(p) > n);
    if (when === 'now') return list.filter(p => p.s <= n + (filtered() ? SOON_MIN : 0));
    if (when === 'evening') {
      // Od 19:45 do 23:30, razem z tym, co trwa jeszcze o 20:00.
      const from = (p => warsaw(p.s * 6e4).slice(11, 16));
      return list.filter(p => { const t = from(p); return (t >= '19:45' && t <= '23:30') || (t < '19:45' && t >= '05:00' && clock(end(p)) > '20:15' && p.m < 600); });
    }
    return list;
  }
  function matches(p, w, cat = state.cat, sport = state.sport) {
    if (state.mine && !mine.has(chan(p).name)) return false;
    if (cat && p.k !== cat) return false;
    if (cat === 'sport' && sport && p.p !== sport) return false;
    if (cat === 'sport' && state.fresh && p.x) return false;
    return w.every(x => (typeof x === 'number' ? p.c === x : p.hay.includes(x)));
  }

  const ago = p => (p.s <= nowMin() && end(p) > nowMin() ? `<span class="bar-on" aria-hidden="true"><i style="width:${Math.round((nowMin() - p.s) / p.m * 100)}%"></i></span>` : '');
  const about = p => [p.p && !norm(p.t).startsWith(norm(p.p).split(' ')[0]) ? p.p : p.g, p.e, p.y || '', p.l].filter(Boolean).map(esc).join(' · ');
  const row = (p, withChannel) => `<button type="button" class="prog${p.s <= nowMin() ? ' live' : ''}" data-show="${p.day}|${p.i}">
    <span class="time">${clock(p.s)}</span><span class="what"><b>${esc(p.t)}</b>${withChannel ? `<em>${esc(chan(p).name)}</em>` : ''}<small>${[p.r ? `★ ${p.r.toLocaleString('pl-PL', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}` : '', p.x ? 'powtórka' : '', about(p)].filter(Boolean).join(' · ')}</small>${ago(p)}</span></button>`;

  const dayName = d => (d === tvToday() ? 'Dziś' : d === addDay(tvToday()) ? 'Jutro' : fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }));

  function renderTools() {
    const t = tvToday();
    $('t-days').innerHTML = info.days.filter(d => d >= t).map(d => `<button type="button" data-tvday="${d}" aria-pressed="${state.when !== 'week' && d === state.day}"><b>${d === t ? 'Dziś' : d === addDay(t) ? 'Jutro' : fmtDay(d, { weekday: 'short' })}</b>${fmtDay(d, { day: 'numeric', month: 'short' })}</button>`).join('');
    $('t-when').innerHTML = Object.entries(WHEN).map(([k, l]) => {
      const off = (k === 'now' && state.day !== t && state.when !== 'week') || (k === 'week' && !filtered());
      return `<button type="button" data-when="${k}" aria-pressed="${state.when === k}"${off ? ' disabled' : ''}>${l}</button>`;
    }).join('');
    const w = words(), base = inTime(state.when);
    const can = (c, s = '') => base.some(p => matches(p, w, c, s));
    $('t-cats').innerHTML = Object.entries(CATS).map(([k, l]) => `<button type="button" class="pill" data-cat="${k}" aria-pressed="${state.cat === k}"${k && state.cat !== k && !(state.when === 'now' ? canSoon(k, w) : can(k)) ? ' disabled' : ''}>${l}</button>`).join('');
    const sports = state.cat === 'sport' ? [...new Set(Object.values(loaded).flat().filter(p => p.p).map(p => p.p))].sort((a, b) => (a === 'Inny sport') - (b === 'Inny sport') || a.localeCompare(b, 'pl')) : [];
    $('t-sports').innerHTML = sports.length ? [['', 'Każdy sport'], ...sports.map(s => [s, s])].map(([v, l]) => `<button type="button" class="pill" data-sport="${esc(v)}" aria-pressed="${state.sport === v}"${v && state.sport !== v && !can('sport', v) ? ' disabled' : ''}>${esc(l)}</button>`).join('') : '';
    $('t-active').innerHTML = [
      mine.size ? `<button type="button" class="kids" data-toggle="mine" aria-pressed="${state.mine}">★ Moje kanały</button>` : '',
      state.cat === 'film' ? `<button type="button" class="kids" data-toggle="best" aria-pressed="${state.best}">Najwyżej oceniane</button>` : '',
      state.cat === 'sport' ? `<button type="button" class="kids" data-toggle="fresh" aria-pressed="${state.fresh}">Bez powtórek</button>` : '',
    ].join('');
    $('t-updated').textContent = Date.now() - Date.parse(info.updated) < 40 * 36e5 ? '' : `Program z ${new Date(info.updated).toLocaleDateString('pl-PL')}`;
  }
  // Bez wybranej kategorii „Teraz” pokazuje tylko trwające, a z kategorią także zaczynające się za chwilę.
  const canSoon = (cat, w) => { const n = nowMin(); return (loaded[state.day] ?? []).some(p => end(p) > n && p.s <= n + SOON_MIN && matches(p, w, cat, '')); };

  function channelCards() {
    const w = words(), by = new Map();
    const source = state.when === 'now' ? (loaded[state.day] ?? []).filter(p => end(p) > nowMin()) : inTime();
    for (const p of source) if (matches(p, w)) by.has(p.c) ? by.get(p.c).push(p) : by.set(p.c, [p]);
    const max = { now: 3, evening: 5, day: 5 }[state.when] ?? 5;
    const list = [...by].sort((a, b) => a[0] - b[0]);
    let group = '';
    return { n: list.length, html: list.map(([c, own]) => {
      const ch = info.channels[c], head = ch.group !== group ? `<h2 class="group">${esc(group = ch.group)}</h2>` : '';
      return `${head}<section class="channel"><h3><button type="button" data-channel="${c}">${esc(ch.name)}<span>cały dzień ›</span></button></h3>${own.slice(0, max).map(p => row(p)).join('')}</section>`;
    }) };
  }

  function renderList() {
    if (!filtered()) {
      const { n, html } = channelCards();
      $('t-count').textContent = '';
      $('t-list').innerHTML = n ? html.slice(0, shown).join('') + (n > shown ? `<button type="button" class="button wide" data-more>Pokaż więcej kanałów (${n - shown})</button>` : '')
        : empty();
      return;
    }
    const w = words(), n = nowMin();
    const list = inTime().filter(p => matches(p, w));
    const best = state.cat === 'film' && state.best;
    list.sort((a, b) => (best ? (b.r ?? 0) - (a.r ?? 0) : 0) || a.s - b.s || a.c - b.c);
    $('t-count').textContent = list.length ? `${list.length} ${plural(list.length, 'audycja', 'audycje', 'audycji')}` : '';
    if (!list.length) { $('t-list').innerHTML = empty(); return; }
    let last = '';
    $('t-list').innerHTML = list.slice(0, shown).map(p => {
      const running = p.s <= n;
      const head = best ? (state.when === 'week' ? dayName(p.day) : '') : `${state.when === 'week' ? `${dayName(p.day)}${running ? ', teraz' : ''}` : running ? 'Teraz' : state.when === 'now' ? 'W ciągu dwóch godzin' : `Od ${clock(p.s).slice(0, 2)}:00`}`;
      const h = head && head !== last ? `<h2 class="group">${esc(last = head)}</h2>` : '';
      return h + row(p, true);
    }).join('') + (list.length > shown ? `<button type="button" class="button wide" data-more>Pokaż więcej (${list.length - shown})</button>` : '');
  }
  function empty() {
    const wider = state.when !== 'week' && filtered();
    return `<p class="note">Nic nie pasuje do tych wyborów.${wider ? '<button type="button" class="button" data-when="week">Szukaj we wszystkich dniach</button>' : '<button type="button" class="button" data-reset>Wyczyść wybory</button>'}</p>`;
  }

  let turn = 0;
  async function render() {
    const mineTurn = ++turn;
    const t = tvToday();
    if (!info.days.includes(state.day) || state.day < t) state.day = info.days.find(d => d >= t) ?? info.days.at(-1);
    if (state.when === 'now' && state.day !== t) state.when = 'day';
    if (state.when === 'week' && !filtered()) state.when = state.day === t ? 'now' : 'day';
    try { await need(); } catch {
      if (mineTurn === turn) $('t-list').innerHTML = '<p class="note">Nie udało się wczytać programu. Sprawdź połączenie z internetem.<button type="button" class="button" data-retry>Spróbuj ponownie</button></p>';
      return;
    }
    if (mineTurn !== turn) return;   // w międzyczasie wybrano coś innego
    renderTools();
    renderList();
  }

  async function openShow(key) {
    const [d, i] = key.split('|'), p = loaded[d][i];
    const when = `${dayName(d)}, ${clock(p.s)}–${clock(end(p))}`;
    $('t-show').innerHTML = `<div class="bar"><h2 id="t-show-name">${esc(p.t)}</h2><button type="button" data-close>Zamknij</button></div>
      <div class="body"><p><b>${esc(chan(p).name)}</b><br>${esc(when)} (${length(p.m)})</p>${p.r ? `<p class="rating"><b>★ ${p.r.toLocaleString('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</b> Filmweb</p>` : ''}
      <p>${[p.x ? 'Powtórka' : '', about(p), p.a ? `od ${p.a} lat` : ''].filter(Boolean).join(' · ')}</p>${p.u ? `<p>${esc(p.u)}</p>` : ''}<p id="t-note" class="synopsis"></p>${again(p)}
      <div class="links"><button type="button" class="button" data-channel="${p.c}">Cały dzień: ${esc(chan(p).name)}</button></div></div>`;
    if (!$('t-show').open) $('t-show').showModal();
    $('t-show').scrollTop = 0;
    try {
      notes[d] ??= await json(`tv-${d}-opisy.json`);
      const el = $('t-note');
      if (el && $('t-show-name')?.textContent === p.t) el.textContent = notes[d][i] || 'Brak opisu.';
    } catch { if ($('t-note')) $('t-note').textContent = 'Nie udało się wczytać opisu.'; }
  }
  // Inne godziny tej samej audycji w już wczytanych dniach.
  function again(p) {
    const same = Object.values(loaded).flat().filter(o => o !== p && o.t === p.t && o.u === p.u && o.y === p.y && o.s > nowMin()).sort((a, b) => a.s - b.s).slice(0, 4);
    return same.length ? `<h2>Także w innym terminie</h2><ul>${same.map(o => `<li>${esc(dayName(o.day))} ${clock(o.s)}, ${esc(chan(o).name)}</li>`).join('')}</ul>` : '';
  }
  function openChannel(c) {
    const own = (loaded[state.day] ?? []).filter(p => p.c === Number(c));
    $('t-show').innerHTML = `<div class="bar"><h2 id="t-show-name">${esc(info.channels[c].name)}, ${esc(dayName(state.day).toLowerCase())}</h2><button type="button" data-close>Zamknij</button></div>
      <div class="body">${own.map(p => row(p)).join('') || '<p>Brak programu na ten dzień.</p>'}</div>`;
    if (!$('t-show').open) $('t-show').showModal();
    $('t-show').scrollTop = 0;
    const live = $('t-show').querySelectorAll('.prog')[own.findIndex(p => end(p) > nowMin())];
    if (live && own[0] && end(own[0]) <= nowMin()) $('t-show').scrollTop = live.offsetTop - 90;
  }
  function renderChannels() {
    const top = $('t-channels').scrollTop, groups = [...new Set(info.channels.map(c => c.group))];
    $('t-channels').innerHTML = `<div class="bar"><h2 id="t-channels-name">Moje kanały</h2><button type="button" data-close>Zamknij</button></div><div class="body">
      <p>Zaznacz kanały, które masz. Potem przyciskiem „★ Moje kanały” pokażesz tylko je.</p>
      ${groups.map(g => `<fieldset><legend>${esc(g)}</legend><div class="pills">${info.channels.filter(c => c.group === g && !c.off).map(c => `<button type="button" class="pill" data-mine="${esc(c.name)}" aria-pressed="${mine.has(c.name)}">${esc(c.name)}</button>`).join('')}</div></fieldset>`).join('')}
      </div><div class="actions"><button type="button" class="button" data-nomine>Odznacz</button><button type="button" class="button main" data-close>${mine.size ? `Gotowe (${mine.size})` : 'Gotowe'}</button></div>`;
    $('t-channels').scrollTop = top;
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !info || !b.closest('#view-tv, #t-show, #t-channels')) return;
    const d = b.dataset;
    if ('close' in d) return;
    if (d.show) return openShow(d.show);
    if (d.channel) return openChannel(d.channel);
    if (b.id === 't-open-channels') { renderChannels(); return $('t-channels').showModal(); }
    if ('more' in d) { shown += PAGE; return renderList(); }
    if (d.mine || 'nomine' in d) {
      if (d.mine) mine.has(d.mine) ? mine.delete(d.mine) : mine.add(d.mine); else mine.clear();
      state.mine = mine.size > 0;
      remember(); renderChannels();
      if (d.mine) [...$('t-channels').querySelectorAll('.pill')].find(x => x.dataset.mine === d.mine)?.focus({ preventScroll: true });
    }
    else if (d.tvday) { state.day = d.tvday; if (state.when === 'week') state.when = 'day'; scrollTo(0, 0); }
    else if (d.when) state.when = d.when;
    else if ('cat' in d) { state.cat = d.cat; state.sport = ''; }
    else if ('sport' in d) state.sport = d.sport;
    else if (d.toggle) { state[d.toggle] = !state[d.toggle]; remember(); }
    else if ('reset' in d) { state.cat = state.sport = state.q = $('t-q').value = ''; state.mine = state.fresh = false; remember(); }
    else if (!('retry' in d)) return;
    const scroll = [$('t-cats').scrollLeft, $('t-sports').scrollLeft];
    shown = PAGE;
    render().then(() => { $('t-cats').scrollLeft = scroll[0]; if (!('cat' in d)) $('t-sports').scrollLeft = scroll[1]; });
  });
  let typing;
  $('t-q').addEventListener('input', e => { state.q = e.target.value.trim(); shown = PAGE; clearTimeout(typing); typing = setTimeout(() => info && render(), 150); });
  $('t-q').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

  async function load() {
    try {
      const fresh = await json('tv.json');
      if (info && fresh.updated !== info.updated) for (const o of [days, notes, loaded]) for (const k in o) delete o[k];
      info = fresh;
      loadedAt = Date.now();
      await render();
    } catch {
      if (info) return;
      $('t-list').innerHTML = '<p class="note">Nie udało się wczytać programu. Sprawdź połączenie z internetem.<button type="button" class="button" id="t-retry">Spróbuj ponownie</button></p>';
      $('t-retry').onclick = load;
    }
  }
  const active = () => location.hash === '#tv' && !document.hidden;
  const visit = () => { if (active()) Date.now() - loadedAt > 60 * 6e4 ? load() : render(); };
  addEventListener('hashchange', visit);
  document.addEventListener('visibilitychange', visit);
  setInterval(() => { if (active() && info && state.when === 'now' && !document.querySelector('dialog[open]')) render(); }, 6e4);
  visit();
})();
