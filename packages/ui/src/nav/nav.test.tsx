import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NEW_TAB_NOTE, SKIP_DEFAULTS, SkipToSite, TopBar, TourCta, linkAriaLabel, type NavLink } from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));

const LINKS: NavLink[] = [
  { id: "about", label: "About", href: "/about" },
  { id: "projects", label: "Projects", href: "/projects" },
  { id: "linkedin", label: "LinkedIn", href: "https://example.com/alex", external: true },
];

/** parse the SSR output so assertions read attributes, not string fragments */
function anchors(html: string) {
  return [...html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/g)].map(([, attrs, inner]) => {
    const a: Record<string, string> = {};
    for (const [, k, v] of attrs!.matchAll(/([\w-]+)="([^"]*)"/g)) a[k!] = v!.replace(/&amp;/g, "&");
    return { attrs: a, text: inner!.replace(/<[^>]+>/g, "").replace(/<!-- -->/g, "") };
  });
}

describe("TopBar", () => {
  it("renders the name then the links, in order, inside a labelled nav", () => {
    const html = renderToString(<TopBar name="the owner" links={LINKS} />);
    expect(html).toMatch(/<header class="ui-topbar" data-tone="hud">/);
    expect(html).toMatch(/<nav class="ui-topbar__nav" aria-label="Site">/);
    const a = anchors(html);
    expect(a.map((x) => x.attrs.href)).toEqual(["/", "/about", "/projects", "https://example.com/alex"]);
    expect(a[0]!.text).toBe("the owner");
  });

  it("opens external links in a new tab with rel=noopener and an accessible label", () => {
    const li = anchors(renderToString(<TopBar name="A" links={LINKS} />)).find((x) => x.attrs.href?.startsWith("https://"))!;
    expect(li.attrs.target).toBe("_blank");
    expect(li.attrs.rel).toContain("noopener");
    expect(li.attrs["aria-label"]).toBe(`LinkedIn ${NEW_TAB_NOTE}`);
  });

  it("internal links stay in the tab and have no aria-label override", () => {
    const about = anchors(renderToString(<TopBar name="A" links={LINKS} />)).find((x) => x.attrs.href === "/about")!;
    expect(about.attrs.target).toBeUndefined();
    expect(about.attrs["aria-label"]).toBeUndefined();
  });

  it("marks the current page", () => {
    const a = anchors(renderToString(<TopBar name="A" links={LINKS} current="projects" tone="page" />));
    expect(a.filter((x) => x.attrs["aria-current"] === "page").map((x) => x.attrs.href)).toEqual(["/projects"]);
    expect(renderToString(<TopBar name="A" links={LINKS} tone="page" />)).toContain('data-tone="page"');
    const home = anchors(renderToString(<TopBar name="A" links={LINKS} current="home" />));
    expect(home[0]!.attrs["aria-current"]).toBe("page");
  });

  it("linkAriaLabel prefers an explicit label", () => {
    expect(linkAriaLabel({ id: "x", label: "X", href: "/x", external: true, ariaLabel: "Custom" })).toBe("Custom");
    expect(linkAriaLabel({ id: "x", label: "X", href: "/x" })).toBeUndefined();
  });
});

describe("SkipToSite", () => {
  it("is a plain link to /about with the ADR-8 copy and label", () => {
    const a = anchors(renderToString(<SkipToSite />))[0]!;
    expect(a.attrs.href).toBe("/about");
    expect(a.attrs.class).toBe("ui-skip");
    expect(a.attrs["aria-label"]).toBe("Skip the 3D tour and go to the portfolio");
    expect(a.text).toBe("Skip to portfolio →");
    expect(SKIP_DEFAULTS.label).toBe("Skip to portfolio →");
  });

  it("accepts overrides", () => {
    const a = anchors(renderToString(<SkipToSite href="/projects" label="Go" ariaLabel="Go now" />))[0]!;
    expect(a.attrs).toMatchObject({ href: "/projects", "aria-label": "Go now" });
    expect(a.text).toBe("Go");
  });
});

describe("TourCta", () => {
  it("goes back into the tour at the saved place", () => {
    const a = anchors(renderToString(<TourCta />))[0]!;
    expect(a.attrs.href).toBe("/?resume=1");
    expect(a.attrs["data-variant"]).toBe("primary");
    expect(a.text.trim()).toBe("Take the tour →");
  });

  it("supports a quiet variant and a custom target", () => {
    const a = anchors(renderToString(<TourCta href="/?at=campus" variant="quiet" label="See it" />))[0]!;
    expect(a.attrs).toMatchObject({ href: "/?at=campus", "data-variant": "quiet" });
  });
});

describe("nav boundaries", () => {
  it("nav sources never import three / R3F / the tour", () => {
    const dir = HERE;
    for (const f of readdirSync(dir).filter((n) => /\.(ts|tsx)$/.test(n) && !n.endsWith(".test.tsx"))) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, f).not.toMatch(/from\s+["'](three|@react-three\/|postprocessing|3d-tiles-renderer)/);
      expect(src, f).not.toMatch(/from\s+["'](\.\.\/){2,}src\//);
    }
  });

  it("nav.css uses only ADR-7 token families (plus its own --ui-* host hooks)", () => {
    const css = readFileSync(join(HERE, "nav.css"), "utf8");
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const v of used) expect(v).toMatch(/^--(color|font|space|radius|motion|z|ui)-/);
  });
});
