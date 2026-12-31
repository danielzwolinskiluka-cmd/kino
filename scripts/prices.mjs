// Ceny biletów z cenników kin. Kina nie podają ceny przy seansie, więc wynika ona z cennika, dnia i rodzaju sali.
// Wynik: { n: normalny, u: ulgowy } albo { steps: [[dni przed seansem, cena], ...] }, do tego
// from (możliwa dopłata za fotel) i about (cena przybliżona). null = cennik nie mówi, ile kosztuje ten seans.

// Cenniki Cinema City są w PDF, dlatego przepisane ręcznie. Gdy kino podmieni plik, ceny dostaną „ok.”,
// a przebieg wypisze ostrzeżenie: wtedy trzeba zajrzeć do nowego pliku i poprawić liczby oraz `pdf`.
export const CINEMA_CITY = {
  1078: {
    page: 'https://www.cinema-city.pl/kina/plaza/1078', pdf: '3e3e6782-d106-4e56-bc39-05c8c56c09eb', wednesday: 20.9,
    '2D': [31.9, 27.9], '3D': [34.9, 30.9], 'IMAX': [40.9, 36.9], 'IMAX 3D': [43.9, 39.9], '4DX': [46.9, 43.9], '4DX 3D': [49.9, 46.9],
  },
  1081: {
    page: 'https://www.cinema-city.pl/kina/kinepolis/1081', pdf: '18853131-d80e-45a4-8992-1bf3104e4485', wednesday: 20.9,
    '2D': [28.9, 25.9], '3D': [31.9, 28.9],
  },
};
export const pdfUrl = id => `https://www.cinema-city.pl/magnoliaPublic/dam/jcr:${id}`;
export const pdfIn = html => html.match(/dam\/jcr:([\w-]+)"[^>]*>\s*Cennik/)?.[1] ?? null;

export function holiday(day) {
  const y = Number(day.slice(0, 4)), md = day.slice(5);
  if (['01-01', '01-06', '05-01', '05-03', '08-15', '11-01', '11-11', '12-24', '12-25', '12-26'].includes(md)) return true;
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), date = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = Date.UTC(y, month - 1, date);
  return [0, 1, 49, 60].some(n => new Date(easter + n * 864e5).toISOString().slice(0, 10) === day);
}
const weekday = day => new Date(day + 'T12:00Z').getUTCDay();

export function cinemaCityPrice(id, day, attrs, changed) {
  const list = CINEMA_CITY[id], has = a => attrs.includes(a);
  if (!list || ['special-event', 'music-event', 'vip', 'screenx'].some(has)) return null;
  const hall = has('4dx') ? '4DX' : has('imax') ? 'IMAX' : '';
  const row = list[[hall, has('3d') ? '3D' : ''].filter(Boolean).join(' ') || '2D'];
  if (!row) return null;
  const cheap = !hall && weekday(day) === 3 && !holiday(day);
  return {
    ...(cheap ? { n: list.wednesday } : { n: row[0], u: row[1] }),
    ...(has('recliners') && { from: true }),
    ...((changed || has('infinity-vision')) && { about: true }),
  };
}

// Strona cennika Heliosa ma każdą tabelę dwa razy; czytamy tę dla telefonów: okres, nazwy biletów, tyle samo cen.
export function parseHelios(html) {
  const t = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n').replace(/&nbsp;|\u00a0/g, ' ')
    .split('\n').map(s => s.trim()).filter(Boolean);
  const money = s => { const m = s?.match(/^PLN (\d+)[.,](\d\d)$/); return m ? Number(`${m[1]}.${m[2]}`) : null; };
  const term = s => (/^w dniu$/.test(s) ? 0 : Number(s?.match(/^(\d+)\s*(?:-\s*\d+\s*)?(?:dni|dzień)/)?.[1] ?? NaN));
  const tariffs = {};
  for (let i = 0; i < t.length; i++) {
    const days = term(t[i]);
    if (Number.isNaN(days)) continue;
    let j = i + 1;
    while (/^(do )?seansu$/.test(t[j])) j++;
    const names = [], prices = [];
    while (j < t.length && names.length < 9 && money(t[j]) === null && Number.isNaN(term(t[j]))) names.push(t[j++]);
    while (money(t[j]) !== null) prices.push(money(t[j++]));
    if (prices.length && names.length === prices.length) names.forEach((n, k) => { (tariffs[n] ??= {})[days] = prices[k]; });
  }
  const text = t.join(' | ');
  const pre = text.match(/PRZEDSPRZEDAŻ \| SuperWtorek \| PLN ([\d.]+) \| PLN ([\d.]+)/);
  const salon = text.match(/bilet indywidualny \| Salon Kultury Helios \| PLN ([\d.]+)/);
  const until = text.match(/seanse repertuarowe do dnia (\d\d)\.(\d\d)\.(\d{4})/);
  const base = tariffs['Bilet na film'];
  if (!base || ![0, 1, 2, 3, 4].every(d => base[d] > 5 && base[d] < 100)) throw new Error('nie rozpoznano cennika');
  return { tariffs, pre: pre && [Number(pre[1]), Number(pre[2])], salon: salon && Number(salon[1]), until: until && `${until[3]}-${until[2]}-${until[1]}` };
}

export function heliosPrice(list, x, day, count = 1) {
  if (!list) return null;
  const tags = (x.tagGroups ?? []).flatMap(g => g.tags ?? []).map(t => t.symbol.toUpperCase());
  const steps = (name, extra) => {
    const a = list.tariffs[name], b = extra ? list.tariffs[extra] : null;
    if (!a || (extra && !b)) return null;
    return { steps: Object.keys(a).map(d => [Number(d), Math.round((a[d] + (b?.[d] ?? 0)) * 100) / 100]).sort((p, q) => q[0] - p[0]) };
  };
  if (!tags.length || tags.every(t => t === 'PRZEDSPRZEDAŻ')) {
    const about = list.until && day > list.until ? { about: true } : {};
    const tuesday = weekday(day) === 2, pre = tags.length > 0;
    if (pre && !list.pre) return null;
    const cheap = tuesday && (pre ? list.pre[1] : list.tariffs.SuperWtorek?.[0]);
    const p = cheap ? { n: cheap } : pre ? { n: list.pre[0] } : steps('Bilet na film');
    return p && { ...p, ...about };
  }
  if (tags.length > 1) return null;
  switch (tags[0]) {
    case 'KINO KONESERA': return steps('Kino Konesera');
    case 'HELIOS DLA DZIECI': return steps('Helios dla Dzieci (Event)');
    case 'KINO KOBIET': return steps('Kino Kobiet', 'dopłata za event');
    case 'SALON KULTURY': return list.salon ? { n: list.salon } : null;
    case 'MARATON FILMOWY': return count >= 3 ? steps('Nocny Maraton Filmowy') : null;
    default: return null;   // np. Helios na Scenie: cennik ma kilka stawek, a dane nie mówią której
  }
}
