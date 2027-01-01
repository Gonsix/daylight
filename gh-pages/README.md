# Daylight website (GitHub Pages)

Source of https://gonsix.github.io/daylight/. Edit it here, in the `gh-pages/` folder of `main`.
Plain HTML and CSS, no build step, no external requests.

- `index.html`, `ja/index.html` — home pages (English / Japanese)
- `privacy/`, `ja/privacy/` — privacy policy (the English version prevails)
- `assets/media/` — screenshots and demo videos from `docs/`

Preview locally: `python3 -m http.server 8140` from this folder, then open
http://127.0.0.1:8140/ (links are relative, so the site works at any base path
except `404.html`, which uses `/daylight/`).

## Publish

Push a change in this folder to `main`. The **Publish website** workflow
(`.github/workflows/pages.yml`) deploys it to GitHub Pages. The old `gh-pages`
branch is no longer used.
