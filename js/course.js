// Parcours : aller, tour du giratoire, retour. Toutes les distances en mètres.
export function makeCourse(data, opts) {
  // le tracé GPS entre dans l'anneau du giratoire : on le coupe à l'entrée de l'anneau (le tour se fait ensuite sur l'anneau)
  { const r0 = data.route, ra0 = data.ra, N0 = r0.S.length; let iE = N0 - 1;
    while (iE > 0 && Math.hypot(r0.X[iE] - ra0.x, r0.Y[iE] - ra0.y) < ra0.R + 2.5) iE--;
    if (iE < N0 - 1 && !r0.cut) { for (const k of Object.keys(r0)) if (Array.isArray(r0[k]) && r0[k].length === N0) r0[k] = r0[k].slice(0, iE + 1); r0.cut = true; } }
  const r = data.route, S = r.S, X = r.X, Y = r.Y, H = r.H, surf = r.surf;
  const n = S.length, L = S[n - 1];
  // pente lissée (déjà lissée sur 40 m) : dérivée centrée
  const G = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); G[i] = (H[b] - H[a]) / (S[b] - S[a]) * 100; }
  // tangentes lissées pour les normales et la caméra
  const TX = new Float32Array(n), TY = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2); let tx = X[b] - X[a], ty = Y[b] - Y[a]; const l = Math.hypot(tx, ty) || 1; TX[i] = tx / l; TY[i] = ty / l; }
  const halfW = i => surf[i] ? 1.5 : 3.4;            // demi-largeur : voie verte 3 m, route 6,8 m
  const lane = i => surf[i] ? 0.75 : 2.05;             // position du cycliste à droite
  const ra = data.ra;
  const Rl = ra.R + 1.0;                               // rayon de passage du cycliste
  let Lr = 2 * Math.PI * Rl, total = 2 * L + Lr;       // recalculés une fois les trajectoires connues
  function idx(s) { s = Math.max(0, Math.min(L, s)); let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; } const f = (s - S[lo]) / ((S[hi] - S[lo]) || 1); return [lo, hi, f]; }
  const lerp = (a, b, f) => a + (b - a) * f;
  // pente par paliers (validé) : découpage du profil en segments droits (écart max 0,5 m, segments d'au moins 40 m),
  // pente constante sur chaque palier, arrondie à 0,1 % ; les bosses courtes et raides sont gardées
  const STEPS = (() => { const PS = [], PH = []; for (let s = 0; s <= L; s += 5) { PS.push(s); PH.push(hAt(s)); } if (PS[PS.length - 1] < L) { PS.push(L); PH.push(H[n - 1]); }
    const keep = new Set([0, PS.length - 1]), st = [[0, PS.length - 1]];
    while (st.length) { const [a, b] = st.pop(); let m = -1, e = 0.5;
      for (let i = a + 1; i < b; i++) { const d = Math.abs(PH[i] - (PH[a] + (PH[b] - PH[a]) * (PS[i] - PS[a]) / (PS[b] - PS[a]))); if (d > e) { e = d; m = i; } }
      if (m > 0 && PS[m] - PS[a] >= 40 && PS[b] - PS[m] >= 40) { keep.add(m); st.push([a, m], [m, b]); } }
    const k = [...keep].sort((x, y) => x - y), out = [];
    for (let i = 1; i < k.length; i++) { const a = k[i - 1], b = k[i]; out.push({ s0: PS[a], s1: PS[b], g: Math.round((PH[b] - PH[a]) / (PS[b] - PS[a]) * 1000) / 10 }); }
    return out; })();
  function stepGrade(s) { let lo = 0, hi = STEPS.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (STEPS[m].s1 <= s) lo = m + 1; else hi = m; } return STEPS[lo].g; }
  function hAt(s) { let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; } return lerp(H[lo], H[hi], (s - S[lo]) / ((S[hi] - S[lo]) || 1)); }
  // trajectoire du cycliste : ligne décalée sur la voie de droite puis lissée (pas d'à-coups aux sommets des virages serrés)
  const gsm = (A, sig) => { const R = Math.ceil(sig * 3), K = []; for (let k = -R; k <= R; k++) K.push(Math.exp(-k * k / (2 * sig * sig)));
    const O = new Float64Array(n); for (let i = 0; i < n; i++) { let a = 0, w = 0; for (let k = -R; k <= R; k++) { const j = Math.min(n - 1, Math.max(0, i + k)); a += A[j] * K[k + R]; w += K[k + R]; } O[i] = a / w; } return O; };
  const trail = side => { const PX = new Float64Array(n), PY = new Float64Array(n);
    for (let i = 0; i < n; i++) { const lo = lane(i) * side; PX[i] = X[i] + TY[i] * lo; PY[i] = Y[i] - TX[i] * lo; }
    const SX = gsm(gsm(PX, 1.1), 1.1), SY = gsm(gsm(PY, 1.1), 1.1), QX = new Float64Array(n), QY = new Float64Array(n);
    // garde la trajectoire sur sa voie : ramène chaque point entre 0,4 m de l'axe et 0,5 m du bord
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
      let best = 1e9, fx = 0, fy = 0, nx = 0, ny = 0;
      for (let j = Math.max(0, i - 8); j < Math.min(n - 1, i + 8); j++) { const vx = X[j + 1] - X[j], vy = Y[j + 1] - Y[j], ll = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((SX[i] - X[j]) * vx + (SY[i] - Y[j]) * vy) / ll)), qx = X[j] + vx * t, qy = Y[j] + vy * t, dd = Math.hypot(SX[i] - qx, SY[i] - qy);
        if (dd < best) { best = dd; fx = qx; fy = qy; const l = Math.sqrt(ll); nx = vy / l; ny = -vx / l; } }
      const lat = ((SX[i] - fx) * nx + (SY[i] - fy) * ny) * side, lim = halfW(i) - .5, want = Math.max(.4, Math.min(lim, lat));
      if (want !== lat) { SX[i] = fx + nx * want * side; SY[i] = fy + ny * want * side; }
    }
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let tx = SX[b] - SX[a], ty = SY[b] - SY[a]; const l = Math.hypot(tx, ty) || 1; QX[i] = tx / l; QY[i] = ty / l; }
    const C = new Float64Array(n); for (let i = 1; i < n; i++) C[i] = C[i - 1] + Math.hypot(SX[i] - SX[i - 1], SY[i] - SY[i - 1]);
    return { SX, SY, QX: gsm(QX, 1), QY: gsm(QY, 1), C, k: C[n - 1] / S[n - 1] }; };
  const TR = { 1: trail(1), [-1]: trail(-1) };
  // tour du giratoire dans le sens inverse des aiguilles d'une montre : de la voie d'entrée (aller) à la voie de sortie (retour)
  const RG = (() => { const A0 = TR[1], A1 = TR[-1], sx0 = A0.SX[n - 1], sy0 = A0.SY[n - 1], sx1 = A1.SX[n - 1], sy1 = A1.SY[n - 1];
    const ts = Math.atan2(sy0 - ra.y, sx0 - ra.x), te = Math.atan2(sy1 - ra.y, sx1 - ra.x); let dte = te - ts; while (dte <= Math.PI) dte += 2 * Math.PI; while (dte > 2 * Math.PI) dte -= 2 * Math.PI;
    return { ts, dte, r0: Math.hypot(sx0 - ra.x, sy0 - ra.y), r1: Math.hypot(sx1 - ra.x, sy1 - ra.y) }; })();
  Lr = Rl * RG.dte + 6; total = 2 * L + Lr;
  function onRoute(s, side) { // side +1 à droite à l'aller, -1 à droite au retour
    const [a, b, f] = idx(s), T = TR[side];
    // position à vitesse réelle le long de la trajectoire lissée (paramétrée par sa propre longueur)
    const lam = Math.max(0, Math.min(T.C[n - 1], s * T.k)); let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T.C[m] <= lam) lo = m; else hi = m; }
    const ft = (lam - T.C[lo]) / ((T.C[hi] - T.C[lo]) || 1);
    const x = lerp(T.SX[lo], T.SX[hi], ft), y = lerp(T.SY[lo], T.SY[hi], ft), h = lerp(H[lo], H[hi], ft), g = lerp(G[lo], G[hi], ft);
    let tx = lerp(T.QX[lo], T.QX[hi], ft), ty = lerp(T.QY[lo], T.QY[hi], ft); const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    return { x, y, h, grade: stepGrade(s) * side, gradeRaw: g * side, hx: tx * side, hy: ty * side, s, surf: surf[f < .5 ? a : b] };
  }
  function at(d) {
    d = Math.max(0, Math.min(total, d));
    if (d <= L) return { ...onRoute(d, 1), phase: 0 };
    if (d >= L + Lr) return { ...onRoute(2 * L + Lr - d, -1), phase: 2 };
    const u = (d - L) / Lr;                            // 0..1 autour du giratoire, sens inverse des aiguilles
    const th = RG.ts + u * RG.dte;
    const blend = Math.min(1, Math.min(u, 1 - u) / 0.12);
    const e = blend * blend * (3 - 2 * blend);
    const rad = lerp(u < .5 ? RG.r0 : RG.r1, Rl, e);
    const x = ra.x + Math.cos(th) * rad, y = ra.y + Math.sin(th) * rad;
    return { x, y, h: H[n - 1], grade: 0, hx: -Math.sin(th), hy: Math.cos(th), s: L, phase: 1, surf: 0 };
  }
  // position GPS réelle pour le .fit (approximation équirectangulaire locale)
  const o = data.origin;
  const toLonLat = (x, y) => ({ lon: o.lon + x / o.kx, lat: o.lat + y / o.ky });
  return { L, Lr, total, at, STEPS, toLonLat, S, X, Y, H, G, TX, TY, surf, halfW, n, idx };
}
