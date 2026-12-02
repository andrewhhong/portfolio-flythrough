# One-shot: hand this to a coding agent

Fill in the **Inputs** block, then give the whole file to a coding agent working in this repository. It should
produce a complete journey pack in one pass: real places from OpenStreetMap, globe hops between them, photo spots
with credits, captions, verified with screenshots. The guides it relies on are
[`BUILD_A_PLACE.md`](BUILD_A_PLACE.md) (the pipeline) and [`FEATURES.md`](FEATURES.md) (every feature, its
settings, its lessons, its visual check).

---

## Inputs (fill these in)

```yaml
pack: myjourney            # folder name under src/packs/
person: "Your Name"
story:                     # the page's accessible description, both reading directions
  rewind:  "A scroll through Your Name's life, from now back to ..."
  forward: "A scroll through Your Name's life, from ... to now"
contact: { label: "Website", text: "example.com/you", href: "https://example.com/you" }
places:                    # present -> past (the first is the opening scene)
  - id: work
    area: "38.7016,-9.1439,38.7134,-9.1289"   # bbox south,west,north,east (~1-1.5 km), or a place name + radius
    caption: { title: "Role, Company", lines: ["2024 – Present"] }
  - id: city2
    area: "..."
    caption: { kicker: "...", title: "..." }
  - id: school
    area: "..."
    caption: { kicker: "Studies", title: "..." }
moments:                   # optional pins / arcs on the globe hops
  - { place: "A trip", latlng: [64.9, -18.6], type: vacation }
photos: ~/photos-for-site  # folder with the photos (+ photos.json for credits / coordinates)
closing_card: { kicker: "Thanks for visiting", title: "Say hello" }
```

Rules the agent must keep: captions are roles and dates only (no place-name call-outs on screen); no facts beyond
these inputs; no personal data in `public/` (the photo script strips metadata); OSM attribution stays.

---

## Prompt

> You are building a journey pack for this fly-through engine. Read `docs/open-source/BUILD_A_PLACE.md` and
> `docs/open-source/FEATURES.md` end to end first. Work only inside this repository. Do the whole job in one pass
> without asking questions; where something is a taste call, pick the guide's default and note it.
>
> **1. Pack skeleton.** Copy `src/packs/example/` to `src/packs/<pack>/` (or edit the example in place if `<pack>`
> is `example`). Keep `ExampleTown.tsx` (the hand-built template the guides refer to; it isn't mounted unless
> `Scenes.tsx` uses it). Run `npm ci` once, then serve with `JOURNEY_PACK=<pack> npm run dev`.
>
> **2. Places.** For each place:
> `node scripts/osm/build-area.mjs --name <pack>-<id> --bbox <area> --out public/data/<pack> --file <id>-area.json`
> (or `--place "<name>" --radius 700`). Southern latitudes: write `--bbox=-33.86,151.20,...` (with `=`).
> Note the printed anchor and the height report. **Run the places one at a time** (Overpass is a shared free
> service). The script tries four public mirrors and skips optional layers (trees, rail); if every mirror fails,
> wait a few minutes or point it at another instance: `OVERPASS_URL=<interpreter url> node scripts/osm/...`.
> **Read the warnings:** `big water relation <id> (<name>) crosses the area and is NOT drawn` means a harbour,
> bay or lake is missing (the place would be dry land); re-run with `--water-relation <id>` (comma-separate
> several) and add that to the command you record. **Hill towns** (a castle rock, a ridge): add `--terrain
> --relief 2` (FEATURES §7); waterfronts read fine flat.
>
> **3. Photos.** `node scripts/photos/vacation.mjs <photos> --out public/data/<pack>`; set
> `trips: "data/<pack>/vacations.json"` in the config. Check every photo kept its credit in the manifest. (The
> script downloads Natural Earth country outlines from GitHub; offline, pass a local
> `ne_50m_admin_0_countries.geojson` as the second argument.)
>
> **4. Config** (`journey.config.ts`): `PLACES` / `locales` anchors = the printed anchors; one or two beats per
> place (a street-level oblique with the caption, then an aerial); one globe beat (`locale: "globe"`,
> `globeMoment: true`) between every two places; `moments`; the closing card on the last beat; `anchors`;
> `loading: { opening: <first id>, order: [<later ids in order>], files: { <later id>: /^data\/<pack>\/<id>-area\.json$/ } }`,
> and the same patterns in the pack's `vite.ts` `LOCALE_FILES` (the loader's byte totals and prefetch queue).
> Update the pack test's personal-data check for the new person and lock the captions in it.
>
> **5. Scenes** (`Scenes.tsx`): one `<LocaleGate id>` per place with
> `<AreaScene file={`${import.meta.env.BASE_URL}data/<pack>/<id>-area.json`} look={LOOK} />`, LOOK objects at
> module level (FEATURES §2: pick `masonrySets` per city). Later places mount with `stage >= n`. Optional: one
> `erect` wave on a place reached by a globe dive (FEATURES §3), never the opening place.
>
> **6. Cameras** (`beats.ts`): start from the example's cameras. Street beats: ~15 units up, 40–50 units out,
> looking across the place's most characteristic street or waterfront; aerials: 70–90 up over the centre;
> globe beats: copy the example's (`g(...)`) and its dive. Aim each camera at real features: read the area file
> (buildings, parks, water polygons are in local units) to find them. Three traps (FEATURES §5): the example's
> dive arrives facing north, so a street shot facing south needs the dive mirrored (z → −z), or the camera test
> fails on a gaze reversal; the climb-out `via` points must start on the side where the previous beat's camera
> ends, or the camera swoops back low across the place; raise the globe hold camera (e.g. `g(0.15, 2.75, 1.2)`)
> if a trip or moment sits far north or south and is hidden behind the ball's rim.
>
> **7. Checks.** `npm run typecheck && npm test` (a camera-feel failure names the beat; the fix is in step 6).
> Then `npm run shots -- --url http://127.0.0.1:5173 --out shots --debug 0` (`--debug 0`: no HUD in the frames)
> and LOOK at every image. A globe beat's hold midpoint is mid-spin (often open ocean): check the trips and the
> hand-over with `--ps` at several points across the hold and the travel into the next place. Fix and re-shoot until each passes the checklist below. Use `--only <beat ids>` for
> quick rounds, and `?post=0` (`--query post=0`) to tell geometry from post-processing.
>
> **8. Report.** Time taken, the final screenshot list, every checklist item with pass / fail, each place where the
> guides were missing or ambiguous (quote the guide line), and anything you had to work around in the engine.

---

## Acceptance checklist (every screenshot)

- [ ] **Edges** (FEATURES §1): no straight edge of the model visible in any frame; sea / land continue past the
      tile and fade into haze; nothing round and blurry past the skirt (that's the globe showing through).
- [ ] **Globe hops** (§5): no square patch on the ball; the right country under the camera at the hand-over (the
      travel frames into and out of the globe beat); each dive lands on its place, not open sea or a field.
- [ ] **Skins** (§2): window grids on facades; roofs varied, not glowing; ground floors distinct.
- [ ] **Life** (§4): trees green (not white), cars on roads in lanes, people visible in squares and on footways.
- [ ] **Framing:** each street beat shows a recognisable, dense part of the place in the sharp band; the caption
      doesn't cover the subject; no camera inside a building; aerials show the whole place and its water.
- [ ] **Photo spots** (§6): trip countries glow on the globe beat; a click opens the lightbox; credits show.
- [ ] **Copy:** captions are exactly the inputs; no place names on screen; contact link correct.
- [ ] **Tests and types** pass; the pack test's checks updated for the new person.
- [ ] **Licences:** `public/data/<pack>/ATTRIBUTION.txt` lists every area; every non-own photo has a credit.

---

## Proof run: the example journey was built this way

The live demo's journey (Lisbon waterfront → Sydney's Circular Quay → Edinburgh's Old Town, two globe hops, three
photo trips) was built by a fresh coding agent from this file and the guides, in a clean public copy, without
access to the original project. What happened, unedited:

- **Time:** 36 minutes, start to finish, in one pass with no questions. About 15 of those minutes were Overpass
  outages (every mirror down at the time).
- **Result:** all eight beats built and framed; captions, contact and trips exactly as input; types and tests
  green. Checklist: life, framing, photo spots, copy, tests and licences passed; edges, skins and globe hops passed
  with caveats (a faint straight edge on far horizons, hot tagged roofs, the brief hand-over patch).
- **Where the guides fell short (all fixed since, in the files above):** `sharp` wasn't a declared dependency; no
  way to use another Overpass server; a harbour skipped by the water layer silently (Circular Quay came out as dry
  land); copying the example's dive broke the camera test for a south-facing shot; the globe hold midpoint looked
  wrong in stills; `loading.files` / `LOCALE_FILES` weren't mentioned; `--debug 0` wasn't documented.
- **An engine bug it found and fixed:** long sea triangles sagged under the curved world and showed straight-edged
  holes; water is now cut into 40-unit cells (`build-area.mjs`).
- **Manual fixes after the run** (by the maintainers, not the agent): the harbour relation it had pasted into the
  cache by hand became the `--water-relation` flag, and the quay was rebuilt from one command (same water to
  0.01 %); the guides were updated with every gap above. No change to the agent's cameras, looks or captions.
