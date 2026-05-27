import * as THREE from 'three';

// Mapping mode constants (must match index.html <option value="…">)
export const MODE_PLANAR_XY   = 0;
export const MODE_PLANAR_XZ   = 1;
export const MODE_PLANAR_YZ   = 2;
export const MODE_CYLINDRICAL = 3;
export const MODE_SPHERICAL   = 4;
export const MODE_TRIPLANAR   = 5;
export const MODE_CUBIC       = 6;

// ── Filament finish presets ─────────────────────────────────────────────────
//
// These describe how light interacts with a given filament *finish* — they do
// NOT include colour (colour is chosen separately by the user). Each preset
// feeds the shader's lighting model:
//   specStrength – intensity of the glossy highlight
//   shininess    – specular exponent (higher = tighter, sharper highlight)
//   sheen        – grazing-angle rim glow (Fresnel), strong on silk/translucent
//   metallic     – 0..1, tints the highlight toward the base colour and lowers
//                  diffuse response (used for silk / metal-fill shimmer)
//   ambientLevel – flat base lighting term
//
// `id` matches the <option value> in index.html. `label` is the i18n key.
export const FILAMENT_PRESETS = [
  { id: 'pla',         labelKey: 'filament.pla',         specStrength: 0.55, shininess: 56,  sheen: 0.06, metallic: 0.0,  ambientLevel: 0.55 },
  { id: 'plaSatin',    labelKey: 'filament.plaSatin',    specStrength: 0.22, shininess: 26,  sheen: 0.04, metallic: 0.0,  ambientLevel: 0.58 },
  { id: 'plaMatte',    labelKey: 'filament.plaMatte',    specStrength: 0.04, shininess: 6,   sheen: 0.0,  metallic: 0.0,  ambientLevel: 0.62 },
  { id: 'plaSilk',     labelKey: 'filament.plaSilk',     specStrength: 1.15, shininess: 64,  sheen: 0.45, metallic: 0.55, ambientLevel: 0.46 },
  { id: 'petg',        labelKey: 'filament.petg',        specStrength: 0.95, shininess: 100, sheen: 0.25, metallic: 0.0,  ambientLevel: 0.50 },
  { id: 'petgTrans',   labelKey: 'filament.petgTrans',   specStrength: 1.0,  shininess: 110, sheen: 0.55, metallic: 0.0,  ambientLevel: 0.62 },
  { id: 'abs',         labelKey: 'filament.abs',         specStrength: 0.28, shininess: 28,  sheen: 0.05, metallic: 0.0,  ambientLevel: 0.56 },
  { id: 'asa',         labelKey: 'filament.asa',         specStrength: 0.36, shininess: 34,  sheen: 0.05, metallic: 0.0,  ambientLevel: 0.55 },
  { id: 'tpu',         labelKey: 'filament.tpu',         specStrength: 0.22, shininess: 18,  sheen: 0.12, metallic: 0.0,  ambientLevel: 0.55 },
  { id: 'nylon',       labelKey: 'filament.nylon',       specStrength: 0.18, shininess: 20,  sheen: 0.08, metallic: 0.0,  ambientLevel: 0.58 },
  { id: 'pc',          labelKey: 'filament.pc',          specStrength: 0.65, shininess: 80,  sheen: 0.15, metallic: 0.0,  ambientLevel: 0.52 },
  { id: 'wood',        labelKey: 'filament.wood',        specStrength: 0.05, shininess: 8,   sheen: 0.0,  metallic: 0.0,  ambientLevel: 0.60 },
  { id: 'carbon',      labelKey: 'filament.carbon',      specStrength: 0.18, shininess: 30,  sheen: 0.06, metallic: 0.08, ambientLevel: 0.45 },
  { id: 'metalFill',   labelKey: 'filament.metalFill',   specStrength: 0.90, shininess: 60,  sheen: 0.30, metallic: 0.85, ambientLevel: 0.40 },
  { id: 'glow',        labelKey: 'filament.glow',        specStrength: 0.30, shininess: 30,  sheen: 0.12, metallic: 0.0,  ambientLevel: 0.72 },
];

const FILAMENT_BY_ID = Object.fromEntries(FILAMENT_PRESETS.map(p => [p.id, p]));
const DEFAULT_FILAMENT_ID = 'pla';
const DEFAULT_FILAMENT_COLOR = '#39adad'; // teal — preserves the tool's classic look

// Mip level for vertex-stage displacement sampling. The Aperçu-3D mesh is
// subdivided to ≈maxDim/80, so one mesh edge spans ~tmax/(80·scale) texels;
// sampling that mip averages the texture to what the mesh can represent,
// removing moiré. (maxDim cancels since the edge scales with it.)
function resolveDispLod(settings, tex) {
  const img = tex && tex.image;
  const tmax = img ? Math.max(img.width || 0, img.height || 0, 1) : 512;
  const scale = Math.max(1e-4, Math.min(settings?.scaleU ?? 1, settings?.scaleV ?? 1));
  const texelsPerEdge = tmax / (80 * scale);
  return Math.max(0, Math.log2(Math.max(1, texelsPerEdge)));
}

function resolveFilament(settings) {
  const preset = FILAMENT_BY_ID[settings?.filamentType] || FILAMENT_BY_ID[DEFAULT_FILAMENT_ID];
  return { ...preset, color: hexToVec3(settings?.filamentColor || DEFAULT_FILAMENT_COLOR) };
}

// Build the 8-slot zone texture array + active count for the shader.
// settings.zoneTextures is [slot0, zone1Tex, zone2Tex, …]; slot 0 is a fallback
// (unpainted faces are gated off by faceMask, so their sample is unused).
function buildZoneMaps(settings, fallbackTex) {
  const fallback = fallbackTex || createFallbackTexture();
  const zt = Array.isArray(settings?.zoneTextures) ? settings.zoneTextures : null;
  const arr = new Array(8);
  for (let i = 0; i < 8; i++) arr[i] = (zt && zt[i]) || fallback;
  const count = zt ? Math.min(8, Math.max(1, zt.length)) : 1;
  return { array: arr, count };
}

// Ridge amplitude for the layer-line bump. Scaled by layer height so thicker
// layers read as coarser steps, matching real FDM prints. 0 when disabled.
function resolveLayerStrength(settings) {
  if (!settings?.simulateLayers) return 0.0;
  const lh = settings.layerHeight ?? 0.2;
  return 0.55 * (lh / 0.2);
}

function hexToVec3(hex) {
  const h = String(hex).replace('#', '');
  const r = parseInt(h.substring(0, 2), 16) / 255;
  const g = parseInt(h.substring(2, 4), 16) / 255;
  const b = parseInt(h.substring(4, 6), 16) / 255;
  return new THREE.Vector3(
    Number.isFinite(r) ? r : 0.5,
    Number.isFinite(g) ? g : 0.5,
    Number.isFinite(b) ? b : 0.5,
  );
}

// ── GLSL source ──────────────────────────────────────────────────────────────
//
// Preview strategy, two modes:
//   1. Bump-only (default):  UV projection & bump mapping in the fragment shader.
//      The underlying geometry is never modified; amplitude scales bump intensity.
//   2. Displacement preview: The vertex shader samples the same displacement
//      texture and physically moves each vertex along its smooth normal.
//      Fragment shader adds reduced bump mapping for sub-vertex detail.
//
// The shared GLSL block below is included in BOTH shaders so UV math,
// projection modes, and texture sampling stay identical.

const sharedGLSL = /* glsl */`
  uniform sampler2D displacementMap;
  uniform sampler2D zoneMaps[8];    // per-zone displacement textures (slot 0 = fallback)
  uniform int       zoneCount;      // number of active slots in zoneMaps
  uniform float     dispLod;        // mip level for vertex-stage displacement (anti-aliasing)
  uniform int       mappingMode;
  uniform vec2      scaleUV;
  uniform float     amplitude;
  uniform vec2      offsetUV;
  uniform float     rotation;
  uniform vec3      boundsMin;
  uniform vec3      boundsSize;
  uniform vec3      boundsCenter;
  uniform vec2      cylinderCenter;
  uniform float     cylinderRadius;
  uniform float     bottomAngleLimit;
  uniform float     topAngleLimit;
  uniform float     mappingBlend;
  uniform float     seamBandWidth;
  uniform float     capAngle;
  uniform int       symmetricDisplacement;
  uniform int       noDownwardZ;
  uniform int       useDisplacement;
  uniform vec2      textureAspect;

  const float PI     = 3.14159265358979;
  const float TWO_PI = 6.28318530717959;
  const float CUBIC_AXIS_EPSILON = 1e-4;

  int dominantCubicAxis(vec3 n) {
    vec3 absN = abs(n);
    if (absN.x >= absN.y - CUBIC_AXIS_EPSILON && absN.x >= absN.z - CUBIC_AXIS_EPSILON) return 0;
    if (absN.y >= absN.z - CUBIC_AXIS_EPSILON) return 1;
    return 2;
  }

  vec3 cubicBlendWeights(vec3 n) {
    vec3 absN = abs(n);
    int axis = dominantCubicAxis(n);
    float primary = axis == 0 ? absN.x : axis == 1 ? absN.y : absN.z;
    float secondary = axis == 0 ? max(absN.y, absN.z)
                    : axis == 1 ? max(absN.x, absN.z)
                                : max(absN.x, absN.y);

    // blend=0: hard one-hot for sharp seams. Do NOT also short-circuit at
    // primary≈secondary when blend>0 — the smooth branch produces 0.5/0.5
    // there, and short-circuiting to one-hot creates a single-fragment spike
    // wherever a fillet's smooth normal lands exactly on the 45° tie.
    if (mappingBlend < 0.001) {
      if (axis == 0) return vec3(1.0, 0.0, 0.0);
      if (axis == 1) return vec3(0.0, 1.0, 0.0);
      return vec3(0.0, 0.0, 1.0);
    }

    vec3 oneHot = axis == 0 ? vec3(1.0, 0.0, 0.0)
                : axis == 1 ? vec3(0.0, 1.0, 0.0)
                            : vec3(0.0, 0.0, 1.0);

    float seamWidth = max(seamBandWidth, CUBIC_AXIS_EPSILON * 2.0);
    float seamMixRaw = 1.0 - clamp((primary - secondary) / seamWidth, 0.0, 1.0);
    float seamMix = mappingBlend * seamMixRaw * seamMixRaw * (3.0 - 2.0 * seamMixRaw);
    if (seamMix <= 0.001) return oneHot;

    float power = 1.0 + (1.0 - seamMix) * 11.0;
    vec3 softWeights = pow(absN, vec3(power));
    softWeights /= dot(softWeights, vec3(1.0)) + 1e-6;

    vec3 blendedWeights = mix(oneHot, softWeights, seamMix);
    return blendedWeights / (dot(blendedWeights, vec3(1.0)) + 1e-6);
  }

  // Per-invocation texture-zone slot (0 = none/fallback, 1..8 = zone). Set in main().
  int gZone;

  // Stage-aware single-texture sampler. Vertex stage samples a mesh-matched mip
  // (anti-aliasing); fragment stage uses screen-space mipmapping for crisp bump.
  #ifdef STAGE_VERTEX
    #if __VERSION__ >= 300
      #define ZTEX(s, uv) textureLod(s, uv, dispLod).r
    #else
      #define ZTEX(s, uv) texture2DLod(s, uv, dispLod).r
    #endif
  #else
    #define ZTEX(s, uv) texture2D(s, uv).r
  #endif

  // Select the texture for the current face's zone. GLSL ES 1.00 forbids
  // indexing a sampler array with a non-constant expression, so unroll with
  // literal indices.
  float sampleZoneTex(vec2 uv) {
    if (gZone == 1 && zoneCount > 1) return ZTEX(zoneMaps[1], uv);
    if (gZone == 2 && zoneCount > 2) return ZTEX(zoneMaps[2], uv);
    if (gZone == 3 && zoneCount > 3) return ZTEX(zoneMaps[3], uv);
    if (gZone == 4 && zoneCount > 4) return ZTEX(zoneMaps[4], uv);
    if (gZone == 5 && zoneCount > 5) return ZTEX(zoneMaps[5], uv);
    if (gZone == 6 && zoneCount > 6) return ZTEX(zoneMaps[6], uv);
    if (gZone == 7 && zoneCount > 7) return ZTEX(zoneMaps[7], uv);
    return ZTEX(zoneMaps[0], uv);
  }

  // Sample after applying scale + tiling (aspect-corrected).
  float sampleMap(vec2 rawUV) {
    vec2 uv = (rawUV * textureAspect) / scaleUV + offsetUV;
    float c = cos(rotation); float s = sin(rotation);
    uv -= 0.5;
    uv  = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
    uv += 0.5;
    return sampleZoneTex(uv);
  }

  // Compute displacement height at a world-space point.
  // projN  = face-stable projection normal (for axis selection)
  // blendN = smooth / interpolated normal  (for blend weights)
  float computeHeightAtPoint(vec3 pos, vec3 projN, vec3 blendN) {
    vec3 rel = pos - boundsCenter;
    float maxDim = max(boundsSize.x, max(boundsSize.y, boundsSize.z));
    float md = max(maxDim, 1e-4);

    if (mappingMode == 0) {
      return sampleMap(vec2((pos.x - boundsMin.x) / md, (pos.y - boundsMin.y) / md));

    } else if (mappingMode == 1) {
      return sampleMap(vec2((pos.x - boundsMin.x) / md, (pos.z - boundsMin.z) / md));

    } else if (mappingMode == 2) {
      return sampleMap(vec2((pos.y - boundsMin.y) / md, (pos.z - boundsMin.z) / md));

    } else if (mappingMode == 3) {
      // Cylinder axis is +Z. Center XY and radius are user-controllable so
      // pie-slice / off-center parts can be projected without distortion.
      vec2 cylRel2 = pos.xy - cylinderCenter;
      float r = max(cylinderRadius, 1e-4);
      float C = TWO_PI * r;
      float u_cyl = atan(cylRel2.y, cylRel2.x) / TWO_PI + 0.5;
      float v_cyl = (pos.z - boundsMin.z) / C;

      // Seam smoothing: cross-fade between left-side and right-side texture
      // continuations at the atan2 wrap point. Each side samples the texture
      // with a smoothly varying UV (no discontinuity), preserving full detail.
      float seamBand = seamBandWidth * 0.1;
      float seamDist = min(u_cyl, 1.0 - u_cyl);
      float hSide;
      if (seamBand > 0.001 && seamDist < seamBand) {
        float d = u_cyl < 0.5 ? u_cyl : u_cyl - 1.0;
        float t = smoothstep(0.0, 1.0, (d + seamBand) / (2.0 * seamBand));
        float hLeft  = sampleMap(vec2(1.0 + d, v_cyl));
        float hRight = sampleMap(vec2(d, v_cyl));
        hSide = mix(hLeft, hRight, t);
      } else {
        hSide = sampleMap(vec2(u_cyl, v_cyl));
      }

      if (mappingBlend < 0.001) return hSide;
      float capThreshold = cos(radians(capAngle));
      float blendHalf = seamBandWidth * 0.5;
      float capW = smoothstep(capThreshold - blendHalf, capThreshold + blendHalf, abs(blendN.z));
      float hCap  = sampleMap(vec2(cylRel2.x / C + 0.5, cylRel2.y / C + 0.5));
      return mix(hSide, hCap, capW);

    } else if (mappingMode == 4) {
      float r     = length(rel);
      float phi   = acos(clamp(rel.z / max(r, 1e-4), -1.0, 1.0));
      float u_sph = atan(rel.y, rel.x) / TWO_PI + 0.5;
      float v_sph = phi / PI;

      // Seam smoothing: cross-fade at the atan2 wrap
      float seamBand = seamBandWidth * 0.1;
      float seamDist = min(u_sph, 1.0 - u_sph);
      if (seamBand > 0.001 && seamDist < seamBand) {
        float d = u_sph < 0.5 ? u_sph : u_sph - 1.0;
        float t = smoothstep(0.0, 1.0, (d + seamBand) / (2.0 * seamBand));
        float hLeft  = sampleMap(vec2(1.0 + d, v_sph));
        float hRight = sampleMap(vec2(d, v_sph));
        return mix(hLeft, hRight, t);
      }
      return sampleMap(vec2(u_sph, v_sph));

    } else if (mappingMode == 5) {
      vec3 blend = abs(projN);
      blend = pow(blend, vec3(4.0));
      blend /= dot(blend, vec3(1.0)) + 1e-4;
      // Flip U based on normal sign so opposite faces show correct (non-mirrored) text.
      float yzU = (pos.y - boundsMin.y) / md;
      if (projN.x < 0.0) yzU = -yzU;
      float xzU = (pos.x - boundsMin.x) / md;
      if (projN.y > 0.0) xzU = -xzU;
      float xyU = (pos.x - boundsMin.x) / md;
      if (projN.z < 0.0) xyU = -xyU;
      float hXY = sampleMap(vec2(xyU, (pos.y - boundsMin.y) / md));
      float hXZ = sampleMap(vec2(xzU, (pos.z - boundsMin.z) / md));
      float hYZ = sampleMap(vec2(yzU, (pos.z - boundsMin.z) / md));
      return hXY * blend.z + hXZ * blend.y + hYZ * blend.x;

    } else {
      // Flip U based on normal sign so opposite faces show correct (non-mirrored) text.
      float yzU = (pos.y - boundsMin.y) / md;
      if (projN.x < 0.0) yzU = -yzU;
      float xzU = (pos.x - boundsMin.x) / md;
      if (projN.y > 0.0) xzU = -xzU;
      float xyU = (pos.x - boundsMin.x) / md;
      if (projN.z < 0.0) xyU = -xyU;
      float hYZ = sampleMap(vec2(yzU, (pos.z - boundsMin.z) / md));
      float hXZ = sampleMap(vec2(xzU, (pos.z - boundsMin.z) / md));
      float hXY = sampleMap(vec2(xyU, (pos.y - boundsMin.y) / md));
      vec3 bN = blendN;
      vec3 absFaceN = abs(projN);
      float facePrimary = max(absFaceN.x, max(absFaceN.y, absFaceN.z));
      float faceSecondary = absFaceN.x + absFaceN.y + absFaceN.z - facePrimary
                          - min(absFaceN.x, min(absFaceN.y, absFaceN.z));
      if (facePrimary - faceSecondary <= CUBIC_AXIS_EPSILON) bN = projN;
      vec3 wts = cubicBlendWeights(bN);
      return hYZ * wts.x + hXZ * wts.y + hXY * wts.z;
    }
  }
`;

const vertexShader = /* glsl */`
  precision highp float;
  #define STAGE_VERTEX
  ${sharedGLSL}

  attribute vec3  smoothNormal;
  attribute vec3  faceNormal;
  attribute float faceMask;
  attribute float boundaryFalloffAttr;
  attribute float boundaryMaskTypeAttr;
  attribute float zoneIndex;       // per-face texture-zone slot (0 = none)
  varying   float vZone;           // forwarded to fragment (constant per face)

  varying vec3  vModelPos;    // ORIGINAL model-space position → UV computation in fragment
  varying vec3  vModelNormal; // model-space face normal       → stable UV blending
  varying vec3  vViewPos;     // view-space position (possibly displaced) → TBN & specular
  varying vec3  vNormal;      // view-space normal → lighting
  varying vec3  vSmoothNormal; // view-space smooth normal → smooth shading on masked faces
  varying float vFaceMask;    // combined mask (angle + user exclusion + boundary falloff)
  varying float vUserMask;    // raw user-exclusion mask (0 = user-excluded, 1 = included)
  varying float vMaskType;    // boundary mask type (0 = user mask, 1 = angle mask)
  varying vec3  vBuildAxis;   // view-space print build axis (model +Z) → layer-line shading
  varying float vBuildCoord;  // model-space height along build axis → layer-line phase

  void main() {
    vec3 safeN = length(normal) > 1e-6 ? normalize(normal) : vec3(0.0, 0.0, 1.0);
    // Use the true geometric face normal for angle masking so that
    // smooth/interpolated normals from subdivision don't cause mask bleeding.
    vec3 fN = length(faceNormal) > 1e-6 ? normalize(faceNormal) : safeN;
    vec3 pos = position;
    gZone = int(zoneIndex + 0.5);
    vZone = zoneIndex;

    // Surface angle masking — hard per-face cutoff using flat face normal
    float surfaceAngle = degrees(acos(clamp(abs(fN.z), 0.0, 1.0)));
    float angleMask = 1.0;
    if (fN.z <  0.0 && bottomAngleLimit >= 1.0)
      angleMask = min(angleMask, surfaceAngle > bottomAngleLimit ? 1.0 : 0.0);
    if (fN.z >= 0.0 && topAngleLimit >= 1.0)
      angleMask = min(angleMask, surfaceAngle > topAngleLimit ? 1.0 : 0.0);
    float totalMask = angleMask * faceMask * boundaryFalloffAttr;
    vFaceMask = totalMask;
    vUserMask = faceMask;
    vMaskType = boundaryMaskTypeAttr;

    if (useDisplacement == 1) {
      float h = computeHeightAtPoint(position, safeN, safeN);
      if (symmetricDisplacement == 1) h = h - 0.5;
      h *= totalMask;

      // Displace along smooth normal so all copies of the same position
      // arrive at the same point (watertight, no cracks).
      vec3 sN = length(smoothNormal) > 1e-6 ? normalize(smoothNormal) : safeN;
      pos = position + sN * h * amplitude;
      // Overhang protection: never move a vertex below its original Z.
      if (noDownwardZ == 1 && pos.z < position.z) pos.z = position.z;
    }

    // Always pass the ORIGINAL position for UV computation in the fragment shader.
    vModelPos    = position;
    vModelNormal = fN;
    vec4 mvPos   = modelViewMatrix * vec4(pos, 1.0);
    vViewPos     = mvPos.xyz;
    vNormal      = normalize(normalMatrix * fN);
    vec3 sN = length(smoothNormal) > 1e-6 ? normalize(smoothNormal) : safeN;
    vSmoothNormal = normalize(normalMatrix * sN);
    vBuildAxis   = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));
    vBuildCoord  = pos.z; // displaced model-space Z when displacement is active
    gl_Position  = projectionMatrix * mvPos;
  }
`;

const fragmentShader = /* glsl */`
  precision highp float;
  ${sharedGLSL}

  uniform sampler2D boundaryEdgeTex;
  uniform int       boundaryEdgeCount;
  uniform float     boundaryEdgeTexWidth;
  uniform float     boundaryFalloffDist;

  // Filament appearance
  uniform vec3      filamentColor;
  uniform float     specStrength;
  uniform float     shininess;
  uniform float     sheen;
  uniform float     metallic;
  uniform float     ambientLevel;

  // Print layer-line simulation
  uniform float     layerHeight;    // mm; spacing between simulated layers
  uniform float     layerStrength;  // 0 = off; normal-tilt amplitude of the ridges

  varying vec3  vModelPos;
  varying vec3  vModelNormal;
  varying vec3  vViewPos;
  varying vec3  vNormal;
  varying vec3  vSmoothNormal;
  varying float vFaceMask;
  varying float vUserMask;
  varying float vMaskType;
  varying vec3  vBuildAxis;
  varying float vBuildCoord;
  varying float vZone;

  // Fragment-only wrapper: compute face-stable projection normal via dFdx
  // then delegate to the shared height function.
  float getHeight() {
    vec3 _dpx = dFdx(vModelPos);
    vec3 _dpy = dFdy(vModelPos);
    vec3 _fN  = cross(_dpx, _dpy);
    vec3 PN   = length(_fN) > 1e-10 ? normalize(_fN) : vModelNormal;
    return computeHeightAtPoint(vModelPos, PN, vModelNormal);
  }

  // Filament shading: a Blinn-Phong base whose highlight tightness, strength,
  // grazing-angle sheen and metallic tint are driven by the active filament
  // preset. n = shading normal, v = view dir, both view-space and normalized.
  vec3 shadeFilament(vec3 base, vec3 n, vec3 v, vec3 L1, vec3 L2,
                     float diff1, float diff2) {
    vec3  H1   = normalize(L1 + v);
    float spec = pow(max(dot(n, H1), 0.0), shininess) * specStrength;
    // Metals tint the highlight toward the base colour and damp diffuse.
    vec3  specColor = mix(vec3(1.0), base, metallic);
    float diffScale = mix(1.0, 0.45, metallic);
    // Fresnel rim glow — gives silk / translucent finishes their luminous edge.
    float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
    return base * ambientLevel
         + base * diff1 * vec3(1.00, 0.96, 0.88) * 0.55 * diffScale
         + base * diff2 * vec3(0.80, 0.60, 0.50) * 0.15 * diffScale
         + specColor * spec
         + base * fres * sheen;
  }

  void main() {
    gZone = int(vZone + 0.5);
    // Flip normal for back faces so flipped-winding geometry still lights correctly.
    vec3 N = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    float h = getHeight();
    if (symmetricDisplacement == 1) h = h - 0.5;

    // ── Bump mapping via screen-space height derivatives ──────────────────
    // Compute derivatives on the RAW (unmasked) height so that screen-space
    // 2×2 pixel quads spanning masked/unmasked boundaries don't produce
    // large derivative spikes that bleed bump artifacts across the edge.
    float dhx = dFdx(h);
    float dhy = dFdy(h);

    // ── Combined mask (angle + user exclusion) from vertex shader ────────
    float maskBlend = vFaceMask;

    // Per-fragment boundary falloff for bump-only mode.  On coarse meshes the
    // vertex attribute cannot produce a gradient (too few vertices), so we
    // compute the distance from each pixel to the nearest boundary edge.
    if (useDisplacement == 0 && boundaryFalloffDist > 0.001 && boundaryEdgeCount > 0) {
      float minDist = boundaryFalloffDist;
      for (int i = 0; i < 64; i++) {
        if (i >= boundaryEdgeCount) break;
        float uA = (float(i * 2) + 0.5) / boundaryEdgeTexWidth;
        float uB = (float(i * 2 + 1) + 0.5) / boundaryEdgeTexWidth;
        vec3 ea = texture2D(boundaryEdgeTex, vec2(uA, 0.5)).xyz;
        vec3 eb = texture2D(boundaryEdgeTex, vec2(uB, 0.5)).xyz;
        vec3 ab = eb - ea;
        float abLen2 = dot(ab, ab);
        float t = clamp(dot(vModelPos - ea, ab) / max(abLen2, 1e-10), 0.0, 1.0);
        float d = length(vModelPos - (ea + t * ab));
        if (d < minDist) { minDist = d; if (d < 1e-4) break; }
      }
      maskBlend *= clamp(minDist / boundaryFalloffDist, 0.0, 1.0);
    }

    h *= maskBlend;
    dhx *= maskBlend;
    dhy *= maskBlend;

    vec3 dp1 = dFdx(vViewPos);
    vec3 dp2 = dFdy(vViewPos);

    vec3 T = dp1 - dot(dp1, N) * N;
    vec3 B = dp2 - dot(dp2, N) * N;
    float lenT = length(T);
    float lenB = length(B);
    T = lenT > 1e-5 ? T / lenT : vec3(1.0, 0.0, 0.0);
    B = lenB > 1e-5 ? B / lenB : vec3(0.0, 1.0, 0.0);

    // When vertex displacement is active, reduce bump strength: the macro shape
    // is already physical; bump only adds sub-vertex fine detail.
    float posScale = max(length(dp1) + length(dp2), 1e-6);
    float bumpStr  = useDisplacement == 1
      ? amplitude * 2.0 / posScale
      : amplitude * 6.0 / posScale;

    vec3 bumpVec = N - bumpStr * (dhx * T + dhy * B);
    vec3 bumpN = length(bumpVec) > 1e-6 ? normalize(bumpVec) : N;

    // On fully masked faces the bump derivatives are zero, so bumpN falls
    // back to the flat face normal → faceted/static look.  Blend toward
    // the smooth interpolated normal so masked areas get smooth shading.
    vec3 smoothN = normalize(vSmoothNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    bumpN = mix(smoothN, bumpN, maskBlend);

    // ── Print layer-line simulation ───────────────────────────────────────
    // Horizontal ridges along the build axis (model +Z), spaced by layerHeight.
    // Strongest on near-vertical walls (where FDM layers are visible) and
    // absent on flat top/bottom faces. A screen-space fade kills moiré when the
    // layers become sub-pixel.
    if (layerStrength > 0.0 && layerHeight > 1e-4) {
      vec3 axis = normalize(vBuildAxis);
      // Up-slope tangent on the surface: direction of increasing build height.
      vec3 tUp = axis - dot(axis, bumpN) * bumpN;
      float wall = length(tUp);                 // 0 = flat face, 1 = vertical wall
      if (wall > 1e-3) {
        tUp /= wall;
        float phase = vBuildCoord / layerHeight;
        float slope = sin(phase * TWO_PI);      // ridge cross-section derivative
        float aa = 1.0 - smoothstep(0.30, 0.50, fwidth(phase));
        bumpN = normalize(bumpN - tUp * slope * layerStrength * wall * aa);
      }
    }

    // ── Shading ───────────────────────────────────────────────────────────
    // The whole model uses the filament colour + finish. Where there is no
    // textured zone (maskBlend 0) the bump is already zero, so the surface
    // simply reads as smooth filament. Zone highlighting in the builder is
    // drawn as separate coloured overlays, not tinted here.
    vec3 L1 = normalize(vec3( 0.5,  0.8,  1.0));
    vec3 L2 = normalize(vec3(-0.5, -0.2, -0.6));
    vec3 V  = normalize(-vViewPos);

    float diff1 = max(dot(bumpN, L1), 0.0);
    float diff2 = max(dot(bumpN, L2), 0.0) * 0.35;

    vec3 color = shadeFilament(filamentColor, bumpN, V, L1, L2, diff1, diff2);

    gl_FragColor = vec4(color, 1.0);
  }
`;

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Create a ShaderMaterial for the displacement preview.
 * @param {THREE.Texture|null} displacementTexture
 * @param {object} settings  – { mappingMode, scaleU, scaleV, amplitude, offsetU, offsetV, bounds }
 */
export function createPreviewMaterial(displacementTexture, settings) {
  const mat = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: buildUniforms(displacementTexture, settings),
    side: THREE.DoubleSide,
  });
  return mat;
}

/**
 * Update existing ShaderMaterial uniforms in-place (no recreate).
 */
export function updateMaterial(material, displacementTexture, settings) {
  const u = material.uniforms;
  if (displacementTexture && u.displacementMap.value !== displacementTexture) {
    u.displacementMap.value = displacementTexture;
  }
  u.mappingMode.value   = settings.mappingMode;
  u.scaleUV.value.set(settings.scaleU, settings.scaleV);
  u.amplitude.value     = settings.amplitude;
  u.offsetUV.value.set(settings.offsetU, settings.offsetV);
  u.rotation.value      = (settings.rotation ?? 0) * Math.PI / 180;
  if (settings.bounds) {
    u.boundsMin.value.copy(settings.bounds.min);
    u.boundsSize.value.copy(settings.bounds.size);
    u.boundsCenter.value.copy(settings.bounds.center);
    const cx = settings.cylinderCenterX ?? settings.bounds.center.x;
    const cy = settings.cylinderCenterY ?? settings.bounds.center.y;
    const cr = settings.cylinderRadius
      ?? Math.max(settings.bounds.size.x, settings.bounds.size.y) * 0.5;
    u.cylinderCenter.value.set(cx, cy);
    u.cylinderRadius.value = cr;
  }
  u.bottomAngleLimit.value = settings.bottomAngleLimit ?? 5.0;
  u.topAngleLimit.value    = settings.topAngleLimit    ?? 0.0;
  u.mappingBlend.value            = settings.mappingBlend            ?? 0.0;
  u.seamBandWidth.value           = settings.seamBandWidth           ?? 0.35;
  u.capAngle.value                = settings.capAngle                ?? 20.0;
  u.symmetricDisplacement.value   = settings.symmetricDisplacement   ? 1 : 0;
  u.noDownwardZ.value             = settings.noDownwardZ             ? 1 : 0;
  u.useDisplacement.value         = settings.useDisplacement         ? 1 : 0;
  u.textureAspect.value.set(settings.textureAspectU ?? 1, settings.textureAspectV ?? 1);
  u.boundaryFalloffDist.value       = settings.boundaryFalloff           ?? 0.0;

  const f = resolveFilament(settings);
  u.filamentColor.value.copy(f.color);
  u.specStrength.value = f.specStrength;
  u.shininess.value    = f.shininess;
  u.sheen.value        = f.sheen;
  u.metallic.value     = f.metallic;
  u.ambientLevel.value = f.ambientLevel;
  u.layerHeight.value   = settings.layerHeight ?? 0.2;
  u.layerStrength.value = resolveLayerStrength(settings);
  u.dispLod.value       = resolveDispLod(settings, displacementTexture || u.displacementMap.value);

  const zm = buildZoneMaps(settings, u.displacementMap.value);
  u.zoneMaps.value = zm.array;
  u.zoneCount.value = zm.count;
}

// ── Internal ──────────────────────────────────────────────────────────────────

function buildUniforms(tex, settings) {
  const b = settings.bounds || {
    min:    new THREE.Vector3(),
    size:   new THREE.Vector3(1, 1, 1),
    center: new THREE.Vector3(),
  };
  const f = resolveFilament(settings);
  const fallbackTex = tex || createFallbackTexture();
  const zm = buildZoneMaps(settings, fallbackTex);
  return {
    displacementMap: { value: fallbackTex },
    zoneMaps:        { value: zm.array },
    zoneCount:       { value: zm.count },
    dispLod:         { value: resolveDispLod(settings, tex) },
    mappingMode:     { value: settings.mappingMode ?? MODE_TRIPLANAR },
    scaleUV:         { value: new THREE.Vector2(settings.scaleU ?? 1, settings.scaleV ?? 1) },
    amplitude:       { value: settings.amplitude ?? 1.0 },
    offsetUV:        { value: new THREE.Vector2(settings.offsetU ?? 0, settings.offsetV ?? 0) },
    rotation:        { value: ((settings.rotation ?? 0) * Math.PI / 180) },
    boundsMin:        { value: b.min.clone() },
    boundsSize:       { value: b.size.clone() },
    boundsCenter:     { value: b.center.clone() },
    cylinderCenter:   { value: new THREE.Vector2(
                          settings.cylinderCenterX ?? b.center.x,
                          settings.cylinderCenterY ?? b.center.y) },
    cylinderRadius:   { value: settings.cylinderRadius
                          ?? Math.max(b.size.x, b.size.y) * 0.5 },
    bottomAngleLimit: { value: settings.bottomAngleLimit ?? 5.0 },
    topAngleLimit:    { value: settings.topAngleLimit    ?? 0.0 },
    mappingBlend:             { value: settings.mappingBlend            ?? 0.0 },
    seamBandWidth:            { value: settings.seamBandWidth            ?? 0.35 },
    capAngle:                 { value: settings.capAngle                 ?? 20.0 },
    symmetricDisplacement:    { value: settings.symmetricDisplacement   ? 1 : 0 },
    noDownwardZ:              { value: settings.noDownwardZ             ? 1 : 0 },
    useDisplacement:          { value: settings.useDisplacement         ? 1 : 0 },
    textureAspect:            { value: new THREE.Vector2(settings.textureAspectU ?? 1, settings.textureAspectV ?? 1) },
    boundaryEdgeTex:          { value: createFallbackDataTexture() },
    boundaryEdgeCount:        { value: 0 },
    boundaryEdgeTexWidth:     { value: 1.0 },
    boundaryFalloffDist:        { value: settings.boundaryFalloff ?? 0.0 },
    filamentColor:    { value: f.color },
    specStrength:     { value: f.specStrength },
    shininess:        { value: f.shininess },
    sheen:            { value: f.sheen },
    metallic:         { value: f.metallic },
    ambientLevel:     { value: f.ambientLevel },
    layerHeight:      { value: settings.layerHeight ?? 0.2 },
    layerStrength:    { value: resolveLayerStrength(settings) },
  };
}

function createFallbackTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 4, 4);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function createFallbackDataTexture() {
  const data = new Float32Array(4);
  const t = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}
