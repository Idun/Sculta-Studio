import * as THREE from "three";
import type { PartTransformPayload } from "../components/Viewport3D";

export function formatPipeNum(val: number): string {
  if (!Number.isFinite(val)) return "0";
  const rounded = Math.abs(val) < 1e-6 ? 0 : Number(val.toFixed(4));
  return String(rounded === 0 ? 0 : rounded);
}

export function isPureAffineTransform(transform: PartTransformPayload): boolean {
  if (transform.alignZ0 || transform.centerXY) return false;
  return Boolean(transform.move || transform.rot || transform.scale);
}

export function invertAffineTransform(transform: PartTransformPayload): PartTransformPayload | null {
  if (!isPureAffineTransform(transform)) return null;

  const inv: PartTransformPayload = {};
  if (transform.pivotCenter) {
    inv.pivotCenter = [...transform.pivotCenter] as [number, number, number];
  }

  if (transform.move) {
    const [dx, dy, dz] = transform.move;
    inv.move = [-dx, -dy, -dz];
  }

  if (transform.rot) {
    const [rx, ry, rz] = transform.rot;
    const euler = new THREE.Euler(
      THREE.MathUtils.degToRad(rx),
      THREE.MathUtils.degToRad(ry),
      THREE.MathUtils.degToRad(rz),
      "ZYX"
    );
    const q = new THREE.Quaternion().setFromEuler(euler);
    const qInv = q.invert();
    const invEuler = new THREE.Euler().setFromQuaternion(qInv, "ZYX");
    inv.rot = [
      THREE.MathUtils.radToDeg(invEuler.x),
      THREE.MathUtils.radToDeg(invEuler.y),
      THREE.MathUtils.radToDeg(invEuler.z),
    ];
    if (inv.move && inv.pivotCenter) {
      // Pure single-op transforms in Viewport3D never combine move+rot,
      // but if combined, update pivotCenter cleanly
      const m = inv.move;
      inv.pivotCenter = [
        inv.pivotCenter[0] - m[0],
        inv.pivotCenter[1] - m[1],
        inv.pivotCenter[2] - m[2],
      ];
    }
  }

  if (transform.scale) {
    const [sx, sy, sz] = transform.scale;
    inv.scale = [
      Math.abs(sx) > 1e-6 ? 1 / sx : 1,
      Math.abs(sy) > 1e-6 ? 1 / sy : 1,
      Math.abs(sz) > 1e-6 ? 1 / sz : 1,
    ];
  }

  return inv;
}

export function buildTransformOps(transform: PartTransformPayload): string[] {
  const ops: string[] = [];
  const pivot = transform.pivotCenter;
  const hasNonZeroPivot =
    pivot &&
    (Math.abs(pivot[0]) > 1e-4 || Math.abs(pivot[1]) > 1e-4 || Math.abs(pivot[2]) > 1e-4);

  if (transform.move) {
    const [x, y, z] = transform.move;
    if (Math.abs(x) > 1e-5 || Math.abs(y) > 1e-5 || Math.abs(z) > 1e-5) {
      ops.push(`move(${formatPipeNum(x)}, ${formatPipeNum(y)}, ${formatPipeNum(z)})`);
    }
  }

  if (transform.rot) {
    const [rx, ry, rz] = transform.rot;
    if (Math.abs(rx) > 1e-4 || Math.abs(ry) > 1e-4 || Math.abs(rz) > 1e-4) {
      if (hasNonZeroPivot && pivot) {
        ops.push(
          `move(${formatPipeNum(-pivot[0])}, ${formatPipeNum(-pivot[1])}, ${formatPipeNum(-pivot[2])})`
        );
        ops.push(`rot(${formatPipeNum(rx)}, ${formatPipeNum(ry)}, ${formatPipeNum(rz)})`);
        ops.push(
          `move(${formatPipeNum(pivot[0])}, ${formatPipeNum(pivot[1])}, ${formatPipeNum(pivot[2])})`
        );
      } else {
        ops.push(`rot(${formatPipeNum(rx)}, ${formatPipeNum(ry)}, ${formatPipeNum(rz)})`);
      }
    }
  }

  if (transform.scale) {
    const [sx, sy, sz] = transform.scale;
    if (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4 || Math.abs(sz - 1) > 1e-4) {
      if (hasNonZeroPivot && pivot) {
        ops.push(
          `move(${formatPipeNum(-pivot[0])}, ${formatPipeNum(-pivot[1])}, ${formatPipeNum(-pivot[2])})`
        );
        ops.push(`scale(${formatPipeNum(sx)}, ${formatPipeNum(sy)}, ${formatPipeNum(sz)})`);
        ops.push(
          `move(${formatPipeNum(pivot[0])}, ${formatPipeNum(pivot[1])}, ${formatPipeNum(pivot[2])})`
        );
      } else {
        ops.push(`scale(${formatPipeNum(sx)}, ${formatPipeNum(sy)}, ${formatPipeNum(sz)})`);
      }
    }
  }

  if (transform.alignZ0) {
    ops.push("align_z0(0)");
  }
  if (transform.centerXY) {
    ops.push("align(x, center, 0)", "align(y, center, 0)");
  }

  return ops;
}

export function buildTransformPipeLines(
  partNames: string[],
  transform: PartTransformPayload
): string[] {
  const ops = buildTransformOps(transform);
  if (ops.length === 0) return [];
  const joined = ops.join(" | ");
  return partNames.map((name) => `${name} = ${name} | ${joined}`);
}

const TAIL_MOVE_LINE_RE =
  /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\|\s*move\(\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*,\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*,\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*\)\s*$/;

export interface TransformScriptSyncResult {
  nextCode: string;
  deltaCode: string;
  coalesced: boolean;
}

/**
 * Generates both the clean full script (coalescing consecutive trailing `part = part | move(...)`
 * statements on the same part(s) so repeated drags/nudges never bloat code) and the exact
 * incremental `deltaCode` needed by the live session.
 */
export function buildTransformScriptSync(
  baseCode: string,
  partNames: string[],
  transform: PartTransformPayload
): TransformScriptSyncResult | null {
  const unique = Array.from(new Set(partNames.filter(Boolean)));
  if (unique.length === 0) return null;

  const deltaLines = buildTransformPipeLines(unique, transform);
  if (deltaLines.length === 0) return null;
  const deltaCode = deltaLines.join("\n");

  const trimmedBase = baseCode.trimEnd();
  const isPureMoveOnly =
    Boolean(transform.move) &&
    !transform.rot &&
    !transform.scale &&
    !transform.alignZ0 &&
    !transform.centerXY;

  if (!isPureMoveOnly || !transform.move || !trimmedBase) {
    const nextCode = trimmedBase ? `${trimmedBase}\n${deltaCode}\n` : `${deltaCode}\n`;
    return { nextCode, deltaCode, coalesced: false };
  }

  const [dx, dy, dz] = transform.move;
  const lines = trimmedBase.split(/\r?\n/);

  // Walk backward through contiguous trailing pure-move lines (ignoring blank lines/comments at tail)
  const tailIndices = new Map<string, { lineIndex: number; x: number; y: number; z: number }>();
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    const stripped = raw.trim();
    if (!stripped || stripped.startsWith("#")) continue;
    const match = raw.match(TAIL_MOVE_LINE_RE);
    if (!match || match[1] !== match[2]) break;
    const partName = match[1];
    if (!tailIndices.has(partName)) {
      tailIndices.set(partName, {
        lineIndex: i,
        x: Number(match[3]),
        y: Number(match[4]),
        z: Number(match[5]),
      });
    } else {
      // Same part has multiple trailing move lines; stop scanning further
      break;
    }
  }

  const updatedSet = new Set<string>();
  let coalescedAny = false;
  const linesToDelete = new Set<number>();

  for (const name of unique) {
    const hit = tailIndices.get(name);
    if (!hit) continue;
    const nx = hit.x + dx;
    const ny = hit.y + dy;
    const nz = hit.z + dz;
    updatedSet.add(name);
    coalescedAny = true;
    if (Math.abs(nx) < 1e-4 && Math.abs(ny) < 1e-4 && Math.abs(nz) < 1e-4) {
      linesToDelete.add(hit.lineIndex);
    } else {
      lines[hit.lineIndex] = `${name} = ${name} | move(${formatPipeNum(nx)}, ${formatPipeNum(ny)}, ${formatPipeNum(nz)})`;
    }
  }

  if (!coalescedAny) {
    const nextCode = `${trimmedBase}\n${deltaCode}\n`;
    return { nextCode, deltaCode, coalesced: false };
  }

  const remainingLines = lines.filter((_, idx) => !linesToDelete.has(idx));
  const extraLines: string[] = [];
  for (const name of unique) {
    if (!updatedSet.has(name)) {
      extraLines.push(`${name} = ${name} | move(${formatPipeNum(dx)}, ${formatPipeNum(dy)}, ${formatPipeNum(dz)})`);
    }
  }

  const mergedBody = remainingLines.join("\n").trimEnd();
  const nextCode = extraLines.length > 0
    ? mergedBody
      ? `${mergedBody}\n${extraLines.join("\n")}\n`
      : `${extraLines.join("\n")}\n`
    : mergedBody
      ? `${mergedBody}\n`
      : "";

  return {
    nextCode,
    deltaCode,
    coalesced: true,
  };
}
