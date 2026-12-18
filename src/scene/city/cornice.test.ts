import { describe, expect, it } from "vitest";
import { CORNICE_OUT, buildMassing } from "./massingGeometry";
import { MAT, MAT_SHIFT, type Building } from "./massingData";

// Round 7d (A1): projecting cornices run along exposed walls only, never into a neighbour across a party wall.
const block = (x0: number, x1: number, seed: number): Building => ({
  cx: (x0 + x1) / 2,
  cz: 5,
  h: 3,
  minH: 0,
  heightM: 30,
  ring: new Float32Array([x0, 0, x1, 0, x1, 10, x0, 10]),
  flags: MAT.brick << MAT_SHIFT,
  seed,
});

describe("cornices", () => {
  it("project from open walls and stop flush at party walls", () => {
    // a row of eight blocks, each sharing its side walls with the next
    const row = Array.from({ length: 8 }, (_, k) => block(k * 10, k * 10 + 10, 0.5));
    const [chunk] = buildMassing(row, new Float32Array(16), () => true, 800, null, { deconflict: false });
    const p = chunk.geometry.getAttribute("position");
    let out = 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      // nothing stands out past the row's end walls by more than the cornice
      expect(x).toBeGreaterThanOrEqual(-CORNICE_OUT - 1e-4);
      expect(x).toBeLessThanOrEqual(80 + CORNICE_OUT + 1e-4);
      if (z < -1e-4 || z > 10 + 1e-4) {
        out++;
        // the street-face cornices end flush on the party-wall lines (x = 10, 20, ...): mitred out past them
        // they'd stand 80 cm inside the neighbour. Only the row's two open ends project sideways.
        const flush = Math.abs(x - Math.round(x / 10) * 10) < 1e-3;
        const end = Math.abs(x + CORNICE_OUT) < 1e-3 || Math.abs(x - 80 - CORNICE_OUT) < 1e-3;
        expect(flush || end).toBe(true);
      }
    }
    // the street faces (z = 0 and z = 10) do carry cornices
    expect(out).toBeGreaterThan(0);
  });

  it("are left out on glass towers", () => {
    const glass = { ...block(0, 10, 0.5), flags: MAT.glass << MAT_SHIFT };
    const [chunk] = buildMassing([glass], new Float32Array(2), () => true, 800, null, { deconflict: false });
    const p = chunk.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) expect(p.getX(i)).toBeGreaterThanOrEqual(-1e-4);
  });
});
