# MushMash Character Creator: V2

Build, name and export your own **Shroomie** with the official MushMash artwork.

* **Official library:** 5 heads, 5 bodies, 64 eyes, 41 mouths and 12 forest backgrounds, all with their original Illustrator linework. Noses, magic numbers and zodiac symbols are still the V1 set.
* **Any head on any body:** all 25 combinations are assembled at one consistent scale.
* **Live colour:** Red, Yellow, Blue and Green replace only the grey `#CBCCCE` regions.
* **Exports:** 2048 × 2048 lossless PNG, with real transparency when the transparent background is selected.
* **Static and private:** plain HTML, CSS and JavaScript. No backend, accounts or API calls, and no runtime dependencies. Runs on GitHub Pages.
* **Fast on mobile:** first visit ≈ 243 KB. Eyes, mouths and backgrounds download only when picked, then stay cached.

> V1 (placeholder art) is preserved in git as tag `v1`.

---

## Running locally

Any static web server works. Opening `index.html` straight from disk does not, because browsers block local file loading.

```bash
npm start
```

Then open http://localhost:8080. You can also use `python3 -m http.server 8080`.

### Scripts

| Command | What it does | Needs `npm install`? |
|---|---|---|
| `npm start` | Serves the project on port 8080 | no |
| `npm run assets` | **Asset pipeline:** optimises `source-assets/` into `assets/`, compresses backgrounds, updates the manifest, writes `docs/ASSET_REPORT.md`. Add `-- --verify` to pixel-compare every SVG with its original. | yes (SVGO, sharp) |
| `npm run check` | Validates `manifest.json` / `palette.json` against the files | no |
| `npm run build` | Check, then copy the deployable site to `dist/` (originals excluded) | no |
| `npm test` | End-to-end tests in headless Chromium (`-- --dist` tests `dist/`, `-- --shots <dir>` saves screenshots) | Playwright |

---

## Deploying

The project root is the site, and every path is relative, so it works from a sub-path like `username.github.io/mushmash/`.

- **GitHub Pages:** push to GitHub, then *Settings → Pages → Source: GitHub Actions*. The included workflow (`.github/workflows/pages.yml`) runs `npm run build` and publishes `dist/` on every push to `main`.
- **Netlify / Cloudflare Pages / Vercel:** build command `npm run build`, output directory `dist`.

`dist/` (≈ 480 KB) contains only production files. `source-assets/`, `node_modules/`, docs and tests are never deployed.

---

## Using the app

| | |
|---|---|
| **Categories** | Head → Body → Eyes → Mouth → Nose → Color → Number → Zodiac → Scene, then the **Name** finishing step |
| **Adjust** (eyes, mouth, nose) | Move, size, rotate, flip, reset. You can also drag the feature on the character, or use arrows, `+`/`-` and `[`/`]` |
| **Lock** | Locked categories are kept when you Randomize |
| **Randomize** | Draws from the full library at default positions. Never changes the name |
| **Undo / Redo / Reset** | Everything is undoable. Reset asks first |
| **Export** | 2048² PNG named after your Shroomie. On phones, *Share / Save* saves to Photos |
| **Theme** | Dark (default) / light |

Your character, locks and theme are saved in the browser automatically.

---

## Project structure

```
index.html · css/app.css
js/
  main.js        boot
  assets.js      manifest, on-demand loading, SVG sanitising + namespacing, colour regions, image cache
  renderer.js    layered scene: art-unit assembly (neck → neck), uniform scale, features, badges, name
  state.js       state, undo/redo, local saving
  ui.js          tabs, pickers, adjust controls, drag, naming, export flow
  export.js      SVG → 2048² PNG (font + background embedded)
  random.js · icons.js
assets/          PRODUCTION: optimised SVGs, WebP backgrounds, manifest.json, palette.json
source-assets/   ORIGINALS from Illustrator (kept separate; not deployed)
scripts/         import-assets.mjs · check-assets.mjs · build.mjs · serve.mjs
docs/            ASSET_GUIDE.md (how to prepare/add art) · ASSET_REPORT.md (sizes & compression)
tests/e2e.mjs    automated QA checklist (26 checks, desktop + 4 mobile/tablet devices)
```

### What you can change without touching code

| I want to… | Edit |
|---|---|
| Add or replace artwork | `source-assets/…` then `npm run assets` |
| Change the official colours | `assets/palette.json` |
| Change which greys get coloured | `"colors"` on a head/body in `assets/manifest.json` |
| Tune how a head sits on a body | `anchors.neck` / `neckOverrides` in the manifest |
| Move a face on a head | that head's `eyes` / `nose` / `mouth` anchors |
| Make all characters bigger or smaller | `layout.character.scale` |
| Rename any asset | its `"name"` |
| Change the starting character | `defaults` |

See [`docs/ASSET_GUIDE.md`](docs/ASSET_GUIDE.md) for details.

---

## Known limitations (V2)

* **Backgrounds are low resolution.** The supplied backgrounds are **141 × 141 px** PNGs, so in a 2048 export they're stretched about 14.5× and look soft. They read as a faded engraving, but fine detail is lost. Supply 2048 × 2048 versions and run `npm run assets`. No code changes are needed.
* **One head/body pair shows a small artwork edge.** Chanterelle (head 4) + Prowler (body 4) leaves a short unoutlined stretch along the top of the Prowler's raised arm. No placement hides it without burying the head. The fix belongs in the artwork (see the V2 notes in the asset guide).
* **Noses, magic numbers and zodiac symbols are still V1 placeholders**, as requested.
* **Generic asset names.** "Eyes 12", "Forest 3" and so on. Set friendly names in the manifest.
* **Name font coverage.** Fredoka covers Latin script. Other scripts and emoji fall back to a system font, which may differ slightly in the PNG.
* **Testing scope.** Automated tests run in Chromium (desktop, plus emulated iPhone SE, iPhone 13, Pixel 7 and iPad Mini with touch). Check on real Safari/iOS and Firefox before launch.

## Credits

Character and background artwork © MushMash. Fredoka font © The Fredoka Project Authors (SIL OFL 1.1). Application code original to this project.
