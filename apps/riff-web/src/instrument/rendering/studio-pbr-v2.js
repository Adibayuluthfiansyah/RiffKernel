import { normParam, startDialDrag } from "../shared/parameter.js";
export { normParam, denormParam } from "../shared/parameter.js";
// RiffKernel Physical Tone Engine V2 — Grounded Studio WebGL2 PBR Engine
// Upgrades over V1:
// 1. Grounded Studio Plinth / Floor with directional shadow + contact AO + studio light pool (zero black void!)
// 2. Dual-lobe Clearcoat + Micro-roughness surface breakup + 4-softbox studio HDR IBL
// 3. Full 3D Amplifier Head + Matched 2x12 Speaker Cabinet Stack assembly mode ("stack")
// 4. Fine-grain Levant Tolex + anisotropic silkscreen filtering + lazy cached textures
// 5. Scroll-driven camera choreography + direct 3D knob/voicing/footswitch picking + strict on-demand RAF

import {
  createBeveledBox,
  createDomedLens,
  createHandleStrap,
  createHexNut,
  createMachinedCylinder,
  createPlane,
} from "../models/geometry-v2.js";
import { getThemedSpec, hexToLinearRgb, STUDIO_ENVIRONMENTS } from "../materials/hardware-v2.js";
import {
  generateBrushedMetalNormal,
  generateFaceplateCanvas,
  generateFineTolexNormal,
  generateGrilleTextures,
  generateKnurlNormal,
  generatePowderCoatNormal,
} from "../materials/pbr-textures-v2.js";

function mat4Identity() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; }
function mat4Multiply(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}
function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad * 0.5), nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f; m[10] = (far + near) * nf; m[11] = -1; m[14] = 2 * far * near * nf;
  return m;
}
function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1; zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1; xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[4] = xy; m[5] = yy; m[6] = zy; m[8] = xz; m[9] = yz; m[10] = zz;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}
function mat4TRS(pos, rot = [0, 0, 0], scale = [1, 1, 1]) {
  const [rx, ry, rz] = rot;
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
  const m = new Float32Array(16);
  m[0] = (cy * cz + sy * sx * sz) * scale[0];
  m[1] = (cx * sz) * scale[0];
  m[2] = (-sy * cz + cy * sx * sz) * scale[0];
  m[4] = (-cy * sz + sy * sx * cz) * scale[1];
  m[5] = (cx * cz) * scale[1];
  m[6] = (sy * sz + cy * sx * cz) * scale[1];
  m[8] = (sy * cx) * scale[2];
  m[9] = (-sx) * scale[2];
  m[10] = (cy * cx) * scale[2];
  m[12] = pos[0]; m[13] = pos[1]; m[14] = pos[2]; m[15] = 1;
  return m;
}
function projectPoint(pt, vp, w, h) {
  const x = vp[0] * pt[0] + vp[4] * pt[1] + vp[8] * pt[2] + vp[12];
  const y = vp[1] * pt[0] + vp[5] * pt[1] + vp[9] * pt[2] + vp[13];
  const cw = vp[3] * pt[0] + vp[7] * pt[1] + vp[11] * pt[2] + vp[15];
  if (cw <= 0.001) return null;
  return { x: ((x / cw) * 0.5 + 0.5) * w, y: (0.5 - (y / cw) * 0.5) * h };
}

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;

uniform mat4 uModel;
uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(uModel) * aNorm);
  vUv = aUv;
  gl_Position = uViewProj * wp;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;

uniform vec3 uCamPos;
uniform vec3 uBaseColor;
uniform float uMetalness;
uniform float uRoughness;
uniform float uClearcoat;
uniform vec3 uEmissive;
uniform float uUseAlbedoMap;
uniform float uUseNormalMap;
uniform float uNormalStrength;
uniform float uUvScale;
uniform float uFloorMode; // 0=hardware, 1=studio floor bench, 2=contact shadow quad
uniform vec2 uFootprint;

uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uRimDir;
uniform vec3 uRimColor;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform vec3 uEnvTint;
uniform vec3 uFloorColor;
uniform float uFloorRough;

uniform vec3 uLedPos;
uniform vec3 uLedColor;
uniform float uLedPower;

uniform sampler2D uAlbedoMap;
uniform sampler2D uNormalMap;

out vec4 fragColor;
const float PI = 3.14159265359;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float microNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

vec3 perturbNormal(vec3 N, vec3 p, vec2 uv, vec3 mapN) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
  return normalize(mat3(T * invmax, B * invmax, N) * mapN);
}

float D_GGX(float NdotH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-6);
}
float G_SchlickGGX(float NdotV, float rough) {
  float r = rough + 1.0;
  float k = (r * r) / 8.0;
  return NdotV / (NdotV * (1.0 - k) + k + 1e-6);
}
vec3 F_Schlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 evalLight(vec3 N, vec3 V, vec3 L, vec3 radiance, vec3 albedo, float metal, float rough, float clearcoat, vec3 F0) {
  vec3 H = normalize(V + L);
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);

  float D = D_GGX(NdotH, rough);
  float G = G_SchlickGGX(NdotV, rough) * G_SchlickGGX(NdotL, rough);
  vec3 F = F_Schlick(HdotV, F0);
  vec3 spec = (D * G * F) / (4.0 * NdotV * NdotL + 0.0005);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metal);

  // Secondary clearcoat specular lobe (lacquered powder-coat, satin Tolex, domed glass)
  float Dc = D_GGX(NdotH, 0.14);
  float Fc = 0.04 + 0.96 * pow(1.0 - HdotV, 5.0);
  vec3 coat = vec3(Dc * Fc * 0.22 * clearcoat);

  return (kD * albedo / PI + spec + coat) * radiance * NdotL;
}

vec3 studioEnv(vec3 R, float rough) {
  float y = R.y;
  // Architectural studio room gradient (warm floor bounce -> dark acoustic wall -> softbox ceiling)
  vec3 base = mix(uFloorColor * 1.4, vec3(0.13, 0.135, 0.15), smoothstep(-0.35, 0.78, y));
  float overhead = smoothstep(0.60 - rough * 0.32, 0.94, dot(R, normalize(vec3(0.32, 0.88, 0.34))));
  float keyBank = smoothstep(0.68 - rough * 0.30, 0.95, dot(R, normalize(vec3(0.76, 0.54, 0.36))));
  float rimStrip = smoothstep(0.64 - rough * 0.32, 0.93, dot(R, normalize(vec3(-0.78, 0.52, -0.35))));
  float frontFill = smoothstep(0.76 - rough * 0.30, 0.96, dot(R, normalize(vec3(-0.18, 0.32, 0.92))));
  vec3 env = base
    + vec3(1.42, 1.32, 1.20) * overhead * (1.12 - rough * 0.62)
    + vec3(1.15, 0.98, 0.80) * keyBank * (1.0 - rough * 0.55)
    + vec3(0.74, 0.90, 1.18) * rimStrip * (1.08 - rough * 0.52)
    + vec3(0.54, 0.57, 0.62) * frontFill * (0.88 - rough * 0.48);
  return env * uEnvTint;
}

void main() {
  // Grounded studio bench floor plane — dissolves seamlessly to 0 alpha well before canvas edge!
  if (uFloorMode > 0.5 && uFloorMode < 1.5) {
    vec2 p = vWorldPos.xz;
    float radial = length(p * vec2(0.38, 0.46));
    float fade = pow(smoothstep(0.84, 0.08, radial), 2.1);
    if (fade <= 0.002) discard;

    // Subtle bench grain & studio overhead spotlight pool
    float grain = microNoise(p * 18.0) * 0.04 + microNoise(p * vec2(3.5, 42.0)) * 0.035;
    vec3 N = normalize(vec3((grain - 0.035) * 0.35, 1.0, (grain - 0.035) * 0.25));
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 R = reflect(-V, N);
    float NdotV = max(dot(N, V), 0.0);
    float fres = 0.04 + 0.96 * pow(1.0 - NdotV, 5.0);

    vec3 bench = uFloorColor + vec3(grain * 0.24);
    float keySpot = smoothstep(1.05, 0.0, length((p - vec2(0.2, 0.2)) * vec2(0.18, 0.22)));
    vec3 lit = bench * (0.45 + 0.85 * keySpot) + studioEnv(R, uFloorRough) * fres * (0.35 + 0.45 * keySpot);

    // Analytical soft contact AO + directional cast shadow under hardware footprint
    vec2 q = abs(p) - uFootprint * 0.46;
    float dBox = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float contactAO = smoothstep(-0.08, 0.42, dBox);

    vec2 qCast = abs(p - vec2(-0.34, -0.26)) - uFootprint * 0.48;
    float dCast = length(max(qCast, 0.0)) + min(max(qCast.x, qCast.y), 0.0);
    float castSh = smoothstep(-0.12, 0.85, dCast);

    float shadowFactor = mix(0.14, 1.0, contactAO) * mix(0.42, 1.0, castSh);
    vec3 col = lit * shadowFactor;

    // Subtle LED reflection tint on the studio bench in front of hardware
    if (uLedPower > 0.05) {
      float lDist = length(vWorldPos - uLedPos);
      col += uLedColor * (uLedPower * 0.06 / (1.0 + lDist * lDist * 4.0));
    }

    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(col, fade * 0.96);
    return;
  }

  // Soft shadow strip between stacked Amp Head & Cabinet
  if (uFloorMode > 1.5) {
    vec2 p = vUv * 2.0 - 1.0;
    float a = smoothstep(0.95, 0.25, max(abs(p.x), abs(p.y))) * 0.72;
    fragColor = vec4(0.01, 0.01, 0.012, a);
    return;
  }

  vec2 uv = vUv * uUvScale;
  vec3 albedo = uBaseColor;
  if (uUseAlbedoMap > 0.5) {
    albedo = pow(texture(uAlbedoMap, vUv).rgb, vec3(2.2));
  }

  vec3 N = normalize(vNormal);
  // Triplanar world-space UV for procedural body finishes (zero UV stretching/banding on top Tolex!)
  vec2 normUv = uv;
  if (uUseAlbedoMap < 0.5 && uUvScale > 1.5) {
    vec3 an = abs(N);
    if (an.y >= an.x && an.y >= an.z) normUv = vWorldPos.xz * (uUvScale * 0.45);
    else if (an.x >= an.z) normUv = vWorldPos.zy * (uUvScale * 0.45);
    else normUv = vWorldPos.xy * (uUvScale * 0.45);
  }
  if (uUseNormalMap > 0.5) {
    vec3 mapN = texture(uNormalMap, normUv).xyz * 2.0 - 1.0;
    mapN.xy *= uNormalStrength;
    N = perturbNormal(N, vWorldPos, normUv, normalize(mapN));
  }

  // Subtle organic micro-roughness breakup so surfaces never read like uniform CGI plastic
  float roughBreakup = (microNoise(vWorldPos.xz * 14.0 + vWorldPos.xy * 11.0) - 0.5) * 0.08;
  float rough = clamp(uRoughness + roughBreakup, 0.05, 0.97);

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 F0 = mix(vec3(0.04), albedo, uMetalness);

  vec3 Lo = vec3(0.0);
  Lo += evalLight(N, V, normalize(uKeyDir), uKeyColor, albedo, uMetalness, rough, uClearcoat, F0);
  Lo += evalLight(N, V, normalize(uRimDir), uRimColor, albedo, uMetalness, rough, uClearcoat, F0);
  Lo += evalLight(N, V, normalize(uFillDir), uFillColor, albedo, uMetalness, rough, uClearcoat, F0);

  if (uLedPower > 0.01) {
    vec3 lVec = uLedPos - vWorldPos;
    float dist = length(lVec);
    float atten = uLedPower / (1.0 + dist * dist * 15.0);
    Lo += evalLight(N, V, lVec / (dist + 1e-5), uLedColor * atten, albedo, uMetalness, rough, uClearcoat, F0);
  }

  vec3 R = reflect(-V, N);
  float NdotV = max(dot(N, V), 0.0);
  vec3 F = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - NdotV, 5.0);
  vec3 kD = (1.0 - F) * (1.0 - uMetalness);
  vec3 irradiance = studioEnv(N, 0.86) * 0.58;
  vec3 prefiltered = studioEnv(R, rough);
  vec3 coatEnv = studioEnv(R, 0.14) * (0.04 + 0.96 * pow(1.0 - NdotV, 5.0)) * uClearcoat * 0.32;
  float benchAO = smoothstep(-0.35, 0.45, vWorldPos.y + 0.32);
  vec3 ambient = (kD * irradiance * albedo + F * prefiltered * (1.0 - rough * 0.40) + coatEnv) * mix(0.68, 1.0, benchAO);

  vec3 color = ambient + Lo + uEmissive;
  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(color, 1.0);
}
`;

export class StudioStage3DV2 {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.envId = options.envId || "signature";
    this.disposed = false;
    this.contextLost = false;
    this.rafId = 0;

    this.yaw = options.yaw ?? 0.30;
    this.pitch = options.pitch ?? 0.24;
    this.distance = options.distance ?? 5.6;
    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
    this.targetDistance = this.distance;
    this.lookTarget = [0, 0, 0];
    this.targetLook = [0, 0, 0];

    this.footswitchPress = 0;
    this.targetFootswitchPress = 0;
    this.hitTargets = [];
    this.activeDrag = null;

    // Supports single device OR full "stack" (Amp Head + 2x12 Cabinet together!)
    this.mode = "device"; // "device" | "stack"
    this.effect = null;
    this.stage = null;
    this.cabEffect = null;
    this.cabStage = null;
    this.dry = false;
    this.spec = null;
    this.cabSpec = null;

    this.faceplateTex = null;
    this.grilleTex = null;
    this.grilleNorm = null;
    this.cachedFaceKey = "";
    this.cachedGrilleKey = "";

    this.gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    if (!this.gl) {
      this.contextLost = true;
      options.onFallback?.("WebGL2 unavailable — switched to procedural 2D hardware view.");
      return;
    }

    this._initGL();
    this._bindEvents();
  }

  _initGL() {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "Shader error");
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "Link error");
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.prog = prog;

    this.u = {};
    for (const name of [
      "uModel", "uViewProj", "uCamPos", "uBaseColor", "uMetalness", "uRoughness", "uClearcoat",
      "uEmissive", "uUseAlbedoMap", "uUseNormalMap", "uNormalStrength", "uUvScale", "uFloorMode",
      "uFootprint", "uKeyDir", "uKeyColor", "uRimDir", "uRimColor", "uFillDir", "uFillColor",
      "uEnvTint", "uFloorColor", "uFloorRough", "uLedPos", "uLedColor", "uLedPower", "uAlbedoMap", "uNormalMap",
    ]) {
      this.u[name] = gl.getUniformLocation(prog, name);
    }

    this.anisoExt = gl.getExtension("EXT_texture_filter_anisotropic") ||
      gl.getExtension("MOZ_EXT_texture_filter_anisotropic") ||
      gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
    this.maxAniso = this.anisoExt ? Math.min(8, gl.getParameter(this.anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;

    this.normalMaps = {};
    this._normalGenerators = {
      powder_coat: () => generatePowderCoatNormal(128),
      brushed_metal: () => generateBrushedMetalNormal(128),
      anodized: () => generateBrushedMetalNormal(128),
      knurl: () => generateKnurlNormal(128),
      tolex: () => generateFineTolexNormal(128),
    };

    this.meshes = {
      plane: this._uploadMesh(createPlane(1, 1)),
      knobCyl: this._uploadMesh(createMachinedCylinder(1.0, 0.90, 1.0, 48, 0.08)),
      knobSkirt: this._uploadMesh(createMachinedCylinder(1.16, 1.02, 0.28, 48, 0.04)),
      knobShaft: this._uploadMesh(createMachinedCylinder(0.32, 0.32, 0.45, 24, 0.02)),
      knobPointer: this._uploadMesh(createBeveledBox(0.16, 0.14, 0.72, 0.03, 2)),
      hexNut: this._uploadMesh(createHexNut(1.0, 0.35)),
      washer: this._uploadMesh(createMachinedCylinder(1.18, 1.18, 0.09, 44, 0.025)),
      plunger: this._uploadMesh(createMachinedCylinder(0.60, 0.56, 0.85, 40, 0.08)),
      bushing: this._uploadMesh(createMachinedCylinder(0.76, 0.76, 0.42, 32, 0.03)),
      ledBezel: this._uploadMesh(createMachinedCylinder(1.0, 0.82, 0.52, 32, 0.06)),
      ledDome: this._uploadMesh(createDomedLens(0.72, 0.65, 12, 32)),
      screwHead: this._uploadMesh(createMachinedCylinder(1.0, 0.96, 0.22, 24, 0.04)),
      cornerCap: this._uploadMesh(createBeveledBox(0.24, 0.24, 0.24, 0.05, 3)),
      handleStrap: this._uploadMesh(createHandleStrap(1.18, 0.22, 0.17, 0.055, 22)),
      toggleBat: this._uploadMesh(createMachinedCylinder(0.06, 0.11, 0.46, 24, 0.03)),
      jackBarrel: this._uploadMesh(createMachinedCylinder(0.13, 0.13, 0.16, 32, 0.02)),
    };
    this.bodyMeshCache = new Map();

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  _uploadMesh(geo) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const bindBuf = (loc, data, size) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return buf;
    };
    const pBuf = bindBuf(0, geo.positions, 3);
    const nBuf = bindBuf(1, geo.normals, 3);
    const uBuf = bindBuf(2, geo.uvs, 2);
    const iBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: geo.indices.length, bufs: [pBuf, nBuf, uBuf, iBuf] };
  }

  _uploadBytesTexture({ data, size }) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  _getNormalMap(kind) {
    const key = this._normalGenerators[kind] ? kind : "powder_coat";
    if (!this.normalMaps[key]) this.normalMaps[key] = this._uploadBytesTexture(this._normalGenerators[key]());
    return this.normalMaps[key];
  }

  _uploadCanvasTexture(canvas) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (this.anisoExt && this.maxAniso > 1) {
      gl.texParameterf(gl.TEXTURE_2D, this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, this.maxAniso);
    }
    return tex;
  }

  _getBodyMesh(spec) {
    const key = `${spec.dims.join(",")}:${spec.bevel}`;
    if (!this.bodyMeshCache.has(key)) {
      this.bodyMeshCache.set(key, this._uploadMesh(createBeveledBox(spec.dims[0], spec.dims[1], spec.dims[2], spec.bevel, 5)));
    }
    return this.bodyMeshCache.get(key);
  }

  _ensureTextures() {
    if (!this.gl || this.contextLost || !this.spec || !this.effect) return;
    const fKey = `${this.effect.id}:${this.envId}`;
    if (this.cachedFaceKey !== fKey) {
      if (this.faceplateTex) this.gl.deleteTexture(this.faceplateTex);
      this.faceplateTex = this._uploadCanvasTexture(generateFaceplateCanvas(this.spec, this.effect, this.envId));
      this.cachedFaceKey = fKey;
    }
    if (this.mode === "stack" || this.spec.form === "cabinet") {
      const gKey = this.envId;
      if (this.cachedGrilleKey !== gKey) {
        if (this.grilleTex) this.gl.deleteTexture(this.grilleTex);
        if (this.grilleNorm) this.gl.deleteTexture(this.grilleNorm);
        const [width, height] = (this.mode === "stack" ? this.cabSpec : this.spec).dims;
        const g = generateGrilleTextures(512, this.envId, width * 0.86 / (height * 0.84));
        this.grilleTex = this._uploadCanvasTexture(g.canvas);
        this.grilleNorm = this._uploadBytesTexture(g.normal);
        this.cachedGrilleKey = gKey;
      }
    }
  }

  setStack(ampEffect, ampStage, cabEffect, cabStage, envId = this.envId, dry = false, preserveCamera = false) {
    this.mode = "stack";
    this.effect = ampEffect;
    this.stage = ampStage;
    this.cabEffect = cabEffect;
    this.cabStage = cabStage;
    this.envId = envId;
    this.dry = dry;
    this.spec = getThemedSpec(ampEffect.id, envId);
    this.cabSpec = getThemedSpec(cabEffect.id, envId);
    this._ensureTextures();
    if (!preserveCamera) {
      this.targetYaw = 0.30;
      this.targetPitch = 0.16;
      this.targetDistance = 8.25;
      this.targetLook = [0, 0.28, 0];
      if (!this.options.smoothSwitch) {
        this.yaw = this.targetYaw; this.pitch = this.targetPitch;
        this.distance = this.targetDistance; this.lookTarget = [...this.targetLook];
      }
    }
    this.requestRender();
  }

  updateStage(stage) {
    if (stage.instance !== this.stage?.instance) return;
    this.stage = stage;
    this.requestRender();
  }

  setDevice(effect, stage, envId = this.envId, dry = false, preserveCamera = false) {
    this.mode = "device";
    this.effect = effect;
    this.stage = stage;
    this.envId = envId;
    this.dry = dry;
    this.spec = getThemedSpec(effect.id, envId);
    this._ensureTextures();
    if (!preserveCamera) {
      this.targetLook = [0, 0.02, 0];
      if (this.spec.form === "amp_head") {
        this.targetYaw = 0.24; this.targetPitch = 0.20; this.targetDistance = 5.05;
      } else if (this.spec.form === "cabinet") {
        this.targetYaw = 0.26; this.targetPitch = 0.16; this.targetDistance = 5.55;
      } else {
        this.targetYaw = 0.14; this.targetPitch = 0.72; this.targetDistance = 3.35;
      }
      if (!this.options.smoothSwitch) {
        this.yaw = this.targetYaw; this.pitch = this.targetPitch;
        this.distance = this.targetDistance; this.lookTarget = [...this.targetLook];
      }
    }
    this.requestRender();
  }

  setCamera(yaw, pitch, distance, look = [0, 0, 0], immediate = false) {
    this.targetYaw = yaw;
    this.targetPitch = pitch;
    this.targetDistance = distance;
    this.targetLook = [...look];
    if (immediate || this.options.smoothSwitch === false) {
      this.yaw = yaw; this.pitch = pitch; this.distance = distance; this.lookTarget = [...look];
    }
    this.requestRender();
  }

  setCameraPreset(preset) {
    if (this.mode === "stack") {
      if (preset === "macro") this.setCamera(0.32, 0.12, 3.35, [0.35, 1.05, 0.25]);
      else if (preset === "front") this.setCamera(0.0, 0.08, 7.6, [0, 0.28, 0]);
      else this.setCamera(0.30, 0.16, 8.25, [0, 0.28, 0]);
      return;
    }
    if (preset === "front") {
      this.setCamera(0.0, this.spec?.form === "amp_head" || this.spec?.form === "cabinet" ? 0.10 : 1.04,
        this.spec?.form === "amp_head" ? 4.35 : this.spec?.form === "cabinet" ? 4.9 : 3.05, [0, 0.02, 0]);
    } else if (preset === "macro") {
      this.setCamera(0.38, this.spec?.form === "amp_head" ? 0.16 : 0.45,
        this.spec?.form === "amp_head" ? 2.85 : 2.15, [0.15, 0.02, 0.12]);
    } else {
      this.setDevice(this.effect, this.stage, this.envId, this.dry, false);
    }
  }

  triggerFootswitchPulse() {
    this.footswitchPress = 1.0;
    this.targetFootswitchPress = 0.0;
    this.requestRender();
  }

  _bindEvents() {
    const c = this.canvas;
    this._onContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      this.options.onFallback?.("WebGL2 context lost — 2D hardware view active, audio unaffected.");
    };
    this._onContextRestored = () => {
      this.contextLost = false;
      this.cachedFaceKey = "";
      this.cachedGrilleKey = "";
      this._initGL();
      this._ensureTextures();
      this.requestRender();
    };
    c.addEventListener("webglcontextlost", this._onContextLost);
    c.addEventListener("webglcontextrestored", this._onContextRestored);

    this._onPointerDown = (e) => {
      if (this.activeDrag || e.button !== 0 || !this.effect || !this.stage) return;
      const rect = c.getBoundingClientRect();
      const px = e.clientX - rect.left, py = e.clientY - rect.top;
      let hit = null, bestDist = Infinity;
      for (const t of this.hitTargets) {
        const d = Math.hypot(px - t.x, py - t.y);
        if (d <= t.radius && d < bestDist) { bestDist = d; hit = t; }
      }
      if (hit?.kind === "footswitch") {
        this.triggerFootswitchPulse();
        this.options.onBypass?.();
        return;
      }
      if (hit?.kind === "voicing") {
        this.options.onParameter?.(0, (Math.round(this.stage.value) + 1) % 3);
        return;
      }
      if (hit?.kind === "knob") {
        e.preventDefault();
        c.setPointerCapture(e.pointerId);
        const param = this.effect.parameters[hit.paramIndex];
        const current = hit.paramIndex === 0 ? this.stage.value : this.stage.extra[hit.paramIndex - 1];
        this.activeDrag = { mode: "knob", pointerId: e.pointerId, paramIndex: hit.paramIndex, read: startDialDrag(param, current, e.clientY) };
        c.style.cursor = "ns-resize";
        return;
      }
      if (this.options.orbitEnabled === false) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      this.activeDrag = { mode: "orbit", pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, startYaw: this.targetYaw, startPitch: this.targetPitch };
      c.style.cursor = "grabbing";
    };

    this._onPointerMove = (e) => {
      if (!this.activeDrag || this.activeDrag.pointerId !== e.pointerId) {
        const rect = c.getBoundingClientRect();
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        const over = this.hitTargets.find((t) => Math.hypot(px - t.x, py - t.y) <= t.radius);
        c.style.cursor = over ? (over.kind === "knob" ? "ns-resize" : "pointer") : (this.options.orbitEnabled === false ? "default" : "grab");
        return;
      }
      if (this.activeDrag.mode === "knob") {
        this.options.onParameter?.(this.activeDrag.paramIndex, this.activeDrag.read(e));
      } else {
        this.targetYaw = Math.max(-1.15, Math.min(1.15, this.activeDrag.startYaw - (e.clientX - this.activeDrag.startX) * 0.008));
        this.targetPitch = Math.max(0.06, Math.min(1.36, this.activeDrag.startPitch + (e.clientY - this.activeDrag.startY) * 0.007));
        this.requestRender();
      }
    };

    this._onPointerUp = (e) => {
      if (this.activeDrag?.pointerId !== e.pointerId) return;
      this.activeDrag = null;
      c.style.cursor = this.options.orbitEnabled === false ? "default" : "grab";
    };

    c.addEventListener("pointerdown", this._onPointerDown);
    c.addEventListener("pointermove", this._onPointerMove);
    c.addEventListener("pointerup", this._onPointerUp);
    c.addEventListener("pointercancel", this._onPointerUp);
    c.addEventListener("lostpointercapture", this._onPointerUp);
  }

  requestRender() {
    if (this.disposed || this.contextLost || !this.gl) return;
    if (!this.rafId) this.rafId = requestAnimationFrame(() => this._tick());
  }

  _tick() {
    this.rafId = 0;
    if (this.disposed || this.contextLost || !this.gl) return;
    const now = performance.now();
    const elapsed = this.lastTick ? now - this.lastTick : 16;
    const lerp = this.options.smoothSwitch === false || elapsed > 95 ? 1 : 1 - Math.exp(-elapsed / 66);
    this.lastTick = now;
    let animating = false;
    const step = (cur, tgt) => {
      if (lerp === 1 || Math.abs(tgt - cur) < 0.0012) return tgt;
      animating = true;
      return cur + (tgt - cur) * lerp;
    };
    this.yaw = step(this.yaw, this.targetYaw);
    this.pitch = step(this.pitch, this.targetPitch);
    this.distance = step(this.distance, this.targetDistance);
    this.footswitchPress = step(this.footswitchPress, this.targetFootswitchPress);
    for (let i = 0; i < 3; i++) this.lookTarget[i] = step(this.lookTarget[i], this.targetLook[i]);

    this.inMotion = animating || this.activeDrag;
    if (!animating) this.lastTick = 0;
    this.renderNow();
    if (animating) this.rafId = requestAnimationFrame(() => this._tick());
  }

  renderNow() {
    const gl = this.gl;
    if (!gl || this.contextLost || !this.spec || !this.effect || !this.stage) return;


    const cssW = Math.max(1, this.canvas.clientWidth || this.canvas.width);
    const cssH = Math.max(1, this.canvas.clientHeight || this.canvas.height);
    const budget = this.inMotion ? 440000 : 1800000;
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(budget / (cssW * cssH)));
    const w = Math.round(cssW * dpr), h = Math.round(cssH * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
    }

    const env = STUDIO_ENVIRONMENTS[this.envId] || STUDIO_ENVIRONMENTS.signature;
    gl.viewport(0, 0, w, h);
    // Transparent clear lets rich CSS architectural studio lighting/cyclorama blend cleanly behind the 3D bench
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.prog);

    const eye = [
      this.lookTarget[0] + Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance,
      this.lookTarget[1] + Math.sin(this.pitch) * this.distance,
      this.lookTarget[2] + Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance,
    ];
    const view = mat4LookAt(eye, this.lookTarget, [0, 1, 0]);
    const fit = this.spec.form === "amp_head" ? 1.68 : this.spec.form === "cabinet" ? 1.32 : 0.9;
    const fov = 2 * Math.atan(Math.tan(16 * Math.PI / 180) * Math.max(1, fit * h / w));
    const proj = mat4Perspective(fov, w / h, 0.1, 40);
    const vp = mat4Multiply(proj, view);

    gl.uniformMatrix4fv(this.u.uViewProj, false, vp);
    gl.uniform3fv(this.u.uCamPos, eye);
    gl.uniform3fv(this.u.uKeyDir, env.keyLight.dir);
    gl.uniform3fv(this.u.uKeyColor, env.keyLight.color.map((v) => v * env.keyLight.intensity));
    gl.uniform3fv(this.u.uRimDir, env.rimLight.dir);
    gl.uniform3fv(this.u.uRimColor, env.rimLight.color.map((v) => v * env.rimLight.intensity));
    gl.uniform3fv(this.u.uFillDir, env.fillLight.dir);
    gl.uniform3fv(this.u.uFillColor, env.fillLight.color.map((v) => v * env.fillLight.intensity));
    gl.uniform3fv(this.u.uEnvTint, env.envTint);
    gl.uniform3fv(this.u.uFloorColor, env.floorColor);
    gl.uniform1f(this.u.uFloorRough, env.floorRoughness);
    gl.uniform1i(this.u.uAlbedoMap, 0);
    gl.uniform1i(this.u.uNormalMap, 1);

    const engaged = !this.stage.bypass && !this.dry;
    const ledRgb = hexToLinearRgb(this.spec.ledColor || "#f47721");
    const [bw, bh, bd] = this.spec.dims;

    let floorY = -bh * 0.5 - 0.03;
    let footprint = [bw, bd];
    let ledPos = [-bw * 0.24, bh * 0.54, bd * 0.375];

    if (this.mode === "stack") {
      const [, ch, cd] = this.cabSpec.dims;
      floorY = -ch * 0.5 - 0.42;
      footprint = [this.cabSpec.dims[0] * 1.05, cd * 1.08];
      const ampY = floorY + ch + 0.04 + bh * 0.5;
      ledPos = [bw * 0.385, ampY - bh * 0.03, bd * 0.52];
    } else if (this.spec.form === "amp_head") {
      ledPos = [bw * 0.385, -bh * 0.03, bd * 0.52];
    } else if (this.spec.form === "cabinet") {
      ledPos = [bw * 0.14, bh * 0.54, bd * 0.15];
    }

    gl.uniform3fv(this.u.uLedPos, ledPos);
    gl.uniform3fv(this.u.uLedColor, ledRgb);
    gl.uniform1f(this.u.uLedPower, engaged ? 1.95 : 0.0);
    gl.uniform2fv(this.u.uFootprint, footprint);

    const draw = (mesh, model, opts) => {
      gl.uniformMatrix4fv(this.u.uModel, false, model);
      gl.uniform3fv(this.u.uBaseColor, opts.color || [0.5, 0.5, 0.5]);
      gl.uniform1f(this.u.uMetalness, opts.metalness ?? 0.2);
      gl.uniform1f(this.u.uRoughness, opts.roughness ?? 0.45);
      gl.uniform1f(this.u.uClearcoat, opts.clearcoat ?? 0.0);
      gl.uniform3fv(this.u.uEmissive, opts.emissive || [0, 0, 0]);
      gl.uniform1f(this.u.uFloorMode, opts.floorMode ?? 0);
      gl.uniform1f(this.u.uUvScale, opts.uvScale ?? 1.0);

      if (opts.albedoTex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, opts.albedoTex);
        gl.uniform1f(this.u.uUseAlbedoMap, 1);
      } else {
        gl.uniform1f(this.u.uUseAlbedoMap, 0);
      }

      if (opts.normalTex) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, opts.normalTex);
        gl.uniform1f(this.u.uUseNormalMap, 1);
        gl.uniform1f(this.u.uNormalStrength, opts.normalStrength ?? 1.0);
      } else {
        gl.uniform1f(this.u.uUseNormalMap, 0);
      }

      gl.bindVertexArray(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
    };

    // 1. Grounded Studio Bench Floor Plane (with directional light pool, contact AO & cast shadow!)
    gl.depthMask(false);
    draw(this.meshes.plane, mat4TRS([0, floorY, 0], [0, 0, 0], [16, 1, 16]), { floorMode: 1 });
    gl.depthMask(true);

    this.hitTargets = [];
    const brushedNorm = this._getNormalMap("brushed_metal");
    const mats = {
      chrome: { color: [0.66, 0.69, 0.74], metalness: 0.95, roughness: 0.22, clearcoat: 0.25, normalTex: brushedNorm, normalStrength: 0.26 },
      satinSteel: { color: [0.40, 0.43, 0.48], metalness: 0.90, roughness: 0.30, clearcoat: 0.12, normalTex: brushedNorm, normalStrength: 0.35 },
      stampedCorner: { color: [0.22, 0.24, 0.28], metalness: 0.92, roughness: 0.26, clearcoat: 0.15, normalTex: brushedNorm, normalStrength: 0.30 },
      darkSteel: { color: [0.14, 0.16, 0.19], metalness: 0.86, roughness: 0.34, clearcoat: 0.10, normalTex: brushedNorm, normalStrength: 0.34 },
      rubber: { color: [0.032, 0.035, 0.038], metalness: 0.02, roughness: 0.86, clearcoat: 0.0 },
    };

    if (this.mode === "stack") {
      const cabCenterY = floorY + this.cabSpec.dims[1] * 0.5 + 0.02;
      const ampCenterY = cabCenterY + this.cabSpec.dims[1] * 0.5 + 0.04 + bh * 0.5;
      this._renderCabinetAt(draw, vp, cssW, cssH, this.cabSpec, cabCenterY, engaged, ledRgb, mats, false);
      // Contact shadow pad between amp head & cabinet top
      gl.depthMask(false);
      draw(this.meshes.plane, mat4TRS([0, cabCenterY + this.cabSpec.dims[1] * 0.5 + 0.008, 0], [0, 0, 0], [bw * 1.04, 1, bd * 1.06]), { floorMode: 2 });
      gl.depthMask(true);
      this._renderAmpHeadAt(draw, vp, cssW, cssH, this.spec, ampCenterY, engaged, ledRgb, mats);
    } else if (this.spec.form === "amp_head") {
      this._renderAmpHeadAt(draw, vp, cssW, cssH, this.spec, 0, engaged, ledRgb, mats);
    } else if (this.spec.form === "cabinet") {
      this._renderCabinetAt(draw, vp, cssW, cssH, this.spec, 0, engaged, ledRgb, mats, true);
    } else {
      this._renderStompbox(draw, vp, cssW, cssH, engaged, ledRgb, mats);
    }
  }

  _renderStompbox(draw, vp, cssW, cssH, engaged, ledRgb, { chrome, satinSteel, darkSteel, rubber }) {
    const [bw, bh, bd] = this.spec.dims;
    const topY = bh * 0.5;
    const accentRgb = hexToLinearRgb(this.spec.accent);

    draw(this._getBodyMesh(this.spec), mat4Identity(), {
      color: hexToLinearRgb(this.spec.bodyColor),
      metalness: this.spec.metalness,
      roughness: this.spec.roughness,
      clearcoat: this.spec.clearcoat ?? 0.24,
      normalTex: this._getNormalMap(this.spec.bodyFinish),
      normalStrength: 1.35,
      uvScale: 3.4,
    });

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        draw(this.meshes.knobShaft, mat4TRS([sx * bw * 0.38, -topY - 0.015, sz * bd * 0.39], [0, 0, 0], [0.24, 0.14, 0.24]), rubber);
      }
    }

    draw(this.meshes.plane, mat4TRS([0, topY + 0.004, 0], [0, 0, 0], [bw * 0.86, 1, bd * 0.88]), {
      albedoTex: this.faceplateTex,
      metalness: 0.44,
      roughness: 0.38,
      clearcoat: 0.16,
      normalTex: this._getNormalMap("brushed_metal"),
      normalStrength: 0.22,
      uvScale: 2.0,
    });

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const scX = sx * bw * 0.385, scZ = sz * bd * 0.405;
        draw(this.meshes.screwHead, mat4TRS([scX, topY + 0.011, scZ], [0, 0, 0], [0.052, 0.07, 0.052]), satinSteel);
        draw(this.meshes.knobPointer, mat4TRS([scX, topY + 0.021, scZ], [0, 0.45, 0], [0.055, 0.04, 0.09]), rubber);
        draw(this.meshes.knobPointer, mat4TRS([scX, topY + 0.021, scZ], [0, 0.45 + Math.PI * 0.5, 0], [0.055, 0.04, 0.09]), rubber);
      }
    }

    for (const sx of [-1, 1]) {
      draw(this.meshes.jackBarrel, mat4TRS([sx * (bw * 0.5 + 0.032), 0, -bd * 0.06], [0, 0, sx * Math.PI * 0.5], [1, 1, 1]), chrome);
      draw(this.meshes.hexNut, mat4TRS([sx * (bw * 0.5 + 0.016), 0, -bd * 0.06], [0, 0, sx * Math.PI * 0.5], [0.16, 0.12, 0.16]), satinSteel);
    }

    const knobCol = hexToLinearRgb(this.spec.knobColor);
    const capCol = hexToLinearRgb(this.spec.knobCap);
    const knurlNorm = this._getNormalMap("knurl");
    const brushedNorm = this._getNormalMap("brushed_metal");

    this.effect.parameters.forEach((param, idx) => {
      const layout = this.spec.knobLayout[idx];
      if (!layout) return;
      const [kx, kz, kr] = layout;
      const val = idx === 0 ? this.stage.value : this.stage.extra[idx - 1];
      const rotY = -(-2.356 + normParam(param, val) * 4.712);

      draw(this.meshes.washer, mat4TRS([kx, topY + 0.014, kz], [0, 0, 0], [kr * 0.92, 0.16, kr * 0.92]), darkSteel);
      draw(this.meshes.knobShaft, mat4TRS([kx, topY + 0.05, kz], [0, 0, 0], [kr * 0.72, 0.25, kr * 0.72]), darkSteel);

      const kh = kr * 1.18;
      draw(this.meshes.knobCyl, mat4TRS([kx, topY + 0.055 + kh * 0.5, kz], [0, rotY, 0], [kr, kh, kr]), {
        color: knobCol, metalness: 0.84, roughness: 0.26, clearcoat: 0.20, normalTex: knurlNorm, normalStrength: 1.9,
      });
      draw(this.meshes.washer, mat4TRS([kx, topY + 0.055 + kh + 0.004, kz], [0, rotY, 0], [kr * 0.68, 0.12, kr * 0.68]), {
        color: capCol, metalness: 0.90, roughness: 0.22, clearcoat: 0.18, normalTex: brushedNorm, normalStrength: 0.32,
      });
      draw(this.meshes.knobPointer, mat4TRS(
        [kx - Math.sin(rotY) * kr * 0.42, topY + 0.055 + kh + 0.012, kz - Math.cos(rotY) * kr * 0.42],
        [0, rotY, 0], [kr * 0.88, kr * 0.35, kr * 0.88],
      ), { color: accentRgb, metalness: 0.15, roughness: 0.28, clearcoat: 0.3, emissive: accentRgb.map((c) => c * 0.12) });

      const projPt = projectPoint([kx, topY + kh * 0.65, kz], vp, cssW, cssH);
      if (projPt) this.hitTargets.push({ kind: "knob", paramIndex: idx, x: projPt.x, y: projPt.y, radius: Math.max(26, kr * 165) });
    });

    const ledX = -bw * 0.24, ledZ = bd * 0.375;
    draw(this.meshes.ledBezel, mat4TRS([ledX, topY + 0.025, ledZ], [0, 0, 0], [0.082, 0.11, 0.082]), chrome);
    draw(this.meshes.ledDome, mat4TRS([ledX, topY + 0.044, ledZ], [0, 0, 0], [0.076, 0.084, 0.076]), {
      color: engaged ? ledRgb : [0.09, 0.08, 0.08], metalness: 0.08, roughness: 0.05, clearcoat: 0.92,
      emissive: engaged ? ledRgb.map((c) => c * 2.2) : [0, 0, 0],
    });
    if (engaged) {
      draw(this.meshes.ledDome, mat4TRS([ledX, topY + 0.075, ledZ], [0, 0, 0], [0.038, 0.042, 0.038]), {
        color: [1.0, 0.92, 0.65], metalness: 0.0, roughness: 0.04, emissive: [3.2, 2.0, 0.8],
      });
    }

    const swZ = bd * 0.375, plunge = this.footswitchPress * 0.065;
    draw(this.meshes.washer, mat4TRS([0, topY + 0.018, swZ], [0, 0, 0], [0.165, 0.26, 0.165]), darkSteel);
    draw(this.meshes.hexNut, mat4TRS([0, topY + 0.048, swZ], [0, 0.25, 0], [0.14, 0.18, 0.14]), satinSteel);
    draw(this.meshes.bushing, mat4TRS([0, topY + 0.094, swZ], [0, 0, 0], [0.115, 0.22, 0.115]), darkSteel);
    draw(this.meshes.plunger, mat4TRS([0, topY + 0.168 - plunge, swZ], [0, 0, 0], [0.138, 0.19, 0.138]), chrome);
    const swPt = projectPoint([0, topY + 0.14, swZ], vp, cssW, cssH);
    if (swPt) this.hitTargets.push({ kind: "footswitch", x: swPt.x, y: swPt.y, radius: 36 });
  }

  _renderAmpHeadAt(draw, vp, cssW, cssH, spec, cyOffset, engaged, ledRgb, { chrome, satinSteel, stampedCorner, darkSteel, rubber }) {
    const [bw, bh, bd] = spec.dims;
    const fz = bd * 0.5;
    const accentRgb = hexToLinearRgb(spec.accent);
    const brushedNorm = this._getNormalMap("brushed_metal");
    const knurlNorm = this._getNormalMap("knurl");

    draw(this._getBodyMesh(spec), mat4TRS([0, cyOffset, 0]), {
      color: hexToLinearRgb(spec.bodyColor),
      metalness: spec.metalness,
      roughness: spec.roughness,
      clearcoat: spec.clearcoat ?? 0.24,
      normalTex: this._getNormalMap(spec.bodyFinish),
      normalStrength: spec.bodyFinish === "tolex" ? 1.15 : 1.1,
      uvScale: spec.bodyFinish === "tolex" ? 5.2 : 2.8,
    });

    // Rubber feet under amp head
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        draw(this.meshes.knobShaft, mat4TRS([sx * (bw * 0.40), cyOffset - bh * 0.5 - 0.02, sz * (bd * 0.36)], [0, 0, 0], [0.30, 0.14, 0.30]), rubber);
      }
    }

    // 8 riveted stamped-steel corner protectors
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const cx = sx * (bw * 0.5 - 0.085), cy = cyOffset + sy * (bh * 0.5 - 0.085), cz = sz * (bd * 0.5 - 0.085);
          draw(this.meshes.cornerCap, mat4TRS([cx, cy, cz], [0, 0, 0], [1.06, 1.06, 1.06]), stampedCorner);
          if (sz > 0) draw(this.meshes.screwHead, mat4TRS([cx - sx * 0.05, cy - sy * 0.04, cz + 0.132], [Math.PI * 0.5, 0, 0], [0.028, 0.05, 0.028]), chrome);
          if (sy > 0) draw(this.meshes.screwHead, mat4TRS([cx - sx * 0.05, cy + 0.132, cz - sz * 0.04], [0, 0, 0], [0.028, 0.05, 0.028]), chrome);
        }
      }
    }

    // Top carry handle & end caps
    draw(this.meshes.handleStrap, mat4TRS([0, cyOffset + bh * 0.5 + 0.025, 0]), rubber);
    for (const sx of [-1, 1]) {
      draw(this.meshes.cornerCap, mat4TRS([sx * 0.62, cyOffset + bh * 0.5 + 0.03, 0], [0, 0, 0], [0.75, 0.35, 0.92]), satinSteel);
    }

    // Top ventilation louvers with subtle warm chassis light hint when active
    for (let i = -3; i <= 3; i++) {
      draw(this.meshes.plane, mat4TRS([i * 0.28, cyOffset + bh * 0.5 + 0.005, -0.22], [0, 0, 0], [0.20, 1, 0.34]), {
        color: [0.02, 0.022, 0.026], metalness: 0.4, roughness: 0.7,
        emissive: engaged ? [0.12, 0.042, 0.008] : [0, 0, 0],
      });
    }

    // Brushed titanium/brass faceplate
    draw(this.meshes.plane, mat4TRS([0, cyOffset, fz + 0.006], [Math.PI * 0.5, 0, 0], [bw * 0.90, 1, bh * 0.76]), {
      albedoTex: this.faceplateTex, metalness: 0.62, roughness: 0.30, clearcoat: 0.16,
      normalTex: brushedNorm, normalStrength: 0.28, uvScale: 2.0,
    });

    // 1/4" input jack far left
    const jackX = -bw * 0.41, jackY = cyOffset - bh * 0.04;
    draw(this.meshes.hexNut, mat4TRS([jackX, jackY, fz + 0.024], [Math.PI * 0.5, 0, 0], [0.082, 0.14, 0.082]), satinSteel);
    draw(this.meshes.jackBarrel, mat4TRS([jackX, jackY, fz + 0.034], [Math.PI * 0.5, 0, 0], [0.52, 0.52, 0.52]), darkSteel);

    // 3-position chrome Voicing bat-handle toggle
    const vx = -bw * 0.325, vy = cyOffset - bh * 0.035;
    const tiltX = (1 - Math.round(this.stage.value)) * 0.44;
    draw(this.meshes.hexNut, mat4TRS([vx, vy, fz + 0.022], [Math.PI * 0.5, 0, 0], [0.075, 0.14, 0.075]), satinSteel);
    draw(this.meshes.toggleBat, mat4TRS([vx, vy - Math.sin(tiltX) * 0.065, fz + 0.105], [Math.PI * 0.5 + tiltX, 0, 0], [0.64, 0.64, 0.64]), chrome);
    const vPt = projectPoint([vx, vy, fz + 0.11], vp, cssW, cssH);
    if (vPt) this.hitTargets.push({ kind: "voicing", x: vPt.x, y: vPt.y, radius: 28 });

    // 5 Amp Knobs (Gain, Bass, Mid, Treble, Master)
    const knobCol = hexToLinearRgb(spec.knobColor);
    const capCol = hexToLinearRgb(spec.knobCap);
    const xs = [-0.50, -0.145, 0.205, 0.555, 0.935];
    this.effect.parameters.slice(1).forEach((param, i) => {
      const kx = xs[i], ky = cyOffset - bh * 0.03;
      const kr = i === 0 || i === 4 ? 0.142 : 0.128;
      const rotZ = -(-2.356 + normParam(param, this.stage.extra[i]) * 4.712);

      draw(this.meshes.knobSkirt, mat4TRS([kx, ky, fz + 0.035], [Math.PI * 0.5, 0, 0], [kr * 1.05, 0.25, kr * 1.05]), {
        color: knobCol, metalness: 0.45, roughness: 0.36, clearcoat: 0.18,
      });
      draw(this.meshes.knobCyl, mat4TRS([kx, ky, fz + 0.11], [Math.PI * 0.5, 0, 0], [kr, 0.18, kr]), {
        color: knobCol, metalness: 0.78, roughness: 0.26, clearcoat: 0.20, normalTex: knurlNorm, normalStrength: 1.65,
      });
      draw(this.meshes.washer, mat4TRS([kx, ky, fz + 0.205], [Math.PI * 0.5, 0, 0], [kr * 0.66, 0.12, kr * 0.66]), {
        color: capCol, metalness: 0.94, roughness: 0.18, clearcoat: 0.25, normalTex: brushedNorm, normalStrength: 0.42,
      });
      draw(this.meshes.knobPointer, mat4TRS(
        [kx - Math.sin(rotZ) * kr * 0.45, ky + Math.cos(rotZ) * kr * 0.45, fz + 0.215],
        [0, 0, rotZ], [kr * 1.0, kr * 4.7, kr * 0.07],
      ), { color: [0.97, 0.88, 0.65], metalness: 0.15, roughness: 0.42, emissive: [0.14, 0.12, 0.08] });

      const pt = projectPoint([kx, ky, fz + 0.16], vp, cssW, cssH);
      if (pt) this.hitTargets.push({ kind: "knob", paramIndex: i + 1, x: pt.x, y: pt.y, radius: 28 });
    });

    // Faceted Amber Jewel Pilot Lamp
    const lx = bw * 0.385, ly = cyOffset - bh * 0.03;
    draw(this.meshes.ledBezel, mat4TRS([lx, ly, fz + 0.03], [Math.PI * 0.5, 0, 0], [0.105, 0.16, 0.105]), satinSteel);
    draw(this.meshes.ledDome, mat4TRS([lx, ly, fz + 0.06], [Math.PI * 0.5, 0, 0], [0.095, 0.105, 0.095]), {
      color: engaged ? [0.78, 0.24, 0.03] : [0.14, 0.06, 0.04], metalness: 0.10, roughness: 0.04, clearcoat: 0.95,
      emissive: engaged ? [1.35, 0.42, 0.04] : [0, 0, 0],
    });
    if (engaged) {
      draw(this.meshes.ledDome, mat4TRS([lx, ly, fz + 0.095], [Math.PI * 0.5, 0, 0], [0.050, 0.055, 0.050]), {
        color: [1.0, 0.88, 0.52], metalness: 0.0, roughness: 0.06, emissive: [3.0, 1.9, 0.65],
      });
    }
    const lpPt = projectPoint([lx, ly, fz + 0.08], vp, cssW, cssH);
    if (lpPt) this.hitTargets.push({ kind: "footswitch", x: lpPt.x, y: lpPt.y, radius: 28 });
  }

  _renderCabinetAt(draw, vp, cssW, cssH, spec, cyOffset, engaged, ledRgb, { chrome, satinSteel, stampedCorner, darkSteel }, showTopAttenuator) {
    const [bw, bh, bd] = spec.dims;
    const fz = bd * 0.5;
    const accentRgb = hexToLinearRgb(spec.accent);

    draw(this._getBodyMesh(spec), mat4TRS([0, cyOffset, 0]), {
      color: hexToLinearRgb(spec.bodyColor),
      metalness: spec.metalness,
      roughness: spec.roughness,
      clearcoat: spec.clearcoat ?? 0.22,
      normalTex: this._getNormalMap(spec.bodyFinish),
      normalStrength: spec.bodyFinish === "tolex" ? 1.15 : 1.0,
      uvScale: spec.bodyFinish === "tolex" ? 5.6 : 2.8,
    });

    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const cx = sx * (bw * 0.5 - 0.08), cy = cyOffset + sy * (bh * 0.5 - 0.08), cz = sz * (bd * 0.5 - 0.08);
          draw(this.meshes.cornerCap, mat4TRS([cx, cy, cz], [0, 0, 0], [1.08, 1.08, 1.08]), stampedCorner);
          if (sz > 0) draw(this.meshes.screwHead, mat4TRS([cx - sx * 0.05, cy - sy * 0.04, cz + 0.134], [Math.PI * 0.5, 0, 0], [0.028, 0.05, 0.028]), chrome);
        }
      }
    }

    draw(this.meshes.plane, mat4TRS([0, cyOffset, fz + 0.004], [Math.PI * 0.5, 0, 0], [bw * 0.89, 1, bh * 0.87]), {
      color: accentRgb, metalness: 0.15, roughness: 0.42, clearcoat: 0.2,
    });
    draw(this.meshes.plane, mat4TRS([0, cyOffset, fz + 0.008], [Math.PI * 0.5, 0, 0], [bw * 0.86, 1, bh * 0.84]), {
      albedoTex: this.grilleTex, normalTex: this.grilleNorm, normalStrength: 1.5, metalness: 0.06, roughness: 0.82,
    });

    if (showTopAttenuator) {
      const plateX = bw * 0.24, ky = cyOffset + bh * 0.5 + 0.008, kz = bd * 0.14;
      draw(this.meshes.plane, mat4TRS([plateX, ky, kz], [0, 0, 0], [0.84, 1, 0.46]), darkSteel);
      const kx = plateX + 0.16;
      const rotY = -(-2.356 + normParam(this.effect.parameters[0], this.stage.value) * 4.712);
      draw(this.meshes.washer, mat4TRS([kx, ky + 0.012, kz], [0, 0, 0], [0.20, 0.16, 0.20]), darkSteel);
      draw(this.meshes.knobCyl, mat4TRS([kx, ky + 0.095, kz], [0, rotY, 0], [0.15, 0.16, 0.15]), {
        color: hexToLinearRgb(spec.knobColor), metalness: 0.82, roughness: 0.28, clearcoat: 0.2, normalTex: this._getNormalMap("knurl"), normalStrength: 1.7,
      });
      draw(this.meshes.knobPointer, mat4TRS(
        [kx - Math.sin(rotY) * 0.068, ky + 0.18, kz - Math.cos(rotY) * 0.068], [0, rotY, 0], [0.14, 0.05, 0.15],
      ), { color: accentRgb, metalness: 0.2, roughness: 0.28 });

      const lx = plateX - 0.22;
      draw(this.meshes.ledBezel, mat4TRS([lx, ky + 0.02, kz], [0, 0, 0], [0.062, 0.10, 0.062]), satinSteel);
      draw(this.meshes.ledDome, mat4TRS([lx, ky + 0.038, kz], [0, 0, 0], [0.058, 0.068, 0.058]), {
        color: engaged ? ledRgb : [0.1, 0.09, 0.09], metalness: 0.05, roughness: 0.06, clearcoat: 0.85,
        emissive: engaged ? ledRgb.map((c) => c * 2.6) : [0, 0, 0],
      });
      const kPt = projectPoint([kx, ky + 0.1, kz], vp, cssW, cssH);
      if (kPt) this.hitTargets.push({ kind: "knob", paramIndex: 0, x: kPt.x, y: kPt.y, radius: 30 });
      const lPt = projectPoint([lx, ky + 0.04, kz], vp, cssW, cssH);
      if (lPt) this.hitTargets.push({ kind: "footswitch", x: lPt.x, y: lPt.y, radius: 24 });
    }
  }

  simulateContextLoss() {
    const ext = this.gl?.getExtension("WEBGL_lose_context");
    if (ext) { ext.loseContext(); return true; }
    this.contextLost = true;
    this.options.onFallback?.("Simulated WebGL2 fallback active.");
    return false;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    const c = this.canvas;
    if (this._onContextLost) c.removeEventListener("webglcontextlost", this._onContextLost);
    if (this._onContextRestored) c.removeEventListener("webglcontextrestored", this._onContextRestored);
    if (this._onPointerDown) c.removeEventListener("pointerdown", this._onPointerDown);
    if (this._onPointerMove) c.removeEventListener("pointermove", this._onPointerMove);
    if (this._onPointerUp) {
      c.removeEventListener("pointerup", this._onPointerUp);
      c.removeEventListener("pointercancel", this._onPointerUp);
      c.removeEventListener("lostpointercapture", this._onPointerUp);
    }
    const gl = this.gl;
    if (gl && !this.contextLost) {
      for (const m of Object.values(this.meshes || {})) { gl.deleteVertexArray(m.vao); m.bufs.forEach((b) => gl.deleteBuffer(b)); }
      for (const m of (this.bodyMeshCache?.values() || [])) { gl.deleteVertexArray(m.vao); m.bufs.forEach((b) => gl.deleteBuffer(b)); }
      for (const t of Object.values(this.normalMaps || {})) gl.deleteTexture(t);
      if (this.faceplateTex) gl.deleteTexture(this.faceplateTex);
      if (this.grilleTex) gl.deleteTexture(this.grilleTex);
      if (this.grilleNorm) gl.deleteTexture(this.grilleNorm);
      if (this.prog) gl.deleteProgram(this.prog);
    }
    this.gl = null;
  }
}
