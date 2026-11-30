# MushMash Character Creator: V1

Build, name and export your own **Shroomie**. This is a browser-based character creator for the MushMash universe.

* 100 % static: HTML + CSS + vanilla JavaScript modules. No framework, no build step, no backend, no accounts, no API calls.
* Characters are composed from layered **SVG** artwork and exported as **2048 × 2048 lossless PNG**.
* Works on desktop, tablets and phones, with mouse, touch and keyboard.
* All artwork is driven by `assets/manifest.json`, so you can swap in the official SVG library without touching code.

> The artwork in this version is **temporary placeholder art**, made only to exercise every feature. See [`docs/ASSET_GUIDE.md`](docs/ASSET_GUIDE.md) for preparing the real library.

---

## Running it locally

You need any static web server. (Opening `index.html` straight from disk will not work, because browsers block local file loading.)

With Node.js 18+ (no `npm install` needed, there are no dependencies):

```bash
npm start
```

Then open http://localhost:8080.

Or with Python:

```bash
python3 -m http.server 8080
```

### Useful scripts

| Command | What it does |
|---|---|
| `npm start` | Serves the project at http://localhost:8080 |
| `npm run check` | Validates `manifest.json` / `palette.json` against the files on disk |
| `npm run build` | Runs the check, then copies a clean deployable site into `dist/` |
| `npm test` | End-to-end tests in headless Chromium (needs Playwright: `npm i -D playwright && npx playwright install chromium`). `npm test -- --dist` tests the built `dist/`; `-- --shots <dir>` saves screenshots |

---

## Deploying (free static hosting)

The project root *is* the website. Any static host works.

**GitHub Pages: simplest**
1. Push this folder to a GitHub repository.
2. *Settings → Pages → Build and deployment → Source: "GitHub Actions"*.
3. The included workflow (`.github/workflows/pages.yml`) builds `dist/` and publishes it on every push to `main`.

   Alternatively choose *"Deploy from a branch"* with `/ (root)`. The `.nojekyll` file is already present.

**Netlify / Cloudflare Pages / Vercel:** build command `npm run build`, output directory `dist`. You can also drag the `dist/` folder into Netlify Drop.

All paths are relative, so the app works from a sub-path like `username.github.io/mushmash/`.

---

## Using the app

| Area | What it does |
|---|---|
| **Categories** | Head → Body → Eyes → Mouth → Nose → Color → Number → Zodiac → Scene (background), then the **Name** finishing step |
| **Adjust position** (eyes / mouth / nose) | Move, resize, rotate, flip, reset. Hold a button to repeat. You can also **drag the feature directly on the character**. Keyboard: arrows, `+`/`-`, `[`/`]` |
| **Lock** | Every category has a lock. Locked categories are kept by **Randomize** |
| **Randomize** | New character from all unlocked categories, with features at their default positions. Never changes the name |
| **Undo / Redo** | Covers everything (Ctrl/⌘ Z, Ctrl/⌘ Shift Z or Ctrl Y). Holding a nudge button or typing a name counts as one step |
| **Reset** | Asks for confirmation first, and can be undone |
| **Export** | 2048 × 2048 PNG, named after your Shroomie. Transparent backgrounds stay transparent. On phones a *Share / Save* button opens the system share sheet (Save to Photos, etc.) |
| **Theme** | Dark (default) / light slider, remembered |

Your character, locks and theme are saved automatically in the browser (`localStorage`) and restored on the next visit.

---

## Project structure

```
index.html              App shell
css/app.css             All styling (theme tokens at the top; desktop → mobile)
js/
  main.js               Boot: load library → create store → start UI
  assets.js             Manifest loading, SVG sanitising, ID/class namespacing, colour regions
  renderer.js           Builds the layered 1000×1000 SVG scene; anchors & feature transforms
  state.js              Character state, undo/redo history, local saving, defaults
  ui.js                 Tabs, thumbnail grids, adjust controls, drag, naming, dialogs, export flow
  export.js             SVG → 2048² PNG (font embedded), download / share
  random.js             Randomizer + name suggestions
  icons.js              Inline UI icons
assets/
  manifest.json         ← THE asset library: every head, body, eye… and its config
  palette.json          ← Official colour categories (Red / Yellow / Blue / Green)
  heads/ bodies/ eyes/ mouths/ noses/ zodiac/ backgrounds/ thumbnails/
  fonts/fredoka-latin.woff2   UI + name font (SIL Open Font License)
docs/ASSET_GUIDE.md     How to prepare & add Illustrator artwork
scripts/                serve.mjs · check-assets.mjs · build.mjs
tests/e2e.mjs           Automated checks for the V1 testing checklist
```

### How rendering works (short version)

1. `assets.js` fetches every SVG listed in the manifest once. It strips anything unsafe, removes fixed sizes and turns each file into a **template**. Every `id` and `class` is tokenised, so each placement gets a unique prefix. Illustrator's repeated `cls-1` / `SVGID_1_` names can never collide.
2. Elements named `primary`, `shade`, `highlight` or `skin` (by layer name, class or `data-mm-color`) are recoloured from `palette.json`. Everything else, including outlines, eyes, teeth and spots, keeps its original colour.
3. `renderer.js` stacks the layers: background · body · head (+ eyes · nose · mouth) · magic number · zodiac · name. The head is moved so its `neck` anchor meets the body's. Features are centred on the head's anchors, with the asset's defaults plus the user's adjustments applied as one SVG transform per feature. Each component therefore transforms independently.
4. Export clones the live preview, removes interface-only helpers (`.mm-ui`: selection ring and hit areas), embeds the font, then rasterises it on a canvas. What you see is what you get.

### Changing things without touching code

| I want to… | Edit |
|---|---|
| Add/replace/remove artwork | `assets/<type>/*.svg` + `assets/manifest.json` |
| Change the official colours | `assets/palette.json` |
| Move/resize the number, zodiac or name | `manifest.json → layout` |
| Shift/scale the whole character | `manifest.json → layout.character` |
| Change the starting character | `manifest.json → defaults` |
| Change background swatches | `manifest.json → solidColors` |
| Keep an item out of Randomize | `"randomizable": false` on that item |

---

## Browser support

Current Chrome, Edge, Firefox and Safari (macOS + iOS 16+), and Chrome on Android. The app uses ES modules, `<dialog>`, CSS container queries, `color-mix()` and `100dvh`.

## Known limitations (V1)

* **Placeholder art.** Proportions, anchors and the badge treatments are temporary and will be re-tuned with the official library.
* **Name font coverage.** The bundled Fredoka subset covers Latin characters. Names in other scripts (emoji, CJK, Cyrillic…) fall back to a system font, and that fallback may differ slightly between the preview and the PNG.
* **Colour roles with CSS classes.** If artwork is exported with *Internal CSS* styling, a stroke-only line marked as a colour role is filled instead of stroked. Export with *Presentation Attributes* (see the asset guide).
* **Export on very old iOS (< 15).** Large canvas exports may fail on low-memory devices. In that case the dialog shows an error instead of an image.
* **Thumbnails** are rendered live from the SVGs. With hundreds of assets per category this is still fast, but you can provide pre-rendered `thumbnail` images per asset if needed.
* **Testing scope.** Automated tests run in Chromium (desktop plus emulated iPhone SE / iPhone 13 / Pixel 7 / iPad Mini, including touch drag). Real-device testing on Safari/iOS and Firefox is still recommended before public launch.

## Credits

Fredoka font © The Fredoka Project Authors, SIL Open Font License 1.1. All other code and placeholder artwork are original to this project.
