# MushMash Character Creator: V5

Build, name and export your own **Shroomie** with the official MushMash artwork.

* **Official library:** 5 heads, 5 bodies, 64 eyes and 41 mouths, all with their original Illustrator linework. Magic numbers and zodiac symbols are still the V1 set.
* **Any head on any body:** all 25 combinations are assembled at one consistent scale.
* **Live colour:** Red, Yellow, Blue and Green replace only the grey `#CBCCCE` regions.
* **Free face placement:** drag eyes and mouths anywhere (over the cap, the body, or off the head) and size them 0.1×–8×, all from a command box right under the artwork.
* **Eye spacing:** move a pair of eyes closer or farther apart without stretching them (51 of the 64 designs).
* **Exports:** 2048 × 2048 lossless PNG on a transparent canvas (or a fixed colour via `layout.canvasColor`).
* **Static and private:** plain HTML, CSS and JavaScript. No backend, accounts or API calls, and no runtime dependencies. Runs on GitHub Pages.
* **Desktop-first:** built and tested for desktop browsers. Mobile work is paused (the responsive code is kept for later).
* **Light:** eyes and mouths download only when picked, then stay cached.

> Earlier versions: V1 (placeholder art) is commit `a94f599`, V2 (official art) is commit `04ce488`; V2.1 and V3 are branches `v2.1` and `v3`.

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
| `npm run assets` | **Asset pipeline:** optimises `source-assets/` into `assets/`, updates the manifest, writes `docs/ASSET_REPORT.md`. Add `-- --verify` to pixel-compare every SVG with its original. | yes (SVGO, sharp) |
| `npm run check` | Validates `manifest.json` / `palette.json` against the files | no |
| `npm run build` | Check, then copy the deployable site to `dist/` (originals excluded) | no |
| `npm test` | End-to-end tests (`-- --browser firefox` or `webkit` for other engines, `-- --dist` tests `dist/`, `-- --shots <dir>` saves screenshots, `-- --mobile` runs the paused mobile checks) | Playwright |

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
| **Categories** | Color → Head → Body → Eyes → Mouth → Number → Zodiac, then the **Name** finishing step |
| **Transformation panel** (under the artwork, controller-style) | **Eyes \| Mouth** chooses what you're editing (picking an eye or mouth in the library switches it too). **Reset** clears that feature's adjustments; **Random** gives it a different design. **D-pad** moves it (hold to keep moving); **↺ ↻** rotate; **Flip** mirrors. **Scale** and **Spacing** sliders (spacing is for eyes). Each press, hold or slider drag is one undo step. You can also drag a feature on the artwork, or use arrows, `+`/`-` and `[`/`]` |
| **Lock** | Locked categories are kept when you Randomize |
| **Randomize** | Draws from the full library at default positions. Never changes the name |
| **Undo / Redo / Reset** | Everything is undoable. Reset asks first |
| **Export** | 2048² transparent PNG named after your Shroomie (`peep.png`; unnamed → `mushmash-character.png`). The export window shows the full image, then **Download PNG** (or **Share / Save** on phones). In the claude.ai preview it uses claude.ai's own save dialog, because the preview blocks ordinary downloads |
| **Undo / Redo / Theme** | In the bar at the top of the customisation panel. Dark (default) / light |

Your character, locks and theme are saved in the browser automatically.

---

## Project structure

```
index.html · css/app.css
js/
  main.js        boot
  assets.js      manifest, on-demand loading, SVG sanitising + namespacing, colour regions, image cache
  renderer.js    layered scene: art-unit assembly (neck → neck), uniform scale, free feature placement, badges, name
  state.js       state, undo/redo, local saving
  ui.js          tabs, pickers, adjust controls, drag, naming, export flow
  export.js      SVG → 2048² PNG (font embedded, transparent canvas)
  random.js · icons.js
assets/          PRODUCTION: optimised SVGs, manifest.json, palette.json
source-assets/   ORIGINALS from Illustrator (kept separate; not deployed)
scripts/         import-assets.mjs · check-assets.mjs · build.mjs · serve.mjs
docs/            ASSET_GUIDE.md (how to prepare/add art) · ASSET_REPORT.md (sizes) · prompts/ (update briefs)
tests/e2e.mjs    automated QA checklist (41 desktop checks; 4 mobile checks paused, run with --mobile)
```

### What you can change without touching code

| I want to… | Edit |
|---|---|
| Add or replace artwork | `source-assets/…` then `npm run assets` |
| Change the official colours | `assets/palette.json` |
| Change which greys get coloured | `"colors"` on a head/body in `assets/manifest.json` |
| Tune how a head sits on a body | `anchors.neck` / `neckOverrides` / `headOffsetY` (lower the head for more overlap) in the manifest |
| Move a face on a head | that head's `eyes` / `mouth` anchors |
| Make all characters bigger or smaller | `layout.character.scale` |
| Export on a colour instead of transparent | `layout.canvasColor` |
| Change how far faces can be resized | `FEATURE_LIMITS` in `js/state.js` |
| Rename any asset | its `"name"` |
| Change the starting character | `defaults` |

See [`docs/ASSET_GUIDE.md`](docs/ASSET_GUIDE.md) for details.

---

## Known limitations (V3)

* **Smaller artwork on short laptop screens.** The controller panel is taller than V3's, so at 1280 × 720 the artwork is about 352 px (about 530 px at 1440 × 900, larger on bigger screens).
* **Desktop first.** On phones the page scrolls (artwork, command box, then the parts), with the action bar pinned to the bottom. Mobile polish is still paused.
* **Cross-browser testing.** The automated suite ran in Chromium here; this environment could not download Firefox or WebKit. Run `npm test -- --browser firefox` and `npm test -- --browser webkit` on your computer, and try real Safari and iPhone/Android exports.
* **Eye spacing** is unavailable for 13 eye designs whose eyes are drawn as one connected piece: 3, 27, 32, 34, 45, 46, 47, 50, 55, 58, 60, 61 and 63. See the asset guide.
* **One head/body pair shows a small artwork edge.** Chanterelle (head 4) + Prowler (body 4) leaves a short unoutlined stretch along the top of the Prowler's raised arm.
* **Magic numbers and zodiac symbols are still V1 placeholders.**
* **Generic asset names** ("Eyes 12", "Mouth 3"). Set friendly names in the manifest.
* **Name font coverage.** Fredoka covers Latin script; other scripts and emoji fall back to a system font, which may differ slightly in the PNG.

## Credits

Character artwork © MushMash. Fredoka font © The Fredoka Project Authors (SIL OFL 1.1). Application code original to this project.
