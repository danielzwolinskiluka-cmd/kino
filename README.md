# Kino Poznań

Repertuar Kinepolis i Cinema City Plaza na telefon, z filtrami, opisami, ocenami z Filmwebu i linkami do zakupu biletów.

- `scripts/fetch.mjs` pobiera dane i zapisuje `site/data.json` (Node 22, bez zależności)
- `site/` to gotowa strona
- `.github/workflows/repertuar.yml` odświeża dane i publikuje stronę na GitHub Pages

Podgląd lokalny: `node scripts/fetch.mjs`, potem `python -m http.server 8137 --directory site`.
