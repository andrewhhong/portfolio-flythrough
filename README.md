# portfolio-flythrough

**[Live demo →](https://andrewhhong.github.io/portfolio-flythrough/)** (the example journey of a fictional "Alex Example":
three real places built from OpenStreetMap, two globe hops and CC0 photo spots; scroll to fly). It was built in one
pass by a coding agent from [docs/open-source/ONE_SHOT.md](docs/open-source/ONE_SHOT.md), in 36 minutes.

[![30-second fly-through of the example journey](docs/media/alex-flythrough.gif)](docs/media/alex-flythrough.mp4)

<sub>Looping preview; [full-quality MP4](docs/media/alex-flythrough.mp4). On phones the demo shows the static story (no
prerendered video is published); open it on a desktop browser with WebGL for the flight.</sub>

A scroll-driven 3D fly-through of the places in a life: photoreal **tilt-shift miniature** scenes (each one a real
place, built from open data) joined by hops across a desk globe, with captions for each chapter. React Three Fiber,
Vite, TypeScript. This repository ships the engine plus one **example journey** ("Alex Example": a real waterfront
built from OpenStreetMap, a procedural campus, a globe hop between them); you bring your own places.

## Demo build

The demo is deployed by `.github/workflows/pages.yml` on every push to `main`: it runs the tests, builds the example
pack with `BASE_PATH=/portfolio-flythrough/` (the site's sub-path on GitHub Pages; locally the base stays `/`) and
publishes `dist/` with GitHub Pages. Forks: change `BASE_PATH` to your repository name.

## Quick start

```sh
npm install
npm run dev          # http://127.0.0.1:5173  (scroll; add ?debug for the HUD, ?p=0.5 to pin progress)
npm test             # unit tests (timeline, camera feel, the example pack's checks)
npm run build        # production build in dist/
npm run shots        # screenshot every beat of a running dev/preview server into shots/
```

## Make it yours

1. Copy `src/packs/example/` to `src/packs/<you>/`.
2. Edit `journey.config.ts`: your places (lat/lng), locales, the beat script (order, pacing, captions), globe
   moments, the closing card and the one contact link.
3. Edit `beats.ts`: one camera entry (keys, via points, palette) per beat.
4. Build each place: `node scripts/osm/build-area.mjs --name <id> --place "<a place>"` turns OpenStreetMap into an area
   file the engine's `AreaScene` draws (real streets, buildings with heights, parks, water), or hand-build a scene
   starting from `ExampleTown.tsx`. Register it in `Scenes.tsx`.
5. Point `src/pack/active.ts`, `scenes.tsx`, `builds.ts` and `vite.ts` at your pack, or run
   `JOURNEY_PACK=<you> npm run dev` without editing them.

The full guide, with data sources and their licenses, the miniature look, an accuracy checklist, a performance
budget and lessons learned from building the original site: **[docs/open-source/BUILD_A_PLACE.md](docs/open-source/BUILD_A_PLACE.md)**.
Driving a coding agent through it: **[docs/open-source/AGENT_GUIDE.md](docs/open-source/AGENT_GUIDE.md)**.
Every feature, its settings and its visual check (with the audit against the original site):
**[docs/open-source/FEATURES.md](docs/open-source/FEATURES.md)**. Hand a coding agent your places and photos with
**[docs/open-source/ONE_SHOT.md](docs/open-source/ONE_SHOT.md)**: one prompt, one checklist, one pass.

## Phones and reduced motion

Small touch screens (and browsers without WebGL) get a prerendered video of the flight when one exists in
`public/fallback/`, and the static story (the captions and cards as a page) when it doesn't; reduced motion always
gets the static story. This repository ships no video. Record your own (guide §10): run `npm run build && npm run
preview`, then `node scripts/capture-flight.mjs` and `scripts/encode-fallback.sh`, which write
`public/fallback/flight.mp4 / .webm / .gif / poster.webp`; the next build picks them up automatically.

## License

Code: MIT (see LICENSE). Third-party data and assets keep their own licenses: see THIRD_PARTY_NOTICES.md. The example
harbor (`public/data/example/harbor-area.json`) is derived from OpenStreetMap: © OpenStreetMap contributors, ODbL 1.0.
