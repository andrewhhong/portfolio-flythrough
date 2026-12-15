# Third-party notices

The code in this repository is MIT licensed (LICENSE). These bundled assets and the data sources the guide
recommends keep their own licenses.

## Shipped in this repository

| Asset | Source | License |
|---|---|---|
| PBR textures (Facade, Asphalt031, PavingStones138, Grass004) in public/assets/tex | ambientCG, https://ambientcg.com | CC0 1.0 |
| HDRIs (potsdamer_platz, venice_sunset, lakeside, docklands_02, meadow_2) in public/assets/hdri | Poly Haven, https://polyhaven.com | CC0 1.0 |
| Tree models (street-tree, plane-tree, open-tree, conifer-tree) in public/assets/models | Original, generated procedurally by tools/blender/street_tree.py (no external assets) | MIT, as the code |
| Vehicle figurines in public/assets/figurines | Kenney "Car Kit", https://kenney.nl | CC0 1.0 |
| Globe land rings (public/data/ne-50m-land.bin) | Natural Earth 1:50m, https://www.naturalearthdata.com | Public domain |
| Basis Universal transcoder (public/basis) | Binomial / KhronosGroup | Apache-2.0 |
| Example harbor area (public/data/example/harbor-area.json) | OpenStreetMap, via scripts/osm/build-area.mjs | ODbL 1.0: © OpenStreetMap contributors (https://www.openstreetmap.org/copyright); a derived database, share-alike |

npm dependencies (three.js, React, React Three Fiber, drei, postprocessing, GSAP, Lenis, zod, ...) are installed
from npm under their own licenses (MIT unless noted by the package; GSAP: its standard "no charge" license).

## If you add real places (see docs/open-source/BUILD_A_PLACE.md)

| Source | License / attribution |
|---|---|
| OpenStreetMap (Overpass) | ODbL 1.0: credit "© OpenStreetMap contributors" with a link to openstreetmap.org/copyright; derived databases are share-alike |
| City open data (e.g. NYC 3-D Building Model, street-tree censuses) | per city terms; usually public domain / open data with attribution |
| USGS orthoimagery, NAIP, 3DEP lidar | Public domain (credit appreciated) |
| Overture Maps | per theme: ODbL (buildings with OSM data) / CDLA-Permissive-2.0 |
| Google Photorealistic 3D Tiles | Maps Platform terms: live display only, never extract, sample or bake; optional reference layer at most |
