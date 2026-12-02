# Build your own life fly-through

This guide takes you from the example journey to your own: a scroll-driven flight through tilt-shift miniature
versions of the places in a life, joined by hops across a desk globe. It is distilled from building the original
site, about 440 commits and 110+ logged bugs. The "Lessons learned" section exists so you can skip the feedback
loops we went through.

"The client" means the person whose life is shown and who reviews each round. That may be you.

---


> **Shortcuts.** [FEATURES.md](FEATURES.md) lists every feature (audit table) with its settings, tuning lessons and
> visual check. [ONE_SHOT.md](ONE_SHOT.md) is a single prompt + checklist to hand a coding agent with your places
> and photos.

## 0. How the code is laid out

| Layer | Where | What it is |
|---|---|---|
| **Engine** | `src/story/`, `src/scene/`, `src/ui/`, `src/journey.ts` | Timeline, camera rig, tilt-shift grade, desk globe, curved-world hop, loader, captions, fallback. Knows nothing about any person. |
| **Pack contract** | `src/pack/types.ts`, `merge.ts`, `validate.ts` | The shape of a journey (`JourneyConfig`, `JourneyPack`) and its checks. |
| **Active pack** | `src/pack/active.ts`, `scenes.tsx`, `builds.ts`, `vite.ts` | Four one-line files that point the engine at ONE pack. |
| **A pack** | `src/packs/<name>/` | Your journey: data (`journey.config.ts`), cameras (`beats.ts`), scenes (`Scenes.tsx` + one module per place), worker jobs (`builds.ts`), build hooks (`vite.ts`). |

```
src/packs/example/
  journey.config.ts   places, locales, beat script (order, pacing, captions), globe moments, info cards, contact
  beats.ts            camera keys / vias / palette per beat id
  Scenes.tsx          one <LocaleGate id="..."> per locale
  ExampleTown.tsx     the hand-built scene template (procedural); the harbor uses real OSM data via AreaScene
  builds.ts           geometry-worker jobs (none in the example)
  vite.ts             build-time hooks (per-place data patterns, .bin packing)
  example.test.ts     validates the pack and builds its timeline
```

Run any pack without editing the pointer files: `JOURNEY_PACK=<name> npm run dev` (also works for `npm test` and
`npm run build`).

**Units and frames.**

- 1 world unit = 10 m.
- Every locale's origin is the world origin, which is the top of the desk globe. Positions inside a locale are projected from real lat/lng around its `anchor` (`src/story/project.ts`, `projectLocal`), with +x east and -z north.
- During a globe hop the ball turns so the next locale's anchor comes to the top.

---

## 1. Choose the places

1. **Write the story first, then pick places.** Use 3–6 locales, each a chapter with a role: work, school, home. Two or three beats per locale is plenty; a globe hop goes between locales.
2. **Pick the reading direction.** The original reads present → past ("Now … Then"). The engine supports both (`?dir=forward`), but captions and copy should be written for one.
3. **The opening scene is the critical path.** It loads first and must look great at once, so choose the place you can build best.
4. **Choose a recognisable hero per place.** It might be a building, a bridge or a quad. The client will look for "their" building first and judge the whole scene by it.
5. **Privacy:**
   - Never centre a scene on a private home, and never label one. Prefer a public landmark nearby.
   - Round any coordinates you publish to about 5 km.
   - Strip photo metadata (EXIF, GPS, XMP).
   - Get consent from anyone named or pictured.
6. **No place-name call-outs on screen.** Captions carry roles ("Software Engineer, Example Co."), not "WELCOME TO …". The original client wanted "a fun graphic animation, not a documentary".

---

## 2. Write the journey config

`src/packs/<you>/journey.config.ts` exports one typed `JOURNEY` object (`JourneyConfig` in `src/pack/types.ts`):

| Field | Purpose |
|---|---|
| `person` | Site name (top bar, loader) and the accessible one-line story in each reading direction. |
| `places` | Named real places, `[lat, lng]`. Your scenes and cameras refer to these. |
| `locales` | One entry per place you build: `anchor` (lat/lng turned to the top of the globe) and a `label` (debug only). In flight order. |
| `blocks` | Scene-block id → label (debug HUD). |
| `beats` | **The script**, in path order. Each beat has an `id`, `block`, `locale` (or `"globe"`), `travel` and `hold` weights (relative scroll share), an optional `caption`, and `globeMoment`. |
| `moments` | Pins and work-trip arcs shown on globe hops. |
| `info` | Cards and credit rolls keyed to beats, for example the closing "Say hello" card. |
| `contact` | The ONE contact link (footer, top bar, closing card). |
| `credits` | Data credits shown after the OpenStreetMap line in the footer. |
| `anchors` | `/?at=<anchor>` deep links → beat id. |
| `camera` | Optional tuning: `dragLockedTravels` and `groundNearLocales`. |
| `loading` | The `opening` locale, the `order` of later places (split a big locale with `second`), and per-place `/data` file patterns. |

`npm test` runs `validateJourney` on your pack, which catches:

- duplicate ids, unknown locales or blocks;
- fewer than two camera keys on a beat;
- a globe hop without a locale on each side;
- a bad load order;
- moments or info cards pointing at beats that don't exist.

---

## 3. Cameras and pacing (`beats.ts`)

One entry per beat id, merged with the script by `mergeChoreography`:

- **`keys`:** two or more poses `{ pos, look, fov? }`. The camera drifts through them during the hold.
- **`via`:** extra path points on the travel INTO the beat. Use `slow` (>1) on a via to make an aerial dwell instead of flashing past.
- **`palette`:** sky, fog, sun and hemisphere light, `night` (0–1 lights windows), `focusY` / `tiltBlur` (the tilt-shift band), `dofScale`, `envIntensity`, `horizon`, `stars`, `sunElev`. `cruise` sets a separate palette for the middle of a long travel.
- **`calm`:** heavier gaze damping for beats that feel hectic.

**Patterns that work:**

- **Street level:** a camera 40–150 m up, pitched down 25–45° (a tabletop angle sells the miniature), fov 44–50.
- **Establishing aerial:** 500–1,000 m up, nearly top-down, the whole place in frame. Dwell there with `slow`.
- **Globe hop out:**
  - `via`: up and back (`[0, 700, 700]`), then points around the ball: `g(x, y, z)` in globe radii from `GLOBE_CENTER`.
  - `keys`: `g(0.2, 2.35, 1.75)` and similar, fov about 32.
- **Globe hop in:** `via` `[60, 1700, 500]` → `[40, 600, 120]` (the ball hands over to the scene still over the pole), then down to the first street key.

**Rules learned the hard way:**

- **Keep paths monotone.** No dips or doubling back; height should rise then fall once.
- **Prefer one-way gaze turns** to weaving. `src/story/cameraFeel.ts` measures yaw / pitch / roll reversals.
- **Check clearance** against buildings for every path (`src/story/collision.ts`).
- **Frame moving subjects** (a train, boats) entirely, with a chase camera on their axis.
- **Time travels and holds with weights, not seconds.** The timeline (`src/story/timeline.ts`) matches slopes at every boundary, so there is no stop-then-lurch.

---

## 4. Source the geometry (and its licenses)

| Source | Gives you | Fetch / process | License |
|---|---|---|---|
| **OpenStreetMap** (Overpass, Nominatim) | Footprints, heights / levels, roads, lanes, crosswalks, parks, water, beaches, piers, rail, pitches, trees | `scripts/osm/build-area.mjs` (fetch + pack into an area file, §5) or `scripts/osm/fetch-area.mjs` (raw layers only) → raw JSON cached in `.osm-cache/` (gitignored) | **ODbL 1.0**: show "© OpenStreetMap contributors" linked to /copyright (the footer does); derived databases are share-alike, so document how to regenerate |
| **Overture Maps** | Conflated buildings (OSM + others) with heights, places, transport | GeoParquet / DuckDB queries by bbox | Per theme: buildings ODbL (OSM-derived); others CDLA-Permissive-2.0. Check the release notes |
| **City 3D models** (e.g. NYC 3-D Building Model, CityGML LOD2) | Real roofs and setbacks for dense downtowns | Download the delivery area (HTTP range requests on big zips help), convert to local units, clip to your corridor; merge newer towers from OSM | City open-data terms, usually public domain with attribution |
| **USGS orthoimagery / NAIP** | Measured roof colours (median pixel per footprint), tree-canopy grids, surround terrain, water masks, the QA reference aerial | Tile or ImageServer export by bbox | Public domain (credit appreciated) |
| **USGS 3DEP lidar** (EPT on AWS) | Building heights where OSM has none (ground ring median vs inset roof returns) | Fetch only the octree nodes over your footprints; cache them | Public domain |
| **Street-tree censuses** | Real tree positions and trunk sizes | City open-data APIs | Per city, usually open with attribution |
| **Natural Earth** | Globe land and lakes (shipped: `public/data/ne-50m-land.bin`) | `scripts/globe/fetch-land.mjs` | Public domain |
| **ambientCG, Poly Haven, Kenney** | PBR textures, HDRIs, vehicle figurines (shipped) | `scripts/assets/fetch-cc0.mjs`, `encode-ktx2.sh`, `hdri-small.py`, `pack-figurines.mjs` | CC0 |
| **Google Photorealistic 3D Tiles** | A live reference layer only (`?tiles=google`, key in a gitignored `.env.local`) | `src/scene/tiles/tilesState.ts`; a pack decides where it shows | Maps Platform terms: **never extract, sample, trace or bake** from it. Never ship it as your scene |

Keep raw downloads (Overpass JSON, lidar, GML, reference photos) in gitignored caches (`.osm-cache/`,
`.asset-cache/`, `refs/`). Ship only packed derivatives, with an `ATTRIBUTION.txt` next to them in `public/data/`.
Reference photos are for your eyes; nothing derived from them ships as pixels.

---

## 5. Build a place to the miniature look

### The fast path: OpenStreetMap → an area file → `AreaScene`

```sh
node scripts/osm/build-area.mjs --name harbor --place "Some Square, Some City" --radius 700
node scripts/osm/build-area.mjs --name harbor --bbox 38.7016,-9.1439,38.7134,-9.1289 --anchor 38.7075,-9.1364
```

What the script does:

- **Inputs:** a place name (looked up once with Nominatim, then cached) plus a radius, or a bbox. Keep areas to a few km².
- **Fetch:** buildings, roads, parks, water, coastline, trees and rail from Overpass, cached in `.osm-cache/<name>/`. Delete a file to refetch. Trees and rail are optional and skipped, with a warning, when the servers are busy.
- **Pack:** writes `public/data/<name>-area.json` in locale units around the anchor (format: `AreaData` in `src/scene/area/areaPack.ts`):
  - buildings (height from `height`, else `building:levels` × 3.2 m, else a per-type default);
  - streets and footways at real widths;
  - parks and water;
  - sea or estuary rebuilt from the coastline, since giant water relations are skipped;
  - per building: facade class, roof colour, pitched roof (from OSM tags);
  - a low-detail surround (water and coastline sea) in a box `--surround` x the tile (default 6).
- **Attribution:** writes a line into `<--out>/ATTRIBUTION.txt` (default `public/data/ATTRIBUTION.txt`) ("© OpenStreetMap contributors, ODbL 1.0"). The area file is a derived database, so keep the command that made it.
- **Report:** prints the anchor and the height statistics (tagged / from levels / default), your first accuracy check.

Then set the locale's `anchor` in `journey.config.ts` to the printed anchor, and draw it:

```tsx
<LocaleGate id="harbor">
  <AreaScene file="/data/harbor-area.json" look={HARBOR_LOOK} />
</LocaleGate>
```

**`look`** (`AreaLook`) sets the skins (the engine's facade shader by default), masonry families, wall / roof
tones, ground, grass, surround and water colours, the edge feather, an optional skyline erect wave, and the seed.
Keep the object at module level: a new object per render rebuilds the area. `AreaScene` also feathers the tile
edge into a land / sea surround, fades the ground with altitude for globe hops, and places trees, people and
moving cars from the data: see [FEATURES.md](FEATURES.md) §1–4 for each piece, its settings and its visual check.

The example's harbor is built exactly this way (`public/data/example/harbor-area.json`).

**What it doesn't do:**

- No hand-built hero, and no building parts or roof shapes.
- No inner courtyards of multipolygons.
- No lane markings.
- Default heights are guesses (class C in §6).

Treat it as a solid B-grade base, then hand-build the hero and fix heights on top.

### Building it up by hand

Start from `src/packs/example/ExampleTown.tsx`. It is the smallest complete locale: tessellated ground, PBR
streets, textured buildings, instanced life and a hero, with every shader compiled in `<Staged>` before the
reveal. Then swap the procedural parts for real data, one layer at a time:

1. **Ground and water.**
   - Use one tessellated plane: the curved-world patch bends geometry onto the globe during hops, and big flat quads float as chords.
   - Add water from OSM polygons.
   - Surround the detailed patch with low-detail aerial terrain fading into fog. A hard rectangle reads as "a square of green surrounded by blue".
2. **Streets.** Build OSM centrelines into ribbons at real widths. Use `groundMaterial({ id: "Asphalt031", scale, offset, farFade })` from `src/scene/pbr.ts` (world-xz mapping, no UVs). Sidewalks use `concreteMaterial`. Give ground layers polygon-offset tiers so they never z-fight.
3. **Buildings.**
   - Extrude OSM footprints to `height` > `building:levels` × 3.2 m > a per-area default.
   - Use facade textures with UVs in metres so windows keep their size.
   - Add measured roof colours.
   - Merge geometry per material, and build it in the geometry worker for anything big (`builds.ts`: return typed arrays; `src/scene/build/transfer.ts` moves them).
4. **The hero.** Model it by hand from published heights and reference photos: proportions, setbacks, crown, signage. It is the one thing the client will check.
5. **Life.**
   - Use instanced trees at real heights (8–12 m street trees, not 20 m "canopy").
   - Cars and people go at about 1.5–3× scale so they read through the blur. 5–8× was rejected as cartoonish.
   - Give every tintable part a per-instance colour: pure-white props blur into "white stuff" blotches.
6. **Light.**
   - Use a palette per beat.
   - Switch to the sunset HDRI on dusk beats; without it, glass curtain walls reflect a dim day sky and go black.
   - Keep lit windows sparse and ramp them in only as night falls (bloom threshold about 0.9).

**Where the look comes from** (`src/scene/Grade.tsx`; nothing here is a toon shader):

- photoreal PBR subjects plus camera technique: high downward angles;
- a horizontal tilt-shift band (`focusY`, `tiltBlur`), with depth of field focused on the beat's look target;
- contact AO, bloom and ACES tone mapping;
- a toy grade (+saturation, +contrast) and a warm / cool split tone;
- vignette and fine grain.

Don't put small bright objects between the camera and the focal plane: they become bokeh dots.

**Register the place** in `Scenes.tsx` inside `<LocaleGate id="<locale id>">`. Gate later locales on `stage`, and
list them in `loading.order`.

---

## 6. Accuracy checklist (before you show a scene)

- [ ] Every visible building is classed as A (hero matched to photos), A′ (hand-built), B (real footprint + height) or C (invented). Fill with B, never with invented towers.
- [ ] Multipolygon relations came through (`out body geom`): no missing parks or blocks.
- [ ] Untagged heights are filled from overrides or lidar, not a flat default.
- [ ] Rivers, coastlines and lakes are where they really are (water mask from real polygons).
- [ ] Sports fields come from their markings and regulation templates, not polygon corners.
- [ ] Props and furniture are clipped to their real polygons with an inset (no chairs in the road).
- [ ] The scene matches a public-domain aerial when viewed straight down (`?capture` plus the QA camera override, or a top-down `?p=` shot).
- [ ] Globe dives land on the real spot: project the real lat/lng through the camera and check it is on screen.
- [ ] Labels, captions and copy are exactly what the client approved. Lock the sensitive ones in a test.

---

## 7. Performance budget

| Budget | Target |
|---|---|
| Frame time, desktop | about 16 ms at every beat (60 fps) |
| Scene-entry stutter | no frame > 50 ms on a cold production run |
| Draw calls, street level | about 350–550 per frame (merge ground per material; share one figurine casting per pose) |
| Triangles | about 7–11 M per frame on desktop |
| Shader warm-up | slice compiles (about 6 ms / frame); precompile every variant in `<Staged>`; never toggle anything that changes a program key mid-flight (e.g. `castShadow`) |
| First download | about 10 MB before the opening can start; 15 MB for the whole flight |
| Assets | normals ≤ 512 px, KTX2 textures, HDRIs as small gzipped `.hdr`, `.bin` data gzip-precompressed by the build |
| Lighthouse (desktop) | 90–100; TBT under 50 ms |
| Phones | a prerendered video of the flight (each file < 25 MB for common static hosts), scrubbed by scroll |

Measure with `?debug` (HUD: fps, draw calls, triangles, DPR), `scripts/perf.mjs`, `scripts/qa/beat-perf.mjs`,
`scripts/qa/entry-gate.mjs` and `scripts/qa/loadtrace.mjs` (throttled networks via `throttle-proxy.mjs`).

---

## 8. Verify visually, and iterate with the client

You cannot review a 3D scene from code. Every change gets pictures.

**Pin and capture.**

- `?p=0..1` pins scroll progress for a still. `?debug` shows the HUD.
- Other flags:
  - `?capture` renders deterministically;
  - `?post=0` and `?grain=0` turn off the grade or the grain;
  - `?off=ao,dof,bloom,tilt` drops individual effects;
  - `?dir=forward` flips the reading direction;
  - `?globe=arcs|pins|sketch|particles` switches the globe look;
  - `?fallback=1` forces the video path;
  - `?at=<anchor>` deep-links to a beat.
- `npm run shots -- --url http://127.0.0.1:5173 --debug 0` (without `--debug 0` the frames carry the debug HUD) captures every beat's hold midpoint plus a mid-travel frame into `shots/`. It waits for the page's own "everything loaded" hook. Useful flags:
  - `--only <beat ids>` for a few beats;
  - `--ps 0.1,0.25` for explicit progress values;
  - `--dir forward` for the other reading direction;
  - `--w / --h` for a different viewport (phone sizes too).
- `scripts/qa/frames.mjs` (contact sheet), `view.mjs` (explicit cameras, before | after stacks), `clip.mjs` (mp4 / gif at real framing) and `captions.mjs` (with the overlay).

**Review pack.** For every round, write one note (`docs/status/<date>-<topic>.md` is a good convention) with:

1. what changed and why (the client's words, quoted);
2. before | after images at the same `?p=` (or GIFs for motion), named `<beat>-before-after.png`;
3. numbers before → after (fps, draw calls, MB) and which gates you ran;
4. open taste calls, each with the default you kept, so they never block shipping.

**Collecting and applying feedback.**

- **Turn every note from the client into a numbered bug** (`#NN`) in one table, with columns: source, severity, bug, root cause, fix, regression gate. Reopened bugs keep their number. Many "fixed" issues came back until a gate existed.
- **Reproduce motion problems in motion** on a production build. Several glitches never showed in pinned stills.
- **Show alternatives side by side behind a URL flag** instead of describing them. Expect the winner to change later.
- **Keep locked decisions** (the look, the direction, the copy rules) in one file at the top of the repo. Every round, and every coding agent, reads it first.

---

## 9. Lessons learned (do / don't)

**Art direction**

- **Do** get the miniature from camera technique (narrow focal band, bokeh, high angles, toy grade) over photoreal subjects. **Don't** paint or toon it: the first stylised build was rejected outright.
- **Do** build a dense diorama (sidewalks, crosswalks, lamps, cars, people, benches). **Don't** put extruded blocks on a flat plane: tilt-shift only reads as miniature with small detail to blur.
- **Do** give the hero exact proportions, setbacks, crown and signage. **Don't** leave a box: a hero tower took three rebuilds.
- **Do** go day → sunset → night across a stretch, with the sunset HDRI on dusk beats. **Don't** let glass reflect a dim day sky.

**Geography**

- **Do** treat geography as canonical: verify dives by projecting real lat/lng through the camera. **Don't** trust a dive that looks right: three landed in the wrong place.
- **Do** compare every scene with a public-domain aerial before calling it done. **Don't** rely on memory: phantom lawns and missing rivers were caught that way.
- **Do** fill heights from lidar or overrides. **Don't** let untagged landmarks default to 10 m.

**Camera and pacing**

- **Do** match slopes at every travel / hold boundary. **Don't** ease each travel to zero.
- **Do** smooth the gaze as a direction and re-time it by arclength. **Don't** let Catmull-Rom parameter speed jump at keys.
- **Do** snap damped progress to the first real scroll reading. **Don't** let a reload sweep the whole story.
- **Do** smooth scrolling exactly once. **Don't** stack damping on top of a smooth-scroll library.
- **Don't** put any CSS transform or transition on the 3D stage around the loader hand-off: it reads exactly like a camera jump.

**Captions and copy**

- **Do** keep a data-driven CV layer keyed to beats, and lock exact copy and forbidden words in tests. **Don't** invent biographical facts; keep unapproved copy behind a build flag.
- **Do** put direction-dependent strings in one place (`src/story/direction.ts`).

**Performance and mobile**

- **Do** precompile every shader variant before the reveal. That took Lighthouse from 91 to 100 and TBT from 241 to 19 ms.
- **Do** build geometry and pack instance buffers in a worker, and transfer typed arrays.
- **Do** scrub zero-area triangles from imported models. **Don't** ship them: a zero normal gives NaN lighting, which bloom spreads into a black frame.
- **Do** gate scroll per place: fetch early, build late, add a watchdog. **Don't** deadlock "settled" against a held camera.
- **Do** serve the phone video with HTTP 206 byte ranges, and size the stage with a stable viewport height so collapsing toolbars don't open gaps.

**Data and licensing**

- **Never** sample or bake from Google 3D Tiles. **Do** keep raw downloads gitignored and ship packed derivatives with attribution.
- **Do** strip EXIF / GPS from personal photos and round coordinates.

**Process**

- **Do** ship a before | after image with every change, and keep taste calls separate from defects.
- **Do** turn each client screenshot into a numbered bug with a regression gate.
- **Do** re-render the phone fallback after every visible change.

---

## 10. Ship it

- `npm run build` writes a static site to `dist/`, which runs on any static host.
- **Phones and no-WebGL browsers** get the prerendered flight when `public/fallback/` holds one, and the **static story** (captions and cards as a plain page) when it doesn't. The build checks for the files (`vite.config.ts`, `HAS_FALLBACK`). To record your own:
  1. `npm run build && npm run preview`.
  2. `node scripts/capture-flight.mjs` (renders every frame deterministically via `?capture`).
  3. `scripts/encode-fallback.sh`, which writes `flight.mp4`, `.webm`, `.gif` and `poster.webp` into `public/fallback/`. Keep each file under your host's per-file limit.
  4. Rebuild. Re-record after every visible change.
- **A password gate** (if the site is private until launch) belongs in your host's edge layer, with the password in its secret store, never in the repo.
- **Before you publish your own pack:**
  - search the repo for your home address, phone, email and full names of others;
  - check `public/` for photo metadata;
  - never commit `.env*` files or keys.
