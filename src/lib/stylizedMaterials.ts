import * as THREE from "three";

export type MaterialStyleMode = "pbr" | "npr" | "anime" | "sketch" | "grayscale" | "depth";

export interface StylizedUniforms {
  uStyleWeights: { value: THREE.Vector3 }; // x: npr, y: anime, z: sketch
  uExtraStyleWeights: { value: THREE.Vector2 }; // x: grayscale, y: depth
  uDepthNear: { value: number };
  uDepthFar: { value: number };
  uToneInvert: { value: number }; // 0 = normal, 1 = inverted black/white
  uKeyDirView: { value: THREE.Vector3 };
  uSweepProgress: { value: number }; // 0..1 diagonal gradient transition wave
  uSweepActive: { value: number }; // 0 or 1
  uSweepColor: { value: THREE.Color };
  uModelBoundsMinY: { value: number };
  uModelBoundsSpanY: { value: number };
  uBaseColor: { value: THREE.Color };
  uSketchPaper: { value: THREE.Color };
  uSketchInk: { value: THREE.Color };
}

export function getStyleWeights(mode: MaterialStyleMode | undefined): [number, number, number] {
  switch (mode) {
    case "npr":
      return [1, 0, 0];
    case "anime":
      return [0, 1, 0];
    case "sketch":
      return [0, 0, 1];
    default:
      return [0, 0, 0];
  }
}

export function getExtraStyleWeights(mode: MaterialStyleMode | undefined): [number, number] {
  switch (mode) {
    case "grayscale":
      return [1, 0];
    case "depth":
      return [0, 1];
    default:
      return [0, 0];
  }
}

export function getEdgeStyleForMode(mode: MaterialStyleMode | undefined): {
  color: string;
  opacity: number;
} {
  switch (mode) {
    case "npr":
      return { color: "#0F4C5C", opacity: 0.65 };
    case "anime":
      return { color: "#1A1A2E", opacity: 0.88 };
    case "sketch":
      return { color: "#2B2622", opacity: 0.82 };
    case "grayscale":
      return { color: "#262626", opacity: 0.34 };
    case "depth":
      return { color: "#000000", opacity: 0.0 };
    default:
      return { color: "#475569", opacity: 0.34 };
  }
}

export function getSweepColorForMode(mode: MaterialStyleMode | undefined): string {
  switch (mode) {
    case "npr":
      return "#2DD4BF";
    case "anime":
      return "#7DD3FC";
    case "sketch":
      return "#F5EBDC";
    case "grayscale":
      return "#9CA3AF";
    case "depth":
      return "#E5E7EB";
    default:
      return "#99F6E4";
  }
}

const VERTEX_HEADER = `
varying vec3 vStylizedWorldPos;
varying vec3 vStylizedLocalPos;
varying vec3 vStylizedViewPos;
`;

const VERTEX_PROJECT_INJECT = `
#include <project_vertex>
vStylizedLocalPos = transformed;
vec4 _stylizedWorldPos = modelMatrix * vec4(transformed, 1.0);
vStylizedWorldPos = _stylizedWorldPos.xyz;
vStylizedViewPos = -mvPosition.xyz;
`;

const FRAGMENT_HEADER = `
uniform vec3 uStyleWeights;
uniform vec2 uExtraStyleWeights;
uniform float uDepthNear;
uniform float uDepthFar;
uniform float uToneInvert;
uniform vec3 uKeyDirView;
uniform float uSweepProgress;
uniform float uSweepActive;
uniform vec3 uSweepColor;
uniform float uModelBoundsMinY;
uniform float uModelBoundsSpanY;
uniform vec3 uBaseColor;
uniform vec3 uSketchPaper;
uniform vec3 uSketchInk;

varying vec3 vStylizedWorldPos;
varying vec3 vStylizedLocalPos;
varying vec3 vStylizedViewPos;

float _stylizedHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float _stylizedNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = _stylizedHash21(i);
  float b = _stylizedHash21(i + vec2(1.0, 0.0));
  float c = _stylizedHash21(i + vec2(0.0, 1.0));
  float d = _stylizedHash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}

float _stylizedHatch(vec2 screenCoord, float angleRad, float freq, float thickness, float jitter) {
  float s = sin(angleRad);
  float c = cos(angleRad);
  vec2 rot = vec2(c * screenCoord.x - s * screenCoord.y, s * screenCoord.x + c * screenCoord.y);
  float wave = abs(fract((rot.x + jitter) / freq) - 0.5);
  return smoothstep(thickness, thickness + 0.14, wave);
}
`;

// Inject right before <tonemapping_fragment> so gl_FragColor.rgb contains the
// final linear HDR PBR shading, shadows, reflections, and emissive selection tint.
const FRAGMENT_STYLE_INJECT = `
float _styleSum = uStyleWeights.x + uStyleWeights.y + uStyleWeights.z;
if (_styleSum > 0.001) {
  vec3 _sNormal = normalize(normal);
  vec3 _sViewDir = normalize(vStylizedViewPos);
  vec3 _sLightDir = normalize(uKeyDirView);
  float _ndotl = dot(_sNormal, _sLightDir);
  float _halfLambert = _ndotl * 0.5 + 0.5;
  float _ndotv = clamp(dot(_sNormal, _sViewDir), 0.0, 1.0);
  float _fresnel = pow(1.0 - _ndotv, 2.8);
  vec3 _halfVec = normalize(_sLightDir + _sViewDir);
  float _specDot = max(dot(_sNormal, _halfVec), 0.0);
  float _pbrLum = clamp(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.6);

  vec3 _stylizedAccum = vec3(0.0);

  // 1) 非真实性材质 (NPR / Gooch Warm-Cool + Rim + Contour)
  if (uStyleWeights.x > 0.001) {
    vec3 _coolTone = mix(vec3(0.11, 0.24, 0.34), uBaseColor * vec3(0.45, 0.62, 0.88), 0.62);
    vec3 _warmTone = mix(uBaseColor * vec3(1.16, 1.12, 1.02), vec3(0.98, 0.96, 0.90), 0.22);
    float _band = smoothstep(0.28, 0.34, _halfLambert) * 0.42
                + smoothstep(0.56, 0.63, _halfLambert) * 0.38
                + smoothstep(0.80, 0.86, _halfLambert) * 0.20;
    vec3 _nprCol = mix(_coolTone, _warmTone, clamp(_band * 0.82 + _pbrLum * 0.24, 0.0, 1.0));
    float _nprRim = smoothstep(0.48, 0.72, _fresnel);
    _nprCol = mix(_nprCol, vec3(0.80, 0.98, 0.95), _nprRim * 0.46);
    float _nprSpec = smoothstep(0.91, 0.95, _specDot);
    _nprCol += vec3(0.95, 1.0, 0.98) * _nprSpec * 0.28;
    float _nprEdge = smoothstep(0.22, 0.34, _ndotv);
    _nprCol = mix(vec3(0.07, 0.22, 0.26), _nprCol, mix(0.35, 1.0, _nprEdge));
    _stylizedAccum += _nprCol * uStyleWeights.x;
  }

  // 2) 2D 动画 (Crisp Cel-Shaded Anime with Highlight & Ink Rim)
  if (uStyleWeights.y > 0.001) {
    vec3 _aBase = mix(uBaseColor, max(uBaseColor, vec3(0.08)) * 1.15, 0.45);
    vec3 _aShadow = _aBase * vec3(0.44, 0.46, 0.66);
    vec3 _aDeep = _aBase * vec3(0.28, 0.29, 0.46);
    vec3 _aMid = _aBase * 0.98;
    vec3 _aBright = mix(_aBase, vec3(1.0, 0.99, 0.96), 0.32);

    float _lit = clamp(_halfLambert * 0.92 + _pbrLum * 0.14, 0.0, 1.0);
    vec3 _cel = _aDeep;
    _cel = mix(_cel, _aShadow, smoothstep(0.20, 0.22, _lit));
    _cel = mix(_cel, _aMid, smoothstep(0.48, 0.50, _lit));
    _cel = mix(_cel, _aBright, smoothstep(0.79, 0.81, _lit));

    // Crisp anime oval specular highlight
    float _aSpec = smoothstep(0.935, 0.948, _specDot);
    _cel = mix(_cel, vec3(1.0, 1.0, 0.98), _aSpec * 0.85);

    // Bright backlit rim stripe on lit grazing side
    float _aRimMask = smoothstep(0.56, 0.61, _fresnel) * smoothstep(0.32, 0.42, _halfLambert);
    _cel = mix(_cel, vec3(0.95, 0.98, 1.0), _aRimMask * 0.55);

    // Crisp dark ink silhouette contour
    float _aInk = smoothstep(0.18, 0.27, _ndotv);
    _cel = mix(vec3(0.08, 0.08, 0.15), _cel, _aInk);

    _stylizedAccum += _cel * uStyleWeights.y;
  }

  // 3) 手绘感 (Architectural Pen-and-Ink Cross-Hatch on Warm Paper)
  if (uStyleWeights.z > 0.001) {
    vec2 _sp = gl_FragCoord.xy;
    float _paperGrain = (_stylizedNoise(_sp * 0.22) - 0.5) * 0.08
                      + (_stylizedNoise(vStylizedWorldPos.xy * 18.0 + vStylizedWorldPos.z * 9.0) - 0.5) * 0.06;
    float _wobble = (_stylizedNoise(_sp * 0.065) - 0.5) * 2.2;
    vec3 _tintPaper = mix(uSketchPaper, mix(uSketchPaper, uBaseColor, 0.34), 0.72) + vec3(_paperGrain * 0.45);
    float _tone = clamp(_halfLambert * 0.86 + _pbrLum * 0.26 + _paperGrain * 0.6, 0.0, 1.0);

    // Primary diagonal hatch (mid-shadow)
    float _h1 = _stylizedHatch(_sp, 0.68, 7.2, 0.16, _wobble);
    // Secondary cross-hatch (deep shadow)
    float _h2 = _stylizedHatch(_sp, -0.78, 7.6, 0.17, -_wobble);
    // Fine tertiary hatch (crevice / darkest shade)
    float _h3 = _stylizedHatch(_sp, 0.12, 6.4, 0.14, _wobble * 0.7);

    float _hatchInk = 0.0;
    _hatchInk = max(_hatchInk, (1.0 - _h1) * smoothstep(0.76, 0.52, _tone) * 0.58);
    _hatchInk = max(_hatchInk, (1.0 - _h2) * smoothstep(0.50, 0.26, _tone) * 0.72);
    _hatchInk = max(_hatchInk, (1.0 - _h3) * smoothstep(0.28, 0.10, _tone) * 0.62);

    // Paper highlight wash on brightly lit areas
    vec3 _sketchCol = mix(_tintPaper, uSketchPaper * 1.04, smoothstep(0.74, 0.96, _tone) * 0.65);
    _sketchCol = mix(_sketchCol, uSketchInk, clamp(_hatchInk, 0.0, 0.88));

    // Hand-drawn charcoal contour outline with slight jitter
    float _edgeJit = (_stylizedNoise(_sp * 0.14) - 0.5) * 0.06;
    float _sOutline = smoothstep(0.16, 0.31, _ndotv + _edgeJit);
    _sketchCol = mix(uSketchInk * 0.88, _sketchCol, mix(0.18, 1.0, _sOutline));

    _stylizedAccum += _sketchCol * uStyleWeights.z;
  }

  float _blendAmount = clamp(_styleSum, 0.0, 1.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, _stylizedAccum / max(_styleSum, 0.001), _blendAmount);
}

// Smooth diagonal sweep gradient sheen during material/style transitions
if (uSweepActive > 0.001) {
  float _spanY = max(uModelBoundsSpanY, 0.001);
  float _normH = clamp((vStylizedWorldPos.y - uModelBoundsMinY) / _spanY, 0.0, 1.0);
  float _wavePos = mix(-0.22, 1.22, uSweepProgress);
  float _dist = abs(_normH - _wavePos);
  float _bandMask = (1.0 - smoothstep(0.0, 0.16, _dist)) * sin(clamp(uSweepProgress, 0.0, 1.0) * 3.14159265);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uSweepColor, clamp(_bandMask * 0.38 * uSweepActive, 0.0, 0.42));
}

#include <tonemapping_fragment>
`;

// Inject right before <dithering_fragment> (AFTER tonemapping, sRGB encoding, and fog)
// so Grayscale and Depth Map output exact un-distorted display-space values with zero washout or tint.
const FRAGMENT_POST_INJECT = `
// 4) 灰度图 (True Display-Space Perceptual Grayscale — preserves real albedo, shadows & highlights)
if (uExtraStyleWeights.x > 0.001) {
  float _gLum = dot(clamp(gl_FragColor.rgb, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
  // Mild S-curve contrast around mid-gray so form & tonal steps stay crisp
  _gLum = clamp((_gLum - 0.5) * 1.18 + 0.5, 0.0, 1.0);
  _gLum = mix(_gLum, 1.0 - _gLum, clamp(uToneInvert, 0.0, 1.0));
  vec3 _grayOut = vec3(_gLum);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, _grayOut, clamp(uExtraStyleWeights.x, 0.0, 1.0));
}

// 5) 深度图 (Exact Linear Z-Depth Map in display sRGB: near=#FFFFFF, far=#000000; invert swaps polarity)
if (uExtraStyleWeights.y > 0.001) {
  float _viewDepth = max(0.0, vStylizedViewPos.z);
  float _dSpan = max(uDepthFar - uDepthNear, 0.001);
  float _depthNorm = 1.0 - clamp((_viewDepth - uDepthNear) / _dSpan, 0.0, 1.0);
  _depthNorm = _depthNorm <= 0.0 ? 0.0 : pow(_depthNorm, 1.12);
  _depthNorm = mix(_depthNorm, 1.0 - _depthNorm, clamp(uToneInvert, 0.0, 1.0));
  vec3 _depthOut = vec3(_depthNorm);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, _depthOut, clamp(uExtraStyleWeights.y, 0.0, 1.0));
}

#include <dithering_fragment>
`;

/**
 * Patches a MeshStandardMaterial once so PBR, NPR, 2D Anime, and Hand-Drawn
 * Sketch modes can all cross-fade smoothly inside a single WebGL program.
 */
export function applyStylizedShader(mat: THREE.MeshStandardMaterial): StylizedUniforms {
  if (mat.userData.stylizedUniforms) {
    return mat.userData.stylizedUniforms as StylizedUniforms;
  }

  const uniforms: StylizedUniforms = {
    uStyleWeights: { value: new THREE.Vector3(0, 0, 0) },
    uExtraStyleWeights: { value: new THREE.Vector2(0, 0) },
    uDepthNear: { value: 0.5 },
    uDepthFar: { value: 10 },
    uToneInvert: { value: 0 },
    uKeyDirView: { value: new THREE.Vector3(0.42, 0.72, 0.56).normalize() },
    uSweepProgress: { value: 1 },
    uSweepActive: { value: 0 },
    uSweepColor: { value: new THREE.Color("#99F6E4") },
    uModelBoundsMinY: { value: 0 },
    uModelBoundsSpanY: { value: 1 },
    uBaseColor: { value: mat.color.clone() },
    uSketchPaper: { value: new THREE.Color("#F6F1E6") },
    uSketchInk: { value: new THREE.Color("#2B2622") },
  };

  mat.userData.stylizedUniforms = uniforms;
  mat.customProgramCacheKey = () => "sculta_stylized_pbr_v4";

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStyleWeights = uniforms.uStyleWeights;
    shader.uniforms.uExtraStyleWeights = uniforms.uExtraStyleWeights;
    shader.uniforms.uDepthNear = uniforms.uDepthNear;
    shader.uniforms.uDepthFar = uniforms.uDepthFar;
    shader.uniforms.uToneInvert = uniforms.uToneInvert;
    shader.uniforms.uKeyDirView = uniforms.uKeyDirView;
    shader.uniforms.uSweepProgress = uniforms.uSweepProgress;
    shader.uniforms.uSweepActive = uniforms.uSweepActive;
    shader.uniforms.uSweepColor = uniforms.uSweepColor;
    shader.uniforms.uModelBoundsMinY = uniforms.uModelBoundsMinY;
    shader.uniforms.uModelBoundsSpanY = uniforms.uModelBoundsSpanY;
    shader.uniforms.uBaseColor = uniforms.uBaseColor;
    shader.uniforms.uSketchPaper = uniforms.uSketchPaper;
    shader.uniforms.uSketchInk = uniforms.uSketchInk;

    shader.vertexShader = `${VERTEX_HEADER}\n${shader.vertexShader}`;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      VERTEX_PROJECT_INJECT,
    );

    shader.fragmentShader = `${FRAGMENT_HEADER}\n${shader.fragmentShader}`;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <tonemapping_fragment>",
      FRAGMENT_STYLE_INJECT,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <dithering_fragment>",
      FRAGMENT_POST_INJECT,
    );
  };

  mat.needsUpdate = true;
  return uniforms;
}
