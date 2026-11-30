# MushMash Asset Guide (V2)

How the official artwork goes from Illustrator to the Character Creator. You can add, replace and fine-tune artwork without touching the app's code.

```
source-assets/        ← your original exports (kept untouched, never deployed)
   heads/ bodies/ eyes/ mouths/ backgrounds/
        │
        │   npm run assets      (optimise, compress, update the manifest, write the report)
        ▼
assets/               ← production files the app serves
   heads/ bodies/ eyes/ mouths/ backgrounds/ (+ noses/ zodiac/ fonts/)
   manifest.json      ← names, attachment points, scales, colour regions
   palette.json       ← the four MushMash colours
docs/ASSET_REPORT.md  ← sizes, compression and verification results
```

One-time setup for the pipeline: `npm install`. This installs SVGO and sharp, which are only used on your computer. The deployed site has no dependencies.

---

## 1. Adding or replacing artwork

1. Export from Illustrator into the matching `source-assets/` folder, numbered like the originals (`heads6.svg`, `eyes65.svg`, `Asset 13.png`). The number becomes the ID: `eyes65.svg` → `eyes-65`.
2. Run `npm run assets` (add `-- --verify` to pixel-compare every optimised SVG with your original).
3. Refresh the app. New items appear at the end of their picker, numbered automatically.
4. For a **new head or body**, add its attachment points in `assets/manifest.json` (section 4). Until then the app uses a fallback.
5. Run `npm run check` before deploying.

To **replace** an asset, overwrite the source file with the same name and run `npm run assets`. Its ID, name, anchors and other settings are kept, so saved characters keep working.

To **remove** an asset, delete the source file and run `npm run assets`. The script tells you which manifest entry disappeared.

Every value you edit by hand in the manifest (names, anchors, `colors`, `featureScale`, `defaultOffset`, `neckOverrides`, background `base`) survives re-running the pipeline.

---

## 2. Illustrator export settings

The supplied library already follows these. Keep using them.

| Setting | Value |
|---|---|
| Format | SVG (*File → Export → Export As…*) |
| Styling | Internal CSS **or** Presentation Attributes. Both work, because the pipeline converts classes to attributes. |
| Font | Convert to outlines |
| Object IDs | Layer Names (or Minimal) |
| Decimal | 2 |
| Responsive | On |
| Artboard | *Fit to artwork bounds*. Each file can have its own size. |

There is **no fixed artboard size**. The app reads each file's own `viewBox`. What matters is that every part is drawn **at the same scale**, as in the original library (stems ≈ 60–75 units wide, eyes 40–110, mouths 10–130). Keep that scale and new parts will match.

What the pipeline does to each SVG (with no visible change):
- Removes Illustrator metadata, `data-name`s and unused IDs.
- Converts the internal `<style>` classes into plain attributes. Every file uses `cls-1`, `cls-2`…, so this is what stops files from restyling each other.
- Keeps the `viewBox`, 3-decimal precision, every separate path, `<circle>`/`<ellipse>`/`<line>` shapes, and round and tapered caps and joins.
- At runtime, the app also gives every placed copy unique IDs, so gradients, clip paths and masks can't clash either.

---

## 3. Colour regions

Heads and bodies are drawn in **grey `#CBCCCE`** where the MushMash colour goes. Each head and body entry in the manifest says which exact paint values to replace:

```json
"colors": { "#cbccce": "primary" }
```

- Only shapes whose fill (or stroke) **exactly** matches a listed value are recoloured. Black linework, white, other greys (e.g. the `#D1D3D4` eyelids on eyes 2) and all eyes, mouths, noses, backgrounds, numbers and zodiac symbols are never touched.
- Roles map to `assets/palette.json`. Change the official hex values there:

```json
{ "id": "red", "name": "Red", "roles": { "primary": "#e8453c", ... } }
```

- For a second colour zone later (for example a darker shade), draw it in another unique grey and add it to the map: `"colors": { "#cbccce": "primary", "#a7a9ac": "shade" }`. The `shade`, `highlight` and `skin` roles already exist in the palette.
- Naming a layer `primary`, `shade`, `highlight` or `skin` in Illustrator also still works.

---

## 4. Attachment points (anchors)

All coordinates are in **the file's own Illustrator units**, the X/Y you read in Illustrator's *Info* panel with the origin at the top-left of the artboard.

```json
{ "id": "head-05", "name": "Fly Agaric",
  "anchors": { "neck": [178, 265], "eyes": [178, 221], "nose": [178, 237], "mouth": [178, 249] },
  "featureScale": 1 }

{ "id": "body-01", "name": "Butterfly", "anchors": { "neck": [157, 84] } }
```

| Anchor | Where |
|---|---|
| head `neck` | bottom-centre of the stem, just inside the outline |
| body `neck` | where that stem bottom should sit. Placing it so the stem (and, for wide sockets, the cap) covers the body's **unoutlined grey socket** gives a seamless join. |
| head `eyes` / `nose` / `mouth` | centre point for each feature, inside the stem's face zone below the gills. Keep the mouth at least ~20 units above the stem's bottom outline, or thin mouths disappear into it. |
| `featureScale` | optional, scales all facial features on that head (the Morel uses 0.85) |

The head is moved so its `neck` lands exactly on the body's `neck`. Nothing is stretched.

**Per-pair fine-tuning:** if one head needs a different seat on one body, add an override on the body:

```json
"neckOverrides": { "head-01": [141, 146] }
```

### Measuring a body's socket
The unoutlined grey edge at the top of a body is designed to be hidden by the head. For V2 each body's `neck` was chosen by testing every candidate position against all five heads. The search measured how much of that edge each head covers and how much of the body it hides. The results:

| Body | Socket (unoutlined edge) | Chosen neck | Edge covered (heads 1–5) |
|---|---|---|---|
| body-01 Butterfly | x 124–190, y 72–79 | [157, 84] | 100 / 98 / 100 / 100 / 100 % |
| body-02 Lotus Guardian | x 121–186, y 14–20 | [153, 30] | 100 % all |
| body-03 Meditator | fully outlined | [103, 30] | n/a |
| body-04 Prowler | x 117–279, y 44–112 (long back + arm) | [155, 116], overrides for heads 1 & 4 | 100 / 98 / 99 / ≈90 / 100 % |
| body-05 Brawler | x 104–210, y 20–29 | [159, 57] | 100 / 97 / 99 / 100 / 100 % |

---

## 5. Character placement and size

`manifest.json → layout.character`:

```json
"character": { "scale": 1.58, "box": [100, 75, 800, 795] }
```

- `scale` converts Illustrator units to the 1000 × 1000 canvas. **Every combination uses the same scale**, so proportions are consistent: a Morel is always taller than a Toadstool.
- The assembled head + body is centred in `box` `[x, y, width, height]`. The box keeps characters clear of the number/zodiac badges and the name banner.
- If a future, larger part would not fit, that one combination shrinks to fit (and the automated test flags it). Lower `scale` to restore uniformity.

## 6. Facial features

```json
"featureDefaults": { "eyes": { "scale": 0.78 }, "mouth": { "scale": 0.72 }, "nose": { "scale": 0.55 } }
```

One scale per category keeps your drawn size differences intact: a tiny "o" mouth stays tiny and big googly eyes stay big. Per-asset extras:

| Key | Use |
|---|---|
| `defaultOffset` `[x, y]` | nudge in head units (eyes 45–47 sit 9 units higher so they clear the mouth) |
| `defaultScale` | per-asset size multiplier |
| `defaultRotation` | degrees |
| `anchor` `[x, y]` | point in the feature's own artboard placed on the head anchor (default: artboard centre) |

Eyes are paired sets, drawn as one file. Users' move/size/rotate/flip edits are stored on top of these defaults. Randomize and Reset return to them.

## 7. Backgrounds

Drop PNG, JPG, WebP or SVG files into `source-assets/backgrounds/` and run `npm run assets`. The pipeline:
1. Renders each one at its native size, capped at **2048 px** and **never upscaled**.
2. Tries WebP from quality 95 down and keeps the **lowest quality that stays visually lossless**: alpha-weighted PSNR ≥ 42 dB against the source, which avoids banding, blur and colour shifts. Lossless WebP is used instead if it's smaller. AVIF is measured for the report.
3. Writes a 160 px thumbnail (unless the image is already thumbnail-sized).
4. Updates the manifest. Results go to `docs/ASSET_REPORT.md`.

The supplied backgrounds are semi-transparent grey engravings. They are drawn over a paper colour set per background:

```json
{ "id": "bg-01", "name": "Forest 1", "type": "image", "base": "#fbf7ef", ... }
```

In the app, thumbnails load lazily in the picker. The full image downloads only when selected, is cached, and is embedded in the PNG export. Export waits for it to finish loading.

**Resolution:** for crisp 2048 × 2048 exports, supply backgrounds at **2048 × 2048** (or at least 1024). The pipeline compresses them to roughly 100–250 KB each, generates thumbnails, and nothing in the app needs to change.

## 8. Names

Names default to "Eyes 12", "Forest 3" and so on. Set `"name"` on any manifest entry to rename it. Renames survive re-imports.

## 9. Troubleshooting

| Symptom | Fix |
|---|---|
| A part doesn't change colour | Its grey isn't exactly the value in the entry's `"colors"` map. Check the hex in Illustrator, or add the value to the map. |
| A neutral area changed colour | It uses the mapped grey. Give neutral areas a different grey or white. |
| Gap or exposed unoutlined edge at the neck | Adjust the body's `neck` (or add a `neckOverrides` entry for that head). |
| A face looks too low or high | Adjust that head's `eyes`/`nose`/`mouth` anchors. |
| A feature is offset | The art isn't centred on its artboard. Re-fit the artboard, or set `anchor` / `defaultOffset`. |
| "Asset file(s) failed to load" | Run `npm run check`. A manifest path doesn't match a file. |
