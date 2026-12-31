// Program telewizyjny z EPG.OVH (darmowy plik XMLTV dla aplikacji) → site/tv.json i site/tv-<dzień>.json.
// Plik źródłowy zmienia się raz dziennie, więc pytamy o niego warunkowo, a gotowy wynik trzymamy w .data/tv.
import fs from 'node:fs/promises';
import zlib from 'node:zlib';

const SOURCE = 'https://epg.ovh/pltv.gz';
const STORE = '.data/tv';
const CHECK_EVERY_H = 3;
const DAY_START = 5;          // „dzień telewizyjny” trwa od 5:00 do 5:00
const DESC = 220;
const CHANNELS = {
  Ogólne: ['TVP 1', 'TVP 2', 'Polsat', 'TVN', 'TV 4', 'TV Puls', 'TVN 7', 'Puls 2', 'TV 6', 'TTV', 'Super Polsat', 'Tele 5', 'Polsat 2', 'TVP 3 Poznań', 'TVP Kultura', 'TVP HD', 'TVP Polonia', 'TVP Rozrywka', 'TVP Kobieta', 'METRO', 'NOWA TV', 'ZOOM TV', 'WP', 'Fokus TV', 'Antena', 'Polonia 1', 'TVS', 'TV TRWAM', 'TVC'],
  'Filmy i seriale': ['HBO', 'HBO 2', 'HBO 3', 'Cinemax', 'Cinemax 2', 'Canal+ Premium', 'Canal+ 1', 'Canal+ Film', 'Canal+ Seriale', 'Canal+ Family', 'Ale Kino+', 'Polsat Film', 'Polsat Seriale', 'TVN Fabuła', 'Kino Polska', 'Stopklatka TV', 'Paramount Channel', 'AMC', 'Warner TV', 'AXN', 'AXN Spin', 'AXN White', 'AXN Black', 'FX', 'FX Comedy', 'Comedy Central', '13 Ulica', 'SCI FI', 'Sundance TV', 'Kino TV', 'TVP Seriale', 'BBC First', 'Epic Drama', 'ROMANCE TV', 'Novelas+', 'Filmbox Premium HD', 'Filmbox Extra HD', 'Filmbox Family', 'FilmBox Action', 'Alfa TVP'],
  Sport: ['TVP Sport', 'Polsat Sport 1', 'Polsat Sport 2', 'Polsat Sport 3', 'Polsat Sport Extra 1', 'Polsat Sport Extra 2', 'Polsat Sport Fight', 'Polsat Sport Premium 1', 'Polsat Sport Premium 2', 'Eurosport', 'Eurosport 2', 'Canal+ Sport', 'Canal+ Sport 2', 'Canal+ Sport 3', 'Canal+ Sport 4', 'Canal+ Sport 5', 'Eleven Sports 1', 'Eleven Sports 2', 'Eleven Sports 3', 'Eleven Sports 4', 'Sportklub', 'FIGHTKLUB', 'FightBox', 'Extreme Sports Channel'],
  Dokument: ['Discovery Channel', 'Discovery Science', 'Discovery Historia', 'National Geographic Channel', 'National Geographic Wild', 'Nat Geo People', 'HISTORY', 'History 2', 'Animal Planet', 'BBC Earth', 'BBC Brit', 'Planete+', 'Canal+ Dokument', 'TVP Dokument', 'TVP Historia', 'TVP Nauka', 'Polsat Doku', 'Polsat Play', 'POLSAT Viasat Explore', 'Polsat Viasat History', 'Polsat Viasat Nature', 'CI Polsat', 'ID', 'DTX', 'TVN Turbo', 'Motowizja'],
  'Styl życia': ['TVN Style', 'HGTV', 'TLC', 'Food Network', 'Canal+ Kuchnia', 'Canal+ Domo', 'Polsat Café', 'Polsat Rodzina', 'Travel Channel', 'BBC Lifestyle', 'Lifetime', 'E! Entertainment'],
  Dzieci: ['TVP ABC', 'Minimini+', 'Teletoon', 'Cartoon Network', 'CARTOONITO', 'Nickelodeon', 'Nicktoons', 'Nick Jr.', 'TeenNick', 'Disney Channel', 'Disney Junior', 'Disney XD', 'BBC CBeebies', 'Polsat JimJam', 'Da Vinci Learning', 'Baby TV', 'TOP KIDS'],
  Informacje: ['TVP Info', 'TVN 24', 'TVN 24 BiS', 'Polsat News', 'POLSAT NEWS 2', 'Wydarzenia 24', 'Republika', 'wPolsce 24', 'Biznes 24', 'TVP World', 'Euronews Polska'],
  Muzyka: ['Eska TV', '4FUN TV', 'Polo TV', 'Polsat Music', 'MTV Polska', 'Kino Polska Muzyka', 'Disco Polo Music', 'Nuta TV', 'Stars TV', 'Mezzo'],
};
const NAMES = { 'Canal+ Premium': 'Canal+ Premium', 'FIGHTKLUB': 'Fightklub', 'HISTORY': 'History', 'CARTOONITO': 'Cartoonito', 'NOWA TV': 'Nowa TV', 'METRO': 'Metro', 'POLSAT NEWS 2': 'Polsat News 2', 'POLSAT Viasat Explore': 'Polsat Viasat Explore', 'ROMANCE TV': 'Romance TV', 'TV TRWAM': 'TV Trwam', 'TOP KIDS': 'Top Kids', 'ZOOM TV': 'Zoom TV' };

// Dyscypliny: najpierw początek tytułu („Boks: …”), potem słowa charakterystyczne.
const SPORTS = [
  ['Piłka nożna', /^(piłka nożna|futbol(?! amer)|futsal)/i, /\b(piłk(a|i|arsk\w*) noż|piłkarsk|premier league|bundeslig|serie a\b|laliga|la liga|ligue 1|ekstraklas|liga (włoska|hiszpańska|angielska|niemiecka|francuska|mistrzów|europy|konferencji)|puchar polski - mecz|calcio|gol(e|i)\b|football)/i],
  ['Siatkówka', /^siatkówka/i, /siatkars|siatkówk|plusliga|tauron liga/i],
  ['Boks', /^(boks|pięściarstwo)/i, /\bboks(?!er)|pięściar|boxing/i],
  ['Sporty walki', /^(sporty walki|mma|ksw|ufc|kickboxing|judo|zapasy|karate)/i, /\b(ksw|ufc|mma|kickbox\w*|muay|jiu-jitsu|wrestling|wwe|zapas(y|ów)|gala|one fight|sportów walki)\b/i],
  ['Tenis', /^tenis(?! stołowy)/i, /\btenis(?! stoł)|wimbledon|roland garros|united cup/i],
  ['Koszykówka', /^koszykówka/i, /koszykars|koszykówk|\bnba\b/i],
  ['Piłka ręczna', /^piłka ręczna/i, /piłk\w+ ręczn|szczypiorn/i],
  ['Skoki narciarskie', /^skoki narciarskie/i, /skok\w* narciarsk|turniej czterech skoczni/i],
  ['Sporty zimowe', /^(biathlon|biegi narc|narciarstwo|snowboard|łyżwiarstwo|short track|saneczkarstwo|bobsleje|kombinacja norweska|curling|skeleton)/i, /narciar|biathlon|łyżwiar|snowboard/i],
  ['Żużel', /^żużel/i, /żużl|ekstraliga żuż|speedway/i],
  ['Motorsport', /^(formuła|sporty motorowe|wyścigi|motocykl|rajdy|motogp|f1|wrc|supercross|motocross|samochod)/i, /formuł\w+ (1|e)\b|\bf1\b|motogp|rajd\w* (samoch|dakar)|dakar|nascar|wrc|moto/i],
  ['Kolarstwo', /^kolarstwo/i, /kolars|tour de france|giro d|vuelta/i],
  ['Hokej', /^hokej/i, /hokej|\bnhl\b/i],
  ['Lekkoatletyka', /^(lekkoatletyka|biegi(?! narc)|maraton)/i, /lekkoatlet/i],
  ['Dart i snooker', /^(dart|snooker|bilard)/i, /\bdart|snooker|bilard/i],
  ['Golf', /^golf/i, /\bgolf/i],
];
const SPORT_WORDS = /sport|piłkarsk|\bmecz\b|żużl|golfow|tenisow|walki|football|mistrzostwa (świata|europy)|igrzysk/i;
function classify(title, sub, cats, group, episode) {
  const c = cats.join(' ').toLowerCase(), t = `${title} ${sub}`;
  const story = /film|serial|telenowel|komedi|dramat|thriller|horror|western|kryminał|sensacyj|fantas|przygodow|anim/.test(c) && !/magazyn/.test(c);
  const byTitle = SPORTS.find(s => s[1].test(title) && /[:–-]/.test(title));
  if (!story && (byTitle || group === 'Sport' || SPORT_WORDS.test(c) || /^sport$/.test(c))) {
    return ['sport', (byTitle ?? SPORTS.find(s => s[2].test(`${t} ${c}`)))?.[0] ?? 'Inny sport'];
  }
  if (group === 'Sport' && /dokument/.test(c)) return ['dokument'];
  if (/dla dzieci|bajk|baśń/.test(c) || (/anim/.test(c) && group === 'Dzieci')) return ['dzieci'];
  if (/dokument|przyrodnicz|popularnonauk|historyczny$|reporta|podróżnicz/.test(c) && !/fabularno|paradokument/.test(c)) return ['dokument'];
  if (/serial|telenowel|sitcom/.test(c)) return ['serial'];
  if (story && (episode || /\bodc\. ?\d/i.test(t))) return [/anim/.test(c) ? 'dzieci' : 'serial'];
  if (story) return ['film'];
  if (/informac|wiadomo|publicyst|news|ekonomicz|reporter|pogoda/.test(c)) return ['info'];
  if (/muzy|koncert|teledysk|disco/.test(c) || group === 'Muzyka') return ['muzyka'];
  if (/rozryw|reality|talk|teleturniej|kabaret|show|widowisk|quiz/.test(c)) return ['rozrywka'];
  if (group === 'Dzieci') return ['dzieci'];
  if (group === 'Informacje') return ['info'];
  return ['inne'];
}

const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
const text = s => (s ?? '').replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n))
  .replace(/&(\w+);/g, (m, n) => ENT[n] ?? m).replace(/\s+/g, ' ').trim();
const norm = s => (s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const stamp = s => { const m = s?.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d) ([+-]\d\d)(\d\d)/); return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7]}:${m[8]}`) : NaN; };

async function ratings() {
  const map = new Map();
  const { titles } = await fs.readFile('cache/vod.json', 'utf8').then(JSON.parse).catch(() => ({ titles: {} }));
  for (const [key, t] of Object.entries(titles)) {
    if (!key.startsWith('film-') || !t.rate || t.votes < 500) continue;
    const k = norm(t.title);
    map.set(k, [...(map.get(k) ?? []), t]);
  }
  return (title, year) => map.get(norm(title))?.find(t => Math.abs(t.year - year) <= 1)?.rate;
}

async function build(xml) {
  const channels = Object.entries(CHANNELS).flatMap(([group, ids]) => ids.map(id => ({ id, name: NAMES[id] ?? id, group })));
  const index = new Map(channels.map((c, i) => [c.id, i]));
  const rateOf = await ratings();
  const list = [], used = new Set();
  for (const m of xml.matchAll(/<programme ([^>]*)>([\s\S]*?)<\/programme>/g)) {
    const attr = n => m[1].match(new RegExp(`${n}="([^"]*)"`))?.[1];
    const ch = index.get(text(attr('channel')));
    if (ch === undefined) continue;
    const tag = n => text(m[2].match(new RegExp(`<${n}[^>]*>([^<]*)`))?.[1]);
    const start = stamp(attr('start')), stop = stamp(attr('stop'));
    const title = tag('title');
    if (!title || !(stop > start)) continue;
    const cats = [...m[2].matchAll(/<category[^>]*>([^<]*)/g)].map(x => text(x[1]));
    if (/erotyczn/i.test(cats.join())) continue;
    const raw = tag('desc');
    // Opis zaczyna się od skrótów, np. „G: serial komediowy. S1E2. R: 2026. W: 16”, a dalej jest treść.
    const full = m[2].match(/<desc[^>]*>([\s\S]*?)<\/desc>/)?.[1] ?? '';
    const [head, ...rest] = full.split(/\n\s*\n|\n \n/);
    const body = text(rest.join(' ')) || (/^\s*(G:|\.? ?[RWO]:|S?\d*E\d)/.test(raw) ? '' : raw);
    const year = Number(tag('date')) || Number(head.match(/R: (\d{4})/)?.[1]) || 0;
    const sub = tag('sub-title');
    const episode = head.match(/\b(S\d+E\d+|E\d+)\b/)?.[1]?.replace(/^S(\d+)E(\d+)$/, 'sezon $1, odc. $2').replace(/^E(\d+)$/, 'odc. $1');
    const [cat, sport] = classify(title, sub, cats, channels[ch].group, episode);
    const key = `${ch}|${start}`;
    if (used.has(key)) continue;
    used.add(key);
    list.push({ ch, start, stop, title, sub, cat, sport, genre: cat === 'sport' && sport ? '' : cats[0] ?? '', year, episode, age: Number(head.match(/W: (\d+)/)?.[1]) || 0,
      country: text(m[2].match(/<country[^>]*>([^<]*)/)?.[1]).replace(/"\s*,\s*"/g, ', ').replace(/"/g, ''), body: body.length > DESC ? `${body.slice(0, DESC).replace(/\s+\S*$/, '')}…` : body,
      rate: cat === 'film' && year ? rateOf(title, year) : undefined });
  }
  list.sort((a, b) => a.start - b.start || a.ch - b.ch);
  // Powtórka: ten sam mecz lub walka były już wcześniej w programie albo tytuł ma dawną datę.
  const first = new Map();
  for (const p of list.filter(x => x.cat === 'sport')) {
    const k = norm(p.title), before = /(mecz|walka|finał)[^:]*: .+ - /i.test(p.title) ? first.get(k) : undefined;
    const d = p.title.match(/\b(\d\d)\.(\d\d)\.(\d{4})\b/);
    if (!first.has(k)) first.set(k, p.start);
    p.repeat = (before !== undefined && p.start - before > 18e5) || (d && Date.parse(`${d[3]}-${d[2]}-${d[1]}`) < p.start - 2 * 864e5) ? 1 : 0;
  }
  const days = {}, notes = {};
  for (const p of list) {
    const day = local.format(new Date(p.start - DAY_START * 36e5)).slice(0, 10);
    const row = { c: p.ch, s: p.start / 6e4, m: Math.round((p.stop - p.start) / 6e4), t: p.title, k: p.cat };
    if (p.sub && p.sub !== p.title) row.u = p.sub;
    for (const [k, v] of [['p', p.sport], ['g', p.genre], ['y', p.year], ['e', p.episode], ['a', p.age], ['l', p.country], ['r', p.rate], ['x', p.repeat]]) if (v) row[k] = v;
    (days[day] ??= []).push(row);
    (notes[day] ??= []).push(p.body);
  }
  const today = local.format(new Date(Date.now() - DAY_START * 36e5)).slice(0, 10);
  // Dni, w których brakuje większości programu (początek i koniec pliku), pomijamy.
  const typical = Math.max(...Object.values(days).map(d => d.length));
  const kept = Object.keys(days).filter(d => days[d].length > typical * 0.5 && d >= today).sort();
  if (!kept.includes(today) || typical < 1500) throw new Error(`Niepełny program: ${kept.join()} (${typical})`);
  const full = channels.filter((c, i) => list.some(p => p.ch === i));
  if (full.length < channels.length) console.warn(`Bez programu: ${channels.filter(c => !full.includes(c)).map(c => c.name).join(', ')}`);
  await fs.rm(STORE, { recursive: true, force: true });
  await fs.mkdir(STORE, { recursive: true });
  const has = new Set(full.map(c => c.id));
  await fs.writeFile(`${STORE}/tv.json`, JSON.stringify({ updated: new Date().toISOString(), days: kept, channels: channels.map(c => ({ name: c.name, group: c.group, off: has.has(c.id) ? undefined : 1 })) }));
  for (const d of kept) {
    await fs.writeFile(`${STORE}/tv-${d}.json`, JSON.stringify(days[d]));
    await fs.writeFile(`${STORE}/tv-${d}-opisy.json`, JSON.stringify(notes[d]));   // ta sama kolejność, wczytywane dopiero po dotknięciu audycji
  }
  const n = {};
  for (const p of list) n[p.sport ?? p.cat] = (n[p.sport ?? p.cat] ?? 0) + 1;
  console.log(`Audycje: ${list.length}, dni: ${kept.join(', ')}`, JSON.stringify(n));
}

let changed = false;
const state = await fs.readFile(`${STORE}/state.json`, 'utf8').then(JSON.parse).catch(() => ({}));
if (!state.checked || Date.now() - Date.parse(state.checked) > CHECK_EVERY_H * 36e5) {
  try {
    const r = await fetch(SOURCE, { headers: { 'User-Agent': 'KinoRepertuar/1.0', ...(state.modified ? { 'If-Modified-Since': state.modified } : {}) }, signal: AbortSignal.timeout(120000) });
    if (r.status !== 304) {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      await build((buf[0] === 0x1f ? zlib.gunzipSync(buf) : buf).toString('utf8'));
      state.modified = r.headers.get('last-modified') ?? undefined;
    }
    state.checked = new Date().toISOString();
    await fs.writeFile(`${STORE}/state.json`, JSON.stringify(state));
    changed = true;
  } catch (e) {
    if (!state.checked) throw e;
    console.warn(`Zostaje poprzedni program: ${e.message}`);
  }
}
for (const f of await fs.readdir('site')) if (/^tv(-[\d-]+(opisy)?)?\.json$/.test(f)) await fs.rm(`site/${f}`);
for (const f of await fs.readdir(STORE)) if (f.startsWith('tv')) await fs.copyFile(`${STORE}/${f}`, `site/${f}`);
if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
