/** The example pack is the template newcomers copy: it must stay valid and fly end to end. */
import { describe, expect, it } from "vitest";
import { validateJourney } from "../../pack/validate";
import { cameraFeel } from "../../story/cameraFeel";
import { buildTimeline } from "../../story/timeline";
import { PACK } from ".";

describe("example journey pack", () => {
  it("passes the structural checks", () => {
    expect(validateJourney(PACK)).toEqual([]);
  });
  it("builds a timeline whose beats cover the whole scroll in order", () => {
    const tl = buildTimeline(PACK.beats);
    expect(tl.beats.map((b) => b.id)).toEqual(PACK.config.beats.map((b) => b.id));
    const r = tl.ranges;
    expect(r[0].travelStart).toBe(0);
    for (let i = 1; i < r.length; i++) expect(r[i].travelStart).toBeGreaterThanOrEqual(r[i - 1].holdEnd - 1e-9);
    expect(r[r.length - 1].holdEnd).toBeCloseTo(1, 6);
  });
  it("cameras stay calm: at most one gaze reversal per locale beat (story/cameraFeel.ts)", () => {
    const rows = cameraFeel(buildTimeline(PACK.beats));
    for (const r of rows.filter((x) => PACK.beats.find((b) => b.id === x.id)?.locale !== "globe")) expect(r.yawRev, r.id).toBeLessThanOrEqual(1);
  });
  it("contains no real personal data (fictional person, example.com contact)", () => {
    const text = JSON.stringify(PACK.config);
    expect(PACK.config.person.name).toBe("Alex Example");
    expect(PACK.config.contact.href).toMatch(/^https:\/\/example\.com\//);
    expect(text).not.toMatch(/linkedin|@[a-z0-9-]+\.[a-z]{2,}/i);
  });
  it("keeps the approved copy: captions are roles and dates only, no place names on screen", () => {
    const caps = Object.fromEntries(PACK.config.beats.filter((b) => b.caption).map((b) => [b.id, b.caption]));
    expect(caps).toEqual({
      "harbor-street": { tier: "landing", title: "Software Engineer, Example Co.", lines: ["2024 – Present"] },
      "quay-street": { tier: "landing", kicker: "Before that", title: "Developer, Example Labs", lines: ["2021 – 2024"] },
      "oldtown-street": { tier: "landing", kicker: "Studies", title: "Example University", lines: ["2017 – 2021"] },
    });
    // the real places behind the scenes never appear in anything the page shows
    const shown = JSON.stringify([PACK.config.beats, PACK.config.info, PACK.config.moments, PACK.config.blocks, PACK.config.person]);
    expect(shown).not.toMatch(/lisbon|lisboa|com[eé]rcio|sodr[eé]|sydney|opera house|circular quay|edinburgh|castle|old college|berlin/i);
    expect(PACK.config.contact).toEqual({ label: "Website", text: "example.com/alex", href: "https://example.com/alex" });
  });
});
