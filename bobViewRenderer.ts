import zlib from "node:zlib";
import type { BobObservation } from "./src/types.ts";

export type BobViewName = "quad" | "iso" | "front" | "back" | "left" | "right" | "top";

export const ALLOWED_BOB_VIEWS = new Set<BobViewName>([
  "quad",
  "iso",
  "front",
  "back",
  "left",
  "right",
  "top",
]);

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Triangle {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  na: Vec3;
  nb: Vec3;
  nc: Vec3;
  fn: Vec3;
  color: [number, number, number]; // sRGB 0..1
  alpha: number;
  metallic: number;
  roughness: number;
  partName: string;
}

interface ParsedGlbScene {
  triangles: Triangle[];
  bboxMin: Vec3;
  bboxMax: Vec3;
  size: Vec3;
  center: Vec3;
  partCount: number;
}

interface GlTFJson {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{
    name?: string;
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: [number, number, number];
    rotation?: [number, number, number, number];
    scale?: [number, number, number];
  }>;
  meshes?: Array<{
    name?: string;
    primitives?: Array<{
      attributes?: Record<string, number>;
      indices?: number;
      material?: number;
      mode?: number;
    }>;
  }>;
  materials?: Array<{
    name?: string;
    pbrMetallicRoughness?: {
      baseColorFactor?: [number, number, number, number];
      metallicFactor?: number;
      roughnessFactor?: number;
    };
  }>;
  accessors?: Array<{
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
  }>;
  bufferViews?: Array<{
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
  }>;
}

const DEFAULT_PART_COLOR: [number, number, number] = [0.74, 0.78, 0.83];

function linearToSrgb(c: number): number {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function mat4Identity(): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mat4Mul(a: number[], b: number[]): number[] {
  // Column-major multiplication: a * b
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row] * b[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function mat4FromTRS(
  t: [number, number, number] = [0, 0, 0],
  r: [number, number, number, number] = [0, 0, 0, 1],
  s: [number, number, number] = [1, 1, 1]
): number[] {
  const [x, y, z, w] = r;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  const [sx, sy, sz] = s;
  return [
    (1 - (yy + zz)) * sx,
    (xy + wz) * sx,
    (xz - wy) * sx,
    0,
    (xy - wz) * sy,
    (1 - (xx + zz)) * sy,
    (yz + wx) * sy,
    0,
    (xz + wy) * sz,
    (yz - wx) * sz,
    (1 - (xx + yy)) * sz,
    0,
    t[0],
    t[1],
    t[2],
    1,
  ];
}

function transformPointGltfToBob(m: number[], x: number, y: number, z: number): Vec3 {
  const gx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const gy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const gz = m[2] * x + m[6] * y + m[10] * z + m[14];
  // Convert glTF Y-up (gx, gy, gz) back to Bob Z-up (x, y, z)
  return { x: gx, y: -gz, z: gy };
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function transformNormalGltfToBob(m: number[], x: number, y: number, z: number): Vec3 {
  const gx = m[0] * x + m[4] * y + m[8] * z;
  const gy = m[1] * x + m[5] * y + m[9] * z;
  const gz = m[2] * x + m[6] * y + m[10] * z;
  return normalize({ x: gx, y: -gz, z: gy });
}

function typeComponentCount(type: string): number {
  switch (type) {
    case "SCALAR":
      return 1;
    case "VEC2":
      return 2;
    case "VEC3":
      return 3;
    case "VEC4":
      return 4;
    default:
      return 0;
  }
}

function readAccessorFloats(
  gltf: GlTFJson,
  bin: Buffer,
  accessorIndex: number
): { data: Float32Array; stride: number } | null {
  const acc = gltf.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) return null;
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv || acc.componentType !== 5126) return null;
  const comps = typeComponentCount(acc.type);
  if (comps === 0) return null;
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const byteStride = bv.byteStride ?? comps * 4;
  const out = new Float32Array(acc.count * comps);
  for (let i = 0; i < acc.count; i++) {
    const off = start + i * byteStride;
    if (off + comps * 4 > bin.length) break;
    for (let c = 0; c < comps; c++) {
      out[i * comps + c] = bin.readFloatLE(off + c * 4);
    }
  }
  return { data: out, stride: comps };
}

function readAccessorIndices(
  gltf: GlTFJson,
  bin: Buffer,
  accessorIndex: number
): Uint32Array | null {
  const acc = gltf.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) return null;
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) return null;
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const out = new Uint32Array(acc.count);
  if (acc.componentType === 5125) {
    const stride = bv.byteStride ?? 4;
    for (let i = 0; i < acc.count; i++) {
      out[i] = bin.readUInt32LE(start + i * stride);
    }
  } else if (acc.componentType === 5123) {
    const stride = bv.byteStride ?? 2;
    for (let i = 0; i < acc.count; i++) {
      out[i] = bin.readUInt16LE(start + i * stride);
    }
  } else if (acc.componentType === 5121) {
    const stride = bv.byteStride ?? 1;
    for (let i = 0; i < acc.count; i++) {
      out[i] = bin.readUInt8(start + i * stride);
    }
  } else {
    return null;
  }
  return out;
}

export function parseGlbScene(glbBuffer: Buffer): ParsedGlbScene {
  if (glbBuffer.length < 20 || glbBuffer.readUInt32LE(0) !== 0x46546c67) {
    throw new Error("无效的 GLB 二进制文件头。");
  }
  const totalLen = glbBuffer.readUInt32LE(8);
  let offset = 12;
  let gltf: GlTFJson | null = null;
  let bin: Buffer = Buffer.alloc(0);

  while (offset + 8 <= Math.min(totalLen, glbBuffer.length)) {
    const chunkLen = glbBuffer.readUInt32LE(offset);
    const chunkType = glbBuffer.readUInt32LE(offset + 4);
    offset += 8;
    const chunkEnd = Math.min(offset + chunkLen, glbBuffer.length);
    if (chunkType === 0x4e4f534a) {
      gltf = JSON.parse(glbBuffer.subarray(offset, chunkEnd).toString("utf8")) as GlTFJson;
    } else if (chunkType === 0x004e4942) {
      bin = glbBuffer.subarray(offset, chunkEnd);
    }
    offset = chunkEnd;
  }

  if (!gltf) {
    throw new Error("GLB 文件缺少 JSON 块。");
  }

  const triangles: Triangle[] = [];
  const meshNodesSeen = new Set<string>();
  const bboxMin: Vec3 = { x: Infinity, y: Infinity, z: Infinity };
  const bboxMax: Vec3 = { x: -Infinity, y: -Infinity, z: -Infinity };

  const expandBbox = (p: Vec3) => {
    if (p.x < bboxMin.x) bboxMin.x = p.x;
    if (p.y < bboxMin.y) bboxMin.y = p.y;
    if (p.z < bboxMin.z) bboxMin.z = p.z;
    if (p.x > bboxMax.x) bboxMax.x = p.x;
    if (p.y > bboxMax.y) bboxMax.y = p.y;
    if (p.z > bboxMax.z) bboxMax.z = p.z;
  };

  const nodes = gltf.nodes || [];
  const meshes = gltf.meshes || [];
  const materials = gltf.materials || [];

  const visitNode = (nodeIdx: number, parentMat: number[]) => {
    const node = nodes[nodeIdx];
    if (!node) return;
    const localMat =
      Array.isArray(node.matrix) && node.matrix.length === 16
        ? node.matrix
        : mat4FromTRS(node.translation, node.rotation, node.scale);
    const worldMat = mat4Mul(parentMat, localMat);

    if (typeof node.mesh === "number") {
      const mesh = meshes[node.mesh];
      if (mesh && Array.isArray(mesh.primitives)) {
        const partName = node.name || mesh.name || `part_${nodeIdx}`;
        meshNodesSeen.add(partName);
        for (const prim of mesh.primitives) {
          if (prim.mode !== undefined && prim.mode !== 4) continue;
          const posIdx = prim.attributes?.POSITION;
          if (posIdx === undefined) continue;
          const posAcc = readAccessorFloats(gltf!, bin, posIdx);
          if (!posAcc || posAcc.stride < 3) continue;

          const normIdx = prim.attributes?.NORMAL;
          const normAcc = normIdx !== undefined ? readAccessorFloats(gltf!, bin, normIdx) : null;
          const idxAcc = prim.indices !== undefined ? readAccessorIndices(gltf!, bin, prim.indices) : null;

          const mat = prim.material !== undefined ? materials[prim.material] : undefined;
          const pbr = mat?.pbrMetallicRoughness;
          const base = pbr?.baseColorFactor;
          const color: [number, number, number] = base
            ? [linearToSrgb(base[0]), linearToSrgb(base[1]), linearToSrgb(base[2])]
            : DEFAULT_PART_COLOR;
          const alpha = base ? Math.max(0, Math.min(1, base[3])) : 1;
          const metallic = typeof pbr?.metallicFactor === "number" ? pbr.metallicFactor : 0;
          const roughness = typeof pbr?.roughnessFactor === "number" ? pbr.roughnessFactor : 0.65;

          const vCount = Math.floor(posAcc.data.length / posAcc.stride);
          const triCount = idxAcc ? Math.floor(idxAcc.length / 3) : Math.floor(vCount / 3);

          const getV = (i: number): Vec3 => {
            const baseOff = i * posAcc.stride;
            return transformPointGltfToBob(
              worldMat,
              posAcc.data[baseOff],
              posAcc.data[baseOff + 1],
              posAcc.data[baseOff + 2]
            );
          };

          const getN = (i: number, fallback: Vec3): Vec3 => {
            if (!normAcc || normAcc.stride < 3) return fallback;
            const baseOff = i * normAcc.stride;
            return transformNormalGltfToBob(
              worldMat,
              normAcc.data[baseOff],
              normAcc.data[baseOff + 1],
              normAcc.data[baseOff + 2]
            );
          };

          for (let t = 0; t < triCount; t++) {
            const i0 = idxAcc ? idxAcc[t * 3] : t * 3;
            const i1 = idxAcc ? idxAcc[t * 3 + 1] : t * 3 + 1;
            const i2 = idxAcc ? idxAcc[t * 3 + 2] : t * 3 + 2;
            if (i0 >= vCount || i1 >= vCount || i2 >= vCount) continue;
            const a = getV(i0);
            const b = getV(i1);
            const c = getV(i2);
            const fn = normalize(cross(sub(b, a), sub(c, a)));
            expandBbox(a);
            expandBbox(b);
            expandBbox(c);
            triangles.push({
              a,
              b,
              c,
              na: getN(i0, fn),
              nb: getN(i1, fn),
              nc: getN(i2, fn),
              fn,
              color,
              alpha,
              metallic,
              roughness,
              partName,
            });
          }
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const childIdx of node.children) {
        visitNode(childIdx, worldMat);
      }
    }
  };

  const sceneIdx = gltf.scene ?? 0;
  const rootNodes = gltf.scenes?.[sceneIdx]?.nodes;
  if (Array.isArray(rootNodes) && rootNodes.length > 0) {
    for (const rootIdx of rootNodes) {
      visitNode(rootIdx, mat4Identity());
    }
  } else {
    for (let i = 0; i < nodes.length; i++) {
      visitNode(i, mat4Identity());
    }
  }

  if (!Number.isFinite(bboxMin.x)) {
    bboxMin.x = bboxMin.y = bboxMin.z = -0.5;
    bboxMax.x = bboxMax.y = bboxMax.z = 0.5;
  }

  const size: Vec3 = {
    x: Math.max(bboxMax.x - bboxMin.x, 1e-6),
    y: Math.max(bboxMax.y - bboxMin.y, 1e-6),
    z: Math.max(bboxMax.z - bboxMin.z, 1e-6),
  };
  const center: Vec3 = {
    x: (bboxMin.x + bboxMax.x) * 0.5,
    y: (bboxMin.y + bboxMax.y) * 0.5,
    z: (bboxMin.z + bboxMax.z) * 0.5,
  };

  return {
    triangles,
    bboxMin,
    bboxMax,
    size,
    center,
    partCount: meshNodesSeen.size,
  };
}

interface CameraBasis {
  right: Vec3;
  up: Vec3;
  forward: Vec3; // points from scene toward viewer (camera eye direction)
}

function getCameraBasis(view: Exclude<BobViewName, "quad">): CameraBasis {
  switch (view) {
    case "front":
      // Look from -Y toward +Y; +X right, +Z up
      return {
        right: { x: 1, y: 0, z: 0 },
        up: { x: 0, y: 0, z: 1 },
        forward: { x: 0, y: -1, z: 0 },
      };
    case "back":
      // Look from +Y toward -Y; -X right, +Z up
      return {
        right: { x: -1, y: 0, z: 0 },
        up: { x: 0, y: 0, z: 1 },
        forward: { x: 0, y: 1, z: 0 },
      };
    case "right":
      // Look from +X toward -X; +Y right, +Z up
      return {
        right: { x: 0, y: 1, z: 0 },
        up: { x: 0, y: 0, z: 1 },
        forward: { x: 1, y: 0, z: 0 },
      };
    case "left":
      // Look from -X toward +X; -Y right, +Z up
      return {
        right: { x: 0, y: -1, z: 0 },
        up: { x: 0, y: 0, z: 1 },
        forward: { x: -1, y: 0, z: 0 },
      };
    case "top":
      // Look from +Z toward -Z; +X right, +Y up
      return {
        right: { x: 1, y: 0, z: 0 },
        up: { x: 0, y: 1, z: 0 },
        forward: { x: 0, y: 0, z: 1 },
      };
    case "iso":
    default: {
      const forward = normalize({ x: 1, y: -1.15, z: 0.78 });
      const worldUp = { x: 0, y: 0, z: 1 };
      const right = normalize(cross(worldUp, forward));
      const up = normalize(cross(forward, right));
      return { right, up, forward };
    }
  }
}

function projectBounds(
  scene: ParsedGlbScene,
  basis: CameraBasis
): { minU: number; maxU: number; minV: number; maxV: number; spanU: number; spanV: number } {
  const { bboxMin: lo, bboxMax: hi, center } = scene;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const x of [lo.x, hi.x]) {
    for (const y of [lo.y, hi.y]) {
      for (const z of [lo.z, hi.z]) {
        const d = { x: x - center.x, y: y - center.y, z: z - center.z };
        const u = dot(d, basis.right);
        const v = dot(d, basis.up);
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
  }
  return {
    minU,
    maxU,
    minV,
    maxV,
    spanU: Math.max(maxU - minU, 1e-6),
    spanV: Math.max(maxV - minV, 1e-6),
  };
}

function shadeColor(
  normal: Vec3,
  basis: CameraBasis,
  color: [number, number, number],
  metallic: number,
  roughness: number
): [number, number, number] {
  let n = normalize(normal);
  if (dot(n, basis.forward) < 0) {
    n = { x: -n.x, y: -n.y, z: -n.z };
  }
  // Studio 3-point lighting in camera-relative world space
  const keyDir = normalize({
    x: basis.forward.x * 0.65 + basis.right.x * 0.55 + basis.up.x * 0.55,
    y: basis.forward.y * 0.65 + basis.right.y * 0.55 + basis.up.y * 0.55,
    z: basis.forward.z * 0.65 + basis.right.z * 0.55 + basis.up.z * 0.55,
  });
  const fillDir = normalize({
    x: basis.forward.x * 0.45 - basis.right.x * 0.72 + basis.up.x * 0.28,
    y: basis.forward.y * 0.45 - basis.right.y * 0.72 + basis.up.y * 0.28,
    z: basis.forward.z * 0.45 - basis.right.z * 0.72 + basis.up.z * 0.28,
  });
  const rimDir = normalize({
    x: -basis.forward.x * 0.55 + basis.up.x * 0.85,
    y: -basis.forward.y * 0.55 + basis.up.y * 0.85,
    z: -basis.forward.z * 0.55 + basis.up.z * 0.85,
  });

  const ndlKey = Math.max(0, dot(n, keyDir));
  const ndlFill = Math.max(0, dot(n, fillDir));
  const ndlRim = Math.max(0, dot(n, rimDir));
  const hemi = 0.5 + 0.5 * n.z;

  const halfKey = normalize({
    x: keyDir.x + basis.forward.x,
    y: keyDir.y + basis.forward.y,
    z: keyDir.z + basis.forward.z,
  });
  const shininess = 8 + (1 - Math.max(0.08, Math.min(1, roughness))) * 96;
  const spec = Math.pow(Math.max(0, dot(n, halfKey)), shininess) * (0.18 + 0.55 * metallic);

  const ambient = 0.24 + 0.16 * hemi;
  const diffuse = ambient + 0.62 * ndlKey + 0.24 * ndlFill + 0.12 * ndlRim;

  const specTintR = metallic > 0.2 ? color[0] * 0.65 + 0.35 : 1;
  const specTintG = metallic > 0.2 ? color[1] * 0.65 + 0.35 : 1;
  const specTintB = metallic > 0.2 ? color[2] * 0.65 + 0.35 : 1;

  const r = Math.min(1, Math.max(0, color[0] * diffuse + spec * specTintR));
  const g = Math.min(1, Math.max(0, color[1] * diffuse + spec * specTintG));
  const b = Math.min(1, Math.max(0, color[2] * diffuse + spec * specTintB));
  return [r, g, b];
}

// 5x7 compact bitmap font for crisp view panel labels inside PNG
const BITMAP_FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function drawBitmapText(
  rgb: Uint8Array,
  imgW: number,
  imgH: number,
  text: string,
  x0: number,
  y0: number,
  scale: number,
  color: [number, number, number]
) {
  let cursor = x0;
  for (const ch of text.toUpperCase()) {
    const glyph = BITMAP_FONT[ch] || BITMAP_FONT[" "];
    for (let gy = 0; gy < 7; gy++) {
      const row = glyph[gy];
      for (let gx = 0; gx < 5; gx++) {
        if (row[gx] !== "1") continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = cursor + gx * scale + sx;
            const py = y0 + gy * scale + sy;
            if (px < 0 || py < 0 || px >= imgW || py >= imgH) continue;
            const idx = (py * imgW + px) * 3;
            rgb[idx] = color[0];
            rgb[idx + 1] = color[1];
            rgb[idx + 2] = color[2];
          }
        }
      }
    }
    cursor += 6 * scale;
  }
}

function rasterizePanel(
  rgb: Uint8Array,
  depth: Float32Array,
  imgW: number,
  imgH: number,
  scene: ParsedGlbScene,
  view: Exclude<BobViewName, "quad">,
  px0: number,
  py0: number,
  pw: number,
  ph: number,
  label: string,
  options?: {
    cx?: number;
    cy?: number;
    scale?: number;
    hideBadge?: boolean;
    hideGrid?: boolean;
    blueprintTint?: boolean;
  }
) {
  // Subtle panel background & grid
  for (let y = py0; y < py0 + ph; y++) {
    const grad = (y - py0) / Math.max(1, ph - 1);
    const bgR = options?.blueprintTint ? 248 : Math.round(247 - grad * 9);
    const bgG = options?.blueprintTint ? 250 : Math.round(249 - grad * 8);
    const bgB = options?.blueprintTint ? 252 : Math.round(252 - grad * 6);
    for (let x = px0; x < px0 + pw; x++) {
      const isGrid =
        !options?.hideGrid &&
        ((x - px0) % 32 === 0 || (y - py0) % 32 === 0) &&
        x > px0 &&
        y > py0;
      const idx = (y * imgW + x) * 3;
      if (isGrid) {
        rgb[idx] = bgR - 7;
        rgb[idx + 1] = bgG - 6;
        rgb[idx + 2] = bgB - 4;
      } else {
        rgb[idx] = bgR;
        rgb[idx + 1] = bgG;
        rgb[idx + 2] = bgB;
      }
    }
  }

  const basis = getCameraBasis(view);
  const bounds = projectBounds(scene, basis);
  const pad = 0.78;
  const scale =
    options?.scale ?? Math.min((pw * pad) / bounds.spanU, (ph * pad) / bounds.spanV);
  const midU = (bounds.minU + bounds.maxU) * 0.5;
  const midV = (bounds.minV + bounds.maxV) * 0.5;
  const cx = options?.cx ?? px0 + pw * 0.5;
  const cy = options?.cy ?? py0 + ph * 0.5 + 4;
  const { center } = scene;

  const project = (p: Vec3): [number, number, number] => {
    const d = { x: p.x - center.x, y: p.y - center.y, z: p.z - center.z };
    const u = dot(d, basis.right);
    const v = dot(d, basis.up);
    const w = dot(d, basis.forward); // larger = closer to camera
    return [cx + (u - midU) * scale, cy - (v - midV) * scale, w];
  };

  for (let ti = 0; ti < scene.triangles.length; ti++) {
    const tri = scene.triangles[ti];
    const [ax, ay, az] = project(tri.a);
    const [bx, by, bz] = project(tri.b);
    const [cxp, cyp, czp] = project(tri.c);

    const area = (bx - ax) * (cyp - ay) - (by - ay) * (cxp - ax);
    if (Math.abs(area) < 1e-4) continue;
    const invArea = 1 / area;

    const minX = Math.max(px0, Math.floor(Math.min(ax, bx, cxp)));
    const maxX = Math.min(px0 + pw - 1, Math.ceil(Math.max(ax, bx, cxp)));
    const minY = Math.max(py0, Math.floor(Math.min(ay, by, cyp)));
    const maxY = Math.min(py0 + ph - 1, Math.ceil(Math.max(ay, by, cyp)));
    if (minX > maxX || minY > maxY) continue;

    // Flat-shaded color blends cleanly with smooth vertex normal shading
    const avgN = normalize({
      x: tri.na.x + tri.nb.x + tri.nc.x,
      y: tri.na.y + tri.nb.y + tri.nc.y,
      z: tri.na.z + tri.nb.z + tri.nc.z,
    });
    const baseColor: [number, number, number] = options?.blueprintTint
      ? [
          tri.color[0] * 0.45 + 0.42,
          tri.color[1] * 0.45 + 0.48,
          tri.color[2] * 0.45 + 0.54,
        ]
      : tri.color;
    const [sr, sg, sb] = shadeColor(
      avgN,
      basis,
      baseColor,
      options?.blueprintTint ? 0.08 : tri.metallic,
      options?.blueprintTint ? 0.65 : tri.roughness
    );
    const rr = Math.round(sr * 255);
    const gg = Math.round(sg * 255);
    const bb = Math.round(sb * 255);
    const alpha = tri.alpha;

    for (let py = minY; py <= maxY; py++) {
      const sy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const sx = px + 0.5;
        const w0 = ((bx - sx) * (cyp - sy) - (by - sy) * (cxp - sx)) * invArea;
        const w1 = ((cxp - sx) * (ay - sy) - (cyp - sy) * (ax - sx)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;

        const z = w0 * az + w1 * bz + w2 * czp;
        const dIdx = py * imgW + px;
        if (z <= depth[dIdx]) continue;
        depth[dIdx] = z;

        const cIdx = dIdx * 3;
        if (alpha >= 0.96) {
          rgb[cIdx] = rr;
          rgb[cIdx + 1] = gg;
          rgb[cIdx + 2] = bb;
        } else {
          const blend = Math.max(0.18, alpha);
          rgb[cIdx] = Math.round(rgb[cIdx] * (1 - blend) + rr * blend);
          rgb[cIdx + 1] = Math.round(rgb[cIdx + 1] * (1 - blend) + gg * blend);
          rgb[cIdx + 2] = Math.round(rgb[cIdx + 2] * (1 - blend) + bb * blend);
        }
      }
    }
  }

  // Subtle silhouette/depth-edge outline for crisp engineering clarity
  const edgeR = options?.blueprintTint ? 15 : 30;
  const edgeG = options?.blueprintTint ? 23 : 41;
  const edgeB = options?.blueprintTint ? 42 : 59;
  const edgeWeight = options?.blueprintTint ? 0.78 : 0.55;
  const depthThreshold = Math.max(scene.size.x, scene.size.y, scene.size.z) * 0.032;
  for (let py = py0 + 1; py < py0 + ph - 1; py++) {
    for (let px = px0 + 1; px < px0 + pw - 1; px++) {
      const idx = py * imgW + px;
      const d = depth[idx];
      if (!Number.isFinite(d)) continue;
      const dl = depth[idx - 1];
      const dr = depth[idx + 1];
      const du = depth[idx - imgW];
      const dd = depth[idx + imgW];
      const bgBorder =
        !Number.isFinite(dl) ||
        !Number.isFinite(dr) ||
        !Number.isFinite(du) ||
        !Number.isFinite(dd);
      const jump =
        (Number.isFinite(dl) && d - dl > depthThreshold) ||
        (Number.isFinite(dr) && d - dr > depthThreshold) ||
        (Number.isFinite(du) && d - du > depthThreshold) ||
        (Number.isFinite(dd) && d - dd > depthThreshold);
      if (bgBorder || jump) {
        const cIdx = idx * 3;
        rgb[cIdx] = Math.round(rgb[cIdx] * (1 - edgeWeight) + edgeR * edgeWeight);
        rgb[cIdx + 1] = Math.round(rgb[cIdx + 1] * (1 - edgeWeight) + edgeG * edgeWeight);
        rgb[cIdx + 2] = Math.round(rgb[cIdx + 2] * (1 - edgeWeight) + edgeB * edgeWeight);
      }
    }
  }

  if (!options?.hideBadge) {
    // Subtle panel label badge
    const labelScale = imgW >= 640 ? 2 : 1;
    const badgeW = label.length * 6 * labelScale + 14;
    const badgeH = 7 * labelScale + 10;
    for (let y = py0 + 8; y < Math.min(py0 + ph, py0 + 8 + badgeH); y++) {
      for (let x = px0 + 10; x < Math.min(px0 + pw, px0 + 10 + badgeW); x++) {
        const cIdx = (y * imgW + x) * 3;
        rgb[cIdx] = 255;
        rgb[cIdx + 1] = 255;
        rgb[cIdx + 2] = 255;
      }
    }
    drawBitmapText(rgb, imgW, imgH, label, px0 + 17, py0 + 13, labelScale, [15, 118, 110]);
  }
}

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbPng(rgb: Uint8Array, width: number, height: number): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // filter None
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), rowOff + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function renderBobViewPng(
  glbBuffer: Buffer,
  options: { view?: BobViewName; size?: number } = {}
): Buffer {
  const scene = parseGlbScene(glbBuffer);
  const view: BobViewName =
    options.view && ALLOWED_BOB_VIEWS.has(options.view) ? options.view : "quad";
  const size = Math.min(1024, Math.max(256, Math.round(options.size ?? 768)));
  const rgb = new Uint8Array(size * size * 3);
  const depth = new Float32Array(size * size);
  depth.fill(-Infinity);

  if (view === "quad") {
    const half = Math.floor(size / 2);
    const rw = size - half;
    const bh = size - half;
    rasterizePanel(rgb, depth, size, size, scene, "iso", 0, 0, half, half, "ISO");
    rasterizePanel(rgb, depth, size, size, scene, "top", half, 0, rw, half, "TOP");
    rasterizePanel(rgb, depth, size, size, scene, "front", 0, half, half, bh, "FRONT");
    rasterizePanel(rgb, depth, size, size, scene, "right", half, half, rw, bh, "RIGHT");

    // Clean 1px crosshair dividers between the 4 panels
    for (let x = 0; x < size; x++) {
      const idx = (half * size + x) * 3;
      rgb[idx] = 203;
      rgb[idx + 1] = 213;
      rgb[idx + 2] = 225;
    }
    for (let y = 0; y < size; y++) {
      const idx = (y * size + half) * 3;
      rgb[idx] = 203;
      rgb[idx + 1] = 213;
      rgb[idx + 2] = 225;
    }
  } else {
    rasterizePanel(rgb, depth, size, size, scene, view, 0, 0, size, size, view.toUpperCase());
  }

  return encodeRgbPng(rgb, size, size);
}

function fmtDim(v: number): string {
  if (!Number.isFinite(v)) return "0";
  const abs = Math.abs(v);
  if (abs >= 10) return v.toFixed(2);
  if (abs >= 1) return v.toFixed(3);
  if (abs >= 0.01) return v.toFixed(3);
  return v.toFixed(4);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function rgbToHex(c: [number, number, number]): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(c[0])}${toHex(c[1])}${toHex(c[2])}`;
}

export function renderBobBlueprintSvg(
  glbBuffer: Buffer,
  observation: BobObservation
): string {
  const scene = parseGlbScene(glbBuffer);
  const W = 1200;
  const H = 900;
  const M = 28;
  const TITLE_H = 88;
  const GRID_W = W - M * 2;
  const GRID_H = H - M * 2 - TITLE_H;
  const PW = GRID_W / 2;
  const PH = GRID_H / 2;

  // Use pure vector polygons for compact meshes (<= 2500 tris);
  // for dense meshes, use exact-aligned Z-buffered orthographic PNG panels
  // so there are zero missing-triangle holes and SVG stays fast & lightweight.
  const useVectorPolys = scene.triangles.length <= 2500;

  const panels: Array<{
    view: Exclude<BobViewName, "quad">;
    x: number;
    y: number;
    label: string;
    dimH?: string;
    dimV?: string;
  }> = [
    {
      view: "front",
      x: M,
      y: M,
      label: "FRONT / 正视图",
      dimH: `X ${fmtDim(scene.size.x)} m`,
      dimV: `Z ${fmtDim(scene.size.z)} m`,
    },
    {
      view: "right",
      x: M + PW,
      y: M,
      label: "RIGHT / 右视图",
      dimH: `Y ${fmtDim(scene.size.y)} m`,
      dimV: `Z ${fmtDim(scene.size.z)} m`,
    },
    {
      view: "top",
      x: M,
      y: M + PH,
      label: "TOP / 俯视图",
      dimH: `X ${fmtDim(scene.size.x)} m`,
      dimV: `Y ${fmtDim(scene.size.y)} m`,
    },
    {
      view: "iso",
      x: M + PW,
      y: M + PH,
      label: "ISO / 等轴测视图",
    },
  ];

  const panelMarkup = panels.map((panel, pIdx) => {
    const basis = getCameraBasis(panel.view);
    const bounds = projectBounds(scene, basis);
    const pad = panel.dimH ? 0.62 : 0.72;
    const scale = Math.min((PW * pad) / bounds.spanU, (PH * pad) / bounds.spanV);
    const midU = (bounds.minU + bounds.maxU) * 0.5;
    const midV = (bounds.minV + bounds.maxV) * 0.5;
    const localCx = PW * 0.5 - (panel.dimV ? 12 : 0);
    const localCy = PH * 0.5 + 8 - (panel.dimH ? 8 : 0);
    const cx = panel.x + localCx;
    const cy = panel.y + localCy;
    const { center } = scene;

    let geometryLayer = "";
    if (useVectorPolys) {
      const proj = (p: Vec3): [number, number, number] => {
        const d = { x: p.x - center.x, y: p.y - center.y, z: p.z - center.z };
        const u = dot(d, basis.right);
        const v = dot(d, basis.up);
        const w = dot(d, basis.forward);
        return [cx + (u - midU) * scale, cy - (v - midV) * scale, w];
      };

      const drawList = scene.triangles
        .map((tri) => {
          const a = proj(tri.a);
          const b = proj(tri.b);
          const c = proj(tri.c);
          const avgZ = (a[2] + b[2] + c[2]) / 3;
          const avgN = normalize({
            x: tri.na.x + tri.nb.x + tri.nc.x,
            y: tri.na.y + tri.nb.y + tri.nc.y,
            z: tri.na.z + tri.nb.z + tri.nc.z,
          });
          const shaded = shadeColor(avgN, basis, tri.color, tri.metallic, tri.roughness);
          return {
            avgZ,
            pts: `${a[0].toFixed(1)},${a[1].toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`,
            fill: rgbToHex(shaded),
            opacity: tri.alpha < 0.96 ? Math.max(0.28, tri.alpha).toFixed(2) : "",
          };
        })
        .sort((u, v) => u.avgZ - v.avgZ);

      geometryLayer = `<g stroke="#1E293B" stroke-opacity="0.28" stroke-width="0.45" stroke-linejoin="round">${drawList
        .map(
          (d) =>
            `<polygon points="${d.pts}" fill="${d.fill}"${d.opacity ? ` fill-opacity="${d.opacity}"` : ""}/>`
        )
        .join("")}</g>`;
    } else {
      const iw = Math.round(PW);
      const ih = Math.round(PH);
      const rgb = new Uint8Array(iw * ih * 3);
      const depth = new Float32Array(iw * ih);
      depth.fill(-Infinity);
      rasterizePanel(rgb, depth, iw, ih, scene, panel.view, 0, 0, iw, ih, "", {
        cx: localCx,
        cy: localCy,
        scale,
        hideBadge: true,
        hideGrid: true,
        blueprintTint: true,
      });
      const pngBase64 = encodeRgbPng(rgb, iw, ih).toString("base64");
      geometryLayer = `<image x="${panel.x}" y="${panel.y}" width="${PW}" height="${PH}" href="data:image/png;base64,${pngBase64}"/>`;
    }

    // Dimension lines for orthographic panels
    let dimsSvg = "";
    if (panel.dimH && panel.dimV) {
      const boxW = bounds.spanU * scale;
      const boxH = bounds.spanV * scale;
      const left = cx - boxW * 0.5;
      const right = cx + boxW * 0.5;
      const top = cy - boxH * 0.5;
      const bottom = cy + boxH * 0.5;
      const dimY = Math.min(panel.y + PH - 20, bottom + 24);
      const dimX = Math.min(panel.x + PW - 44, right + 28);

      dimsSvg = `
        <g stroke="#0F766E" stroke-width="1" fill="none">
          <line x1="${left.toFixed(1)}" y1="${(bottom + 4).toFixed(1)}" x2="${left.toFixed(1)}" y2="${(dimY + 5).toFixed(1)}" stroke-opacity="0.45"/>
          <line x1="${right.toFixed(1)}" y1="${(bottom + 4).toFixed(1)}" x2="${right.toFixed(1)}" y2="${(dimY + 5).toFixed(1)}" stroke-opacity="0.45"/>
          <line x1="${left.toFixed(1)}" y1="${dimY.toFixed(1)}" x2="${right.toFixed(1)}" y2="${dimY.toFixed(1)}" marker-start="url(#arrow-start)" marker-end="url(#arrow-end)"/>
          <line x1="${(right + 4).toFixed(1)}" y1="${top.toFixed(1)}" x2="${(dimX + 5).toFixed(1)}" y2="${top.toFixed(1)}" stroke-opacity="0.45"/>
          <line x1="${(right + 4).toFixed(1)}" y1="${bottom.toFixed(1)}" x2="${(dimX + 5).toFixed(1)}" y2="${bottom.toFixed(1)}" stroke-opacity="0.45"/>
          <line x1="${dimX.toFixed(1)}" y1="${top.toFixed(1)}" x2="${dimX.toFixed(1)}" y2="${bottom.toFixed(1)}" marker-start="url(#arrow-start)" marker-end="url(#arrow-end)"/>
        </g>
        <text x="${cx.toFixed(1)}" y="${(dimY - 5).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="#0F766E" font-weight="600">${escapeXml(panel.dimH)}</text>
        <text x="${(dimX + 8).toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="start" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="#0F766E" font-weight="600" transform="rotate(90 ${(dimX + 8).toFixed(1)} ${(cy + 4).toFixed(1)})" style="text-anchor: middle">${escapeXml(panel.dimV)}</text>
      `;
    }

    return `
      <g>
        <clipPath id="panel-clip-${pIdx}">
          <rect x="${panel.x + 1}" y="${panel.y + 1}" width="${PW - 2}" height="${PH - 2}"/>
        </clipPath>
        <rect x="${panel.x}" y="${panel.y}" width="${PW}" height="${PH}" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1"/>
        <g clip-path="url(#panel-clip-${pIdx})">
          ${geometryLayer}
          <g stroke="#94A3B8" stroke-opacity="0.32" stroke-width="0.65">
            <line x1="${cx.toFixed(1)}" y1="${panel.y + 30}" x2="${cx.toFixed(1)}" y2="${panel.y + PH - 10}" stroke-dasharray="4 4"/>
            <line x1="${panel.x + 14}" y1="${cy.toFixed(1)}" x2="${panel.x + PW - 14}" y2="${cy.toFixed(1)}" stroke-dasharray="4 4"/>
          </g>
          ${dimsSvg}
        </g>
        <text x="${panel.x + 16}" y="${panel.y + 24}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11.5" font-weight="700" fill="#0F766E">${escapeXml(panel.label)}</text>
      </g>
    `;
  });

  const partEntries = Object.entries(observation.parts || {});
  const totalFaces = partEntries.reduce((sum, [, p]) => sum + (p?.faces || 0), 0);
  const allWt = partEntries.length > 0 && partEntries.every(([, p]) => p?.watertight !== false);
  const totalVol = partEntries.reduce((sum, [, p]) => sum + (p?.volume || 0), 0);
  const titleY = M + GRID_H;
  const bboxSummary = `${fmtDim(scene.size.x)} × ${fmtDim(scene.size.y)} × ${fmtDim(scene.size.z)} m`;
  const partNamesSummary =
    partEntries.length > 0
      ? partEntries.slice(0, 6).map(([k]) => k).join(", ") + (partEntries.length > 6 ? " ..." : "")
      : `${scene.partCount} parts`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <marker id="arrow-end" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L7,4 L0,7 z" fill="#0F766E"/>
    </marker>
    <marker id="arrow-start" viewBox="0 0 8 8" refX="1" refY="4" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M8,1 L1,4 L8,7 z" fill="#0F766E"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="${W}" height="${H}" fill="#FFFFFF"/>
  <rect x="${M}" y="${M}" width="${GRID_W}" height="${H - M * 2}" fill="none" stroke="#1E293B" stroke-width="1.5"/>
  ${panelMarkup.join("\n")}
  <!-- Title Block -->
  <g>
    <rect x="${M}" y="${titleY}" width="${GRID_W}" height="${TITLE_H}" fill="#F8FAFC" stroke="#1E293B" stroke-width="1.2"/>
    <line x1="${M + 340}" y1="${titleY}" x2="${M + 340}" y2="${titleY + TITLE_H}" stroke="#CBD5E1" stroke-width="1"/>
    <line x1="${M + 710}" y1="${titleY}" x2="${M + 710}" y2="${titleY + TITLE_H}" stroke="#CBD5E1" stroke-width="1"/>
    <text x="${M + 20}" y="${titleY + 34}" font-family="ui-sans-serif, system-ui, sans-serif" font-size="18" font-weight="700" fill="#0F172A">Bob-Pipe Blueprint</text>
    <text x="${M + 20}" y="${titleY + 58}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11.5" fill="#475569">Z-up · Units: m · Projection: Third-Angle</text>
    <text x="${M + 20}" y="${titleY + 76}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5" fill="#64748B">Parts: ${escapeXml(partNamesSummary)}</text>

    <text x="${M + 360}" y="${titleY + 30}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="#64748B">BOUNDING BOX (W × D × H)</text>
    <text x="${M + 360}" y="${titleY + 52}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="14" font-weight="700" fill="#0F172A">${escapeXml(bboxSummary)}</text>
    <text x="${M + 360}" y="${titleY + 74}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="#475569">Volume: ${totalVol.toFixed(5)} m³</text>

    <text x="${M + 730}" y="${titleY + 30}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="#64748B">DIAGNOSTICS</text>
    <text x="${M + 730}" y="${titleY + 52}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="13.5" font-weight="700" fill="${allWt ? "#0F766E" : "#B45309"}">${allWt ? "WATERTIGHT OK" : "CHECK TOPOLOGY"}</text>
    <text x="${M + 730}" y="${titleY + 74}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" fill="#475569">${partEntries.length} parts · ${totalFaces.toLocaleString()} faces · ${useVectorPolys ? "vector" : "ortho-shaded"}</text>
  </g>
</svg>`;
}
