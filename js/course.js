// Parcours : aller, tour du giratoire, retour. Toutes les distances en mètres.
export function makeCourse(data, opts) {
  const r = data.route, S = r.S, X = r.X, Y = r.Y, H = r.H, surf = r.surf;
  const n = S.length, L = S[n - 1];
  // pente lissée (déjà lissée sur 40 m) : dérivée centrée
  const G = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); G[i] = (H[b] - H[a]) / (S[b] - S[a]) * 100; }
  // tangentes lissées pour les normales et la caméra
  const TX = new Float32Array(n), TY = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2); let tx = X[b] - X[a], ty = Y[b] - Y[a]; const l = Math.hypot(tx, ty) || 1; TX[i] = tx / l; TY[i] = ty / l; }
  const halfW = i => surf[i] ? 1.5 : 2.8;            // demi-largeur : voie verte 3 m, route 5,6 m
  const lane = i => surf[i] ? 0.75 : 1.9;             // position du cycliste à droite
  const ra = data.ra;
  const ex = X[n - 1], ey = Y[n - 1];
  const r0 = Math.hypot(ex - ra.x, ey - ra.y), th0 = Math.atan2(ey - ra.y, ex - ra.x);
  const Rl = ra.R + 1.0;                               // rayon de passage du cycliste
  const Lr = 2 * Math.PI * Rl;                         // longueur du tour complet
  const total = 2 * L + Lr;
  function idx(s) { s = Math.max(0, Math.min(L, s)); let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; } const f = (s - S[lo]) / ((S[hi] - S[lo]) || 1); return [lo, hi, f]; }
  const lerp = (a, b, f) => a + (b - a) * f;
  function onRoute(s, side) { // side +1 à droite à l'aller, -1 à droite au retour
    const [a, b, f] = idx(s);
    const x = lerp(X[a], X[b], f), y = lerp(Y[a], Y[b], f), h = lerp(H[a], H[b], f), g = lerp(G[a], G[b], f);
    let tx = lerp(TX[a], TX[b], f), ty = lerp(TY[a], TY[b], f); const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const lo = lerp(lane(a), lane(b), f) * side;
    return { x: x + ty * lo, y: y - tx * lo, h, grade: g * side, hx: tx * side, hy: ty * side, s, surf: surf[f < .5 ? a : b] };
  }
  function at(d) {
    d = Math.max(0, Math.min(total, d));
    if (d <= L) return { ...onRoute(d, 1), phase: 0 };
    if (d >= L + Lr) return { ...onRoute(2 * L + Lr - d, -1), phase: 2 };
    const u = (d - L) / Lr;                            // 0..1 autour du giratoire, sens inverse des aiguilles
    const th = th0 + u * 2 * Math.PI;
    const blend = Math.min(1, Math.min(u, 1 - u) / 0.12);
    const e = blend * blend * (3 - 2 * blend);
    const rad = lerp(r0, Rl, e);
    const x = ra.x + Math.cos(th) * rad, y = ra.y + Math.sin(th) * rad;
    return { x, y, h: H[n - 1], grade: 0, hx: -Math.sin(th), hy: Math.cos(th), s: L, phase: 1, surf: 0 };
  }
  // position GPS réelle pour le .fit (approximation équirectangulaire locale)
  const o = data.origin;
  const toLonLat = (x, y) => ({ lon: o.lon + x / o.kx, lat: o.lat + y / o.ky });
  return { L, Lr, total, at, toLonLat, S, X, Y, H, G, TX, TY, surf, halfW, n, idx };
}
