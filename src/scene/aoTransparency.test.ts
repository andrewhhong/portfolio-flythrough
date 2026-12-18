import { describe, expect, it } from "vitest";
import { Group, Mesh, MeshBasicMaterial, Scene } from "three";
import { anyVisible, installAoTransparencySkip, transparentObjects } from "./aoTransparency";

function fakePass() {
  const scene = new Scene();
  const locale = new Group();
  const water = new Mesh(undefined, new MeshBasicMaterial({ transparent: true }));
  locale.add(water);
  scene.add(locale, new Mesh(undefined, new MeshBasicMaterial()));
  let renders = 0;
  const uniforms = { transparencyAware: { value: false as unknown } };
  const pass = {
    scene,
    renderTransparency: (_r: unknown) => void renders++,
    standardCompositerMaterial: { uniforms } as never,
    neuralCompositerMaterial: null,
  };
  return { pass, locale, uniforms, renders: () => renders };
}

describe("N8AO transparency re-render only with something transparent on screen (round 7g)", () => {
  it("finds transparent objects and tests visibility up the parent chain", () => {
    const { pass, locale } = fakePass();
    const list = transparentObjects(pass.scene);
    expect(list).toHaveLength(1);
    expect(anyVisible(list)).toBe(true);
    locale.visible = false;
    expect(anyVisible(list)).toBe(false);
  });
  it("skips the re-render and reports transparencyAware false while nothing transparent is visible", () => {
    const { pass, locale, uniforms, renders } = fakePass();
    expect(installAoTransparencySkip(pass)).toBe(true);
    expect(installAoTransparencySkip(pass)).toBe(false); // idempotent
    uniforms.transparencyAware.value = true; // N8AO writes true every frame
    pass.renderTransparency(null as never);
    expect(renders()).toBe(1);
    expect(uniforms.transparencyAware.value).toBe(true);
    locale.visible = false;
    pass.renderTransparency(null as never);
    expect(renders()).toBe(1);
    expect(uniforms.transparencyAware.value).toBe(false);
    locale.visible = true;
    pass.renderTransparency(null as never);
    expect(renders()).toBe(2);
    expect(uniforms.transparencyAware.value).toBe(true);
  });
});
