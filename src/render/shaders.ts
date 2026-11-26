/**
 * 自写 GLSL：
 *  - 灯光公告板：Allard 照度衰减 + 指数透射 + 雾中 Mie 光晕展宽
 *  - 大气散射天空穹顶：Rayleigh/Mie 相位近似 + 城市地平线辉光 + 星空
 * 字符串通过 ShaderMaterial 加载。
 */

export const GLOW_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec4 color;
attribute vec2 uv2; // x = 有效光强(cd, 已乘分布), y = 距离(m)
uniform mat4 worldViewProjection;
varying vec2 vUv;
varying vec3 vColor;
varying float vIntensity;
varying float vDist;
void main() {
  vUv = uv;
  vColor = color.rgb;
  vIntensity = uv2.x;
  vDist = uv2.y;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

export const GLOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vColor;
varying float vIntensity;
varying float vDist;
uniform float uSigma;     // 消光系数 1/m
uniform float uGain;      // 曝光增益
uniform float uGlow;      // 光晕开关/强度 0..1
uniform float uToneExposure;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float tau = uSigma * max(vDist, 0.0);
  float T = exp(-tau);
  float scatter = clamp(1.0 - T, 0.0, 1.0);

  // 锐利灯芯（占公告板较小比例）+ 宽 Mie 光晕
  float coreShape = smoothstep(0.20, 0.0, r);
  float haloWidth = clamp(0.30 + tau * 0.5, 0.30, 0.92);
  float haloShape = exp(-3.2 * r * r / (haloWidth * haloWidth + 1e-4));
  haloShape *= smoothstep(1.0, 0.9, r);

  // Allard 律照度近似 E = I * gain / d^2，再指数色调映射为可见强度
  float d2 = vDist * vDist + 40.0;
  float E = (vIntensity * uGain) / d2;
  float b = 1.0 - exp(-E * uToneExposure);

  // 直射芯在雾中衰减；散射光晕随光学厚度增强、展宽
  float coreCov = coreShape * clamp(b * 1.05, 0.0, 1.0) * (0.35 + 0.65 * T);
  float haloCov = haloShape * b * uGlow * (0.08 + 0.45 * scatter + 0.08 * T);
  float cov = clamp(coreCov + haloCov, 0.0, 1.0);

  vec3 coreCol = vColor * (1.25 + 1.1 * coreShape);
  vec3 haloCol = mix(vColor, vec3(1.0, 0.70, 0.42), 0.45 * scatter);
  vec3 rgb = coreCol * coreCov + haloCol * haloCov * 0.8;
  // ALPHA_ONEONE：目标 += rgb，输出已预乘覆盖度的颜色即可
  gl_FragColor = vec4(rgb, cov);
}
`;

export const SKY_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform mat4 world;
varying vec3 vWorldPos;
void main() {
  vec4 wp = world * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

export const SKY_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
uniform vec3 uCameraPos;
uniform float uTime;
uniform float uCity;       // 城市灯光强度 0..1
uniform vec3 uCityDir;     // 城市方向（水平单位）
uniform float uAmbient;    // 夜天光
uniform vec3 uFogColor;

// Rayleigh 相位
float rayleighPhase(float ct) {
  return 0.75 * (1.0 + ct * ct);
}
// Mie / Henyey-Greenstein 相位
float miePhase(float ct, float g) {
  float g2 = g * g;
  float den = pow(max(0.0, 1.0 + g2 - 2.0 * g * ct), 1.5);
  return (1.0 - g2) / max(den, 1e-4);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

void main() {
  vec3 dir = normalize(vWorldPos - uCameraPos);
  float h = dir.y;

  // 夜空梯度
  vec3 zenith = vec3(0.012, 0.020, 0.045);
  vec3 upper = vec3(0.030, 0.050, 0.105);
  vec3 horizon = uFogColor * 1.15 + vec3(0.02, 0.025, 0.045);
  float t = pow(clamp(h, 0.0, 1.0), 0.55);
  vec3 col = mix(horizon, mix(upper, zenith, smoothstep(0.35, 1.0, h)), t);

  // 地平线以下压暗并融入雾色
  if (h < 0.0) {
    col = mix(uFogColor * 0.8, vec3(0.012, 0.016, 0.028), clamp(-h * 4.0, 0.0, 1.0));
  }

  // 散射项：一个低度月亮作为平行入射，Rayleigh 冷 + Mie 微晕
  vec3 sunDir = normalize(vec3(0.55, 0.42, -0.35));
  float ct = dot(dir, sunDir);
  float ray = rayleighPhase(ct) * 0.06 * uAmbient;
  float mie = miePhase(ct, 0.76) * 0.07 * uAmbient;
  col += vec3(0.35, 0.48, 0.85) * ray;
  col += vec3(0.85, 0.88, 1.0) * mie * 0.5;
  // 月盘
  float disc = smoothstep(0.99965, 0.99985, ct);
  col += vec3(0.9, 0.95, 1.0) * disc * 0.8;

  // 城市地平线辉光：朝城市方向更强
  float cityAlign = max(dot(normalize(vec3(dir.x, 0.0, dir.z) + vec3(1e-5, 0.0, 0.0)), normalize(uCityDir)), 0.0);
  float band = exp(-abs(h) * 9.0);
  float cityGlow = band * (0.25 + 0.75 * pow(cityAlign, 3.0)) * uCity;
  col += vec3(1.0, 0.55, 0.22) * cityGlow * 0.85;

  // 星空（高频方向格，避免方块感）
  if (h > 0.08) {
    vec3 sp = floor(dir * 620.0);
    vec3 fr = fract(dir * 620.0) - 0.5;
    float star = hash31(sp);
    if (star > 0.9982) {
      float pointMask = smoothstep(0.42, 0.05, length(fr.xy));
      float tw = 0.6 + 0.4 * sin(uTime * 2.0 + star * 80.0);
      float s = smoothstep(0.9982, 1.0, star) * tw * pointMask;
      col += vec3(0.8, 0.88, 1.0) * s * smoothstep(0.08, 0.35, h) * (0.35 + uAmbient);
    }
  }

  gl_FragColor = vec4(col, 1.0);
}
`;
