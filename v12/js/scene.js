// Construction de la scène : terrain en trois anneaux, route, ponts, gave, végétation, ciel.
import * as THREE from 'three';
import { Sky } from '../vendor/three/Sky.js';
import { mergeGeometries } from '../vendor/three/BufferGeometryUtils.js';

const NOISE = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+vec2(17.1,9.7);a*=.5;}return s;}
vec3 s2l(vec3 c){return pow(c,vec3(2.2));}
`;
// Générateur pseudo-aléatoire reproductible
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

// T : textures partagées (image satellite, normales du relief) et cadre couvert ; null = couleurs calculées seules
function terrainMaterial(detail, T) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = sh => {
    if (T) Object.assign(sh.uniforms, T.u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', '#include <project_vertex>\nvWP=(modelMatrix*vec4(transformed,1.)).xyz;');
    const S = T ? `uniform sampler2D uSat,uNrm;uniform vec4 uBox;uniform float uSatK;uniform vec3 uHaze;uniform float uAP;
      vec2 satUV(){return vec2((vWP.x-uBox.x)/uBox.z,(uBox.y+vWP.z)/uBox.w);}
      float satW(vec2 t){float e=min(min(t.x,1.-t.x),min(t.y,1.-t.y));return smoothstep(0.,.035,e);}` : '';
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;' + NOISE + S).replace('#include <color_fragment>', `#include <color_fragment>
      vec2 q=vWP.xz;
      float big=fbm(q*0.004), mid=fbm(q*0.03+3.1);
      ${T ? 'vec2 sUV=satUV(); float sW=satW(sUV); float camD=length(vWP-cameraPosition);' : ''}
      diffuseColor.rgb*=${T ? 'mix(0.82+0.32*big,1.,sW*.8)' : '0.82+0.32*big'};
      diffuseColor.rgb*=mix(vec3(1.),vec3(1.06,1.03,0.86),smoothstep(.55,.8,mid)*.6${T ? '*(1.-sW)' : ''});
      ${T ? `vec4 nt=texture2D(uNrm,sUV); vec3 nW=vec3(nt.r*2.-1.,0.,nt.g*2.-1.); nW.y=sqrt(max(0.,1.-nW.x*nW.x-nW.z*nW.z));
        { vec3 sc=texture2D(uSat,sUV).rgb; float flt=1.-smoothstep(.03,.2,1.-nW.y); sc=mix(vec3(dot(sc,vec3(.3,.59,.11))),sc,.85+.25*flt)*vec3(1.05,1.,.8)*uSatK;
        float w=sW*mix(1.,${detail ? '.45' : '.7'},flt)${detail ? '*smoothstep(60.,450.,camD)' : ''};
        diffuseColor.rgb=mix(diffuseColor.rgb,sc,w); }` : ''}
      ${detail ? `float fw=length(fwidth(q));float fine=fbm(q*0.6)-.5;diffuseColor.rgb*=1.+fine*0.35*(1.-smoothstep(0.15,1.2,fw));` : ''}`);
    if (T) {
      f = f.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      { float wn=sW${detail ? '*smoothstep(250.,1100.,camD)' : ''}; normal=normalize(mix(normal,normalize((viewMatrix*vec4(nW,0.)).xyz),wn)); }`)
      .replace('#include <tonemapping_fragment>', `{ float camD2=length(vWP-cameraPosition); float ap=1.-exp(-camD2*uAP);
        float lum=dot(gl_FragColor.rgb,vec3(.3,.59,.11)); gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(lum),ap*.35);
        gl_FragColor.rgb=mix(gl_FragColor.rgb,uHaze,ap*.62); }
      #include <tonemapping_fragment>`);
    }
    sh.fragmentShader = f;
  };
  return m;
}

// Couleurs du sol selon l'occupation, la pente et l'altitude
const C = { meadow: srgb(.47, .60, .26), meadow2: srgb(.54, .63, .29), forest: srgb(.15, .27, .12), shrub: srgb(.31, .40, .19), rock: srgb(.50, .48, .44), lime: srgb(.66, .64, .59), snow: srgb(.93, .94, .96), alp: srgb(.44, .50, .28), verge: srgb(.52, .58, .30), gravel: srgb(.43, .41, .35), orchard: srgb(.44, .55, .24) };
function groundColor(out, lc, h, slope, r) {
  if (lc === 1) out.copy(C.forest); else if (lc === 2) out.copy(C.shrub); else if (lc === 4) out.copy(C.rock); else if (lc === 9) out.copy(C.orchard);
  else if (lc === 0) { out.copy(h < 1500 ? (r < .55 ? C.forest : C.meadow) : C.alp); }
  else out.copy(r < .5 ? C.meadow : C.meadow2);
  if (h > 1700 && lc !== 1) out.lerp(C.alp, Math.min(1, (h - 1700) / 300));
  if (slope > .7) out.lerp(C.rock, Math.min(1, (slope - .7) / .5));
  if (h > 1350 && slope > .45) out.lerp(C.lime, Math.min(.85, (h - 1350) / 500) * Math.min(1, (slope - .45) / .4) * (.7 + .3 * r));
  const sn = 2250 + r * 250;
  if (h > sn && slope < 1.0) out.lerp(C.snow, Math.min(1, (h - sn) / 150));
  return out;
}

function gridChunks(nx, ny, pos, col, cs, skip, mat, group, flip) {
  // découpe une grille en blocs pour que Three.js ne dessine que ceux qui sont visibles
  for (let cy = 0; cy < ny - 1; cy += cs) for (let cx = 0; cx < nx - 1; cx += cs) {
    const x1 = Math.min(nx - 1, cx + cs), y1 = Math.min(ny - 1, cy + cs);
    const w = x1 - cx + 1, hgt = y1 - cy + 1;
    const P = new Float32Array(w * hgt * 3), K = new Float32Array(w * hgt * 3);
    for (let j = 0; j < hgt; j++) for (let i = 0; i < w; i++) { const s = ((cy + j) * nx + cx + i) * 3, d = (j * w + i) * 3; P[d] = pos[s]; P[d + 1] = pos[s + 1]; P[d + 2] = pos[s + 2]; K[d] = col[s]; K[d + 1] = col[s + 1]; K[d + 2] = col[s + 2]; }
    const I = [];
    for (let j = 0; j < hgt - 1; j++) for (let i = 0; i < w - 1; i++) {
      if (skip && skip(cx + i, cy + j)) continue;
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1; if (flip) I.push(a, b, c, b, d, c); else I.push(a, c, b, b, c, d);
    }
    if (!I.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('color', new THREE.BufferAttribute(K, 3)); g.setIndex(I); g.computeVertexNormals(); g.computeBoundingSphere();
    group.add(new THREE.Mesh(g, mat));
  }
}

export function buildScene(data, bin, course, renderer) {
  const SUN_EL = 11, SUN_AZ = 255;
  const SUN = (() => { const el = THREE.MathUtils.degToRad(SUN_EL), az = THREE.MathUtils.degToRad(SUN_AZ); return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)); })();
  const scene = new THREE.Scene();
  const arr = (name) => { const m = data.meta[name]; const T = m.dtype === 'uint8' ? Uint8Array : Float32Array; const len = m.shape.reduce((a, b) => a * b, 1); return new T(bin, m.off, len); };
  const far = arr('far'), mid = arr('mid'), lcm = arr('lcm'), nxA = arr('nx'), nyA = arr('ny'), nh = arr('nh'), lcf = arr('lcf');
  const R = rng(7), tmp = new THREE.Color();
  const lcAt = (x, y) => { const f = data.lcf; const c = Math.floor((x - f.x0) / f.step), r = Math.floor((f.y0 - y) / f.step); if (c < 0 || r < 0 || c >= f.w || r >= f.h) return lcmAt(x, y); return lcf[r * f.w + c]; };
  const lcmAt = (x, y) => { const f = data.mid; const c = Math.round((x - f.x0) / f.step), r = Math.round((f.y0 - y) / f.step); if (c < 0 || r < 0 || c >= f.w || r >= f.h) return 0; return lcm[r * f.w + c]; };

  // ---------- anneau lointain et anneau moyen
  const regular = (g, H, step, lcFn, chunk) => {
    const nxg = g.n || g.w, nyg = g.n || g.h, P = new Float32Array(nxg * nyg * 3), K = new Float32Array(nxg * nyg * 3);
    const y0 = g.y0; // bord nord (ligne 0 au nord) pour les deux grilles
    for (let j = 0; j < nyg; j++) for (let i = 0; i < nxg; i++) {
      const k = j * nxg + i, x = g.x0 + i * step, y = y0 - j * step, h = H[k];
      const hx = H[j * nxg + Math.min(nxg - 1, i + 1)] - H[j * nxg + Math.max(0, i - 1)], hy = H[Math.min(nyg - 1, j + 1) * nxg + i] - H[Math.max(0, j - 1) * nxg + i];
      const slope = Math.hypot(hx, hy) / (2 * step);
      groundColor(tmp, lcFn(x, y), h, slope, R());
      P[k * 3] = x; P[k * 3 + 1] = h; P[k * 3 + 2] = -y; K[k * 3] = tmp.r; K[k * 3 + 1] = tmp.g; K[k * 3 + 2] = tmp.b;
    }
    return { nxg, nyg, P, K };
  };
  const ground = new THREE.Group(); scene.add(ground);
  let T = null;
  if (data.rel && data.satImg && data.nrmImg) { const b = data.rel.sat, aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const mk = (img, srgbC) => { const t = new THREE.Texture(img); t.flipY = false; t.colorSpace = srgbC ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t; };
    T = { u: { uSat: { value: mk(data.satImg, true) }, uNrm: { value: mk(data.nrmImg, false) }, uBox: { value: new THREE.Vector4(b.x0, b.y1, b.w, b.h) },
      uSatK: { value: 1.6 }, uHaze: { value: new THREE.Color().setRGB(.50, .60, .78) }, uAP: { value: 0.00009 } } }; }
  const matFar = terrainMaterial(false, T), matNear = terrainMaterial(true, T);
  // ---------- anneau intermédiaire : relief à 100 m jusqu'à ~25 km (DEM Copernicus)
  const RG = data.ringG ? data.rel.ring : null, ringH = data.ringG;
  const inBox = (x, y, x0, y0, w, h, m) => x > x0 + m && x < x0 + w - m && y < y0 - m && y > y0 - h + m;
  const M = data.mid, midW = (M.w - 1) * M.step, midH = (M.h - 1) * M.step;
  const bil = (G, x0, y0, st, nx, ny) => (x, y) => { const fi = (x - x0) / st, fj = (y0 - y) / st; const i0 = Math.max(0, Math.min(nx - 2, Math.floor(fi))), j0 = Math.max(0, Math.min(ny - 2, Math.floor(fj))), a = fi - i0, b = fj - j0;
    return (G[j0 * nx + i0] * (1 - a) + G[j0 * nx + i0 + 1] * a) * (1 - b) + (G[(j0 + 1) * nx + i0] * (1 - a) + G[(j0 + 1) * nx + i0 + 1] * a) * b; };
  const F = data.far, FN = F.n;
  const baseH = RG ? bil(ringH, RG.x0, RG.y0, RG.step, RG.w, RG.h) : bil(far, F.x0, F.y0, F.step, FN, FN);
  // ---------- Pic du Midi d'Ossau : relief fin (40 m) raccordé au relief qui l'entoure
  if (data.picG) { const g = data.pic, N = g.n, G = data.picG;
    const ext = (N - 1) * g.step, band = 900, P = new Float32Array(N * N * 3), K = new Float32Array(N * N * 3), Hh = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = g.x0 + i * g.step, y = g.y0 - j * g.step, e = Math.min(i, j, N - 1 - i, N - 1 - j) * g.step, w = Math.min(1, e / band), ws = w * w * (3 - 2 * w);
      Hh[j * N + i] = baseH(x, y) * (1 - ws) + G[j * N + i] * ws; }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = j * N + i, x = g.x0 + i * g.step, y = g.y0 - j * g.step, h = Hh[k];
      const hx = Hh[j * N + Math.min(N - 1, i + 1)] - Hh[j * N + Math.max(0, i - 1)], hy = Hh[Math.min(N - 1, j + 1) * N + i] - Hh[Math.max(0, j - 1) * N + i];
      groundColor(tmp, 0, h, Math.hypot(hx, hy) / (2 * g.step), R()); P[k * 3] = x; P[k * 3 + 1] = h + .5; P[k * 3 + 2] = -y; K[k * 3] = tmp.r; K[k * 3 + 1] = tmp.g; K[k * 3 + 2] = tmp.b; }
    gridChunks(N, N, P, K, 50, null, matFar, ground);
    // le relief qui l'entoure s'enfonce sous le relief fin, hors de la bande de raccord
    if (RG) { for (let j = 0; j < RG.h; j++) for (let i = 0; i < RG.w; i++) if (inBox(RG.x0 + i * RG.step, RG.y0 - j * RG.step, g.x0, g.y0, ext, ext, band)) ringH[j * RG.w + i] -= 80; }
    else for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) if (inBox(F.x0 + i * F.step, F.y0 - j * F.step, g.x0, g.y0, ext, ext, band)) far[j * FN + i] -= 80;
  }
  if (RG) { const rw = (RG.w - 1) * RG.step, rh = (RG.h - 1) * RG.step;
    // sous l'anneau moyen (50 m), l'anneau à 100 m passe légèrement dessous ; idem pour le lointain sous l'anneau à 100 m
    for (let j = 0; j < RG.h; j++) for (let i = 0; i < RG.w; i++) if (inBox(RG.x0 + i * RG.step, RG.y0 - j * RG.step, M.x0, M.y0, midW, midH, 0)) ringH[j * RG.w + i] -= 6;
    for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) if (inBox(F.x0 + i * F.step, F.y0 - j * F.step, RG.x0, RG.y0, rw, rh, 0)) far[j * FN + i] -= 15;
    const f = regular({ x0: RG.x0, y0: RG.y0, w: RG.w, h: RG.h }, ringH, RG.step, lcmAt);
    gridChunks(f.nxg, f.nyg, f.P, f.K, 50, (i, j) => inBox(RG.x0 + i * RG.step, RG.y0 - j * RG.step, M.x0, M.y0, midW, midH, 900), matFar, ground); }
  { const f = regular(data.far, far, data.far.step, () => 0);
    const sk = RG ? [RG.x0, RG.y0, (RG.w - 1) * RG.step, (RG.h - 1) * RG.step, 1200] : [M.x0, M.y0, midW, midH, 900];
    gridChunks(f.nxg, f.nyg, f.P, f.K, 40, (i, j) => inBox(F.x0 + i * F.step, F.y0 - j * F.step, ...sk), matFar, ground); }
  { const f = regular(data.mid, mid, data.mid.step, lcmAt); gridChunks(f.nxg, f.nyg, f.P, f.K, 48, null, matFar, ground); }

  // ---------- anneau proche (couloir autour de la route)
  const NR = data.near.rows, NC = data.near.cols, offs = data.near.offs, CS = data.near.s;
  const nearP = new Float32Array(NR * NC * 3), nearK = new Float32Array(NR * NC * 3);
  const sStep = CS[1] - CS[0];
  for (let r = 0; r < NR; r++) {
    const s = Math.max(0, Math.min(course.L, CS[r])); const [a] = course.idx(s); const hw = course.halfW(a);
    for (let c = 0; c < NC; c++) {
      const k = r * NC + c, x = nxA[k], y = nyA[k], h = nh[k], o = Math.abs(offs[c]);
      const kl = r * NC + Math.max(0, c - 1), kr = r * NC + Math.min(NC - 1, c + 1), ku = Math.max(0, r - 1) * NC + c, kd = Math.min(NR - 1, r + 1) * NC + c;
      const dl = Math.hypot(nxA[kr] - nxA[kl], nyA[kr] - nyA[kl]) || 1, du = Math.hypot(nxA[kd] - nxA[ku], nyA[kd] - nyA[ku]) || 1;
      const slope = Math.hypot((nh[kr] - nh[kl]) / dl, (nh[kd] - nh[ku]) / du);
      groundColor(tmp, lcAt(x, y), h, slope, R());
      if (lcAt(x, y) === 1) tmp.lerp(C.shrub, .45);
      if (o < hw + 1.2) tmp.copy(C.gravel); else if (o < hw + 7) tmp.lerp(C.verge, .7);
      nearP[k * 3] = x; nearP[k * 3 + 1] = h; nearP[k * 3 + 2] = -y; nearK[k * 3] = tmp.r; nearK[k * 3 + 1] = tmp.g; nearK[k * 3 + 2] = tmp.b;
    }
  }
  const nearChunks = [];
  {
    // blocs de 40 rangées (320 m), pleine largeur
    for (let r0 = 0; r0 < NR - 1; r0 += 40) {
      const tmpG = new THREE.Group();
      const r1 = Math.min(NR - 1, r0 + 40);
      const sub = (arrS) => arrS.subarray(r0 * NC * 3, (r1 + 1) * NC * 3);
      gridChunks(NC, r1 - r0 + 1, sub(nearP), sub(nearK), 200, null, matNear, tmpG, true);
      tmpG.children.forEach(m => { m.userData.s0 = CS[r0]; m.userData.s1 = CS[r1]; nearChunks.push(m); ground.add(m); });
    }
  }
  // hauteur et position dans le couloir pour (s, o)
  const colOf = o => { let lo = 0, hi = NC - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (offs[m] <= o) lo = m; else hi = m; } return [lo, hi, (o - offs[lo]) / (offs[hi] - offs[lo])]; };
  function nearAt(s, o) {
    const rf = (s - CS[0]) / sStep, r0 = Math.max(0, Math.min(NR - 2, Math.floor(rf))), fr = Math.min(1, Math.max(0, rf - r0));
    const [c0, c1, fc] = colOf(Math.max(offs[0], Math.min(offs[NC - 1], o)));
    const v = (A, r, c) => A[r * NC + c];
    const bil = A => (v(A, r0, c0) * (1 - fc) + v(A, r0, c1) * fc) * (1 - fr) + (v(A, r0 + 1, c0) * (1 - fc) + v(A, r0 + 1, c1) * fc) * fr;
    return { x: bil(nxA), y: bil(nyA), h: bil(nh) };
  }

  // ---------- route (ruban), avec enrobé et marquage procéduraux
  const roadMat = new THREE.MeshLambertMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  roadMat.onBeforeCompile = sh => {
    sh.uniforms.uSun = { value: SUN };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aRd;varying vec3 vRd;varying vec3 vWP;').replace('#include <project_vertex>', '#include <project_vertex>\nvRd=aRd;vWP=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRd;varying vec3 vWP;uniform vec3 uSun;' + NOISE).replace('#include <color_fragment>', `#include <color_fragment>
      float u=vRd.x, v=vRd.y, vv=vRd.z; float hw=vv>0.5?1.5:3.4; bool green=vv>0.5;
      float fw=max(fwidth(u),fwidth(v)*0.25);
      float far=smoothstep(0.02,0.25,fw);
      vec3 base=green?vec3(.40,.40,.39):vec3(.33,.33,.34);
      float big=fbm(vec2(v*0.012,u*0.02)+(green?7.:0.));
      base*=0.86+0.28*big;
      base=mix(base,base*vec3(1.05,1.0,.92),smoothstep(.5,.75,fbm(vec2(v*.03,u*.1)+11.)));
      float rep=smoothstep(.70,.74,vn(vec2(floor(v/2.5)*0.37,floor((u+3.)/1.2)*0.53))+0.25*(vn(vec2(v*.05,u*.2))-.5));
      if(!green) base=mix(base,base*vec3(.80,.80,.82)*(0.9+0.2*vn(vec2(v*.4,u))),rep*(0.5+0.4*h21(vec2(floor(v/2.5),floor(u)))));
      if(!green){float tr=0.;for(int k=-1;k<=1;k+=2){float lc=float(k)*1.7;tr+=exp(-pow((u-lc-0.6)/0.25,2.))+exp(-pow((u-lc+0.6)/0.25,2.));}
        base*=1.+0.07*tr*(0.6+0.8*fbm(vec2(v*.08,u)));}
      float grain=(fbm(vec2(v,u)*6.)-.5)*(green?0.18:0.28);
      base*=1.+grain*(1.-far);
      base*=0.94+0.12*h21(floor(vec2(v,u)*12.))*(1.-far);
      float edge=abs(u)-(hw-0.12-0.25*fbm(vec2(v*.4,u)));
      base=mix(base,vec3(.42,.39,.33)*(0.8+0.4*vn(vec2(v*2.,u*4.))),smoothstep(-0.05,0.08,edge));
      if(!green){
        vec3 paint=vec3(.80,.80,.76);
        float seg=floor((v+0.7*h21(vec2(floor(v/13.),3.)))/13.);
        float dl=3.+0.35*(h21(vec2(seg,1.))-.5);
        float inDash=step(mod(v,13.),dl);
        float cl=1.-smoothstep(0.06-fw,0.06+fw,abs(u+0.03*(vn(vec2(v*.05,1.))-.5)));
        float wearC=0.25+0.45*h21(vec2(seg,5.))+0.55*(fbm(vec2(v*1.3,u*9.))-.5);
        float pc=cl*inDash*clamp(1.15-wearC*1.3,0.,1.);
        float el=1.-smoothstep(0.06-fw,0.06+fw,abs(abs(u)-(hw-0.35)));
        float wearE=0.15+0.75*fbm(vec2(v*0.035,u>0.?1.:5.))+0.5*(fbm(vec2(v*1.7,u*11.))-.5);
        float pe=el*clamp(1.1-wearE*1.2,0.,1.);
        base=mix(base,paint,max(pc,pe)*0.88*(1.-far*0.5));
      }
      // fissures : une longue fissure de joint près de l'axe, des fissures fines par plaques, des reprises au bitume
      float near=1.-smoothstep(0.004,0.05,fw);
      float joint=1.-smoothstep(0.0,0.025+fw,abs(u-0.35-0.5*(fbm(vec2(v*.045,2.))-.5)-0.06*(vn(vec2(v*.9,4.))-.5)));
      joint*=smoothstep(.45,.6,fbm(vec2(v*.02,9.)));
      float zone=smoothstep(.58,.72,fbm(vec2(v*.025,u*.18)+23.));
      float net=1.-smoothstep(0.0,0.018+fw*.7,abs(fbm(vec2(v*.55,u*.75)+31.)-.5));
      float net2=1.-smoothstep(0.0,0.014+fw*.7,abs(vn(vec2(v*1.7,u*2.2)+5.)-.5));
      float ck=max(joint*.9,max(net,net2*.7)*zone)*near;
      if(green) ck*=.45;
      float seal=smoothstep(.0,.06,max(joint,net*zone)*near)*(1.-smoothstep(.06,.14,max(joint,net*zone)));
      base*=1.-0.10*seal;
      base=mix(base,base*.45,ck*.85);
      // reflet doux du soleil bas sur l'enrobé lisse (sans éblouir)
      vec3 V=normalize(cameraPosition-vWP); vec3 R=reflect(-V,vec3(0.,1.,0.));
      float sh=pow(max(dot(R,normalize(uSun)),0.),14.)*(0.55+0.45*fbm(vec2(v*.2,u*.6)));
      base+=vec3(1.,.86,.66)*sh*0.10;
      diffuseColor.rgb=s2l(base);`);
  };
  { const n = course.n, P = [], A = [], I = [];
    for (let i = 0; i < n; i++) {
      const hw = course.halfW(i) + 0.45, nx = course.TY[i], ny = -course.TX[i];
      for (const side of [-1, 1]) { P.push(course.X[i] + nx * hw * side, course.H[i] + 0.03, -(course.Y[i] + ny * hw * side)); A.push(hw * side, course.S[i], course.surf[i]); }
      if (i < n - 1) { const a = i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    // découpe en tronçons de 500 m
    const per = 100;
    for (let i0 = 0; i0 < n - 1; i0 += per) {
      const i1 = Math.min(n - 1, i0 + per), g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P.slice(i0 * 6, (i1 + 1) * 6), 3));
      g.setAttribute('aRd', new THREE.Float32BufferAttribute(A.slice(i0 * 6, (i1 + 1) * 6), 3));
      const idx = []; for (let i = 0; i < i1 - i0; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); scene.add(new THREE.Mesh(g, roadMat));
    }
  }
  // giratoire du demi-tour : anneau d'enrobé et îlot central en herbe
  { const ra = data.ra, h = course.H[course.n - 1] + 0.03, P = [], A = [], I = [], seg = 96, rin = ra.R - 3.5, rout = ra.R + 3.2;
    for (let k = 0; k <= seg; k++) { const t = k / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      P.push(ra.x + c * rin, h, -(ra.y + s * rin), ra.x + c * rout, h, -(ra.y + s * rout));
      const v = t * ra.R; A.push(-3.35, v, 0, 3.35, v, 0);
      if (k < seg) { const a = k * 2; I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aRd', new THREE.Float32BufferAttribute(A, 3)); g.setIndex(I); g.computeVertexNormals();
    const ringMat = roadMat.clone(); ringMat.side = THREE.DoubleSide; ringMat.onBeforeCompile = roadMat.onBeforeCompile; scene.add(new THREE.Mesh(g, ringMat));
    const isl = new THREE.Mesh(new THREE.CylinderGeometry(rin, rin + .2, .35, 48), new THREE.MeshLambertMaterial({ color: srgb(.36, .5, .2) }));
    isl.position.set(ra.x, h + .1, -ra.y); scene.add(isl);
  }

  // ---------- ponts : parapets en pierre
  const stoneMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  stoneMat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', '#include <project_vertex>\nvWP=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;' + NOISE).replace('#include <color_fragment>', `#include <color_fragment>
      vec2 q=vec2(vWP.x+vWP.z,vWP.y); float row=floor(q.y/0.26+0.3*vn(vec2(q.x*.7,1.))); float bw=0.38+0.4*h21(vec2(row,3.)); vec2 b=vec2(q.x/bw+h21(vec2(row,7.))*3.,row+fract(q.y/0.26));
      vec2 f=fract(b); float mortar=smoothstep(0.,0.06,f.x)*smoothstep(1.,.94,f.x)*smoothstep(0.,.1,f.y)*smoothstep(1.,.9,f.y);
      diffuseColor.rgb*=(0.75+0.45*h21(floor(b)))*(0.55+0.45*mortar)*(0.85+0.3*fbm(q*3.));`);
  };
  { const geos = []; const B = data.route.B; const n = course.n; const used = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (B[i]) for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) used[k] = 1;
    const stone = srgb(.62, .58, .50);
    for (let i = 0; i < n - 1; i++) if (used[i] && used[i + 1]) for (const side of [-1, 1]) {
      const hw = course.halfW(i) + 0.75, nx = course.TY[i], ny = -course.TX[i];
      const x0 = course.X[i] + nx * hw * side, y0 = course.Y[i] + ny * hw * side, x1 = course.X[i + 1] + nx * hw * side, y1 = course.Y[i + 1] + ny * hw * side;
      const len = Math.hypot(x1 - x0, y1 - y0) + 0.05, hgt = 0.95;
      const box = new THREE.BoxGeometry(len, hgt + 2.2, 0.45); box.translate(0, (hgt - 2.2) / 2, 0);
      const m = new THREE.Matrix4().makeRotationY(Math.atan2(y1 - y0, x1 - x0)); m.setPosition((x0 + x1) / 2, (course.H[i] + course.H[i + 1]) / 2, -(y0 + y1) / 2);
      box.applyMatrix4(m); const cnt = box.attributes.position.count, col = new Float32Array(cnt * 3); for (let k = 0; k < cnt; k++) { col[k * 3] = stone.r; col[k * 3 + 1] = stone.g; col[k * 3 + 2] = stone.b; }
      box.setAttribute('color', new THREE.BufferAttribute(col, 3)); geos.push(box);
    }
    if (geos.length) scene.add(new THREE.Mesh(mergeGeometries(geos), stoneMat));
  }

  // ---------- le gave
  const waterMat = new THREE.MeshPhongMaterial({ color: srgb(.20, .32, .34), specular: 0x9aa6ad, shininess: 60, transparent: true, opacity: .93 });
  const wU = { uT: { value: 0 } };
  waterMat.onBeforeCompile = sh => { sh.uniforms.uT = wU.uT;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', '#include <project_vertex>\nvWP=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uT;varying vec3 vWP;' + NOISE).replace('#include <color_fragment>', `#include <color_fragment>
      float w=fbm(vWP.xz*0.25+vec2(0.,uT*0.6))*0.6+fbm(vWP.xz*1.1-vec2(uT*0.9,0.))*0.4;
      diffuseColor.rgb*=0.75+0.6*w; diffuseColor.rgb+=vec3(0.06)*smoothstep(.72,.9,w);`); };
  for (const rv of data.rivers) {
    const P = [], I = []; const n = rv.x.length, hw = 7;
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let tx = rv.x[b] - rv.x[a], ty = rv.y[b] - rv.y[a]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      for (const sd of [-1, 1]) P.push(rv.x[i] + ty * hw * sd, rv.h[i], -(rv.y[i] - tx * hw * sd));
      if (i < n - 1) { const a2 = i * 2; I.push(a2, a2 + 1, a2 + 2, a2 + 1, a2 + 3, a2 + 2); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); g.computeBoundingSphere();
    scene.add(new THREE.Mesh(g, waterMat));
  }

  // ---------- végétation générée : arbres en panneaux croisés, dessinés au hasard (aucun motif répété à l'identique)
  const TW = 256, TH = 512, TILES = ['oak', 'oak2', 'ash', 'beech', 'fir', 'fir2', 'pine', 'bush'];
  const atlas = (typeof document !== 'undefined') ? document.createElement('canvas') : null;
  let treeTex = null;
  if (atlas) {
    atlas.width = TW * TILES.length; atlas.height = TH; const g = atlas.getContext('2d'); const r = rng(42);
    const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
    const leaves = (ox, cx, cy, rx, ry, n, hue, sat, lum, sz) => { for (let i = 0; i < n; i++) { const a = r() * 6.283, d = Math.sqrt(r()); const x = cx + Math.cos(a) * rx * d, y = cy + Math.sin(a) * ry * d;
        const shade = (x - cx) / rx * -6 + (y - cy) / ry * -9 + (r() - .5) * 10; g.fillStyle = hsl(hue + (r() - .5) * 14, sat + (r() - .5) * 10, Math.max(6, lum + shade)); g.beginPath(); g.ellipse(ox + x, y, sz * (0.6 + r() * .8), sz * (0.4 + r() * .5), r() * 3, 0, 6.283); g.fill(); } };
    const trunk = (ox, x, y0, y1, w) => { g.strokeStyle = '#4a3b2c'; g.lineCap = 'round'; g.lineWidth = w; g.beginPath(); g.moveTo(ox + x, y0); g.quadraticCurveTo(ox + x + (r() - .5) * 10, (y0 + y1) / 2, ox + x + (r() - .5) * 6, y1); g.stroke();
      g.lineWidth = w * .35; for (let k = 0; k < 6; k++) { const yy = y1 + (y0 - y1) * (0.1 + r() * .5); g.beginPath(); g.moveTo(ox + x, yy); g.lineTo(ox + x + (r() - .5) * 120, yy - 30 - r() * 60); g.stroke(); } };
    TILES.forEach((t, k) => { const ox = k * TW;
      if (t === 'oak' || t === 'oak2' || t === 'beech') { trunk(ox, 128, 510, 250, 16); const hue = t === 'beech' ? 92 : 84, lum = t === 'beech' ? 30 : 26;
        for (let b = 0; b < 7; b++) leaves(ox, 128 + (r() - .5) * 110, 200 + (r() - .5) * 150, 55 + r() * 35, 50 + r() * 30, 520, hue, 45, lum, 6); }
      else if (t === 'ash') { trunk(ox, 128, 510, 180, 12); for (let b = 0; b < 9; b++) leaves(ox, 128 + (r() - .5) * 100, 140 + r() * 220, 40 + r() * 30, 45 + r() * 25, 380, 88, 42, 31, 5); }
      else if (t === 'fir' || t === 'fir2') { g.fillStyle = '#3b2f24'; g.fillRect(ox + 124, 380, 8, 130);
        for (let y = 470; y > 20; y -= 3 + r() * 3) { const f = (470 - y) / 450, w = (1 - f) * 110 + 6; for (let s = -1; s <= 1; s += 2) { g.strokeStyle = hsl(150 + (r() - .5) * 12, 30, 13 + r() * 9 + (s < 0 ? 4 : 0)); g.lineWidth = 3 + r() * 3; g.beginPath(); g.moveTo(ox + 128, y); g.quadraticCurveTo(ox + 128 + s * w * .6, y - 4, ox + 128 + s * w * (0.8 + r() * .3), y + 10 + r() * 10); g.stroke(); } } }
      else if (t === 'pine') { trunk(ox, 128, 510, 160, 11); for (let b = 0; b < 6; b++) leaves(ox, 128 + (r() - .5) * 140, 110 + r() * 90, 50, 30, 300, 120, 30, 20, 6); }
      else { for (let b = 0; b < 5; b++) leaves(ox, 128 + (r() - .5) * 120, 400 + (r() - .5) * 60, 70, 60, 450, 86, 42, 26, 6); }
    });
    treeTex = new THREE.CanvasTexture(atlas); treeTex.colorSpace = THREE.SRGBColorSpace; treeTex.anisotropy = 4;
  }
  const treeMat = new THREE.MeshLambertMaterial({ map: treeTex, alphaTest: .45, side: THREE.DoubleSide });
  treeMat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vec3(0.,1.,0.)); vec3 nonPerturbedNormal = normal;'); };
  const cross = (k, w, h) => { const P = [], N = [], U = [], I = [];
    for (let q = 0; q < 3; q++) { const a = q * Math.PI / 3, cx = Math.cos(a) * w / 2, cz = Math.sin(a) * w / 2, b = P.length / 3;
      P.push(-cx, 0, -cz, cx, 0, cz, cx, h, cz, -cx, h, -cz); for (let i = 0; i < 4; i++) N.push(0, 0.75, 0);
      const u0 = k / TILES.length + 0.5 / atlas?.width, u1 = (k + 1) / TILES.length - 0.5 / (atlas?.width || 1); U.push(u0, 0, u1, 0, u1, 1, u0, 1); I.push(b, b + 1, b + 2, b, b + 2, b + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); return g; };
  // types : 0 chêne, 1 chêne 2, 2 frêne, 3 hêtre, 4 sapin, 5 sapin 2, 6 pin, 7 buisson
  const GEO = [cross(0, 9, 17), cross(1, 10, 18), cross(2, 8, 19), cross(3, 10, 20), cross(4, 7, 22), cross(5, 7, 26), cross(6, 8, 17), cross(7, 4.5, 8.5)];
  const treeChunks = [];
  const CH = 400;
  const nChunks = Math.ceil((CS[CS.length - 1] - CS[0]) / CH);
  const rivPts = []; for (const rv of data.rivers) for (let i = 0; i < rv.x.length; i += 2) rivPts.push(rv.x[i], rv.y[i]);
  const nearRiver = (x, y) => { for (let i = 0; i < rivPts.length; i += 2) { const dx = rivPts[i] - x, dy = rivPts[i + 1] - y; if (dx * dx + dy * dy < 144) return true; } return false; };
  for (let k = 0; k < nChunks; k++) {
    const s0 = CS[0] + k * CH, s1 = s0 + CH, r = rng(1000 + k);
    const lists = GEO.map(() => []);
    const cand = Math.round(CH * 2300 / 75);
    const push = (t, p, sc) => { const v = 0.82 + r() * .3; lists[t].push(p.x, p.h - .3, -p.y, sc, r() * 6.283, v * (0.95 + r() * .1), v, v * (0.9 + r() * .15)); };
    for (let q = 0; q < cand; q++) {
      const s = s0 + r() * CH, o = (r() * 2 - 1) * 1150, ao = Math.abs(o);
      const sc = Math.max(0, Math.min(course.L, s)); const [ia] = course.idx(sc); const hw = course.halfW(ia), green = course.surf[ia];
      if (ao < hw + 4.5) continue;
      const fall = ao < 260 ? 1 : Math.max(0.08, 1 - (ao - 260) / 600);
      if (r() > fall) continue;
      const p = nearAt(s, o); const lc = lcAt(p.x, p.y);
      if (Math.hypot(p.x - data.ra.x, p.y - data.ra.y) < data.ra.R + 8) continue; // rien sur l'anneau du giratoire
      const floor = p.h - course.H[ia] < 35; // fond de vallée : ouvert
      let dens = lc === 1 ? (floor ? (ao < 150 ? .07 : .18) : (ao < 150 ? .5 : 1)) : lc === 2 ? (floor ? .05 : .12) : lc === 4 ? .02 : lc === 9 ? .03 : .012;
      if (green && ao < 40) dens *= .15;
      if (r() > dens) continue;
      if (lc !== 1 && ao < 60 && nearRiver(p.x, p.y)) continue;
      const h = p.h; let scale = (.75 + r() * .5) * (ao < 60 ? .72 : ao < 150 ? .86 : 1);
      if (lc === 2 || (lc !== 1 && r() < .35)) { push(7, p, .8 + r() * .8); continue; }
      if (lc === 9) { push(r() < .5 ? 0 : 2, p, .45 + r() * .2); continue; }
      const conif = h < 650 ? .05 : h < 900 ? .3 : h < 1300 ? .55 : .9;
      if (r() < conif) push(h > 1400 ? 6 : (r() < .5 ? 4 : 5), p, scale * 1.05);
      else push(h > 800 ? 3 : [0, 1, 2, 3][Math.floor(r() * 4)], p, scale);
    }
    for (let s = s0; s < s1; s += 100) for (const side of [-1, 1]) {
      const sc = Math.max(0, Math.min(course.L, s)); const [ia] = course.idx(sc); if (r() > (course.surf[ia] ? .05 : .14)) continue;
      const len = 30 + r() * 70, off = (course.halfW(ia) + 5 + r() * 3) * side;
      for (let t = 0; t < len; t += 1.8 + r() * 1.4) { const p = nearAt(s + t, off + (r() - .5)); if (Math.hypot(p.x - data.ra.x, p.y - data.ra.y) < data.ra.R + 8) continue; if (r() < .05) push(r() < .5 ? 0 : 2, p, .55 + r() * .25); else push(7, p, .5 + r() * .4); }
    }
    const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), e = new THREE.Euler(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), cc = new THREE.Color();
    lists.forEach((L, t) => { const cnt = L.length / 8; if (!cnt) return; const im = new THREE.InstancedMesh(GEO[t], treeMat, cnt);
      for (let i = 0; i < cnt; i++) { const b = i * 8; e.set(0, L[b + 4], 0); qn.setFromEuler(e); sv.set(L[b + 3], L[b + 3] * (0.9 + (i % 7) * .03), L[b + 3]); pv.set(L[b], L[b + 1], L[b + 2]); m4.compose(pv, qn, sv); im.setMatrixAt(i, m4); cc.setRGB(L[b + 5], L[b + 6], L[b + 7]); im.setColorAt(i, cc); }
      im.computeBoundingSphere(); im.userData.s0 = s0; im.userData.s1 = s1; treeChunks.push(im); scene.add(im); });
  }

  // ---------- herbes hautes en touffes le long de la chaussée (vent léger)
  const grassTex = (() => { const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256; const g = cv.getContext('2d'); const r = rng(77);
    for (let half = 0; half < 2; half++) { const ox = half * 256;
      for (let k = 0; k < (half ? 110 : 200); k++) {
        const x0 = ox + 18 + r() * 220, len = (half ? 120 : 90) + r() * (half ? 130 : 150), bend = (r() - .5) * 70, w = 1.5 + r() * 2.8;
        const t = r(), dry = r() < (half ? .22 : .08);
        const col = dry ? `hsl(${48 + r() * 10},${35 + r() * 15}%,${50 + r() * 14}%)` : `hsl(${80 + r() * 28},${30 + r() * 25}%,${20 + t * 20}%)`;
        g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, 256);
        g.quadraticCurveTo(x0 + bend * .3, 256 - len * .55, x0 + bend, 256 - len); g.stroke();
        if (half && r() < .35) { g.fillStyle = `hsl(${40 + r() * 15},30%,${55 + r() * 15}%)`; g.beginPath(); g.ellipse(x0 + bend, 256 - len, 2.2, 7, bend * .006, 0, 7); g.fill(); }
      } }
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; return tx; })();
  const gU = { uT: { value: 0 } };
  const grassMat = new THREE.MeshLambertMaterial({ map: grassTex, alphaTest: .4, side: THREE.DoubleSide });
  grassMat.onBeforeCompile = sh => { sh.uniforms.uT = gU.uT;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 ip=instanceMatrix[3].xyz; float ph=ip.x*.31+ip.z*.17;
      float sw=(sin(uT*1.7+ph)+.5*sin(uT*2.9+ph*1.7))*.09*uv.y*uv.y; transformed.x+=sw; transformed.z+=sw*.6;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vec3(0.,1.,0.)); vec3 nonPerturbedNormal = normal;'); };
  const tuft = (u0, u1, w, h) => { const P = [], N = [], U = [], I = [];
    for (let q = 0; q < 2; q++) { const a = q * Math.PI / 2 + .4, cx = Math.cos(a) * w / 2, cz = Math.sin(a) * w / 2, b = P.length / 3;
      P.push(-cx, 0, -cz, cx, 0, cz, cx, h, cz, -cx, h, -cz); for (let i = 0; i < 4; i++) N.push(0, 1, 0);
      U.push(u0, 0, u1, 0, u1, 1, u0, 1); I.push(b, b + 1, b + 2, b, b + 2, b + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); return g; };
  const GG = [tuft(0.004, .496, .9, .5), tuft(.504, .996, .8, .75)];
  const grassChunks = [];
  { const GC = 150, m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), e = new THREE.Euler(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), cc = new THREE.Color();
    for (let s0 = 0; s0 < course.L; s0 += GC) { const r = rng(5000 + s0), L = [[], []];
      for (let s = s0; s < Math.min(course.L, s0 + GC); s += .22) for (const side of [-1, 1]) {
        const [ia] = course.idx(s); if (data.route.B[ia] || data.route.B[Math.min(course.n - 1, ia + 2)] || data.route.B[Math.max(0, ia - 2)]) continue; const hw = course.halfW(ia), o = hw + .15 + Math.pow(r(), 2.2) * 4.5;
        if (r() > (o < hw + 1.2 ? .95 : .6)) continue;
        const p = nearAt(s + (r() - .5) * .4, o * side), t = r() < .22 ? 1 : 0;
        { let onRoad = false; const X = course.X, Y = course.Y; for (let j = Math.max(0, ia - 10); j < Math.min(course.n - 1, ia + 10) && !onRoad; j++) { const vx = X[j + 1] - X[j], vy = Y[j + 1] - Y[j], tt = Math.max(0, Math.min(1, ((p.x - X[j]) * vx + (p.y - Y[j]) * vy) / (vx * vx + vy * vy || 1))); if (Math.hypot(p.x - X[j] - vx * tt, p.y - Y[j] - vy * tt) < course.halfW(j) + .35) onRoad = true; } if (onRoad) continue; }
        L[t].push(p.x, p.h - .05, -p.y, .55 + r() * .6, r() * 6.28, .75 + r() * .3);
      }
      L.forEach((A, t) => { const cnt = A.length / 6; if (!cnt) return; const im = new THREE.InstancedMesh(GG[t], grassMat, cnt);
        for (let i = 0; i < cnt; i++) { const b = i * 6; e.set(0, A[b + 4], 0); qn.setFromEuler(e); sv.set(A[b + 3], A[b + 3] * (.8 + (i % 5) * .1), A[b + 3]); pv.set(A[b], A[b + 1], A[b + 2]); m4.compose(pv, qn, sv); im.setMatrixAt(i, m4); const v = A[b + 5]; cc.setRGB(v, v, v * .95); im.setColorAt(i, cc); }
        im.computeBoundingSphere(); im.userData.s0 = s0; im.userData.s1 = s0 + GC; grassChunks.push(im); scene.add(im); });
    } }

  // ---------- ciel, soleil, brume
  const sky = new Sky(); sky.scale.setScalar(60000); scene.add(sky);
  const sun = SUN.clone();
  const su = sky.material.uniforms; su.turbidity.value = 6.5; su.rayleigh.value = 1.5; su.mieCoefficient.value = .007; su.mieDirectionalG.value = .80; su.sunPosition.value.copy(sun);
  scene.fog = new THREE.FogExp2(srgb(.80, .79, .76), 0.000026);
  const hemi = new THREE.HemisphereLight(srgb(.80, .83, .90), srgb(.45, .38, .26), 2.1); scene.add(hemi);
  const dir = new THREE.DirectionalLight(srgb(1, .84, .62), 3.6); dir.position.copy(sun).multiplyScalar(1000); scene.add(dir); scene.add(dir.target);

  // affichage par distance le long du parcours
  function updateVisibility(s, forward) {
    const a = forward > 0 ? s - 300 : s - 2200, b = forward > 0 ? s + 2200 : s + 300;
    for (const m of nearChunks) m.visible = m.userData.s1 > a - 800 && m.userData.s0 < b + 800;
    for (const m of treeChunks) m.visible = m.userData.s1 > a && m.userData.s0 < b;
    const ga = forward > 0 ? s - 40 : s - 450, gb = forward > 0 ? s + 450 : s + 40;
    for (const m of grassChunks) m.visible = m.userData.s1 > ga && m.userData.s0 < gb;
  }
  return { scene, updateVisibility, tick: t => { wU.uT.value = t; gU.uT.value = t; } };
}
