# MushMash Asset Preparation Guide

How to prepare Illustrator artwork so it drops straight into the Character Creator.
You can add, remove or replace artwork by editing **files in `assets/`** and **`assets/manifest.json`**. You never need to touch the JavaScript.

After any change, run `npm run check`. It catches missing files, duplicate IDs, wrong artboard sizes and missing anchors.

---

## 1. The coordinate system

Everything lives on one **1000 × 1000 square**: the *canvas*. This is the same square that is exported at 2048 × 2048.

```
(0,0) ───────────────────────────── x → (1000,0)
  │  [magic number]          [zodiac]  │
  │                                    │
  │            ╭──────────╮            │   ← head (cap + face)
  │            │  ◉    ◉  │ ← eyes anchor
  │            │    ▾     │ ← nose anchor
  │            │   ‿‿    │ ← mouth anchor
  │            ╰────●─────╯ ← head neck anchor
  │              ╭──●──╮   ← body neck anchor (the two necks are snapped together)
  │              │body │
  │              ╰┬───┬╯
  │      [   name banner (y ≈ 928)  ]  │
(0,1000) ─────────────────────────── (1000,1000)
y ↓
```

* **x** grows right, **y** grows down (the same as Illustrator with "origin top-left").
* Keep characters roughly between **y = 100 and y = 870**. The top corners are used by the magic-number and zodiac badges (centred at 112,112 and 888,112, radius 68). The bottom strip (y > 880) holds the name banner.
* Centre characters on **x = 500**.

---

## 2. Document and artboard settings

| Asset type | Folder | Artboard (px) | Notes |
|---|---|---|---|
| Heads | `assets/heads/` | **1000 × 1000** | Cap + face drawn in place, on the shared canvas |
| Bodies | `assets/bodies/` | **1000 × 1000** | Torso, arms, legs, all one piece |
| Backgrounds | `assets/backgrounds/` | **1000 × 1000** | Must cover the entire artboard (it is cropped to fill the square) |
| Eyes | `assets/eyes/` | **300 × 140** (recommended) | The pair, centred on the artboard |
| Mouths | `assets/mouths/` | **200 × 120** (recommended) | Centred on the artboard |
| Noses | `assets/noses/` | **100 × 100** (recommended) | Centred on the artboard |
| Zodiac | `assets/zodiac/` | **100 × 100** | Symbol centred; see §6 |
| Thumbnails (optional) | `assets/thumbnails/` | 256 × 256 PNG/SVG | Only if you want a custom picker image |

Illustrator setup: *File → New → Web*, units **Pixels**, RGB, and turn off "Align New Objects to Pixel Grid" (it nudges curves). Feature artboards can be any size; the app reads each file's `viewBox`. What matters is where the artwork sits relative to the **centre of the artboard**, because that centre is the point that gets placed on the head's anchor.

**Tip:** keep a master "rig" file with one 1000 × 1000 artboard that has guides at the anchor points. Draw heads and bodies on copies of it, so every part shares the same space.

---

## 3. Attachment points (anchors)

Anchors are set in `manifest.json`, not inside the SVG, so you can fine-tune them without re-exporting.

**Head** anchors are in canvas coordinates, as measured on the head's own 1000 × 1000 artboard:

```json
{ "id": "head-dome", "name": "Classic Dome", "file": "heads/head-dome.svg",
  "anchors": { "neck": [500, 582], "eyes": [500, 470], "nose": [500, 508], "mouth": [500, 540] },
  "featureScale": 1 }
```

* `neck`: the point that gets joined to the body. Put it near the bottom centre of the face, about 10–20 px *above* the face's lower edge, so the face overlaps the body a little.
* `eyes` / `nose` / `mouth`: where the centre of each feature artboard is placed.
* `featureScale` (optional): scales every facial feature on this head. Use it for small faces.

**Body** anchors:

```json
{ "id": "body-sprout", "name": "Sprout", "file": "bodies/body-sprout.svg", "anchors": { "neck": [500, 565] } }
```

The renderer moves the head so that `head.neck` lands exactly on `body.neck`. Bodies are drawn **behind** heads, so the top of the torso can safely tuck under the face.

To find an anchor in Illustrator, open the *Info* panel (F8), hover over the point and read X/Y (origin top-left).

---

## 4. Facial feature defaults

Each eye, mouth or nose entry can carry optional defaults:

```json
{ "id": "mouth-chomp", "name": "Chomp", "file": "mouths/mouth-chomp.svg",
  "defaultScale": 0.75, "defaultOffset": [0, 6], "defaultRotation": 0, "anchor": [100, 60] }
```

| Key | Meaning |
|---|---|
| `defaultScale` | Base size multiplier (1 = artboard pixels map 1:1 onto the canvas) |
| `defaultOffset` | `[x, y]` nudge from the head anchor, in canvas pixels |
| `defaultRotation` | Degrees, clockwise |
| `anchor` | Point *in the feature's own artboard* that sits on the head anchor. Defaults to the artboard centre |

Users' manual adjustments (move, size, rotate, flip) are stored on top of these defaults. Randomise and Reset always return features to these defaults.

**Eyes are paired sets.** Draw both eyes in one file, symmetric around the artboard centre (the placeholders use eye centres at x = 95 and 205 on a 300-wide artboard). Asymmetric designs (winks, scars) are fine. Users can flip them.

Scale reference: with `defaultScale: 1`, a 300 × 140 eye artboard spans 300 px of a face that is about 230 px wide on the canvas. Size your eyes so they look right at that scale, or use `defaultScale` to correct.

---

## 5. Colourable regions

Each Shroomie is Red, Yellow, Blue or Green. The colour is applied by **role**. Name the Illustrator layer, sublayer or object with one of these roles:

| Role name | Typical use | Defined in `palette.json` as |
|---|---|---|
| `primary` | Cap, body: the main colour | `roles.primary` |
| `shade` | Shadows, gills, feet, drips | `roles.shade` |
| `highlight` | Shine strokes, light spots | `roles.highlight` |
| `skin` | Face / belly (cream by default, can differ per colour) | `roles.skin` |

How it works:

* Illustrator writes layer and object names out as `id="…"`. Any `id` or `class` that **starts with** a role name counts: `primary`, `primary-2`, `primary_cap`, `mm-primary`, `shade-gills` all work. Illustrator adds `-2`, `_x32_` etc. to duplicates, and those are fine too.
* **Shapes** with a fill get their **fill** replaced. Shapes with `fill="none"` (stroke-only lines) get their **stroke** replaced.
* **Groups / layers** named with a role recolour every shape inside them. Any child with its own role keeps that role.
* **Everything not named stays exactly as drawn.** That covers outlines, eye whites, pupils, teeth, cream spots and anything else neutral. So: put outlines in their own unnamed layer, or draw them as the stroke of a coloured shape. A coloured shape's stroke is never changed.

Suggested layer structure for a head:

```
head-dome.ai
 ├─ outline      (unnamed role → untouched)
 ├─ spots        (untouched cream)
 ├─ primary      ← cap fill
 ├─ shade        ← gill / underside
 ├─ highlight    ← shine
 └─ skin         ← face
```

Fill each region with *any* colour in Illustrator (ideally the Red palette values, so the file looks right). The app replaces it.

### Changing the official palette

Edit `assets/palette.json`. Each colour has the four role values. Swap the hex codes for the official MushMash palette and refresh. You can add more colours, but the brief specifies four.

---

## 6. Zodiac symbols

Draw strokes or fills in **`currentColor`**, or plain black. The app tints `currentColor` to match the badge. If your export hard-codes colours, they are kept as drawn. Keep the symbol inside roughly 80 % of the 100 × 100 artboard. You can also make the badges themselves bigger, smaller or move them: `manifest.json → layout.zodiac` / `layout.magicNumber` (`x`, `y`, `r`).

## 7. Backgrounds

Three types, set with `"type"`:

```json
{ "id": "transparent", "name": "Transparent", "type": "transparent", "randomizable": false },
{ "id": "solid", "name": "Solid Color", "type": "solid" },
{ "id": "bg-meadow", "name": "Meadow", "type": "svg", "file": "backgrounds/bg-meadow.svg" }
```

* SVG backgrounds are scaled to **cover** the square (like CSS `object-fit: cover`), so draw them edge to edge on a 1000 × 1000 artboard.
* Swatches for the solid option are in `manifest.json → solidColors`. Users can also pick any custom colour.
* `"randomizable": false` keeps an item out of the Randomise pool. It works on any asset.
* There is no limit on the number of backgrounds, or of any other asset.

---

## 8. File naming conventions

* Lower-case, hyphenated, prefixed by type: `head-toadstool.svg`, `body-noodle.svg`, `eyes-sleepy.svg`, `mouth-chomp.svg`, `nose-button.svg`, `bg-forest.svg`, `zodiac/leo.svg`.
* Numbered series are fine too: `eyes-001.svg`, `eyes-002.svg`.
* The file's `id` in the manifest should match the filename (without `.svg`). IDs are stored in users' saved characters, so **keep an ID when you replace its artwork** and change only the file contents. If you delete an ID, saved characters fall back to the default for that slot.

---

## 9. Recommended SVG export settings (Illustrator)

Use *File → Export → Export As… → SVG* (or *Export for Screens* with an SVG format) and choose:

| Setting | Value | Why |
|---|---|---|
| Styling | **Presentation Attributes** | Each shape keeps its own `fill` / `stroke`, which is what colour roles replace. *Internal CSS* also works, because class names are namespaced automatically, but role detection on `fill="none"` lines is more reliable with attributes. |
| Font | **Convert to Outlines** | Fonts are not available inside exported PNGs |
| Images | Embed (avoid raster images where possible) | |
| Object IDs | **Layer Names** | This is how colour roles are detected |
| Decimal | 2 | |
| Minify | Off (easier to inspect) | |
| Responsive | **On** | Keeps the `viewBox` and drops fixed width/height |

Also:

* Expand appearances / live effects that do not export cleanly. Drop shadows and blurs become SVG filters; those work, but keep them simple.
* Check that the artboard is exactly the size from §2. Use *Object → Artboards → Fit to Artwork Bounds* for features **only** if you then re-centre the artwork.
* Gradients, clipping masks and symbols are all supported. IDs are made unique per placement, so two assets that both contain `SVGID_1_` will not clash.
* `<script>` tags, event handlers and `foreignObject` are stripped for safety.

---

## 10. Adding a new asset

1. Export the SVG into the right folder, for example `assets/eyes/eyes-sparkle.svg`.
2. Add an entry to the matching list in `assets/manifest.json`:
   ```json
   { "id": "eyes-sparkle", "name": "Sparkle", "file": "eyes/eyes-sparkle.svg" }
   ```
   Heads need `anchors` (neck, eyes, nose, mouth). Bodies need `anchors.neck`.
3. Run `npm run check`, then refresh the app (`npm start`).
4. Optional: add `"thumbnail": "thumbnails/eyes-sparkle.png"` for a custom picker image. Without it, the picker renders the SVG itself, auto-cropped and coloured.

The order of entries in the manifest is the order shown in the picker.

## 11. Replacing an existing asset

* **Same ID, new art:** overwrite the SVG file and keep the manifest entry. Re-check anchors if the proportions changed.
* **New ID:** add the new entry and delete the old one. If it was the default, update `manifest.json → defaults`.
* Replacing all placeholders at once is fine. Nothing in the code refers to specific placeholder files.

## 12. Quick troubleshooting

| Symptom | Likely cause |
|---|---|
| Part does not change colour | Layer/object not named with a role, or exported with "Layer Names" off |
| Outline turned coloured | The outline is inside a group named with a role. Move it out, or give it its own unnamed layer |
| Feature appears offset | Artwork not centred on its artboard. Either re-centre it or set `anchor` / `defaultOffset` |
| Head floats above body / sinks into it | Adjust `anchors.neck` on the head or the body |
| Thumbnail looks tiny | Lots of empty artboard. The picker auto-crops heads/bodies/features; for others add a `thumbnail` |
| "Asset file(s) failed to load" toast | A path in the manifest does not match a file. Run `npm run check` |
