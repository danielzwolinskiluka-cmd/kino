# Kino i filmy w domu

Repertuar Kinepolis, Cinema City Plaza i Heliosa w Gnieźnie oraz filmy i seriale z Netflix, HBO Max i Disney+ na telefon, z filtrami, opisami, ocenami z Filmwebu i linkami do zakupu biletów.

- `scripts/fetch.mjs` pobiera dane i zapisuje `site/data.json` (Node 22, bez zależności)
- `scripts/vod.mjs` pobiera listy, oceny i opisy z Filmwebu oraz polskie wersje językowe z Upflix do `site/vod.json`
- `site/` to gotowa strona
- `.github/workflows/repertuar.yml` odświeża dane i publikuje stronę na GitHub Pages

Podgląd lokalny: `node scripts/fetch.mjs`, potem `python -m http.server 8137 --directory site`.
