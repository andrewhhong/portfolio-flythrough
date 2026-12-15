"""
Street tree for the miniature (BRIEF-tour-visual-perf §3, Dec 14): a model-railway "clump foliage" tree, the near
LOD of every street / park tree (scene/city/treeModel.ts; the old 5-sphere clumpTree stays as the far stand-in and
the fallback). Same footprint as clumpTree (scene units: 1 u = 10 m; ~0.66 u tall, crown ~0.6 u wide, base at 0).

  /opt/homebrew/bin/blender -b -P tools/blender/street_tree.py -- [out=public/assets/models/street-tree.glb] [seed=3] [street|plane|open|conifer] [decimate=0.45]
  (shipped: `-- public/assets/models/street-tree.glb 3 street`, `-- public/assets/models/plane-tree.glb 7 plane`, and
  round 3's second / third species: `-- public/assets/models/open-tree.glb 11 open 0.5`, `-- public/assets/models/conifer-tree.glb 5 conifer 1`)

Built procedurally (no external assets): a tapered trunk with three limbs into the crown, ~14 foam clumps
(icospheres, noise-displaced like sponge / lichen foliage), smooth-shaded. Cycles bakes ambient occlusion into a
colour attribute ("Col": the clumps darken where they nest into each other and toward the underside, the trunk
under the crown), multiplied by a fine flock speckle. Two materials: "trunk" and "foliage" (the app tints only the
foliage per instance). Exported as GLB with that colour attribute, then gzipped next to it (.glb.z) by the caller.
"""
import bpy, bmesh, math, random, sys
from mathutils import Vector, noise

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if len(argv) > 0 else "public/assets/models/street-tree.glb"
SEED = int(argv[1]) if len(argv) > 1 else 3
# "street": the street / park tree (clumpTree's footprint, ~0.69 u tall); "plane": the the opening square London planes
# (planeTree's footprint: taller, ~0.79 u, a broader crown on a forked trunk)
STYLE = argv[2] if len(argv) > 2 else "street"
ZS, RS, CS = (1.15, 1.22, 1.08) if STYLE == "plane" else (1.0, 1.0, 1.0)  # crown height / spread / clump size
rng = random.Random(SEED)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def mat(name, rgb):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = 0.95
    return m


M_TRUNK = mat("trunk", (0.31, 0.23, 0.17))
M_LEAF = mat("foliage", (0.8, 0.8, 0.8))


def tube(p0, p1, r0, r1, sides=6):
    """A tapered cylinder from p0 to p1 (bmesh), returns the object."""
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    me = bpy.data.meshes.new("tube")
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=r0, radius2=r1, depth=d.length)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("tube", me)
    scene.collection.objects.link(ob)
    ob.location = (p0 + p1) / 2
    ob.rotation_mode = "QUATERNION"
    ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    ob.data.materials.append(M_TRUNK)
    return ob


def clump(c, r, subdiv=2):
    me = bpy.data.meshes.new("clump")
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
    off = Vector((rng.random() * 50, rng.random() * 50, rng.random() * 50))
    for v in bm.verts:
        n = v.co.normalized()
        # sponge foliage: two octaves of noise push the surface in and out (~±22 % of the radius)
        k = noise.noise(n * 2.2 + off) * 0.16 + noise.noise(n * 5.5 + off) * 0.07
        v.co = n * r * (1 + k)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("clump", me)
    scene.collection.objects.link(ob)
    ob.location = c
    ob.data.materials.append(M_LEAF)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def cone_tier(z0, h, r, droop=0.25):
    """One conifer tier: a 9-sided cone, its rim ragged and drooping (spruce boughs), apex up."""
    me = bpy.data.meshes.new("tier")
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=11, radius1=r, radius2=0.0, depth=h)
    off = Vector((rng.random() * 50, rng.random() * 50, rng.random() * 50))
    for v in bm.verts:
        if v.co.z < 0:  # the rim: ragged radius, bough tips sagging below the tier
            n = Vector((v.co.x, v.co.y, 0))
            if n.length > 1e-6:
                k = 1 + noise.noise(n.normalized() * 3.1 + off) * 0.28 + (rng.random() - 0.5) * 0.18
                v.co.x, v.co.y = v.co.x * k, v.co.y * k
                v.co.z -= droop * h * (0.6 + rng.random() * 0.6)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("tier", me)
    scene.collection.objects.link(ob)
    ob.location = (0, 0, z0 + h / 2)
    ob.rotation_euler = (0, 0, rng.random() * math.tau)
    ob.data.materials.append(M_LEAF)
    for p in me.polygons:
        p.use_smooth = True
    return ob


# Blender is Z-up; glTF export converts to Y-up. Heights below are scene units (same as clumpTree).
if STYLE == "conifer":
    # round 3 (aerial geometry pass): a spruce / pine, ~0.85 u (8.5 m) tall, narrow, in drooping tiers on a
    # short bare trunk: the evergreens of Midwest and the school region yards and woods
    parts = [tube((0, 0, 0), (0, 0, 0.82), 0.026, 0.008, 6)]
    tiers = 7
    for k in range(tiers):
        t = k / (tiers - 1)
        r = 0.2 * (1 - t) ** 0.85 + 0.035
        z0 = 0.1 + t * 0.62
        parts.append(cone_tier(z0, 0.2 - t * 0.07, r))
elif STYLE == "open":
    # round 3: an open-branched broadleaf (oak / maple / honey locust), ~0.75 u tall: limbs you can see from above
    # between separate, irregular leaf clumps; lopsided, never a lollipop
    parts = [tube((0, 0, 0), (0, 0, 0.3), 0.034, 0.024, 7)]
    tips = []
    nl = 4 + (rng.random() < 0.5)
    for k in range(nl):
        a = k / nl * math.tau + rng.random() * 0.9
        reach = 0.16 + rng.random() * 0.1
        base = (0, 0, 0.24 + rng.random() * 0.06)
        mid = (math.cos(a) * reach * 0.55, math.sin(a) * reach * 0.55, base[2] + 0.14 + rng.random() * 0.05)
        tip = (math.cos(a) * reach, math.sin(a) * reach, mid[2] + 0.1 + rng.random() * 0.1)
        parts.append(tube(base, mid, 0.017, 0.012, 5))
        parts.append(tube(mid, tip, 0.012, 0.006, 5))
        tips.append(tip)
        # a side branch off the limb's middle
        b = a + (rng.random() - 0.5) * 1.6
        side = (mid[0] + math.cos(b) * 0.09, mid[1] + math.sin(b) * 0.09, mid[2] + 0.07 + rng.random() * 0.05)
        parts.append(tube(mid, side, 0.008, 0.005, 4))
        tips.append(side)
    leader = (rng.random() * 0.04 - 0.02, rng.random() * 0.04 - 0.02, 0.66)
    parts.append(tube((0, 0, 0.28), leader, 0.016, 0.007, 5))
    tips.append(leader)
    # separate clumps at the branch ends (gaps between them show the limbs and the ground)
    for x, y, z in tips:
        parts.append(clump((x, y, z + 0.015), 0.07 + rng.random() * 0.035))
        if rng.random() < 0.55:
            parts.append(clump((x * 0.8 + rng.random() * 0.05, y * 0.8 + rng.random() * 0.05, z - 0.05), 0.05 + rng.random() * 0.02))
else:
    parts = [tube((0, 0, 0), (0, 0, 0.36 * ZS), 0.032 * CS, 0.02 * CS, 7)]
    limbs = []
    for k in range(3):
        a = k / 3 * math.tau + rng.random() * 0.7
        tip = (math.cos(a) * 0.11 * RS, math.sin(a) * 0.11 * RS, (0.47 + rng.random() * 0.05) * ZS)
        parts.append(tube((0, 0, 0.3 * ZS), tip, 0.016 * CS, 0.008 * CS, 5))
        limbs.append(tip)
    # crown: a central mass, the limb ends, and a ring of smaller clumps filling the silhouette
    centres = [((0, 0, 0.47 * ZS), 0.15 * CS)] + [((x, y, z + 0.02), (0.1 + rng.random() * 0.025) * CS) for x, y, z in limbs]
    for k in range(10):
        a = k / 10 * math.tau + rng.random() * 0.5
        rr = (0.13 + rng.random() * 0.07) * RS
        centres.append(((math.cos(a) * rr, math.sin(a) * rr, (0.38 + rng.random() * 0.2) * ZS), (0.065 + rng.random() * 0.03) * CS))
    centres.append(((rng.random() * 0.04, rng.random() * 0.04, 0.6 * ZS), 0.085 * CS))
    for c, r in centres:
        parts.append(clump(c, r))

# one mesh
bpy.ops.object.select_all(action="DESELECT")
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
tree = bpy.context.view_layer.objects.active
tree.name = "street-tree"
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)  # the GLB parser reads mesh data only
# triangle budget (frame cost: thousands of instances sit inside the near-LOD distance over a suburb or campus):
# collapse-decimate to ~half, the noise silhouette survives and smooth normals hide the coarser facets
dec = tree.modifiers.new("budget", "DECIMATE")
dec.ratio = float(argv[3]) if len(argv) > 3 else 0.45
bpy.ops.object.modifier_apply(modifier=dec.name)
# trunk flat-ish, foliage smooth
for p in tree.data.polygons:
    if tree.data.materials[p.material_index].name == "trunk":
        p.use_smooth = True

# ---- AO bake into a colour attribute (Cycles, CPU) ----
col = tree.data.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
tree.data.color_attributes.active_color = col
ground = None
bpy.ops.mesh.primitive_plane_add(size=4, location=(0, 0, 0))
ground = bpy.context.active_object  # occludes from below, like the real street
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 64
scene.render.bake.target = "VERTEX_COLORS"
bpy.ops.object.select_all(action="DESELECT")
tree.select_set(True)
bpy.context.view_layer.objects.active = tree
bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
bpy.data.objects.remove(ground)

# flock speckle + lift the AO floor a little (the scene's own AO pass adds contact shading on top)
fr = random.Random(SEED + 99)
for i, c in enumerate(col.data):
    ao = c.color[0]
    v = (0.38 + 0.62 * ao) * (0.88 + 0.24 * fr.random())
    c.color = (v, v, v, 1)

tris = sum(len(p.vertices) - 2 for p in tree.data.polygons)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    use_selection=True,
    export_apply=True,
    export_normals=True,
    export_texcoords=False,
    export_materials="EXPORT",
    export_vertex_color="ACTIVE",
    export_all_vertex_colors=False,
    export_yup=True,
)
print(f"[street_tree] wrote {OUT}: {tris} triangles, seed {SEED}, style {STYLE}")
