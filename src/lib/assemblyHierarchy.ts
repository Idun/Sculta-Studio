export type AssemblyParentMap = Record<string, string>;

export interface AssemblyTreeNode {
  name: string;
  parent: string | null;
  depth: number;
  children: AssemblyTreeNode[];
  descendantCount: number;
}

const STORAGE_PREFIX = "sculta_studio_assembly_tree_";

export function loadAssemblyParents(engine: "sculta" | "bob" = "sculta"): AssemblyParentMap {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${engine}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: AssemblyParentMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === "string" && typeof v === "string" && k && v && k !== v) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveAssemblyParents(
  parents: AssemblyParentMap,
  engine: "sculta" | "bob" = "sculta",
): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${engine}`, JSON.stringify(parents));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Returns true if `candidateDescendant` is inside `ancestor`'s subtree (or equal).
 */
export function isInSubtree(
  parentMap: AssemblyParentMap,
  ancestor: string,
  candidate: string,
): boolean {
  if (ancestor === candidate) return true;
  const visited = new Set<string>([candidate]);
  let curr = parentMap[candidate];
  while (curr) {
    if (curr === ancestor) return true;
    if (visited.has(curr)) return false;
    visited.add(curr);
    curr = parentMap[curr];
  }
  return false;
}

/**
 * Removes missing parts from `parentMap`, re-attaching orphaned children
 * to the nearest surviving ancestor (or root), and eliminates any cycles.
 */
export function reconcileAssemblyParents(
  parentMap: AssemblyParentMap,
  partNames: string[],
): AssemblyParentMap {
  const validSet = new Set(partNames);
  const next: AssemblyParentMap = {};

  for (const name of partNames) {
    const seen = new Set<string>([name]);
    let curr = parentMap[name];
    while (curr && !validSet.has(curr)) {
      if (seen.has(curr)) {
        curr = "";
        break;
      }
      seen.add(curr);
      curr = parentMap[curr];
    }
    if (curr && curr !== name && validSet.has(curr)) {
      next[name] = curr;
    }
  }

  // Break any accidental cycles deterministically
  const clean: AssemblyParentMap = {};
  for (const name of partNames) {
    const candidate = next[name];
    if (!candidate) continue;
    if (!isInSubtree(clean, name, candidate)) {
      clean[name] = candidate;
    }
  }
  return clean;
}

/**
 * Safely re-parents `child` under `newParent` (or root when `newParent` is null).
 * Returns the original map unchanged if the move is invalid or introduces a cycle.
 */
export function reparentPart(
  parentMap: AssemblyParentMap,
  child: string,
  newParent: string | null,
  partNames: string[],
): { next: AssemblyParentMap; changed: boolean; reason?: "self" | "cycle" | "missing" } {
  const validSet = new Set(partNames);
  if (!validSet.has(child)) {
    return { next: parentMap, changed: false, reason: "missing" };
  }
  const currentParent = parentMap[child] || null;
  if (newParent === null) {
    if (currentParent === null) return { next: parentMap, changed: false };
    const next = { ...parentMap };
    delete next[child];
    return { next, changed: true };
  }
  if (!validSet.has(newParent)) {
    return { next: parentMap, changed: false, reason: "missing" };
  }
  if (child === newParent) {
    return { next: parentMap, changed: false, reason: "self" };
  }
  if (isInSubtree(parentMap, child, newParent)) {
    return { next: parentMap, changed: false, reason: "cycle" };
  }
  if (currentParent === newParent) {
    return { next: parentMap, changed: false };
  }
  return {
    next: { ...parentMap, [child]: newParent },
    changed: true,
  };
}

/**
 * Renames a part key in both child and parent positions of `parentMap`.
 */
export function renamePartInHierarchy(
  parentMap: AssemblyParentMap,
  oldName: string,
  newName: string,
): AssemblyParentMap {
  if (!oldName || !newName || oldName === newName) return parentMap;
  let changed = false;
  const next: AssemblyParentMap = {};
  for (const [k, v] of Object.entries(parentMap)) {
    const nk = k === oldName ? newName : k;
    const nv = v === oldName ? newName : v;
    if (nk !== k || nv !== v) changed = true;
    if (nk !== nv) next[nk] = nv;
  }
  return changed ? next : parentMap;
}

/**
 * Infers natural parent-child nesting strictly between REAL parts in the scene
 * using longest matching underscore prefix (e.g. `arm` -> `arm_upper` -> `arm_upper_cap`).
 */
export function inferAssemblyParents(partNames: string[]): AssemblyParentMap {
  const nameSet = new Set(partNames);
  const inferred: AssemblyParentMap = {};

  for (const name of partNames) {
    const tokens = name.split("_");
    // Try longest valid real-part prefix first (e.g. a_b_c -> a_b -> a)
    for (let len = tokens.length - 1; len >= 1; len -= 1) {
      const prefix = tokens.slice(0, len).join("_");
      if (prefix && prefix !== name && nameSet.has(prefix)) {
        if (!isInSubtree(inferred, name, prefix)) {
          inferred[name] = prefix;
        }
        break;
      }
    }
  }

  return inferred;
}

export function buildAssemblyTree(
  partNames: string[],
  parentMap: AssemblyParentMap,
): AssemblyTreeNode[] {
  const clean = reconcileAssemblyParents(parentMap, partNames);
  const childrenByParent = new Map<string, string[]>();
  const roots: string[] = [];

  for (const name of partNames) {
    const parent = clean[name];
    if (parent) {
      const arr = childrenByParent.get(parent) || [];
      arr.push(name);
      childrenByParent.set(parent, arr);
    } else {
      roots.push(name);
    }
  }

  const buildNode = (name: string, parent: string | null, depth: number): AssemblyTreeNode => {
    const childNames = childrenByParent.get(name) || [];
    const children = childNames.map((child) => buildNode(child, name, depth + 1));
    const descendantCount = children.reduce((sum, c) => sum + 1 + c.descendantCount, 0);
    return { name, parent, depth, children, descendantCount };
  };

  return roots.map((root) => buildNode(root, null, 0));
}

export function getDescendantNames(
  parentMap: AssemblyParentMap,
  rootName: string,
  partNames: string[],
): string[] {
  const clean = reconcileAssemblyParents(parentMap, partNames);
  const childrenByParent = new Map<string, string[]>();
  for (const [child, parent] of Object.entries(clean)) {
    const arr = childrenByParent.get(parent) || [];
    arr.push(child);
    childrenByParent.set(parent, arr);
  }
  const result: string[] = [];
  const stack = [...(childrenByParent.get(rootName) || [])];
  const visited = new Set<string>([rootName]);
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    result.push(curr);
    const kids = childrenByParent.get(curr);
    if (kids) stack.push(...kids);
  }
  return result;
}

export function getMaxTreeDepth(nodes: AssemblyTreeNode[]): number {
  let max = 0;
  const walk = (list: AssemblyTreeNode[]) => {
    for (const node of list) {
      if (node.depth + 1 > max) max = node.depth + 1;
      if (node.children.length > 0) walk(node.children);
    }
  };
  walk(nodes);
  return max;
}
