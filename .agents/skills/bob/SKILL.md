---
name: bob
description: Model 3D parts and scenes with Bob using the Bob-Pipe language specification. Use to build watertight solid parts for 3D printing, GLB/STL/OBJ/3MF models for Three.js or Blender, animated rigs with named clips, and CPU path-traced product or outdoor renders from concise declarative scripts.
---

# Bob — Bob-Pipe Headless 3D Modeling Skill

Source specification: [Bndrwe/bob](https://github.com/Bndrwe/bob) (v1.1.1, single-binary headless 3D modeler, lighting engine, and CPU path tracer).

Bob evaluates concise **Bob-Pipe** (`.pipe`) scripts into validated solid geometry (`GLB`, `STL`, `OBJ`, `3MF`) and path-traced renders (`PNG`, `GIF`, `Y4M`). It is Sculta-Pipe compatible, uses a **Z-up, metre-scale, degree-angle** coordinate system, and checks watertightness, components, genus (holes), volume, bounding boxes, and near-touching gaps automatically.

---

## 1. Agent Modeling Loop

1. **Read the spec first** (`bob spec` or tool `bob_spec`), and load targeted topics only when needed:
   `materials` | `scene` | `anim` | `rig` | `sculta` | `cli` | `all`.
2. **Write a concise `.pipe` script** (use `bob_eval(code, replace=true)` in Bob Studio, or `bob eval s.pipe` via CLI).
3. **Read the checks before rendering:**
   - `WT=ok` means watertight; `WT=NO` leaks near `open_at` (`NM` non-manifold edges, `B` boundary edges).
   - `pieces` appears when a part has multiple disconnected components.
   - `g` (genus) appears when a part has through-holes (a mug with a joined handle has `g=1`).
   - Fix errors (reported with `line L col C`), leaks, and warnings (missed cuts, almost-touching parts, duplicate pieces) until every part is clean.
   - Check dimensions and contact directly from `bbox_min` / `bbox_max` — no render needed just to verify seating.
4. **Preview once:** `bob_render(quality="preview")` or `bob eval -q --preview --render s.png s.pipe` (400 px, 8 spp).
5. **Final output:** `bob eval -q --render s.png --out s.glb s.pipe`.
   - `--out` writes the last part (or all parts bound to a skeleton); add `--scene` to export every named part with lights and camera.
   - Each part holds one material — keep differently coloured pieces as separate named parts.

For batch builds or variants:
```sh
bob eval --out-dir out a.pipe b.pipe
bob eval --variant w=0.8 --variant 'w=1.6;top="steel"' part.pipe
```

---

## 2. Bob-Pipe Core Language Reference

- **Conventions:** Z-up, metres, degrees, `#` line comments (`//` is floor division).
- **Assignments & piping:** `name = shape(...) | op(...) | ...`
  - Lines starting with `|` continue the previous expression.
  - Prefix helper/cutter names with `_` (`_leg = ...`) so they stay local and are not exported.
- **Expressions & helpers:**
  - Scalars: `x = 0.5`
  - Functions/macros: `def f(a, b=a*2) = expr`
  - List comprehensions: `[e for i in range(n) if c]`
  - Conditionals: `a if c else b`
  - Tuples/points: `(x, y, z)`
  - Operators: `+ - * / // % **`, boolean operators on meshes `a + b` (add), `a - b` (cut), `a * b` (intersect).
  - Built-ins: `sqrt sin cos tan asin acos atan atan2 exp log pow int float abs floor ceil round min max len sum range linspace zip str pi radians degrees rand(i, seed=0) clamp(x, lo, hi) spline(pts, n=8)`
  - No Python slices or dicts: use `[xs[i] for i in range(0, len(xs), 2)]`, join lists with `+`.

### Common Shape Arguments
All arguments work by position or name. Shapes are centered on `(0, 0, 0)` unless adjusted:
- `at=(x, y, z)` or `at=[p1, p2, ...]` (places a copy at each point)
- `z0=Z` (puts the bottom at `z=Z`, then `at=` adds to it)
- `rot=(rx, ry, rz)` (degrees)
- `segs=32` on round shapes (and `rings=` on `sphere` / `torus`)

### Primitives
| Primitive | Notes |
|---|---|
| `box(sx, sy=sx, sz=sy)` | Axis-aligned box |
| `cyl(r, h, axis=z)` | Cylinder along `x`, `y`, or `z` |
| `cone(r0, r1, h)` | Cone / frustum |
| `sphere(r)` | UV sphere (`segs=`, `rings=`) |
| `icosphere(r, subdiv)` | Near-equal triangle sphere with no poles |
| `torus(R, r)` | Torus lying in the XY plane |
| `pipe(ro, ri, h)` | Hollow cylinder |
| `polygon(n, r, h)` | Regular n-gon prism |
| `plane(sx, sy)` | Flat plane |
| `extrude2d([(x,y),...], h \| z0, z1, holes=)` | 2D polygon extrusion (`0..h` or `z0..z1`) |
| `revolve([(r,z),...], segs=32)` | Lathe around Z (repeat first point at end for a closed ring) |
| `tube([(x,y,z),...], r=0.08 \| [r,...])` | Polyline sweep with constant or tapered radius |
| `arc_tube(center, rx, rz=rx, start=-90, end=90, r=0.08)` | Arc sweep (handles, arches) |
| `sweep(profile2d, path3d, scale_end=1\|scale=[...], twist=deg, closed=false)` | Sweeps a 2D profile along a 3D path |
| `terrain(sx, sy, height, res=128, seed=0, octaves=6, ridged=false, falloff=0..0.5, scale=, flat=(x,y,r))` | Solid heightfield, flat ground at `z=0` |

### Operations & Transforms
- **Booleans:** `add(b, at=)`, `cut(b, at=)`, `intersect(b)` (or `a + b`, `a - b`, `a * b`)
- **Copies & symmetry:** `mirror(x|y|z)` (keeps original too), `array(n, (dx,dy,dz))`, `radial(n, r=, axis=)`
- **Transforms & placement:** `move(x, y, z)`, `rot(rx, ry, rz, origin=)`, `scale(s | sx, sy, sz)`, `align(x|y|z, min|center|max, val)`, `on(base)`, `align_z0(z)`
- **Edge & surface ops:**
  - `bevel(vertical|horizontal|top_rim|bottom_rim|outer_rim|rim|convex|all, w, segs=1)` (`segs=1` chamfers)
  - `fillet(same, segs=4)`
  - `shell(t, open_top=true)`, `offset(t)`, `subsurf(levels, crease=0)`, `solidify(t, offset=-1, open_top=false)`
  - `inset(top|bottom|sides|left|right|front|back|all, amt, depth=0)`
  - `bisect(normal=(0,0,1), offset=0, clear_inner=false)`
  - `smooth(angle=35)`, `flat()`
- **Units & cleanup:** `units("mm")`, `del("name")`
- **Spatial queries:** `volume(p)`, `bbox(p)` return numbers; `section(part, z)`, `clearance(a, b)`, `print(...)` write to `log`.

---

## 3. Materials & Shaders (`@materials`)

```pipe
mat("preset" | name, color=(r,g,b[,a]) | "#rrggbb", metallic=, roughness=,
    transmission=, ior=, depth=, clearcoat=, sheen=,
    emissive=(r,g,b), emission=strength, alpha=)
```

- **Presets:** `steel`, `brushed_steel`, `chrome`, `aluminum`, `gold`, `brass`, `copper`, `glass`, `water`, `plastic`, `rubber`, `ceramic`, `wood`, `walnut`, `marble`, `concrete`, `fabric`, `neon`, `leather`, `skin`, `brick`, `clay`, `leaf`.
- Names containing a preset inherit it (`old_steel` uses `steel`); colour words tint automatically (`red_plastic`, `navy_fabric`, `dark_wood`).
- Colours (`color=`, `color2=`, `emissive=`, lights, world) are **sRGB** as in CSS (`0..1` tuples or `#rrggbb` hex strings).
- `color(r, g, b, a)` sets only the base colour.
- **Procedural shaders:** `shader=checker|noise|marble|wood|gradient|brick|voronoi|wave|stripes|alpine|windows|ripple`, plus `color2=`, `scale=`, `bump=`.
  - `mat("water")`: `ior=1.33`, `depth=m`, add `shader="ripple", scale=3, bump=8` for wave streaks; sink slightly into its bed.
  - `mat("windows", scale=bays/m, lit=0.5)`: lit office floors (`glass` = `color2`, slabs = `color`).
  - `mat("alpine", snow=z)`: grass (`color`), rock (`color2`) on steep slopes, snow above `z`.
- **Photo texture maps:** `texture="f.png"|"f.hdr"`, `rough_tex=`, `bump_tex=`, `normal_tex=`, `clearcoat_tex=`, `tscale=tile_m`, `uv=false` (world-space box projection when UV-less or `uv=false`).
- **Surface detail & wear:** `round=m` (edge shading radius), `wear=0..1`, `dirt=0..1`, `aniso=0..1`, `brush=spun|sunburst`, `rough_var=0..1`, `edge=(r,g,b)`, `plank=m`, `vary=0..1`.
- **Subsurface scattering:** `subsurface=0..1`, `sss_radius=m|(r,g,b)`, `sss_color=`.

---

## 4. Lighting, Camera & Rendering (`@scene`)

- `light(kind, at=|[points], dir=|look=, color=, power=W, radius=, angle=deg, blend=, size=m|(w,h))`
  - `kind`: `"area"` | `"point"` | `"spot"` | `"sun"`
  - Power is in watts with inverse-square falloff: ~`10 W` at `0.5 m`, `40 W` at `1 m`, `300 W` at `2-3 m`, `1000 W` at `5 m`. For `sun`, `power=3` along `dir=`.
  - With `light(at=[p1, p2, ...])`, each light gets the full `power`.
- `sun(dir, strength=)`
- `camera(at, look, fov=40, aperture=, focus=, ortho=false)`
- `world(top=, horizon=, bottom=, color=, strength=, sun=(x,y,z), sun_strength=, sun_color=, sun_size=deg, fog=density, fog_color=, fog_height=m, glow=(r,g,b), glow_height=0.12)`
  - Physical sky: `world(physical=haze_1_to_10, sun=(x,y,z))`
  - HDRI environment: `world(hdri="f.hdr", rotation=deg, strength=)`
- `render(size=(w,h), spp=32, bounces=6, denoise=true, exposure=0, ground=true, view=iso|front|back|left|right|top, tonemap=aces|filmic|agx|none, studio=false, clamp=10, bloom=auto|0..1, round=m, lens=0..1, transparent=false, seed=, threads=)`
  - Defaults: studio lights, auto-framed camera, ground plane. Use `bounces=12` for glass/water.
- `photo(...)`: photograph preset with lens focus on `look=`, film tones, grain, `spp=96`, and window lighting from the left by default.
- `ground(color=, roughness=, shader=...)` (set `ground=false` if floating).

---

## 5. Animation & Rigging (`@anim`, `@rig`)

### Animation
- `render(frames=1, fps=30, shutter=0)` reruns the script per frame with `t` (seconds), `frame` (`0..frames-1`), `frames`, `fps`.
- `keys(t, [(0, v0), (0.5, v1), (2, v2, "in")], ease="smooth", loop=false|true|"pingpong")`
  - Easings: `smooth`, `linear`, `hold`, `in`, `out`, `bounce`, `spring`.
  - Helpers: `ease(x, "smooth")`, `lerp(a, b, x)`.
- `part | follow(path, u, bank=0)` moves along a smooth curve (`u` in `0..1`, faces `-y`); `follow(path, u)` alone returns `[point, turn, length]`.
- Output: `f.png` (`f_0000.png`...), `f.gif` (looping), `f.y4m` (raw video), `--out f.glb` (animation clip of transforms, bound parts, and camera).

### Skeletons & Character Rigs
- `skeleton("biped"|"bird"|"quadruped", size=1, NAME=(x,y,z), add=[...], root=true, names="humanoid"|"mixamo"|"unreal")` (or custom bone tuple list `[(name, head, tail, parent), ...]`).
- `pose(rig, NAME=turn, ..., move=(x,y,z))`
- `reach(pose, "foot_l", (x,y,z), bend=(0,-1,0), turn=(rx,ry,rz))` (2-bone IK)
- `cycle(rig, "walk"|"run"|"idle"|"jump"|"turn"|"wave"|"attack"|"flap"|"glide", n, style=1, stride=m, path=[...], travel=true)`
- `clips("idle", "walk", "jump", spin=1.5)` (must appear first in script for multi-clip GLB export).
- `jiggle(pose, ["tail","ear_l"], stiffness=3, damping=0.2, gravity=9.8, wind=(x,y,z), avoid=["chest"], radius=0.05, loop=s, bend=60, slide=false)`
- `bone(pose, "hand_l", along=0)`
- `part | bind(pose)` or `part | bind(pose, "head")` (bind after geometry ops; `smooth()` and `mat()` can follow).

---

## 6. Advanced & Sculta-Compatible Features (`@sculta`)

- **Lofts & curves:** `loft([(z,[(x,y),...]),...], segs=24, t=0, align=true)`, `loft([[(x,y,z),...],...], closed=false)`, `sheet(rows=[...], t=0.02, wrap_u=false)`, `resample(pts, segs=24, cubic=true, smooth=0)`, `bezier(pts, segs=24)`, `spline(pts, n=8, closed=false)`
- **Mechanical & text:**
  - `gear(teeth, module=1, h=1, pressure_angle=20, bore=0)` — two gears mesh at `module * (z1 + z2) / 2`, the second (`z2` even) rotated `180 / z2` degrees.
  - `thread(r_minor, r_major=1.15*r_minor, pitch=0.3*r_minor, turns=4, segs=28)` — starts at `z=0` (use `align_z0(z)` to seat onto a bolt head, overlap slightly, then `add`). Nut/lid clearance: `cut(rod_and_thread | offset(0.3))` in mm.
  - `text3d("TEXT", size=0.5, depth=0.1, lang=en)` (`lang=tr` supported)
- **Scene hierarchy & instancing:**
  - `inst(part, at=[...], rot=, scale=, name=)` — copies named `name_0`, `name_1`, ...
  - `group("a/b", ["part", ...], pivot=(x,y,z))`
  - `pivot("origin"|"center"|"base"|(x,y,z))`
  - `join(part, [parts], ...)` — fast non-boolean merge for overlapping parts like branches
- **Mesh processing:** `remesh(voxel_size=0)`, `decimate(ratio | faces=N)`, `load("file.obj|.stl", yup=)` (alias `import`)
- **Deforms:** `deform(bend|twist|taper, axis=z, angle=45)` (`factor=0.5` for taper), `deform(curve, path=[...], axis=z)`, `deform(lattice, corners=[8 pts])`
- **Sculta aliases supported:** `cube cylinder uvsphere tube_cyl lathe prism ngon helix text translate rotate chamfer hollow subdivide union subtract difference material instance remove unit rad lamp sky settings`, `radius= segments= width=...`

For trees, characters, water, game-ready GLB hierarchy, realistic outdoor renders, and motion tips, read `scenes.md` in this folder.

---

## 7. Common Pitfalls

- `cyl(1, 2)` spans `z = -1..1`, not `0..2`. Use `z0=0` when seating on the ground.
- A boolean cutter must pass completely through the target solid, or a thin lid/skin remains.
- Solids touching only along an edge are non-watertight — overlap them slightly before `add()`.
- Cut a hollow body's cavity **after** adding a handle (`mug + handle - cavity`).
- `thread` starts at `z=0`, not centered.
- Keep separate colours as separate named parts (one material per part).

---

## 8. Quick Examples

### Table with beveled top and four legs
```pipe
_leg = cyl(0.03, 0.72, z0=0)
table = box(1.2, 0.8, 0.04, z0=0.7) | bevel(vertical, 0.05, segs=6)
  | add(_leg, at=[(x, y, 0) for x in (-0.5, 0.5) for y in (-0.3, 0.3)]) | mat("walnut")
light("area", at=(-2, -3, 4), look=(0, 0, 0), power=600, size=1)
camera((2, -2.5, 1.8), (0, 0, 0.4), fov=35)
```

### Ceramic vase on physical-sky lawn
```pipe
vase = revolve(spline([(0,0), (0.05,0), (0.09,0.06), (0.06,0.18), (0.035,0.24), (0.045,0.28)], 8), segs=64)
  | shell(0.003) | smooth() | mat("ceramic", color=(0.485, 0.626, 0.798))
lawn = box(40, 40, 0.1, z0=-0.1) | mat(color="#89b36c", roughness=1)
world(physical=2, sun=(-0.5, -1, 0.35))
render(size=(800, 800), spp=64)
```

### External CLI & MCP
```sh
bob eval --json script.pipe
bob eval -q --preview --render preview.png script.pipe
bob eval -q --scene --render final.png --out scene.glb script.pipe
bob inspect --json model.stl
bob spec [materials|scene|anim|rig|sculta|cli|all]
```

MCP server (`tools/mcp/bob-mcp.py`): exposes `spec`, `eval`, `render`, `live_preview`, `inspect`.
