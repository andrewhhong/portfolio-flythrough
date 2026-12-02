import { describe, expect, it } from "vitest";
import { PACK as EXAMPLE } from "../packs/example";
import { validateJourney } from "./validate";
import type { JourneyPack } from "./types";

const clone = (p: JourneyPack): JourneyPack => ({ ...p, config: { ...p.config, loading: { ...p.config.loading } }, beats: p.beats.map((b) => ({ ...b })) });

describe("validateJourney catches broken packs", () => {
  it("duplicate ids, unknown locale / block, too few keys, opening travel", () => {
    const p = clone(EXAMPLE);
    p.beats[1].id = p.beats[0].id;
    p.beats[2].locale = "atlantis";
    p.beats[3].block = "nope";
    p.beats[4].keys = [p.beats[4].keys[0]] as unknown as typeof p.beats[4]["keys"];
    p.beats[0].travel = 1;
    const out = validateJourney(p).join("\n");
    expect(out).toMatch(/duplicate id/);
    expect(out).toMatch(/unknown locale "atlantis"/);
    expect(out).toMatch(/block "nope"/);
    expect(out).toMatch(/needs >= 2 camera keys/);
    expect(out).toMatch(/first beat's travel must be 0/);
  });
  it("load order must cover every locale and start at the opening beat", () => {
    const p = clone(EXAMPLE);
    p.config.loading = { ...p.config.loading, opening: "campus", order: [] };
    const out = validateJourney(p).join("\n");
    expect(out).toMatch(/loading.opening "campus" is not the first beat's locale/);
    expect(out).toMatch(/locale "harbor" is missing/);
  });
});
