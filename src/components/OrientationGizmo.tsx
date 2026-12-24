import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { useI18n } from "../lib/i18n";

export type GizmoViewId =
  | "iso"
  | "front"
  | "back"
  | "right"
  | "left"
  | "top"
  | "bottom";

interface OrientationGizmoProps {
  cameraRef: { current: THREE.Camera | null };
  controlsRef: { current: OrbitControls | null };
  hasModel: boolean;
  onSelectView: (view: GizmoViewId) => void;
  onActiveViewChange?: (view: GizmoViewId | null) => void;
  className?: string;
}

interface FaceDef {
  id: Exclude<GizmoViewId, "iso">;
  label: string;
  labelEn: string;
  title: string;
  titleEn: string;
  normal: THREE.Vector3;
  corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

interface AxisDef {
  key: "X" | "Y" | "Z";
  view: GizmoViewId;
  title: string;
  titleEn: string;
  color: string;
  outline: string;
  labelColor: string;
  dir: THREE.Vector3;
}

// Sculta CAD is Z-up; glTF/Three.js renders Y-up via -90deg X rotation:
//   Sculta +X (Right) -> Three.js +X
//   Sculta +Y (Back)  -> Three.js -Z
//   Sculta +Z (Up)    -> Three.js +Y
const CUBE_HALF = 11.5;
const AXIS_SHAFT_LEN = 36.5;
const ARROW_HEAD_LEN = 8.4;
const ARROW_HEAD_HALF_W = 4.3;
const LABEL_DIST = 45;

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const CUBE_FACES: FaceDef[] = [
  {
    id: "front",
    label: "前",
    labelEn: "F",
    title: "正视图（前）",
    titleEn: "Front view",
    normal: v(0, 0, 1),
    corners: [
      v(-CUBE_HALF, -CUBE_HALF, CUBE_HALF),
      v(CUBE_HALF, -CUBE_HALF, CUBE_HALF),
      v(CUBE_HALF, CUBE_HALF, CUBE_HALF),
      v(-CUBE_HALF, CUBE_HALF, CUBE_HALF),
    ],
  },
  {
    id: "back",
    label: "后",
    labelEn: "B",
    title: "后视图（后）",
    titleEn: "Back view",
    normal: v(0, 0, -1),
    corners: [
      v(CUBE_HALF, -CUBE_HALF, -CUBE_HALF),
      v(-CUBE_HALF, -CUBE_HALF, -CUBE_HALF),
      v(-CUBE_HALF, CUBE_HALF, -CUBE_HALF),
      v(CUBE_HALF, CUBE_HALF, -CUBE_HALF),
    ],
  },
  {
    id: "right",
    label: "右",
    labelEn: "R",
    title: "右侧视图（右）",
    titleEn: "Right view",
    normal: v(1, 0, 0),
    corners: [
      v(CUBE_HALF, -CUBE_HALF, CUBE_HALF),
      v(CUBE_HALF, -CUBE_HALF, -CUBE_HALF),
      v(CUBE_HALF, CUBE_HALF, -CUBE_HALF),
      v(CUBE_HALF, CUBE_HALF, CUBE_HALF),
    ],
  },
  {
    id: "left",
    label: "左",
    labelEn: "L",
    title: "左侧视图（左）",
    titleEn: "Left view",
    normal: v(-1, 0, 0),
    corners: [
      v(-CUBE_HALF, -CUBE_HALF, -CUBE_HALF),
      v(-CUBE_HALF, -CUBE_HALF, CUBE_HALF),
      v(-CUBE_HALF, CUBE_HALF, CUBE_HALF),
      v(-CUBE_HALF, CUBE_HALF, -CUBE_HALF),
    ],
  },
  {
    id: "top",
    label: "顶",
    labelEn: "T",
    title: "俯视图（顶）",
    titleEn: "Top view",
    normal: v(0, 1, 0),
    corners: [
      v(-CUBE_HALF, CUBE_HALF, CUBE_HALF),
      v(CUBE_HALF, CUBE_HALF, CUBE_HALF),
      v(CUBE_HALF, CUBE_HALF, -CUBE_HALF),
      v(-CUBE_HALF, CUBE_HALF, -CUBE_HALF),
    ],
  },
  {
    id: "bottom",
    label: "底",
    labelEn: "D",
    title: "仰视图（底）",
    titleEn: "Bottom view",
    normal: v(0, -1, 0),
    corners: [
      v(-CUBE_HALF, -CUBE_HALF, -CUBE_HALF),
      v(CUBE_HALF, -CUBE_HALF, -CUBE_HALF),
      v(CUBE_HALF, -CUBE_HALF, CUBE_HALF),
      v(-CUBE_HALF, -CUBE_HALF, CUBE_HALF),
    ],
  },
];

// Classic Red (X) / Yellow (Y) / Blue (Z) right-handed Sculta CAD axes:
//   X × Y = (+1,0,0) × (0,0,-1) = (0,+1,0) = Z
const CAD_AXES: AxisDef[] = [
  {
    key: "X",
    view: "right",
    title: "沿 +X 查看（右视图）",
    titleEn: "Look along +X (Right)",
    color: "#DC2626",
    outline: "#991B1B",
    labelColor: "#DC2626",
    dir: v(1, 0, 0),
  },
  {
    key: "Y",
    view: "back",
    title: "沿 +Y 查看（后视图）",
    titleEn: "Look along +Y (Back)",
    color: "#FACC15",
    outline: "#A16207",
    labelColor: "#B45309",
    dir: v(0, 0, -1),
  },
  {
    key: "Z",
    view: "top",
    title: "沿 +Z 查看（俯视图）",
    titleEn: "Look along +Z (Top)",
    color: "#2563EB",
    outline: "#1E40AF",
    labelColor: "#2563EB",
    dir: v(0, 1, 0),
  },
];

export const GIZMO_VIEW_DIRECTIONS: Record<GizmoViewId, THREE.Vector3> = {
  iso: v(0.82, 0.58, 0.92).normalize(),
  front: v(0, 0, 1),
  back: v(0, 0, -1),
  right: v(1, 0, 0),
  left: v(-1, 0, 0),
  top: v(0, 1, 0.001).normalize(),
  bottom: v(0, -1, -0.001).normalize(),
};

const QUICK_VIEWS: Array<{
  id: GizmoViewId;
  label: string;
  labelEn: string;
  title: string;
  titleEn: string;
}> = [
  { id: "front", label: "正视", labelEn: "Front", title: "切换至正视图", titleEn: "Switch to front view" },
  { id: "right", label: "侧视", labelEn: "Right", title: "切换至右侧视图", titleEn: "Switch to right view" },
  { id: "iso", label: "等轴", labelEn: "Iso", title: "切换至等轴测视角", titleEn: "Switch to isometric view" },
];

const LIGHT_DIR = v(0.35, 0.6, 0.72).normalize();
const FACE_SLOT_INDICES = [0, 1, 2, 3, 4, 5];
const AXIS_SLOT_INDICES = [0, 1, 2];

function shadeFaceColor(dot: number): string {
  const t = Math.max(0, Math.min(1, dot));
  const r = Math.round(218 + (255 - 218) * t);
  const g = Math.round(225 + (255 - 225) * t);
  const b = Math.round(234 + (255 - 234) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

// Orthographic projection keeps back-facing positive axes (e.g. Yellow Y in iso)
// full-size and cleanly outside the View Cube silhouette.
function projectOrtho(pt: THREE.Vector3, invQuat: THREE.Quaternion, out: THREE.Vector3) {
  out.copy(pt).applyQuaternion(invQuat);
  return { x: out.x, y: -out.y, z: out.z };
}

interface AxisSlotRefs {
  group: SVGGElement | null;
  lineOutline: SVGLineElement | null;
  line: SVGLineElement | null;
  head: SVGPolygonElement | null;
  text: SVGTextElement | null;
  title: Element | null;
}

interface FaceSlotRefs {
  group: SVGGElement | null;
  poly: SVGPolygonElement | null;
  text: SVGTextElement | null;
  title: Element | null;
}

function createEmptyAxisSlot(): AxisSlotRefs {
  return { group: null, lineOutline: null, line: null, head: null, text: null, title: null };
}

function createEmptyFaceSlot(): FaceSlotRefs {
  return { group: null, poly: null, text: null, title: null };
}

export function OrientationGizmo({
  cameraRef,
  controlsRef,
  hasModel,
  onSelectView,
  onActiveViewChange,
  className = "",
}: OrientationGizmoProps) {
  const { isEn, t } = useI18n();
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const onActiveViewChangeRef = useRef(onActiveViewChange);
  onActiveViewChangeRef.current = onActiveViewChange;
  const [activeView, setActiveView] = useState<GizmoViewId | null>("iso");
  const [isDraggingGizmo, setIsDraggingGizmo] = useState(false);

  const hoveredKeyRef = useRef<string | null>(null);
  const backAxisSlotsRef = useRef<AxisSlotRefs[]>(AXIS_SLOT_INDICES.map(createEmptyAxisSlot));
  const frontAxisSlotsRef = useRef<AxisSlotRefs[]>(AXIS_SLOT_INDICES.map(createEmptyAxisSlot));
  const faceSlotsRef = useRef<FaceSlotRefs[]>(FACE_SLOT_INDICES.map(createEmptyFaceSlot));

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    pendingView: GizmoViewId | null;
  } | null>(null);

  const hasDrawnRef = useRef(false);
  const lastQuatRef = useRef<THREE.Quaternion>(new THREE.Quaternion());
  const lastHoveredRef = useRef<string | null>(null);
  const activeViewRef = useRef<GizmoViewId | null>("iso");

  useEffect(() => {
    hasDrawnRef.current = false;
  }, [isEn]);

  const applyAxisSlot = (
    slot: AxisSlotRefs,
    item: { axis: AxisDef; p: { x: number; y: number; z: number } } | undefined,
    isBack: boolean,
    hoveredKey: string | null
  ) => {
    if (!slot.group) return;
    if (!item) {
      slot.group.setAttribute("visibility", "hidden");
      slot.group.removeAttribute("data-gizmo-view");
      slot.group.removeAttribute("data-gizmo-key");
      return;
    }

    const { axis, p } = item;
    const len = Math.hypot(p.x, p.y);
    // When an axis points nearly straight into/out of the screen, hide its arrow cleanly
    if (len < 3.5) {
      slot.group.setAttribute("visibility", "hidden");
      slot.group.removeAttribute("data-gizmo-view");
      slot.group.removeAttribute("data-gizmo-key");
      return;
    }

    const key = `axis:${axis.key}`;
    const isHovered = hoveredKey === key;
    const ux = p.x / len;
    const uy = p.y / len;
    // Perpendicular unit vector for triangular arrowhead base
    const px = -uy;
    const py = ux;

    const tipX = p.x;
    const tipY = p.y;
    const headBaseDist = Math.max(0, len - ARROW_HEAD_LEN);
    const baseX = ux * headBaseDist;
    const baseY = uy * headBaseDist;
    const shaftEndX = ux * Math.max(0, headBaseDist + 1.2);
    const shaftEndY = uy * Math.max(0, headBaseDist + 1.2);
    const hw = isHovered ? ARROW_HEAD_HALF_W + 0.8 : ARROW_HEAD_HALF_W;

    const headPts = [
      `${tipX.toFixed(2)},${tipY.toFixed(2)}`,
      `${(baseX + px * hw).toFixed(2)},${(baseY + py * hw).toFixed(2)}`,
      `${(baseX - px * hw).toFixed(2)},${(baseY - py * hw).toFixed(2)}`,
    ].join(" ");

    const labelDist = Math.max(len + 8.5, LABEL_DIST * (len / AXIS_SHAFT_LEN));
    const cappedLabelDist = Math.min(45.5, labelDist);
    const labelX = ux * cappedLabelDist;
    const labelY = uy * cappedLabelDist;

    slot.group.setAttribute("visibility", "visible");
    slot.group.setAttribute("data-gizmo-view", axis.view);
    slot.group.setAttribute("data-gizmo-key", key);
    slot.group.setAttribute("opacity", isHovered ? "1" : isBack ? "0.86" : "1");

    if (slot.lineOutline) {
      slot.lineOutline.setAttribute("x2", shaftEndX.toFixed(2));
      slot.lineOutline.setAttribute("y2", shaftEndY.toFixed(2));
      slot.lineOutline.setAttribute("stroke", axis.outline);
      slot.lineOutline.setAttribute("stroke-width", isHovered ? "4.4" : "3.6");
      slot.lineOutline.setAttribute("opacity", axis.key === "Y" ? "0.85" : "0");
    }
    if (slot.line) {
      slot.line.setAttribute("x2", shaftEndX.toFixed(2));
      slot.line.setAttribute("y2", shaftEndY.toFixed(2));
      slot.line.setAttribute("stroke", axis.color);
      slot.line.setAttribute("stroke-width", isHovered ? "3" : "2.4");
    }
    if (slot.head) {
      slot.head.setAttribute("points", headPts);
      slot.head.setAttribute("fill", axis.color);
      slot.head.setAttribute("stroke", axis.outline);
      slot.head.setAttribute("stroke-width", axis.key === "Y" ? "0.9" : "0.4");
    }
    if (slot.text) {
      slot.text.setAttribute("x", labelX.toFixed(2));
      slot.text.setAttribute("y", (labelY + 0.4).toFixed(2));
      slot.text.setAttribute("fill", axis.labelColor);
      slot.text.textContent = axis.key;
    }
    if (slot.title) {
      slot.title.textContent = isEnRef.current ? axis.titleEn : axis.title;
    }
  };

  // Sync SVG cube & Red/Yellow/Blue arrow triad directly from camera quaternion
  useEffect(() => {
    let rafId = 0;
    const invQuat = new THREE.Quaternion();
    const camDir = new THREE.Vector3();
    const nCam = new THREE.Vector3();
    const tmpVec = new THREE.Vector3();
    const tmpTip = new THREE.Vector3();

    const updateSvg = () => {
      rafId = window.requestAnimationFrame(updateSvg);
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera) return;

      const curHover = hoveredKeyRef.current;
      const quatChanged =
        !hasDrawnRef.current || lastQuatRef.current.angleTo(camera.quaternion) > 0.0008;
      if (!quatChanged && curHover === lastHoveredRef.current) return;

      hasDrawnRef.current = true;
      lastQuatRef.current.copy(camera.quaternion);
      lastHoveredRef.current = curHover;
      invQuat.copy(camera.quaternion).invert();

      // Update active quick-view button state only when alignment changes
      if (controls) {
        camDir.copy(camera.position).sub(controls.target);
        if (camDir.lengthSq() > 1e-6) {
          camDir.normalize();
          let matched: GizmoViewId | null = null;
          let bestDot = 0.965;
          for (const key of Object.keys(GIZMO_VIEW_DIRECTIONS) as GizmoViewId[]) {
            const d = camDir.dot(GIZMO_VIEW_DIRECTIONS[key]);
            if (d > bestDot) {
              bestDot = d;
              matched = key;
            }
          }
          if (matched !== activeViewRef.current) {
            activeViewRef.current = matched;
            setActiveView(matched);
            onActiveViewChangeRef.current?.(matched);
          }
        }
      }

      // Project & depth-sort visible cube faces into fixed React-owned SVG slots
      const visibleFaces: Array<{
        face: FaceDef;
        depth: number;
        nZ: number;
        dot: number;
        pts: string;
        cx: number;
        cy: number;
      }> = [];

      for (const face of CUBE_FACES) {
        nCam.copy(face.normal).applyQuaternion(invQuat);
        if (nCam.z <= 0.02) continue;

        const projected = face.corners.map((c) => projectOrtho(c, invQuat, tmpVec));
        const pts = projected.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
        const cx = (projected[0].x + projected[1].x + projected[2].x + projected[3].x) * 0.25;
        const cy = (projected[0].y + projected[1].y + projected[2].y + projected[3].y) * 0.25;
        const depth = (projected[0].z + projected[1].z + projected[2].z + projected[3].z) * 0.25;
        visibleFaces.push({
          face,
          depth,
          nZ: nCam.z,
          dot: nCam.dot(LIGHT_DIR),
          pts,
          cx,
          cy,
        });
      }

      visibleFaces.sort((a, b) => a.depth - b.depth);
      for (let i = 0; i < FACE_SLOT_INDICES.length; i += 1) {
        const slot = faceSlotsRef.current[i];
        const item = visibleFaces[i];
        if (!slot.group) continue;
        if (!item) {
          slot.group.setAttribute("visibility", "hidden");
          slot.group.removeAttribute("data-gizmo-view");
          slot.group.removeAttribute("data-gizmo-key");
          continue;
        }
        const { face, pts, cx, cy, dot, nZ } = item;
        const key = `face:${face.id}`;
        const isHovered = curHover === key;

        slot.group.setAttribute("visibility", "visible");
        slot.group.setAttribute("data-gizmo-view", face.id);
        slot.group.setAttribute("data-gizmo-key", key);
        if (slot.poly) {
          slot.poly.setAttribute("points", pts);
          slot.poly.setAttribute("fill", isHovered ? "#CCFBF1" : shadeFaceColor(dot));
          slot.poly.setAttribute("stroke", isHovered ? "#0F766E" : "#94A3B8");
          slot.poly.setAttribute("stroke-width", isHovered ? "1.3" : "0.85");
        }
        if (slot.text) {
          slot.text.setAttribute("x", cx.toFixed(2));
          slot.text.setAttribute("y", cy.toFixed(2));
          slot.text.setAttribute("fill", isHovered ? "#0F766E" : "#1E293B");
          slot.text.setAttribute("opacity", Math.max(0, Math.min(1, (nZ - 0.14) * 2.4)).toFixed(2));
          slot.text.textContent = isEnRef.current ? face.labelEn : face.label;
        }
        if (slot.title) {
          slot.title.textContent = isEnRef.current ? face.titleEn : face.title;
        }
      }

      // Draw all Red / Yellow / Blue arrows cleanly behind the cube so faces naturally
      // occlude the inner shaft segment and never obscure face labels in any view.
      const projectedAxes = CAD_AXES.map((axis) => {
        tmpTip.copy(axis.dir).multiplyScalar(AXIS_SHAFT_LEN);
        return { axis, p: projectOrtho(tmpTip, invQuat, tmpVec) };
      }).sort((a, b) => a.p.z - b.p.z);

      for (let i = 0; i < AXIS_SLOT_INDICES.length; i += 1) {
        const item = projectedAxes[i];
        applyAxisSlot(backAxisSlotsRef.current[i], item, Boolean(item && item.p.z < -2), curHover);
        applyAxisSlot(frontAxisSlotsRef.current[i], undefined, false, curHover);
      }
    };

    updateSvg();
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [cameraRef, controlsRef]);

  const resolveAttrFromTarget = (
    target: EventTarget | null,
    attr: string
  ): string | null => {
    if (!(target instanceof Element)) return null;
    const el = target.closest(`[${attr}]`);
    return el?.getAttribute(attr) ?? null;
  };

  const resolveViewFromTarget = (target: EventTarget | null): GizmoViewId | null => {
    const val = resolveAttrFromTarget(target, "data-gizmo-view");
    if (
      val === "front" ||
      val === "back" ||
      val === "right" ||
      val === "left" ||
      val === "top" ||
      val === "bottom" ||
      val === "iso"
    ) {
      return val;
    }
    return null;
  };

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const pendingView = resolveViewFromTarget(e.target);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setIsDraggingGizmo(true);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      pendingView,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) {
      hoveredKeyRef.current = resolveAttrFromTarget(e.target, "data-gizmo-key");
      return;
    }
    if (drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;

    if (!drag.moved) {
      const distSq = (e.clientX - drag.startX) ** 2 + (e.clientY - drag.startY) ** 2;
      if (distSq > 16) drag.moved = true;
    }

    if (drag.moved && cameraRef.current && controlsRef.current) {
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      const offset = camera.position.clone().sub(controls.target);
      const spherical = new THREE.Spherical().setFromVector3(offset);
      spherical.theta -= dx * 0.012;
      spherical.phi = Math.max(0.03, Math.min(Math.PI - 0.03, spherical.phi - dy * 0.012));
      offset.setFromSpherical(spherical);
      camera.position.copy(controls.target).add(offset);
      camera.lookAt(controls.target);
      const prevDamping = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamping;
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setIsDraggingGizmo(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);

    if (!drag.moved && drag.pendingView) {
      onSelectView(drag.pendingView);
    }
  };

  const renderAxisSlot = (
    refs: { current: AxisSlotRefs[] },
    idx: number,
    layer: string
  ) => (
    <g
      key={`${layer}-${idx}`}
      ref={(el) => {
        refs.current[idx].group = el;
      }}
      visibility="hidden"
      className="cursor-pointer"
    >
      <title
        ref={(el) => {
          refs.current[idx].title = el;
        }}
      />
      <line
        ref={(el) => {
          refs.current[idx].lineOutline = el;
        }}
        x1="0"
        y1="0"
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          refs.current[idx].line = el;
        }}
        x1="0"
        y1="0"
        strokeLinecap="round"
      />
      <polygon
        ref={(el) => {
          refs.current[idx].head = el;
        }}
        strokeLinejoin="round"
      />
      <text
        ref={(el) => {
          refs.current[idx].text = el;
        }}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize="10"
        fontWeight="700"
        fontFamily="JetBrains Mono, ui-monospace, monospace"
        stroke="#FFFFFF"
        strokeWidth="2.8"
        paintOrder="stroke fill"
        pointerEvents="none"
      />
    </g>
  );

  return (
    <div
      className={`pointer-events-auto flex flex-col items-center p-1.5 bg-white/82 hover:bg-white/95 backdrop-blur-sm border border-[#DCE0E6] rounded-xl shadow-xs transition-[opacity,background-color] duration-200 select-none ${
        isDraggingGizmo
          ? hasModel
            ? "opacity-100"
            : "opacity-85"
          : hasModel
            ? "opacity-40 hover:opacity-100"
            : "opacity-35 hover:opacity-85"
      } ${className}`}
      aria-label={t("三维坐标轴方位指示器", "3D orientation gizmo")}
    >
      {/* Interactive SVG View Cube + Classic Red/Yellow/Blue XYZ (Z-up) Arrow Triad */}
      <svg
        viewBox="-52 -52 104 104"
        className="w-[108px] h-[108px] cursor-grab active:cursor-grabbing touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          hoveredKeyRef.current = null;
        }}
        role="img"
        aria-label={t(
          "拖拽旋转视角，点击立方体面或红黄蓝坐标轴切换视图",
          "Drag to orbit, click a cube face or XYZ axis to snap view"
        )}
      >
        {/* Subtle spherical guide ring */}
        <circle
          cx="0"
          cy="0"
          r="39"
          fill="#F8FAFC"
          fillOpacity="0.5"
          stroke="#CBD5E1"
          strokeOpacity="0.6"
          strokeWidth="0.8"
          strokeDasharray="2 2.5"
        />

        {/* Back axis layer */}
        <g>{AXIS_SLOT_INDICES.map((idx) => renderAxisSlot(backAxisSlotsRef, idx, "back"))}</g>

        {/* Visible cube faces (fixed slots painted in depth order) */}
        <g>
          {FACE_SLOT_INDICES.map((idx) => (
            <g
              key={`face-slot-${idx}`}
              ref={(el) => {
                faceSlotsRef.current[idx].group = el;
              }}
              visibility="hidden"
              className="cursor-pointer"
            >
              <title
                ref={(el) => {
                  faceSlotsRef.current[idx].title = el;
                }}
              />
              <polygon
                ref={(el) => {
                  faceSlotsRef.current[idx].poly = el;
                }}
                strokeLinejoin="round"
              />
              <text
                ref={(el) => {
                  faceSlotsRef.current[idx].text = el;
                }}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="9.5"
                fontWeight="600"
                pointerEvents="none"
              />
            </g>
          ))}
        </g>

        {/* Front axis layer */}
        <g>{AXIS_SLOT_INDICES.map((idx) => renderAxisSlot(frontAxisSlotsRef, idx, "front"))}</g>
      </svg>

      {/* Quick canonical view shortcuts: Front / Side / Iso */}
      <div className="w-full grid grid-cols-3 gap-0.5 pt-1 mt-0.5 border-t border-[#E5E7EB]/80">
        {QUICK_VIEWS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              title={isEn ? item.titleEn : item.title}
              className={`py-1 text-[10.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                isActive
                  ? "bg-[#0F766E] text-white"
                  : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
            >
              {isEn ? item.labelEn : item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
