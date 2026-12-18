# Daylight website (GitHub Pages)

Static site served from the `gh-pages` branch at https://gonsix.github.io/daylight/.
Plain HTML and CSS, no build step, no external requests.

- `index.html`, `ja/index.html` — home pages (English / Japanese)
- `privacy/`, `ja/privacy/` — privacy policy (the English version prevails)
- `assets/media/` — screenshots and demo videos from the main branch's `docs/`

Preview locally: `python3 -m http.server 8140` from this folder, then open
http://127.0.0.1:8140/ (links are relative, so the site works at any base path
except `404.html`, which uses `/daylight/`).
