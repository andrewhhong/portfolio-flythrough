// #87 HOLD: built without VITE_SHELL_PAGES=on (production), the tour has no links into the portfolio shell.
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("tour with the portfolio shell OFF", () => {
  it("top bar is name + the one contact link; the cards offer only that contact", async () => {
    vi.stubEnv("VITE_SHELL_PAGES", "");
    vi.resetModules();
    const { SHELL_PAGES } = await import("./flags");
    const { SITE_NAV } = await import("./tour-bridge/nav");
    const { CONTACT, INFO } = await import("./story/info");
    expect(SHELL_PAGES).toBe(false);
    expect(SITE_NAV.map((l) => l.href)).toEqual([CONTACT.href]);
    const ctas = INFO.flatMap((i) => (i.kind === "card" ? (i.ctas ?? []) : []));
    expect(ctas.length).toBeGreaterThan(0);
    for (const c of ctas) expect(c.href).toBe(CONTACT.href);
    expect(JSON.stringify(INFO)).not.toMatch(/\/projects|\/about/);
  });
});
