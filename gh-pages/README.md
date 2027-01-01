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

GitHub Pages serves the `gh-pages` branch, so a push to `main` alone does not change
the site. After committing here, copy this folder to that branch from the repository root:

```sh
git fetch origin gh-pages
git push origin "$(git commit-tree HEAD:gh-pages -p origin/gh-pages -m 'Publish website')":refs/heads/gh-pages
```
