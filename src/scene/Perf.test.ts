import { describe, expect, it } from "vitest";
import { lowGpu } from "./Perf";

describe("perf tiers: weak GPUs start at tier 1", () => {
  it("flags mobile, old integrated and software renderers", () => {
    for (const r of ["ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)", "Adreno (TM) 610", "Adreno (TM) 540", "PowerVR Rogue GE8320", "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)", "Google SwiftShader", "llvmpipe (LLVM 15.0.7, 256 bits)"])
      expect(lowGpu(r), r).toBe(true);
  });
  it("keeps Apple silicon, discrete and current flagship mobile GPUs at full quality", () => {
    for (const r of ["ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)", "Apple GPU", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)", "Adreno (TM) 740", "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)"])
      expect(lowGpu(r), r).toBe(false);
  });
});
