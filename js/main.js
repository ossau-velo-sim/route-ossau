import * as THREE from 'three';
import { makeCourse } from './course.js?v=15';
import { buildScene } from './scene.js?v=15';
import { Trainer, HeartRate } from './devices.js?v=15';
import { buildFit } from './fitwriter.js?v=15';

const $ = id => document.getElementById(id);
const fr = (v, d = 1) => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = v => (v > 0.05 ? '+' : v < -0.05 ? '−' : '') + fr(Math.abs(v));
const msg = (t, ms = 4000) => { const m = $('msg'); m.textContent = t; m.style.display = 'block'; clearTimeout(msg.t); msg.t = setTimeout(() => m.style.display = 'none', ms); };

// ---------- réglages mémorisés sur l'appareil
const DEF = { kgR: 111.8, kgB: 12, cda: 0.40, raV: 15, tilt: 30, thr: 142, diff: 100 };
let cfg = { ...DEF };
try { Object.assign(cfg, JSON.parse(localStorage.getItem('ossau-cfg') || '{}')); } catch (e) {}
const saveCfg = () => { try { localStorage.setItem('ossau-cfg', JSON.stringify(cfg)); } catch (e) {} };

// ---------- chargement
async function fetchProgress(url, onP) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' : ' + r.status);
  const len = +r.headers.get('Content-Length') || 0, rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onP(got, len); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out.buffer;
}
const data = await (await fetch('./data/route.json?v=15')).json();
const bin = await fetchProgress('./data/terrain.bin?v=15', (g, l) => { $('lt').textContent = 'Chargement du terrain… ' + fr(g / 1e6, 1) + (l ? ' / ' + fr(l / 1e6, 1) : '') + ' Mo'; if (l) $('bar').firstChild.style.width = (g / l * 100) + '%'; });
$('lt').textContent = 'Construction de la vallée…';
await new Promise(r => setTimeout(r, 30));

try { const pj = await (await fetch('./data/pic.json?v=15')).json(); const pb = await (await fetch('./data/pic.bin?v=15')).arrayBuffer(); data.pic = pj; data.picG = new Float32Array(pb); } catch (e) { console.warn('relief du Pic non chargé', e); }
try {
  const img = u => new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ko; im.src = u; });
  const [rel, rb, si, ni] = await Promise.all([fetch('./data/rel.json?v=15').then(r => r.json()), fetch('./data/ring.bin?v=15').then(r => r.arrayBuffer()), img('./data/sat.jpg?v=15'), img('./data/nrm.jpg?v=15')]);
  const u = new Uint16Array(rb), g = new Float32Array(u.length); for (let i = 0; i < u.length; i++) g[i] = u[i] * rel.ring.scale;
  data.rel = rel; data.ringG = g; data.satImg = si; data.nrmImg = ni;
} catch (e) { console.warn('relief et image satellite non chargés', e); }
const course = makeCourse(data);
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.85;
const tB = performance.now(); const world = buildScene(data, bin, course, renderer); console.log('scène construite en', Math.round(performance.now() - tB), 'ms');
const scene = world.scene;
const camera = new THREE.PerspectiveCamera(62, 1, 0.4, 70000);
// qualité automatique : la définition interne baisse si l'image saccade, remonte si tout est fluide
let qScale = +(localStorage.getItem('ossau-q') || 1) || 1, fpsN = 0, fpsT = performance.now(), fpsV = 0;
function measureFps(now) {
  fpsN++; if (now - fpsT < 3000) return; fpsV = fpsN * 1000 / (now - fpsT); fpsN = 0; fpsT = now;
  if (document.hidden) return;
  const auto = $('autoQ').checked; let nq = qScale;
  if (auto && fpsV < 40 && qScale > 0.5) nq = Math.max(0.5, qScale - 0.15); else if (auto && fpsV > 56 && qScale < 1) nq = Math.min(1, qScale + 0.1);
  if (nq !== qScale) { qScale = nq; try { localStorage.setItem('ossau-q', qScale); } catch (e) {} resize(); }
  $('fpsL').textContent = 'Fluidité : ' + Math.round(fpsV) + ' images par seconde, définition ' + Math.round(qScale * 100) + ' %';
}
function resize() {
  const cv = renderer.domElement, w = cv.clientWidth || innerWidth, h = cv.clientHeight || innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1280 / w) * qScale); // rendu interne d'environ 1280 px de large, comme sur la tablette
  renderer.setSize(w, h, false); camera.aspect = w / h;
  // paysage : 80° de champ en largeur ; portrait : 82° en hauteur
  camera.fov = w < h ? 82 : 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(40)) / (w / h)) * 180 / Math.PI;
  camera.updateProjectionMatrix(); drawProfile();
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 300));
if (window.ResizeObserver) new ResizeObserver(() => resize()).observe(renderer.domElement);

// ---------- état de la séance
const st = { running: false, finished: false, d: 0, v: 0, t0: 0, elapsed: 0, pw: 0, cad: null, hr: null, lastPw: 0, pwHist: [], recs: [], lapT: null, work: 0, hrSec: 0, hrHi: 0, dplus: 0, dminus: 0, lastH: null, sumP: 0, nP: 0, maxP: 0, sumHr: 0, nHr: 0, maxHr: 0, sumCad: 0, nCad: 0, gradeSent: 0, demoW: 0 };
const trainer = new Trainer(dt => { if (dt.pwr != null) { st.pw = dt.pwr; st.lastPw = performance.now(); } if (dt.cad != null) st.cad = dt.cad; }, s => setDot('dJ', s, 'sJ'), t => msg(t));
const hrm = new HeartRate(v => { st.hr = v; st.lastHr = performance.now(); }, s => setDot('dH', s, 'sH'));
function setDot(id, s, lab) {
  $(id).className = 'dot ' + (s === 'on' ? 'on' : s === 'wait' ? 'wait' : '');
  const L = $(lab); L.textContent = s === 'on' ? 'connecté' : s === 'wait' ? 'connexion…' : 'déconnecté'; L.className = 'st ' + (s === 'on' ? 'ok' : s === 'off' ? 'bad' : '');
  if (s === 'off' && st.running) { msg((id === 'dJ' ? 'Justo 2' : 'Fēnix') + ' déconnecté : reconnexion…'); setTimeout(() => (id === 'dJ' ? trainer : hrm).connect(true).catch(() => msg('Reconnexion impossible : ouvrez les réglages pour reconnecter.')), 1500); }
}
async function connect(dev, lab) { try { const n = await dev.connect(false); $(lab).textContent = 'connecté à ' + n; } catch (e) { $(lab).textContent = e.name === 'SecurityError' ? 'Bluetooth refusé ici : ouvrez la page dans Chrome.' : e.name === 'NotFoundError' ? 'aucun appareil choisi' : e.message; $(lab).className = 'st bad'; } }
$('cJ').onclick = () => connect(trainer, 'sJ');
$('cH').onclick = () => connect(hrm, 'sH');
if (!navigator.bluetooth) $('bt').textContent = 'Ce navigateur n\'a pas Web Bluetooth : utilisez Chrome sur Android. Vous pouvez quand même rouler en démonstration.';

// ---------- réglages
function openSet() { for (const k of ['kgR', 'kgB', 'cda', 'raV', 'thr']) $(k).value = cfg[k]; $('tilt').value = cfg.tilt; $('tiltV').textContent = cfg.tilt + ' %'; $('diff').value = cfg.diff ?? 100; $('diffV').textContent = (cfg.diff ?? 100) + ' %'; $('ovSet').hidden = false; }
$('tilt').oninput = () => $('tiltV').textContent = $('tilt').value + ' %';
$('diff').oninput = () => $('diffV').textContent = $('diff').value + ' %';
$('bset').onclick = openSet; $('oset').onclick = openSet;
$('setOk').onclick = () => { for (const k of ['kgR', 'kgB', 'cda', 'raV', 'thr']) { const v = parseFloat($(k).value); if (isFinite(v)) cfg[k] = v; } cfg.tilt = +$('tilt').value; cfg.diff = +$('diff').value; saveCfg(); $('ovSet').hidden = true; };
$('bfs').onclick = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch (e) { msg('Plein écran refusé par le navigateur.'); } };

// ---------- écran de veille
let wake = null;
async function keepAwake() { try { if (navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => wake = null); } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && st.running) keepAwake(); });

// ---------- départ, fin, reprise
function startRide() {
  st.demoW = Math.max(0, parseFloat($('demoW').value) || 0);
  if (!trainer.cp && !st.demoW) { $('ovStart').hidden = false; $('bt').textContent = 'Connectez le Justo 2, ou indiquez une puissance de démonstration.'; return; }
  Object.assign(st, { w20: 0, best20: 0, running: true, paused: false, finished: false, arrived: false, dx: 0, lapT2: null, d: 0, v: 0, t0: Date.now(), elapsed: 0, recs: [], lapT: null, work: 0, hrSec: 0, hrHi: 0, dplus: 0, dminus: 0, lastH: null, sumP: 0, nP: 0, maxP: 0, sumHr: 0, nHr: 0, maxHr: 0, sumCad: 0, nCad: 0, gradeSent: course.at(0).grade });
  $('ovStart').hidden = true; $('dR').className = 'dot rec'; keepAwake();
  try { localStorage.removeItem('ossau-run'); } catch (e) {}
  toolState();
}
$('go').onclick = startRide;
$('bgo').onclick = startRide;
$('closeS').onclick = () => { $('ovStart').hidden = true; toolState(); };
$('bdev').onclick = () => { $('ovStart').hidden = false; };
// boutons selon l'état : « Démarrer » avant la séance, « Pause » et « Terminer » pendant
function toolState() { const r = !!st.running; $('bgo').hidden = r; $('bpause').hidden = !r; $('bend').hidden = !r; $('go').textContent = r ? 'Continuer la séance' : 'Démarrer la séance'; if (r) $('go').onclick = () => { $('ovStart').hidden = true; }; else $('go').onclick = startRide; }
$('bend').onclick = () => { if (st.running) finish(false); else $('ovStart').hidden = false; };
$('bpause').onclick = () => { if (!st.running) return; st.paused = !st.paused; $('bpause').textContent = st.paused ? 'Reprendre' : 'Pause'; $('dR').className = st.paused ? 'dot' : 'dot rec'; msg(st.paused ? 'Séance en pause' : 'C\'est reparti', 2000); if (st.paused && trainer.cp) { st.gradeSent = 0; lastSim.t = 0; trainer.setSim(0, 0.0055, 0.5 * rho * cfg.cda); } };
function stats() {
  const kg = cfg.kgR, pm = st.nP ? st.sumP / st.nP : 0;
  return [['Distance', fr((st.d + st.dx) / 1000, 2) + ' km'], ['Durée', fmtT(st.elapsed)], ['Vitesse moyenne', st.elapsed > 5 ? fr(st.d / st.elapsed * 3.6, 1) + ' km/h' : '–'], ['D+', Math.round(st.dplus) + ' m'],
    ['Puissance moy.', pm ? Math.round(pm) + ' W' : '–'], ['Max. 20 min', st.best20 ? Math.round(st.best20) + ' W' : '–'], ['Puissance maxi', st.maxP ? Math.round(st.maxP) + ' W' : '–'], ['W/kg moyen', pm ? fr(pm / kg, 2) : '–'], ['Énergie', Math.round(st.work / 1000) + ' kJ'],
    ['FC moyenne', st.nHr ? Math.round(st.sumHr / st.nHr) + ' bpm' : '–'], ['FC maxi', st.maxHr ? Math.round(st.maxHr) + ' bpm' : '–'], ['Temps > ' + cfg.thr, st.hrSec ? fr(st.hrHi / st.hrSec * 100, 0) + ' %' : '–']]
    .map(([a, b]) => '<div><span class="st">' + a + '</span><b>' + b + '</b></div>').join('');
}
// bilan par tour : aller, retour (avec le giratoire), récupération
function lapsHtml() {
  const R = st.recs; if (!R.length) return '';
  const cuts = [st.lapT, st.lapT2].filter(Boolean), names = ['Aller', 'Retour', 'Récup.'], L = [];
  let i0 = 0;
  for (let k = 0; k <= cuts.length; k++) { let i1 = R.length; if (k < cuts.length) { i1 = R.findIndex(r => r.t >= cuts[k]); if (i1 < 0) i1 = R.length; }
    const seg = R.slice(i0, i1); if (seg.length > 1) { const P = seg.filter(r => r.power != null), H = seg.filter(r => r.hr != null), dd = seg[seg.length - 1].dist - seg[0].dist, dt = seg.length;
      L.push([names[k], fmtT(dt), fr(dd / 1000, 2), fr(dd / dt * 3.6, 1), P.length ? Math.round(P.reduce((a, r) => a + r.power, 0) / P.length) : '–', H.length ? Math.round(H.reduce((a, r) => a + r.hr, 0) / H.length) : '–', H.length ? Math.max(...H.map(r => r.hr)) : '–']); }
    i0 = i1; }
  if (!L.length) return '';
  return '<table class="laps"><tr><th>Tour</th><th>Durée</th><th>km</th><th>km/h</th><th>W moy.</th><th>FC moy.</th><th>FC maxi</th></tr>' + L.map(r => '<tr>' + r.map((c, j) => j ? '<td>' + c + '</td>' : '<th>' + c + '</th>').join('') + '</tr>').join('') + '</table>';
}
// courbes puissance (moyenne glissante 10 s) et FC le long du parcours, l'une sous l'autre, même axe des km
function drawEndChart() {
  const cv = $('endChart'), R = st.recs; if (!cv) return; cv.hidden = R.length < 20; if (cv.hidden) return;
  const dpr = Math.min(3, devicePixelRatio || 1), W = cv.clientWidth || 600, H = cv.clientHeight || 220; cv.width = W * dpr; cv.height = H * dpr;
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  const css = n => getComputedStyle(document.body).getPropertyValue(n).trim() || '#fff';
  const ml = 44, mr = 8, gap = 18, ph = (H - 18 - gap) / 2, dMax = Math.max(1, R[R.length - 1].dist), X = d => ml + (W - ml - mr) * d / dMax;
  const sm = R.map((r, i) => { let s = 0, n = 0; for (let j = Math.max(0, i - 9); j <= i; j++) if (R[j].power != null) { s += R[j].power; n++; } return n ? s / n : null; });
  const panel = (y0, vals, label, lines, colorOf) => {
    const v = vals.filter(x => x != null); if (!v.length) { c.fillStyle = css('--mute'); c.font = '12px system-ui'; c.fillText(label + ' : pas de données', ml, y0 + ph / 2); return; }
    let lo = Math.min(...v, ...lines), hi = Math.max(...v, ...lines); const pad = (hi - lo) * .08 + 1; lo -= pad; hi += pad; const top = y0 + 18, hh = ph - 18, Y = x => top + hh - (x - lo) / (hi - lo) * hh;
    c.strokeStyle = css('--line'); c.lineWidth = 1; c.fillStyle = css('--mute'); c.font = '11px system-ui'; c.textAlign = 'right';
    for (const t of [lo + (hi - lo) * .15, lo + (hi - lo) * .85]) { const tv = Math.round(t / 10) * 10; c.beginPath(); c.moveTo(ml, Y(tv)); c.lineTo(W - mr, Y(tv)); c.stroke(); c.fillText(tv, ml - 6, Y(tv) + 4); }
    c.textAlign = 'left'; c.fillStyle = css('--ink'); c.fillText(label, ml, y0 + 11);
    for (const l of lines) { c.setLineDash([4, 4]); c.strokeStyle = css('--hi'); c.beginPath(); c.moveTo(ml, Y(l)); c.lineTo(W - mr, Y(l)); c.stroke(); c.setLineDash([]); }
    c.lineWidth = 2; c.lineJoin = 'round'; let prev = null;
    vals.forEach((x, i) => { if (x == null) { prev = null; return; } const px = X(R[i].dist), py = Y(x); if (prev) { c.strokeStyle = colorOf(x); c.beginPath(); c.moveTo(prev[0], prev[1]); c.lineTo(px, py); c.stroke(); } prev = [px, py]; });
  };
  panel(0, sm, 'Puissance (W, moyenne 10 s)', [], () => css('--ok'));
  panel(ph + gap, R.map(r => r.hr), 'Fréquence cardiaque (bpm)', [cfg.thr], x => x > cfg.thr ? css('--alert') : css('--ink'));
  // séparations des tours et axe des km
  c.fillStyle = css('--mute'); c.font = '11px system-ui'; c.textAlign = 'center';
  for (const t of [st.lapT, st.lapT2].filter(Boolean)) { const r = R.find(q => q.t >= t); if (!r) continue; c.strokeStyle = css('--line'); c.setLineDash([2, 3]); c.beginPath(); c.moveTo(X(r.dist), 0); c.lineTo(X(r.dist), H - 18); c.stroke(); c.setLineDash([]); }
  const step = dMax > 20000 ? 5000 : dMax > 6000 ? 2000 : 1000; for (let d = 0; d <= dMax; d += step) c.fillText((d / 1000) + ' km', X(d), H - 4);
}
function arrive() {
  if (st.arrived) return; st.arrived = true; st.lapT2 = Date.now(); st.v = Math.min(st.v, 8);
  if (trainer.cp) { st.gradeSent = 0; lastSim.t = 0; trainer.setSim(0, 0.0055, 0.5 * rho * cfg.cda); }
  $('arrSum').innerHTML = stats(); $('ovArr').hidden = false;
}
function finish(done) {
  st.running = false; st.paused = false; st.finished = true; $('dR').className = 'dot'; $('bpause').textContent = 'Pause'; toolState();
  if (trainer.cp) { st.gradeSent = 0; lastSim.t = 0; trainer.setSim(0, 0.0055, 0.5 * rho * cfg.cda); }
  $('endT').textContent = st.arrived ? 'Séance terminée, bravo' : 'Séance arrêtée';
  $('sum').innerHTML = stats(); $('laps').innerHTML = lapsHtml(); $('ovEnd').hidden = false; drawEndChart();
  $('resume').hidden = false; $('ovArr').hidden = true; $('ovEnd').hidden = false; $('dlS').textContent = '';
}
$('arrOk').onclick = () => { $('ovArr').hidden = true; };
$('resume').onclick = () => { st.running = true; st.finished = false; $('ovEnd').hidden = true; $('dR').className = 'dot rec'; toolState(); };
$('again').onclick = () => { $('ovEnd').hidden = true; $('ovStart').hidden = false; st.d = 0; st.v = 0; toolState(); };
$('dl').onclick = () => { try { download(makeFit(st.recs, [st.lapT, st.lapT2], st.t0)); $('dlS').textContent = 'Fichier .fit téléchargé.'; } catch (e) { $('dlS').textContent = 'Erreur : ' + e.message; } };
function download(bytes, name) {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.ant.fit' }));
  a.download = name || 'ossau-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.fit';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function makeFit(recs, lapT, t0) {
  if (!recs.length) throw new Error('aucune donnée enregistrée');
  const agg = (rs, a, b) => { const P = rs.filter(r => r.power != null), Hh = rs.filter(r => r.hr != null), Cc = rs.filter(r => r.cad != null && r.cad > 0); let up = 0, dn = 0; for (let i = 1; i < rs.length; i++) { const dh = rs[i].alt - rs[i - 1].alt; if (dh > 0) up += dh; else dn -= dh; }
    return { start: a, end: b, dist: rs.length ? rs[rs.length - 1].dist - (rs[0].dist0 ?? rs[0].dist) : 0, avgPower: P.length ? Math.round(P.reduce((s, r) => s + r.power, 0) / P.length) : undefined, maxPower: P.length ? Math.max(...P.map(r => r.power)) : undefined, avgHr: Hh.length ? Math.round(Hh.reduce((s, r) => s + r.hr, 0) / Hh.length) : undefined, maxHr: Hh.length ? Math.max(...Hh.map(r => r.hr)) : undefined, avgCad: Cc.length ? Math.round(Cc.reduce((s, r) => s + r.cad, 0) / Cc.length) : undefined, ascent: up, descent: dn, work: P.reduce((s, r) => s + r.power, 0) }; };
  const end = recs[recs.length - 1].t; const laps = [];
  const cuts = (Array.isArray(lapT) ? lapT : [lapT]).filter(Boolean);
  let a0 = t0, prev = null;
  for (const c of [...cuts, null]) { const rs = recs.filter(r => r.t > (a0 === t0 ? -Infinity : a0) && (c == null || r.t <= c)); if (!rs.length) { if (c) a0 = c; continue; }
    const l = agg(rs, a0, c || end); l.dist = rs[rs.length - 1].dist - (prev ? prev.dist : 0); prev = rs[rs.length - 1]; laps.push(l); if (c) a0 = c; }
  const tot = agg(recs, t0, end); tot.dist = recs[recs.length - 1].dist;
  return buildFit({ start: t0, records: recs, laps, totals: tot, weightKg: cfg.kgR });
}
// séance interrompue (onglet fermé, plantage) : on propose son .fit
try { const old = JSON.parse(localStorage.getItem('ossau-run') || 'null'); if (old && old.recs && old.recs.length > 30) { $('ovStart').hidden = false; const b = document.createElement('button'); b.textContent = 'Télécharger la séance interrompue'; b.onclick = () => { try { download(makeFit(old.recs, [old.lapT, old.lapT2], old.t0)); localStorage.removeItem('ossau-run'); b.remove(); } catch (e) { msg(e.message); } }; $('go').parentNode.appendChild(b); } } catch (e) {}

// ---------- physique : vitesse à partir de la puissance, de la pente, du poids et de l'air
const g0 = 9.81, rho = 1.17;
const crrOf = p => p.surf ? 0.0050 : 0.0055; // enrobé de la voie verte plus fin
function physics(dt, P) {
  const L = course.L, Lr = course.Lr, raV = cfg.raV / 3.6;
  if (st.arrived) { // récupération sur le plat après l'arrivée : l'enregistrement continue
    const m = cfg.kgR + cfg.kgB, F = 0.0055 * m * g0 + 0.5 * rho * cfg.cda * st.v * st.v;
    st.v = Math.max(0, st.v + (P * 0.975 / Math.max(st.v, 1.0) - F) / (m + 1.5) * dt); st.dx += st.v * dt; return; }
  if (st.d >= L && st.d < L + Lr) { st.v = raV; st.d += st.v * dt; return; }              // tour du giratoire automatique
  const p = course.at(st.d), th = Math.atan(p.grade / 100), m = cfg.kgR + cfg.kgB, me = m + 1.5;
  const F = m * g0 * Math.sin(th) + crrOf(p) * m * g0 * Math.cos(th) + 0.5 * rho * cfg.cda * st.v * st.v;
  const drive = P * 0.975 / Math.max(st.v, 1.0);
  st.v = Math.max(0, st.v + (drive - F) / me * dt);
  if (st.d > L - 20 && st.d < L) { // à 20 m du giratoire : ralentissement progressif jusqu'à la vitesse du tour
    if (st.vz == null) st.vz = Math.max(st.v, raV);
    const f = (st.d - (L - 20)) / 20; st.v = raV + (st.vz - raV) * (1 - f);
  } else st.vz = null;
  st.d += st.v * dt;
  if (st.d >= course.total) { st.d = course.total; arrive(); }
}

// ---------- envoi de la pente au Justo 2, une fois par seconde, sans à-coup
let sendBusy = false, lastSim = { g: null, c: null, t: 0 };
setInterval(async () => {
  if (!st.running || st.paused || !trainer.cp || sendBusy) return;
  const p = course.at(st.d + st.v * 1.0);
  const target = st.arrived || p.phase === 1 || (st.d > course.L - 5 && st.d < course.L + course.Lr + 5) ? 0 : (p.grade > 0 ? p.grade * (cfg.diff ?? 100) / 100 : p.grade);
  const step = Math.max(-1, Math.min(1, target - st.gradeSent));
  st.gradeSent = Math.round((st.gradeSent + step) * 10) / 10;
  // n'envoyer que si la consigne change (paliers), avec un rappel toutes les 15 s
  const crr = crrOf(p), now = Date.now();
  if (st.gradeSent === lastSim.g && crr === lastSim.c && now - lastSim.t < 15000) return;
  lastSim = { g: st.gradeSent, c: crr, t: now };
  sendBusy = true; await trainer.setSim(st.gradeSent, crr, 0.5 * rho * cfg.cda); sendBusy = false;
}, 1000);

// ---------- enregistrement, une ligne par seconde
let lastSec = 0;
function record(now) {
  const p = course.at(st.d), ll = course.toLonLat(p.x, p.y), P = currentPower(now);
  const hrOk = st.hr != null && now - (st.lastHr || 0) < 5000;
  const r = { t: Date.now(), dist: st.d + st.dx, speed: st.v, alt: p.h, lat: ll.lat, lon: ll.lon, power: P, cad: st.cad != null && now - st.lastPw < 4000 ? st.cad : (st.demoW ? 85 : null), hr: hrOk ? st.hr : null, grade: Math.round(p.grade * 100) / 100 };
  st.recs.push(r);
  st.sumP += P; st.nP++; st.maxP = Math.max(st.maxP, P);
  // meilleure puissance moyenne sur 20 min glissantes (1 enregistrement par seconde)
  st.w20 = (st.w20 || 0) + P; const nR = st.recs.length; if (nR > 1200) st.w20 -= st.recs[nR - 1201].power || 0;
  if (nR >= 1200) st.best20 = Math.max(st.best20 || 0, st.w20 / 1200);
  if (r.hr != null) { st.sumHr += r.hr; st.nHr++; st.maxHr = Math.max(st.maxHr, r.hr); st.hrSec++; if (r.hr > cfg.thr) st.hrHi++; }
  if (st.lastH != null) { const dh = p.h - st.lastH; if (dh > 0) st.dplus += dh; else st.dminus -= dh; } st.lastH = p.h;
  if (st.recs.length % 15 === 0) { try { localStorage.setItem('ossau-run', JSON.stringify({ t0: st.t0, lapT: st.lapT, lapT2: st.lapT2, recs: st.recs })); } catch (e) {} }
}
function currentPower(now) { if (trainer.cp) return now - st.lastPw < 3000 ? Math.max(0, st.pw) : 0; return st.demoW || 0; }

// ---------- affichage
function fmtT(s) { s = Math.floor(s); return Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
const setB = (id, v, unit) => { const e = $(id); e.firstChild.nodeValue = v; if (e.lastChild.tagName === 'SMALL') e.lastChild.textContent = unit; };
function hud(now) {
  const P3 = st.pwHist.length ? st.pwHist.reduce((s, x) => s + x[1], 0) / st.pwHist.length : 0;
  const p = course.at(st.d);
  setB('pw', st.running || trainer.cp ? String(Math.round(P3)) : '–', 'W');
  const hrOk = st.hr != null && now - (st.lastHr || 0) < 5000;
  setB('hr', hrOk ? String(st.hr) : '–', 'bpm'); $('hr').className = hrOk ? (st.hr > cfg.thr ? 'high' : 'low') : '';
  setB('cad', st.cad != null && now - st.lastPw < 4000 ? String(Math.round(st.cad)) : '–', 'tr/min');
  setB('gr', sg(p.grade), '%');
  setB('dist', fr(st.d / 1000, 2), 'km'); $('rem').textContent = 'reste ' + fr(Math.max(0, course.total - st.d) / 1000, 2) + ' km';
  $('time').textContent = fmtT(st.elapsed); $('time').title = '';
  $('avgp').textContent = st.nP ? Math.round(st.sumP / st.nP) + ' W' : '–';
  $('wkg').textContent = fr(P3 / cfg.kgR, 2);
  $('spd').textContent = fr(st.v * 3.6, 1) + ' km/h';
  $('b20').textContent = st.best20 ? Math.round(st.best20) + ' W' : '–';
  $('vavg').textContent = st.elapsed > 5 ? fr(st.d / st.elapsed * 3.6, 1) + ' km/h' : '–';
  $('dp').textContent = Math.round(st.dplus) + ' m';
  drawMarker();
}
// mini-profil : parcours entier, ou zoom sur 2 km ou 1 km (un quart derrière, trois quarts devant)
const mp = $('mp'); let mpMode = +(localStorage.getItem('ossau-mp') || 0) || 0; const MPW = [0, 2000, 1000];
const mpNames = ['parcours entier', '2 km', '1 km'];
$('mpBox').onclick = () => { mpMode = (mpMode + 1) % 3; try { localStorage.setItem('ossau-mp', mpMode); } catch (e) {} drawMarker(); };
const gcol = g => g <= -2 ? '#6fb0e0' : g < 2 ? '#b8c9bd' : g < 4 ? '#f2c14e' : g < 6 ? '#f28c3c' : '#e5484d';
if (window.ResizeObserver) new ResizeObserver(() => drawProfile()).observe(mp);
function drawProfile() { const dpr = Math.min(2, devicePixelRatio); mp.width = mp.clientWidth * dpr; mp.height = mp.clientHeight * dpr; drawMarker(); }
function drawMarker() {
  const c = mp.getContext('2d'), dpr = Math.min(2, devicePixelRatio), w = mp.width / dpr, h = mp.height / dpr; if (!w) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  const W = MPW[mpMode], a = W ? st.d - W / 4 : 0, b = W ? st.d + W * 3 / 4 : course.total, N = 160;
  const pts = []; let lo = 1e9, hi = -1e9;
  for (let i = 0; i <= N; i++) { const d = a + (b - a) * i / N; const z = d < 0 || d > course.total ? null : course.at(d).h; pts.push(z); if (z != null) { lo = Math.min(lo, z); hi = Math.max(hi, z); } }
  if (W) { const m = (lo + hi) / 2, half = Math.max(8, (hi - lo) / 2); lo = m - half; hi = m + half; }
  const X = d => (d - a) / (b - a) * w, Y = z => h - 4 - (z - lo) / ((hi - lo) || 1) * (h - 18);
  for (let i = 0; i < N; i++) { if (pts[i] == null || pts[i + 1] == null) continue; const d0 = a + (b - a) * i / N, d1 = a + (b - a) * (i + 1) / N;
    c.beginPath(); c.moveTo(X(d0), h); c.lineTo(X(d0), Y(pts[i])); c.lineTo(X(d1), Y(pts[i + 1])); c.lineTo(X(d1), h); c.closePath();
    c.fillStyle = W ? gcol(course.at((d0 + d1) / 2).grade) : (d1 <= st.d ? 'rgba(95,196,143,.55)' : 'rgba(220,230,225,.35)'); c.globalAlpha = W ? (d1 <= st.d ? .45 : .85) : 1; c.fill(); }
  c.globalAlpha = 1; c.beginPath(); let first = true; pts.forEach((z, i) => { if (z == null) return; const x = X(a + (b - a) * i / N); if (first) { c.moveTo(x, Y(z)); first = false; } else c.lineTo(x, Y(z)); }); c.strokeStyle = '#fff'; c.lineWidth = 1.3; c.stroke();
  if (!W) { const xm = X(course.L + course.Lr / 2); c.strokeStyle = 'rgba(255,255,255,.5)'; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(xm, 0); c.lineTo(xm, h); c.stroke(); c.setLineDash([]); }
  else { c.font = '600 11px Inter,system-ui,sans-serif'; c.fillStyle = '#fff'; c.textAlign = 'center';
    let lastX = -99; for (let d = Math.ceil(a / 100) * 100; d < b; d += 100) { if (d < 0 || d + 100 > course.total) continue; const g = (course.at(d + 100).h - course.at(d).h) / 100 * 100 * (d >= course.L + course.Lr ? 1 : 1);
      const gg = course.at(d + 50).grade; if (Math.abs(gg) >= 3 && X(d + 50) - lastX > 34) { c.fillText((gg > 0 ? '+' : '−') + Math.abs(gg).toFixed(0) + '%', X(d + 50), 11); lastX = X(d + 50); } } }
  const x = X(st.d), y = Y(course.at(st.d).h);
  c.beginPath(); c.arc(x, y, 4.5, 0, 7); c.fillStyle = '#5fc48f'; c.fill(); c.strokeStyle = '#11181a'; c.lineWidth = 2; c.stroke();
  $('mpL').textContent = mpNames[mpMode] + ' · toucher pour changer';
}

// ---------- caméra à hauteur de cycliste
const cam = { yaw: null, roll: 0, pitch: 0 };
function updateCamera(dt) {
  // regard court dans l'axe de la voie (6 à 12 m selon la vitesse), presque sans retard ; plongée de 4°
  const La = Math.max(6, Math.min(12, 6 + st.v * 0.6));
  const p = course.at(st.d), a = course.at(st.d + La / 2), b = course.at(st.d + La);
  const eye = new THREE.Vector3(p.x, p.h + 1.55, -p.y);
  const fx = (b.x - p.x) * .4 + p.hx * La * .6, fy = (b.y - p.y) * .4 + p.hy * La * .6;
  const yawT = Math.atan2(-fx, fy); // rotation autour de la verticale : la caméra regarde vers -Z
  if (cam.yaw == null) cam.yaw = yawT;
  let dy = yawT - cam.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); cam.yaw += dy * Math.min(1, dt * 4);
  const dist = Math.hypot(b.x - p.x, b.y - p.y) || 1, pitchT = Math.atan2(b.h - p.h, dist) - 0.07;
  cam.pitch += (pitchT - cam.pitch) * Math.min(1, dt * 4);
  // inclinaison dans les virages : à partir de la vitesse et du rayon, fortement atténuée
  const h0 = Math.atan2(a.y - p.y, a.x - p.x), h1 = Math.atan2(b.y - a.y, b.x - a.x); let dh = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0));
  const kappa = dh / (Math.hypot(b.x - p.x, b.y - p.y) / 2 || 1);
  const lean = Math.atan(st.v * st.v * kappa / g0) * 0.35 * (cfg.tilt / 100);
  cam.roll += (Math.max(-.12, Math.min(.12, lean)) - cam.roll) * Math.min(1, dt * 2);
  camera.position.copy(eye);
  camera.quaternion.setFromEuler(new THREE.Euler(cam.pitch, cam.yaw, cam.roll, 'YXZ'));
  world.updateVisibility(Math.min(course.L, p.s), p.phase === 2 ? -1 : 1);
}

// ---------- boucle principale
let last = performance.now(), hudT = 0;
function frame(now) {
  measureFps(now);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (st.running && !st.paused) {
    const P = currentPower(now);
    st.pwHist.push([now, P]); while (st.pwHist.length && now - st.pwHist[0][0] > 3000) st.pwHist.shift();
    for (let k = 0, n = Math.ceil(dt / 0.02); k < n; k++) physics(dt / n, P);
    if (!st.running) { /* fin atteinte */ }
    st.work += P * dt; st.elapsed += dt;
    if (st.lapT == null && st.d >= course.L) st.lapT = Date.now();
    const sec = Math.floor(st.elapsed); if (sec > lastSec) { lastSec = sec; record(now); }
  } else { st.pwHist.length = 0; lastSec = Math.floor(st.elapsed); }
  updateCamera(dt); world.tick(now / 1000);
  renderer.render(scene, camera);
  hudT += dt; if (hudT > 0.25) { hudT = 0; hud(now); }
  requestAnimationFrame(frame);
}
resize();
$('load').remove();
$('ovStart').hidden = false; toolState();
requestAnimationFrame(frame);
window.__sim = { st, course, camera, renderer, cam, makeFit, scene, THREE };
