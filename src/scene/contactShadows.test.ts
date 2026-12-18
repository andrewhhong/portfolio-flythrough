import { ShaderChunk } from "three";
import { describe, expect, it } from "vitest";
import { installContactShadows, pcssRadius, PCSS_K } from "./contactShadows";

// Round 7e: the BasicShadowMap getShadow is spliced out for PCSS; the rest of the chunk must survive intact.
describe("contact-hardening shadows", () => {
  const before = ShaderChunk.shadowmap_pars_fragment;
  installContactShadows();
  const after = ShaderChunk.shadowmap_pars_fragment;

  it("replaces only the BASIC getShadow", () => {
    expect(after).toContain("pcssDisk");
    expect(after.match(/float getShadow\(/g)?.length).toBe(before.match(/float getShadow\(/g)?.length);
    expect(after).not.toContain("float depth = texture2D( shadowMap, shadowCoord.xy ).r;"); // the old BASIC body
    // everything before the BASIC getShadow (the PCF and VSM paths) and after it is untouched
    const cut = before.lastIndexOf("float getShadow(", before.indexOf("float depth = texture2D( shadowMap, shadowCoord.xy ).r;"));
    expect(after.startsWith(before.slice(0, cut))).toBe(true);
    const tail = before.slice(before.indexOf("}", before.indexOf("return mix( 1.0, shadow, shadowIntensity );", cut)) + 1);
    expect(after.endsWith(tail)).toBe(true);
  });

  it("keeps the preprocessor balanced", () => {
    const opens = after.match(/^\s*#if(def|ndef)?\b/gm)?.length ?? 0;
    const closes = after.match(/^\s*#endif\b/gm)?.length ?? 0;
    expect(opens).toBe(closes);
  });

  it("scales the penumbra in world units, independent of the frustum size", () => {
    // UV width × frustum width = world penumbra per unit of depth-01 × depth span
    expect(pcssRadius(850, 56) * 56).toBeCloseTo(PCSS_K * 850, 6);
    expect(pcssRadius(850, 440) * 440).toBeCloseTo(PCSS_K * 850, 6);
  });
});
