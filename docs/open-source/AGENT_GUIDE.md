# Driving a coding agent through your fly-through

The original site was built mostly by a coding agent working from a written brief, with a person reviewing
screenshots each round. This is the setup that worked, written so you can repeat it with your own agent (any agent
that can run shell commands and read images).

## 1. Put the locked decisions in one file the agent always reads

Create `CLAUDE.md` / `AGENTS.md` (whatever your agent reads first) at the repo root:

```markdown
# <Your name>'s life fly-through

Read docs/open-source/BUILD_A_PLACE.md before changing anything.

## Locked decisions (do not re-open)
1. Reading direction: <present -> past | past -> present>.
2. Look: photoreal tilt-shift miniature (camera technique + PBR), NOT a painted / toon style.
3. Places, in order: <locale 1 (role)>, <locale 2 (role)>, ...
4. Captions carry roles only; no on-screen place-name call-outs; the only contact is <link>.

## Rules
- All content lives in src/packs/<me>/journey.config.ts. Never invent biographical facts: ask.
- Never sample, trace or bake from Google 3D Tiles. Raw data downloads stay in gitignored caches.
- Never commit .env*, keys, tokens, or my home address / phone / email.
- Every visible change ships with before | after screenshots (npm run shots / ?p=) and passes npm test.
- Log every piece of my feedback as a numbered bug in docs/status/bugs.md with a regression gate.
```

Copy decisions into this file the moment they're settled ("we tried X, the client chose Y"), so later sessions
never re-open them.

## 2. Work in milestones, one place at a time

| Milestone | Ask the agent for | Done when |
|---|---|---|
| M0 | Copy `src/packs/example` to `src/packs/<me>`, fill `journey.config.ts` with my places and script, keep the procedural towns | `npm test` passes; `JOURNEY_PACK=<me> npm run dev` flies through my beats; screenshots of every beat |
| M1 | Cameras for every beat: street keys, aerials, globe hops (patterns in BUILD_A_PLACE.md §3) | `npm run shots` contact sheet; no jumps in a motion clip |
| M2 | The opening place from real data: OSM fetch (`scripts/osm/fetch-area.mjs`), streets, buildings, water, hero landmark | Before / after against an aerial; accuracy checklist §6 |
| M3..n | Each later place, same recipe | Same |
| Polish | Palettes per beat, life (trees, cars, people), the closing card, credits | Review pack approved |
| Ship | Production build, the phone fallback video, perf budget §7 | Gates green; Lighthouse ≥ 90 |

Keep each milestone a separate branch or PR, with a status note (`docs/status/M<n>.md`): what changed, the images,
the gates run, open questions.

## 3. Prompts that work

Kick off a milestone:

> Read CLAUDE.md and docs/open-source/BUILD_A_PLACE.md. Milestone M2: build the opening locale "<id>" from real data.
> Fetch OSM for bbox <s,w,n,e> with scripts/osm/fetch-area.mjs, pack streets / buildings / water into public/data,
> build them in a new scene module under src/packs/<me>/ (start from ExampleTown.tsx), and register it in Scenes.tsx.
> Show me before | after screenshots of beats <ids> at the same ?p= values, plus a straight-down view compared with
> a USGS aerial. Run npm test. List anything you had to guess.

Apply feedback:

> Feedback on round <n> (screenshots attached): 1) the tower's crown is too short, 2) the camera feels rushed over
> the river, 3) the caption should say "<exact text>". Log each as a numbered bug with a root cause and a regression
> test or QA gate, fix them, and show before | after for each.

Ask for options instead of a description:

> Give me three versions of the globe hop behind ?globe=... flags and a side-by-side GIF of each at the same moment.
> Don't pick one; I will.

## 4. Review like a client

- Look at the **screenshots**, not the diff. Ask for the same `?p=` before and after, and for motion clips (`scripts/qa/clip.mjs`) when anything moves.
- Point at pixels: "the white blotch left of the fountain at p=0.31". Precise feedback gets precise fixes.
- Separate **defects** (wrong, broken, inaccurate) from **taste** (I'd prefer). Ask the agent to keep a list of open taste calls with the default it kept, so taste never blocks shipping.
- When something "fixed" comes back, ask for the regression gate that would have caught it.

## 5. Guardrails worth stating every time

- No invented facts, labels or dates. If the agent doesn't know, it asks.
- Geography is canonical: real places where they really are, verified against an aerial.
- Nothing personal, and no keys or tokens, in commits or in any request to an outside service.
- Never weaken a test or gate to make it pass. Fix the cause, or report it as open.
