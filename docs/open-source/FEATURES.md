# Features: what the engine does, and how to use each piece

This is the feature audit of the original fly-through (the author's own journey pack) against this public engine,
followed by one guide section per feature: what it is, how a pack configures it, the tuning lessons that took the
original project several rounds to learn, and how to check it visually with the person whose site it is.

If you are handing the job to a coding agent, give it [`ONE_SHOT.md`](ONE_SHOT.md) as well; it points back here.

## Audit

"Engine" means the code ships in this repository. "Demo" means the example journey (`src/packs/example`, the live
demo) shows it. Personal scenes (the author's offices, campus, home town) are not part of the public copy; where
one of them used a technique worth having, the technique was generalised into the engine.

| # | Feature (original site) | Where it lives | Engine | Demo | Notes |
|---|---|---|---|---|---|
| 1 | Tilt-shift miniature look: narrow focal band, bokeh, toy grade, grain, vignette | `scene/Grade.tsx`, palette `focusY` / `tiltBlur` | yes | yes | per-beat palette |
| 2 | HDRI lighting, sky, soft shadows, AO | `scene/Sky.tsx`, `envMaps.ts`, `Grade.tsx` | yes | yes | |
| 3 | Day → sunset → night across beats, lit windows | palette `night`, `scene/night.ts`, city shader | yes | yes | sunset beat |
| 4 | Locale dissolve when flying between places | `scene/curve.ts`, `LocaleGate.tsx`, city shader dither | yes | yes | automatic |
| 5 | Feathered tile edges (no hard square where the model ends) | `Surround.tsx` `feather()` | yes | yes | `AreaScene` applies it (§1) |
| 6 | Land / sea surround past the tile, dissolving into haze | `AreaScene` skirt + `surroundWater` | yes | yes | from OSM water + coastline (§1). The original's US aerial-photo surround (`Surround`, USGS orthos) ships too, but its data pipeline is per-place and US-only |
| 7 | Ground fades with altitude on globe hops (no map pasted on the ball) | `Surround.tsx` `altitudeFade()` | yes | yes | `AreaScene` applies it (§1) |
| 8 | Facade shader skins: window grids, masonry / glass / concrete classes, night windows | `scene/city/cityMaterial.ts` | yes | yes | `AreaScene` skins `"city"` (§2) |
| 9 | Massing from footprints: setbacks, gabled roofs, roof colours | `scene/city/massingGeometry.ts` | yes | yes | OSM `roof:shape`, `roof:colour`, `building:material` (§2) |
| 10 | Skyline erect / peel as you arrive | `story/skyline.ts`, city shader | yes | no | `AreaLook.erect` (§3). Opt-in: don't use it on the opening place |
| 11 | Water shader (waves, glints, shoreline fade) | `scene/water.ts` | yes | yes | |
| 12 | Castings: HO-scale people in outfits, die-cast cars, clump trees | `scene/city/figurines.ts`, `propMaterial.ts` | yes | yes | moved into the engine in this round (§4) |
| 13 | Moving life: cars in lanes, people walking footways (GPU-animated) | `propMaterial.ts` `moving`, `area/areaGeometry.ts` `movers()` | yes | yes | §4 |
| 14 | Street furniture: lamps, kiosks, stalls, benches, statues | `figurines.ts` | yes | no | castings ship; place them by hand (BUILD_A_PLACE §5) |
| 15 | Hand-modelled hero landmarks | the author's place scenes | pattern only | template | `ExampleTown.tsx` hero + BUILD_A_PLACE "Building it up by hand" |
| 16 | City-scale official 3D models, Times Square sign atlas | the author's NYC scene | no | no | data-specific; not generic |
| 17 | Desk globe with four switchable looks | `scene/globe/*`, `?globe=` | yes | yes | |
| 18 | Globe hops between places (the ball turns to the next place, dive in) | `story/globe.ts`, beats | yes | yes | §5 |
| 19 | Life moments on the globe: pins, work-trip arcs | `story/moments.ts`, `JourneyConfig.moments` | yes | yes | §5 |
| 20 | Vacation photo spots: lit countries, click for a photo lightbox | `globe/TripLayer.tsx`, `ui/TripsUI.tsx`, `ui/TripLightbox*.tsx` | yes | yes | §6. New this round: per-photo credit line, pack-set manifest path |
| 21 | Privacy-safe photo pipeline (EXIF stripped, coordinates rounded) | `scripts/photos/vacation.mjs` | yes | yes | §6. New: `photos.json` sidecar for photos without GPS (stock / CC0) |
| 22 | CV / bio info layer keyed to beats, contact card | `ui/InfoLayer.tsx`, `JourneyConfig.info` | yes | yes | |
| 23 | Phone / no-WebGL fallback: prerendered video or static story | `ui/FallbackFlight.tsx`, `StaticStory.tsx` | yes | yes | static story (no video published) |
| 24 | Drag to look around during holds | `ui/DragLook.tsx` | yes | yes | |
| 25 | OSM area pipeline (one command per place) | `scripts/osm/build-area.mjs` | yes | yes | §7 |
| 26 | Train / route lines between places | the author's scene | no | no | build it as a locale or a hero (BUILD_A_PLACE §5) |
| 27 | Live photoreal map tiles for one area | the author's pack (flag) | no | no | excluded by design (licensing) |

Coverage: everything generic in the original is in the engine; rows 15 and 26 are techniques you hand-build per
place, row 16 is data the original had for one city only, row 27 is deliberately excluded.

---

## 1. Edges and surround

**What it is.** A model that just stops at a square edge looks like a cut-out on a table. The engine dissolves every
edge instead:

- the tile's paving feathers out over `edge` units past the tile rectangle;
- a grass **skirt** and the **surround water** (OSM water polygons plus sea rebuilt from the coastline, in a box 6x
  the tile) carry the land and sea on, fading out in a circle into the haze;
- every flat layer fades with camera altitude (`altitudeFade`), so a globe hop never shows the place as a square
  pasted on the ball; buildings dissolve on their own.

**Configure.** `AreaScene` does all of it. Knobs (`AreaLook`): `edge` (feather width, default 22 units),
`surround` (skirt tint), `water`. The surround box is set when building the data: `build-area.mjs --surround 6`.

**Lessons.**
- **Make the surround bigger than the widest shot.** With a 3x box the aerial beat saw past the fade, and the desk
  globe (it sits under every place) showed through as giant blurred dots. 6x covers a high oblique; go 8x for very
  wide or low shots.
- **Join all coastline pieces.** An estuary has coastline on both banks; closing each piece alone makes no water
  (or water over land). `seaFromCoasts` walks every piece around the box edge, and drops tiny closed loops that
  break chains.
- **Sea goes above the paving feather.** With the sea under the paving, the half-transparent feather band read as
  a murky green stripe along the tile edge. The surround water now sits a hair above the paving.
- **One water surface.** Give tile water and surround water the same material settings; a matte far sea next to a
  glinting near sea shows a seam on the horizon.
- **Strange blobs past the edge are usually the globe**, not a shader bug: render with `?post=0`; if they stay,
  it's geometry.
- **Cut big water into cells.** The scene bends every vertex onto the globe (`curve.ts`); a sea triangle hundreds of
  units long sags as a chord under the skirt and shows straight-edged holes. `build-area` cuts water polygons into
  40-unit cells (found by the one-shot build, below).
- **Tint the skirt per place** (`surround`): a dense city ending against bright grass reads as a cut-out; a dusty
  or built-up tone close to the city's ground softens it.
- **Dissolve the solids on the climb.** Buildings, trees, people and cars dither out between ~150 and ~300 units of
  camera height (and build up on the dive in), so the city doesn't flash over the ball.
- **Shrink the surround as the camera climbs.** Climbing out, the whole 6x surround came into view as a rectangle of
  land and sea on the ball. `AreaScene` now shrinks the surround's circular fade with camera height (from ~95 to
  ~200 units up; measure your own climb with `window.__camera.position.y` at `?p=…&debug`), so the place leaves as a soft disc: a miniature sitting on its spot on the globe. The dissolving
  buildings still show for a moment over the ball; that's the dissolve, keep the climb-out fast and vertical.

**Verify with the user.**
`npm run shots -- --only <aerial beat>,<globe beat>` and look for: no straight edge anywhere in the aerial; sea
continuous past the tile; nothing round and blurry beyond the skirt; in the globe frame, no square patch at the
place. Show the aerial and the globe frame side by side and ask "does anything look like the edge of a model?"

## 2. Building skins and materials

**What it is.** The city shader draws window grids, storeys, masonry / glass / concrete / metal facades, roof
colours and lit windows at night, without a texture per building. Each OSM building carries a facade class
(`m`: from `building:material`, or the building type: 1 glass, 2 brick, 3 stone, 4 concrete, 5 metal), a roof
colour (`rc`, from `roof:colour`) and a pitched roof flag (`g`, from `roof:shape`, or small houses).

**Configure.** `AreaLook.skins: "city"` (default) or `"simple"` (one facade texture, lighter); `masonrySets`
(which masonry families untagged buildings draw from: 0 brick, 1 brick + stone, 2 grey stone); `walls` / `roofs`
(palettes for untagged buildings); `seed`.

**Lessons.**
- **Mute tagged colours.** OSM `roof:colour=orange` is pure orange; at miniature scale it glows. Tagged roof colours
  are pulled 40 % toward grey.
- **Pick masonry per city.** A northern brick town is `[0]`, a stone old town `[2]`, a mix `[0, 1, 2]`. Ask the user
  for one reference photo of a typical street. There is no stucco family: for pastel render towns use `[1, 2]`
  with a pale `walls` palette.
- **Keep roof palettes muted.** The toy grade lifts saturation, so a terracotta in `roofs` renders traffic-cone
  orange (and the roof shader reuses it on tower tops). Sydney's look uses metal greys; tagged `roof:colour` values
  are capped to saturation 0.38 and lightness 0.22–0.62 (`mutedRoof`).
- **Default heights are guesses.** The build report prints how many heights were tagged / from levels / default.
  Over half default means: fix the landmarks by hand.

**Verify.** A street-level beat (high oblique, ~15 units up): windows read as a regular grid, ground floors differ
from upper floors, roofs aren't one flat colour. Ask the user "does this look like the place?" next to a public
photo of the same street.

## 3. Skyline erect / peel

**What it is.** Buildings rise out of the ground in a ring as the reader arrives at a beat (and sink again when
scrolling the other way). Computed in scroll space (`story/skyline.ts`), so it works in either reading direction.

**Configure.** `AreaLook.erect = { beat, from: [x, z], keep, portion, growth }`: the wave runs while the reader
travels INTO `beat`; buildings within `keep` units of `from` are always complete.

**Lessons.** Don't use it on the opening place: before the arrival span the outer buildings are flat footprints,
so the very first frame looks half built. Use it on a place reached by a globe dive, with `from` at the dive
target and `keep` covering what the dive lands on.

**Verify.** `npm run shots -- --ps <p during the travel>`: the centre is complete, outer blocks are partly risen;
the hold frame is fully built.

## 4. Castings and moving life

**What it is.** Small detail is what makes tilt-shift read as a miniature. `AreaScene` places, from the OSM data:
clump trees (three variants, foliage greens), standing / sitting / photographing figures in parks and squares,
pedestrians walking footways, and die-cast cars (sedan, SUV, hatch, taxi, van) driving both directions on wide
roads, all instanced, the movers animated on the GPU (`propMaterial` `moving`: aA → aB at a speed per instance).

**Configure.** Nothing for the default. Density caps are in `movers(area, seed, caps)`; scale constants are in
`AreaScene` (people 2x real, cars 1.4x).

**Lessons.**
- **Castings are painted per instance.** Tree crowns and figure clothes are grey in the geometry (`aTint = 1`) and
  take the instance colour. Forget the colour and everything renders white.
- **Scale people up.** Real-size people vanish in the blur; HO model railways use ~2x for the same reason.
- **Movers leave their bounding box.** Turn frustum culling off for moving instanced meshes or they pop.

**Verify.** A street beat at full resolution: trees are green and varied, cars sit in lanes (not on buildings),
people are visible as people. For motion, `scripts/qa/clip.mjs` and watch that nothing pops or slides sideways.

## 5. Multi-stop journeys and globe hops

**What it is.** The journey is a list of beats; consecutive beats in the same locale fly within the place; a beat
with `locale: "globe"` and `globeMoment: true` between two places lifts the camera off, shows the desk globe (the
ball turns from the last place's anchor to the next one), and dives into the next place. Life moments (vacation
pins, work-trip arcs) play on the globe during that hold.

**Configure.**
- `journey.config.ts`: `PLACES` (lat, lng per place), `locales` (id → anchor), `blocks`, `BEATS` (in present → past
  order), `moments`, `loading.order` (later places in the order they're reached).
- `beats.ts`: a camera per beat. Locale beats use local coordinates (1 unit = 10 m, origin = the area's anchor);
  globe beats use `g(x, y, z)` (globe radii around the globe centre). Copy the example's globe beat and the dive
  (`via` points from high above the origin down to the first key).
- `Scenes.tsx`: one `<LocaleGate id>` per locale; later ones mount with `stage >= n` (n = position in
  `loading.order`, 1-based).

**Lessons.**
- **Geography is canonical.** Anchor every locale at the real lat/lng the area was built around (the build script
  prints it); the globe turns to it.
- **Leave the place straight up, arrive straight down.** The hand-over happens over the pole; sideways moves at
  altitude read as camera jumps.
- **One gaze direction per hold.** Keys that look back and forth feel seasick; the example test checks it
  (`cameraFeel`).
- **Hold lengths:** street beats ~1.0, aerials ~1.0, globe ~1.1 (the moments need time), travel 1.2–1.4.
- **Dive orientation.** The example's dive arrives facing north. A first key facing south needs the dive mirrored,
  or the hold reverses its gaze (the pack test fails and names the beat). Small overshoots after the dive count as
  reversals too.
- **Climb-out from the right side.** Start the climb-out `via` points on the side where the previous beat's camera
  ends; copied vias that start on the other side swoop back low across the towers.
- **Long hops: turn early, don't spin.** By default a globe-moment hold spins the ball once so every moment passes
  the camera, and on a long hop its midpoint is open ocean. `globe: { spin: 0, turn: [0.05, 0.6] }` on the globe
  beat swings the ball along the great circle (over land) and rests on the destination for the rest of the hold.
  The demo's two hops use it. Trips far north or south hide behind the rim with a low camera: raise the hold
  camera (`g(0.15, 2.75, 1.2)` shows from Iceland to South Africa).

**Verify.** `npm run shots` (all beats): each globe frame shows the right country under the camera; each dive lands
on the place (not open sea). Scroll the whole thing in a browser once, start to end, and once backwards.

## 6. Photo spots (vacations on the globe)

**What it is.** Each trip lights its country on the desk globe; hovering glows it, a click opens a lightbox with
the trip's photos (thumbnails first, sharp images as they decode, keyboard and swipe navigation). A credit line
under each photo shows its author and licence, linked to the source.

**Configure.**
1. Put the photos in a folder **outside `public/`**. Personal photos with GPS EXIF need nothing else; for photos
   without GPS / date (stock, CC0, scans), add `photos.json` in the same folder:
   ```json
   { "lisbon-tram.jpg": { "lat": 38.71, "lng": -9.14, "date": "2023-05-02", "credit": "Jane Doe, CC0, Wikimedia Commons", "href": "https://commons.wikimedia.org/wiki/File:..." } }
   ```
2. `node scripts/photos/vacation.mjs <folder> --out public/data/<pack>`: writes `vacations.json` and 720 px /
   200 px WebP derivatives with all metadata stripped (verified per file), stops rounded to 0.05° (~5 km).
3. `JourneyConfig.trips: "data/<pack>/vacations.json"`.

**Lessons.**
- **Privacy first.** Never ship originals; the script re-encodes from pixels and fails if any EXIF / XMP survives.
  Coordinates are rounded so no hotel or home position ships. Labels are country level, never a city.
- **One card per country.** Trips to the same country merge into one lit area labelled with every year.
- **Credit every photo you didn't take**, even CC0 (courtesy, and it shows provenance). CC-BY requires it.
  Add one footer line too (`JourneyConfig.credits`): the static story on phones shows trips without the lightbox.
- **3–6 photos per trip**; landscape and portrait mixed is fine (the lightbox fits each).

**Verify.** On the globe beat, the trip countries glow; click one: the lightbox opens, arrows / swipe work, the
credit reads and links out. Check the manifest has no fine coordinates: `grep -o '"stops":[^]]*]' <manifest>`.

## 7. OSM areas (one command per place)

See BUILD_A_PLACE §5 ("The fast path"). New fields this round: per-building facade class, roof colour and pitched
roof; `--surround <x>` for the surround box (default 6). Cache: `.osm-cache/<name>` (delete it to refetch; the
script refuses a cache fetched for a different bbox). Keep areas to roughly 1–2 km across; ~2,000 buildings is a
comfortable size for one place.

**Lessons.**
- **Big water relations are skipped** (150+ members: whole harbours, bays, big lakes), because fetching them can
  hang Overpass. Sea is rebuilt from the coastline, but a harbour inside the heads has no coastline: the script
  warns `big water relation <id> ... NOT drawn`; re-run with `--water-relation <id>`. (Sydney's Circular Quay was
  dry land until this flag.)
- **Overpass is shared and sometimes down.** Run one place at a time; four mirrors are tried; `OVERPASS_URL`
  points at any other instance.
- **Terrain for hill towns: `--terrain`.** Areas are flat by default (fine for waterfronts). `--terrain` samples
  AWS Terrain Tiles (open elevation, no key) into a grid over the tile, tapered to 0 at the edge so it meets the
  flat surround; `AreaScene` drapes the ground, parks and roads over it, stands buildings on the low point of their
  footprint and lifts trees, people and cars. True scale reads flat at these camera angles: `--relief 2` (2x
  vertical exaggeration, as relief models do) made Edinburgh's ridge read. Water stays level.
- **Default heights flatten landmarks.** A landmark with no `height` / `building:levels` tag comes out as a low box
  (an opera house, a cathedral). The height report shows how many defaulted; hand-build the one the shot is about.

## 8. Loading, look and lens (December 2026)

**Priority loading** (`src/prefetch.ts`). Every later place's downloads (its data files from
`critical-manifest.json`, its HDRI, its code chunk) are jobs in one scheduler, ordered by distance along the reading
path from where the reader is heading. The place under the camera always comes first; background work never starves
it. Save-Data and 2G/3G links get one download slot and defer far-ahead places. Nothing to configure beyond each
place's file pattern in your pack's `vite.ts` (`LOCALE_FILES`), which the build turns into the manifest.

**Built hidden before the click** (`src/prerender.ts`, the shim in `index.html`). If your site has other pages, they
can prerender the tour with Chrome's speculation rules
(`<script type="speculationrules">{"prerender":[{"source":"list","urls":["/"],"eagerness":"immediate"}]}</script>`).
The engine is ready for it: while prerendering, the frame loop is paced by a timer (30 fps while building, 4 fps once
the opening is ready, paused while the page in front posts `"busy"` on `BroadcastChannel("tour-warm")`); geometry,
HDRI decoding and the KTX2 transcoder run without real workers (Chrome defers those until activation), and the canvas
gets its size without a ResizeObserver. On activation everything switches back. Measured on the original site: click
to scrollable 2.8 s -> 18 ms after 20 s on the page in front. Chrome / Edge only; other browsers simply load on click.

**Progressive detail.** A place draws as soon as its geometry is built (in a worker); a neutral pre-filtered environment lights it
until its HDRI arrives (decoded in a worker), and textures stream in after the first frame, so nothing waits for the whole place.

**Photoreal materials** (shader work, no extra textures: the city shader sits at the GPU's 16-sampler limit).
Brick in running bond and ashlar stone at real scale up close; windows that reflect sky and street by angle, with
blinds, side curtains and a few lit rooms by day; roof staining, moss and ponding; road patching, utility cuts and
sealed cracks; leaf clumps with relief and hue drift; three tree species (`tools/blender/street_tree.py` makes the
models: `street`, `open`, `conifer`; mix them per place with `packProps(props, { conifer })`); hipped roofs and
chimneys on houses; aerial perspective (distance haze) and wider contact shadows. `?look=r1|r2|r3` renders the
earlier passes on the same build for side-by-side checks.

**Camera feel** (`src/story/cameraFeel.ts`). Speed caps, damped focus pulls that rack to each new subject, a calmer
handheld drift and metrics (gaze reversals, peak angular acceleration) that the tests hold every beat to.

**Per-beat lens.** A palette's `focusY` and `tiltBlur` set the tilt-shift band; `dofScale` scales the bokeh; and
`aerial` (0..1) opens the focal plane up to 8x deeper and eases the band and bokeh so high aerial shots read as real
places while street-level shots keep the full miniature blur (the example's two aerials use `aerial: 1`).
`?tilt=r3` turns `aerial` off for comparison.

**Closing profile card** (`ui/InfoLayer.tsx`). Give the last card a `profile`: `name`, `role`, `place`, optional
`photo` and `cover` image (initials and a gradient without them), and `details` rows (`{ icon: "work" | "school",
title, sub }`). `ctas[0]` is the primary button (it shows the LinkedIn mark only if it links to linkedin.com), further
ctas sit underneath. See the example's `journey.config.ts`.

**Real building shapes from open data.** Where a city publishes roofprints split at roof breaks (or a CityGML LOD2
model), convert each roof section into its own massing record from the ground to its surveyed roof: towers then get
their real setbacks and podiums with no new renderer code (the massing format is `NYM1`, see
`src/scene/city/massingData.ts`). Prefer public-domain / open-licence layers and record them in
THIRD_PARTY_NOTICES.md.

## 9. Smooth scrolling, phone scrub and realism (December 2026, second update)

**One frame clock** (`src/scene/frameClock.ts`). The camera spring, the scroll smoothing (Lenis on gsap's ticker)
and every other per-frame step read the animation frame's own timestamp (`document.timeline.currentTime`) instead of
`performance.now()` at the moment their callback runs. Steps now follow the frames the display actually shows, so
the camera no longer judders at a steady 60 fps when a worker reply or a streamed chunk shifts a callback by a few
ms. Nothing to configure; use `makeFrameClock()` for any new per-frame motion.

**Shader warm-up that really finishes before a place is shown** (`src/scene/Precompile.tsx`).
- Warm-up draws are keyed by pipeline (program, blend state, geometry layout), not by material: a dense place needs
  tens of off-screen draws instead of well over a thousand.
- `compileReady` waits on the program objects themselves: every program a compile created plus each material's
  current one, so no variant (instanced or not, instance colours, shadow depth) is missed.
- Each program's first use (three's `getUniforms()` / `getAttributes()`, synchronous round trips to the GPU process)
  happens in an idle timer as soon as it is linked, at most ~4 ms per tick and never inside a frame. That includes the
  shadow-depth programs, which used to be first used in the real shadow pass, mid-scroll.
- All warm-ups share one per-frame budget that adapts to the frame it lands in (at most ~15 ms minus the frame's own
  cost, 7 ms on light frames), so streaming a place in never pushes a heavy hold over a frame.
- A warm-up waits at most 0.6 s in total for the camera to rest (was 8 s), so a reader who keeps scrolling is not
  held at the next place.

Measured on the original site (wheel and trackpad, cold, whole flight): the worst frame went from 42–56 ms to 16 ms
of work, with zero frames over 16.7 ms. Check yours with `scripts/qa/scroll-perf.mjs` (every frame, per transition and
hold; `--input=wheel|trackpad|touch`, `--speed`, `--runs`, `BASES=a,b` for an A/B) and `scripts/qa/hitch-trace.mjs`
(a cause for every frame over 50 ms). `scripts/qa/pass-gpu.mjs` times each render pass on the GPU while parked.

**Smaller per-frame costs.** The tilt-shift blur skips its 12 taps inside the sharp band (`tiltShiftFast.ts`, same
pixels); N8AO's transparency re-render runs only when something transparent is on screen (`aoTransparency.ts`); a
fixed per-building depth bias stops coplanar roofs and facades from flickering as the camera moves (`depthBias.ts`).

**Phones: a smooth scrub of the recorded flight** (`src/ui/fallbackDecoder.ts`, `src/ui/FallbackFlight.tsx`).
Phones still get the prerendered flight instead of live 3D, but where WebCodecs exists (Safari 16.4+, Chrome 94+) it
no longer seeks a `<video>`: H.264 segments are decoded ahead of the scroll, in its direction, into a small frame
cache and drawn to a canvas each display frame, cross-fading between recorded frames. The segments stream in a few
hundred kB at a time around the reader. Anything unexpected falls back to the `<video>` scrub, then the GIF. To make
the segments for your own recording:

```sh
npm run build && npm run preview                                   # in one terminal
node scripts/capture-flight.mjs --fps 48 --seconds 90 --query grain=0 --out .asset-cache/flight48
bash scripts/encode-fallback-frames.sh .asset-cache/flight48 48   # -> public/fallback/frames/ (index.json + s*.bin)
```

`scripts/encode-fallback.sh` still makes the `<video>`, GIF, poster and stills (record those at 24 fps, or from the
48 fps capture's even frames). `scripts/qa/fallback-scrub.mjs` and `fallback-scrub-perf.mjs` check the scrub in
phone emulation (picture updates per second, stalls). This repository ships no recording.

**Realism, mostly in the shaders** (the only new images are 2K versions of three existing CC0 ground textures).
- **Light:** a lower sky fill and a stronger sun for a real key-to-fill ratio, with a warm bounce in the shade
  (`lightDepth.ts`); contact-hardening sun shadows, crisp at an object's foot and soft at the tip (`contactShadows.ts`);
  a per-beat exposure (`palette.ev`) and a print-film curve (`photoGrade.ts`).
- **Reflections:** screen-space reflections on opaque water and curtain-wall glass (`waterReflect.ts`): the shore,
  towers and boats appear in the harbour; a miss keeps the sky reflection.
- **Facades:** window recesses with jambs, sills and sun shadow; mullion and storefront depth; window interiors;
  projecting cornices; rooftop units, bulkheads and skylights on flat roofs; weathered flat roofs; suburban houses
  in painted siding and brick with charcoal and weathered roofs rather than one beige palette.
- **Ground and edges:** 2K CC0 asphalt, paving and grass colour maps streamed after the first frame
  (`public/assets/tex/hi`, `scripts/assets/fetch-cc0-hi.mjs`); softer land / water and land-cover borders
  (`borderLook.ts`; `?borders=r8` turns them off for an A/B); sheltered (`calm`) and silty (`murk`) water options in
  `waterMaterial()`; parked cars, tree canopy tone variation, curbs and sidewalk flags.

Every pass sits behind the `?look=` switch (`src/scene/look.ts`): `?look=r6`, `r8`, `r10` render the earlier looks
on the same build for side-by-side checks.

**HDRI tooling.** `scripts/assets/hdri-pack.py` packs a Poly Haven HDRI into the JPEG + gain-map pair the engine
loads (about 0.4 MB instead of 6 MB of RGBE).
