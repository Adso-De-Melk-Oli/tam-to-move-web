// Time to Move – page web. Favoris sauvegardés dans le navigateur (localStorage), rien n'est envoyé ailleurs.
import * as E from "./engine.js?v=29";
import { RELAIS } from "./config.js?v=29";

const MAX = 10;
const KEY = "ttm.favoris";
// Nouvelle visite : liste vide, la page propose d'ajouter un premier arrêt
const DEFAULTS = [];

const S = {
  favoris: load(), catalog: null, routes: {}, feed: null, rt: null, rtAt: null, alerts: [],
  loading: true, now: Date.now() / 1000, vehicles: [], communes: {},
};
const SITE = "https://time-to-move.fr/montpellier/";
const isAndroid = /Android/i.test(navigator.userAgent);

function load() {
  try { const v = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(v)) return v; } catch (e) {}
  return DEFAULTS;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(S.favoris)); } catch (e) {} }

// ---------------------------------------------------------------- Données

async function json(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); }

async function loadCatalog() {
  try { S.catalog = await json("data/catalog.json"); } catch (e) { S.catalog = null; }
  // Favoris complétés avec les noms et couleurs à jour
  if (S.catalog) {
    S.favoris = S.favoris.map(f => {
      const l = ligne(f.routeId), d = l && l.directions.find(x => x.dir === f.dir);
      const s = d && d.stops.find(x => x.id === f.stopId);
      return l ? { ...f, short: l.short, color: l.color, textColor: l.textColor, type: l.type, headsign: d ? d.headsign : f.headsign, stopName: s ? s.name : f.stopName } : f;
    });
    save();
  }
}

/** « Mon arrêt » avec un seul arrêt enregistré, « Mes arrêts » sinon */
const mesArrets = () => S.favoris.length === 1 ? "Mon arrêt" : "Mes arrêts";

const ligne = id => S.catalog && S.catalog.lignes.find(l => l.routeId === id);
/**
 * Compteur anonyme (tableau de bord privé) : « +1 » sur un événement, sans cookie, sans identifiant,
 * sans rien sur tes arrêts ni ta position. Désactivable sur la page Confidentialité (« Ne pas être compté »).
 */
function compte(e) {
  try { if (!RELAIS || localStorage.getItem("ttm.nocompte") === "1") return; } catch (x) { return; }
  try { fetch(RELAIS + "/w?e=" + e, { mode: "cors", keepalive: true, cache: "no-store" }).catch(() => {}); } catch (x) {}
}
// Ouvert depuis l'appli Android (liens « ?app ») : rien sur les dons
const APP = /[?&]app\b/.test(location.search) || (() => { try { return sessionStorage.getItem("ttm.app") === "1"; } catch (e) { return false; } })();
try { if (APP) sessionStorage.setItem("ttm.app", "1"); } catch (e) {}
/** Ligne en boucle (tram 4, « Sens A · via Restanque ») vue depuis un arrêt : « Garcia Lorca · Sens A · par Corum » */
function sensDepuis(d, stopId) {
  if (!d || !d.headsign.includes(" · via ") || !d.terminus) return d ? d.headsign : null;
  const i = d.stops.findIndex(x => x.id === stopId);
  const suiv = i >= 0 ? d.stops.slice(i + 1).find(x => norm(x.name) !== norm(d.stops[i].name)) : null;
  return `${d.terminus} · ${d.headsign.split(" · via ")[0]}` + (suiv ? ` · par ${suiv.name}` : "");
}
const titreQ = f => f.vers || sensDepuis(dirDe(f.routeId, f.dir), f.stopId) || f.headsign;
const dirDe = (routeId, dir) => { const l = ligne(routeId); return l && l.directions.find(x => x.dir === dir); };
const stopDe = (routeId, dir, stopId) => { const d = dirDe(routeId, dir); return d && d.stops.find(x => x.id === stopId); };
const quaiDe = (l, d, st, vers) => ({ key: E.quaiKey(l.routeId, d.dir, st.id), routeId: l.routeId, short: l.short, color: l.color, textColor: l.textColor,
  type: l.type, dir: d.dir, stopId: st.id, stopName: st.name, headsign: sensDepuis(d, st.id) || d.headsign, lat: st.lat, lon: st.lon, ...(vers ? { vers } : {}) });
function capDe(stops, i) {
  const [a, b] = i + 1 < stops.length ? [stops[i], stops[i + 1]] : [stops[i - 1], stops[i]];
  if (!a || !b || !a.lat || !b.lat) return null;
  const k = Math.cos(a.lat * Math.PI / 180); return [(b.lon - a.lon) * k, b.lat - a.lat];
}
/** Arrêt de ton favori : dans le catalogue, sinon d'après les coordonnées gardées à l'ajout (arrêt retiré du parcours) */
function ici(f) { const st = stopDe(f.routeId, f.dir, f.stopId); return st && st.lat ? st : f.lat ? { id: f.stopId, lat: f.lat, lon: f.lon } : null; }

// ---------------------------------------------------------------- Travaux (comme l'appli)
// Ligne « Substitution Ligne X » : son arrêt le plus proche (400 m au plus), dans le même sens, remplace ton tram.
const remplCache = new Map();
function remplacant(f) {
  if (!S.catalog) return null;
  if (remplCache.has(f.key)) return remplCache.get(f.key);
  let res = null;
  const subs = S.catalog.lignes.filter(x => x.remplace === f.short && x.routeId !== f.routeId);
  const d = dirDe(f.routeId, f.dir), p = ici(f);
  if (subs.length && p) {
    const j = d ? d.stops.findIndex(x => x.id === f.stopId) : -1, sens = j >= 0 ? capDe(d.stops, j) : null;
    let best = 400;
    for (const sl of subs) for (const sd of sl.directions) sd.stops.forEach((st, i) => {
      if (!st.lat) return;
      const m = distM(p.lat, p.lon, st.lat, st.lon), c = capDe(sd.stops, i);
      if (m < best && (!sens || !c || sens[0] * c[0] + sens[1] * c[1] > 0)) { best = m; res = { q: quaiDe(sl, sd, st), m: Math.round(m) }; }
    });
  }
  remplCache.set(f.key, res); return res;
}
/** Arrêts voisins de la même ligne et du même sens (800 m au plus), du plus proche au plus loin */
function voisins(f) {
  const l = ligne(f.routeId), d = dirDe(f.routeId, f.dir), p = ici(f);
  if (!l || !d || !p) return [];
  let j = d.stops.findIndex(x => x.id === f.stopId);
  const idx = j >= 0 ? [j - 1, j + 1, j - 2, j + 2]
    : (() => { const k = d.stops.reduce((b, st, i) => st.lat && (b < 0 || distM(p.lat, p.lon, st.lat, st.lon) < distM(p.lat, p.lon, d.stops[b].lat, d.stops[b].lon)) ? i : b, -1); return [k - 1, k, k + 1]; })();
  return idx.filter(i => i >= 0 && i < d.stops.length && d.stops[i].lat && d.stops[i].id !== f.stopId)
    .map(i => ({ q: quaiDe(l, d, d.stops[i]), m: Math.round(distM(p.lat, p.lon, d.stops[i].lat, d.stops[i].lon)) }))
    .filter(v => v.m <= 800).sort((a, b) => a.m - b.m);
}
const finCache = new Map();
/** Dernier jour où le bus de remplacement circule à cet arrêt (4 mois au plus) */
function finRemplacement(q) {
  const rd = S.routes[q.routeId], dd = rd && rd.dirs[String(q.dir)];
  if (!dd) return null;
  const today = new Date(S.now * 1000), k = q.key + "|" + today.toDateString();
  if (finCache.has(k)) return finCache.get(k);
  const i = dd.stops.indexOf(q.stopId), svc = new Set(dd.trips.filter(t => t[2][i] != null).map(t => t[0]));
  let fin = null;
  for (let n = 0; n <= 120; n++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
    if ([...E.activeServices(rd, d)].some(x => svc.has(x))) fin = d;
  }
  finCache.set(k, fin); return fin;
}
/** Quais à suivre en temps réel : tes favoris, leurs bus de remplacement et leurs arrêts de report */
function quaisSuivis() {
  const out = [...S.favoris];
  for (const f of S.favoris) { const r = remplacant(f); if (r) out.push(r.q); for (const v of voisins(f)) out.push(v.q); }
  return out.filter((q, i) => out.findIndex(x => x.key === q.key) === i);
}
/** Tableau d'un favori, travaux compris */
function boardQ(f, count = 5) {
  const rt = live() ? S.rt : null, now = S.now;
  const b = E.board(S.routes[f.routeId], rt, now, f, count);
  const first = b.passages.find(p => !p.canceled);
  const r = remplacant(f);
  if (r && S.routes[r.q.routeId] && (!first || first.time - now > 45 * 60)) {
    const sb = E.board(S.routes[r.q.routeId], rt, now, r.q, count), sf = sb.passages.find(p => !p.canceled);
    if (sf && (!first || sf.time < first.time)) return { ...sb, quai: f, remplacement: { quai: r.q, metres: r.m, jusquau: finRemplacement(r.q) } };
  }
  if (!first && S.routes[f.routeId]) for (const v of voisins(f)) {
    const p = E.board(S.routes[v.q.routeId], rt, now, v.q, 1).passages.find(x => !x.canceled);
    if (p) return { ...b, nonDesservi: { quai: v.q, metres: v.m, prochain: p } };
  }
  return b;
}
const norm = s => String(s || "").normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Correspondances (même règle que l'appli) : autres lignes de la même station, même nom avant « - » et quai à moins de 500 m (comme les pages du site), sans Amigo
const baseN = s => norm(String(s || "").split(" - ")[0]);
/** « · Lattes » après un nom d'arrêt hors de Montpellier, rien sinon */
const ville = name => { const c = S.communes[norm(name)]; return c ? ` <span class="dest ville">· ${esc(c)}</span>` : ""; };
const cxCache = new Map();
function cxLignes(st, f) {
  if (!S.catalog || !st) return [];
  const k = st.id + "|" + f.routeId;
  if (cxCache.has(k)) return cxCache.get(k);
  const b = baseN(st.name), res = new Map();
  for (const l of S.catalog.lignes) {
    if (l.routeId === f.routeId || /^amigo$/i.test(l.short)) continue;
    if (l.directions.some(d => d.stops.some(x => x.id === st.id || (baseN(x.name) === b &&
      (x.lat && st.lat ? distM(x.lat, x.lon, st.lat, st.lon) <= 500 : norm(x.name) === norm(st.name)))))) res.set(l.routeId, l);
  }
  const out = [...res.values()].sort((a, c) => (parseInt(a.short) || 1000) - (parseInt(c.short) || 1000) || a.short.localeCompare(c.short));
  cxCache.set(k, out);
  return out;
}
const cxHtml = (st, f) => { const ls = cxLignes(st, f); if (!ls.length) return "";
  const p = ls.map(l => pill(l, true)).join("");
  return `<span class="cx${ls.length > 4 ? " defile" : ""}"><span class="cxi">${p}${ls.length > 4 ? `<span class="cxsep"></span>${p}` : ""}</span></span>`; };
/** Toutes les lignes et sens qui partent d'un arrêt (même nom) */
function stationQuais(name) {
  if (!S.catalog) return [];
  const n = norm(name), out = [];
  for (const l of S.catalog.lignes) for (const d of l.directions) for (const st of d.stops) {
    if (norm(st.name) !== n) continue;
    const key = E.quaiKey(l.routeId, d.dir, st.id);
    if (!out.some(q => q.key === key)) out.push({ key, routeId: l.routeId, short: l.short, color: l.color, textColor: l.textColor,
      type: l.type, dir: d.dir, stopId: st.id, stopName: st.name, headsign: d.headsign });
  }
  return out.sort((a, b) => (parseInt(a.short) || 999) - (parseInt(b.short) || 999) || String(a.short).localeCompare(b.short) || a.headsign.localeCompare(b.headsign));
}
const stationName = () => { const p = location.hash.slice(1).split("/").filter(Boolean); return p[0] === "arret" && p[1] ? decodeURIComponent(p[1]) : null; };

async function loadRoutes() {
  const arr = arriveeInfo();
  const st = stationName();
  const need = [...new Set([...quaisSuivis().map(f => f.routeId), ...(arr ? [arr.routeId] : []), ...(st ? stationQuais(st).map(q => q.routeId) : [])])].filter(id => !S.routes[id]);
  await Promise.all(need.map(async id => {
    const l = ligne(id);
    try { S.routes[id] = await json(`data/r/${l ? l.file : id}.json`); } catch (e) {}
  }));
}

async function loadRealtime() {
  if (!RELAIS) return;
  const now = Date.now() / 1000;
  try {
    const [tu, al, ve] = await Promise.all([
      fetch(RELAIS + "/trip-updates").then(r => r.ok ? r.arrayBuffer() : Promise.reject()),
      fetch(RELAIS + "/alerts").then(r => r.ok ? r.arrayBuffer() : null).catch(() => null),
      fetch(RELAIS + "/vehicles").then(r => r.ok ? r.arrayBuffer() : null).catch(() => null),
    ]);
    if (ve) { try { S.vehicles = E.parseFeed(new Uint8Array(ve)).vehicles; } catch (e) {} }
    S.feed = E.parseFeed(new Uint8Array(tu));
    S.rt = E.predictions(S.routes, quaisSuivis(), S.feed, now);
    S.rtAt = now;
    if (al) S.alerts = E.alerts(S.favoris, E.parseFeed(new Uint8Array(al)), now);
  } catch (e) { /* flux muet : on garde le dernier état, puis bascule en théorique */ }
}

async function refresh() {
  await loadRoutes();
  await loadRealtime();
  S.loading = false;
  render();
}

function arriveeInfo() {
  const p = location.hash.slice(1).split("/").filter(Boolean);
  return p[0] === "arrivee" && p[1] ? E.decodeArrivee(p[1]) : null;
}

// ---------------------------------------------------------------- Rendu

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nice = s => esc(String(s || "").replace(/ - /g, " – "));
const short = s => esc(String(s || "").split(" - ")[0]);
const pill = (f, small) => `<span class="pill${small ? " s" : ""}" style="background:#${esc(f.color)};color:#${esc(f.textColor || "FFFFFF")}">${esc(f.short)}</span>`;
const live = () => E.rtUsable(S.rt, S.now);

function glyph(tram, size = 18) {
  return tram
    ? `<svg width="${size}" height="${size}" viewBox="0 0 108 108" fill="#fff" stroke="#fff"><path d="M42 14L54 24L66 14M38 14H70M36 92L28 100M72 92L80 100" stroke-width="5" fill="none"/><path fill-rule="evenodd" stroke="none" d="M46 24h16a14 14 0 0 1 14 14v30a14 14 0 0 1-14 14H46a14 14 0 0 1-14-14V38a14 14 0 0 1 14-14zM44 32h20a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6H44a6 6 0 0 1-6-6V38a6 6 0 0 1 6-6zM41 67a3 3 0 1 0 6 0a3 3 0 1 0-6 0zM61 67a3 3 0 1 0 6 0a3 3 0 1 0-6 0z"/></svg>`
    : `<svg width="${size}" height="${size}" viewBox="0 0 108 108" fill="#fff"><path fill-rule="evenodd" d="M43,26h22a9,9 0,0 1,9,9v32a9,9 0,0 1,-9,9h-22a9,9 0,0 1,-9,-9v-32a9,9 0,0 1,9,-9zM42,35h24a2,2 0,0 1,2,2v14a2,2 0,0 1,-2,2h-24a2,2 0,0 1,-2,-2v-14a2,2 0,0 1,2,-2zM40,64a3,3 0,1 0,6,0a3,3 0,1 0,-6,0zM62,64a3,3 0,1 0,6,0a3,3 0,1 0,-6,0z"/><path d="M38,74h7v6a2,2 0,0 1,-2,2h-3a2,2 0,0 1,-2,-2zM63,74h7v6a2,2 0,0 1,-2,2h-3a2,2 0,0 1,-2,-2z"/></svg>`;
}

function boards() {
  return S.favoris.map(f => boardQ(f));
}

/** « Vais-je l'avoir ? » : marche jusqu'à l'arrêt (ligne droite + 30 %, + 45 s) contre le temps avant le bus */
function attrape(b) {
  const pos = S.pos, now = S.now;
  if (!pos || Date.now() - pos.at > 600000 || pos.acc > 150) return null;
  const q = b.remplacement ? b.remplacement.quai : b.quai, st = ici(q);
  if (!st) return null;
  const d = distM(pos.lat, pos.lon, st.lat, st.lon);
  if (d > 2000) return null;
  const ps = b.passages.filter(p => !p.canceled && p.time >= now - 30), p = ps[0];
  if (!p) return null;
  const veh = q.type === 0 ? "tram" : "bus";
  const dans = t => { const w = E.wait(t, now); return w === "Proche" ? "maintenant" : "dans " + w; };
  if (d <= Math.max(80, pos.acc || 0)) return { n: "vert", t: "Tu y es", d: `tu es à l'arrêt · ${veh} ${dans(p.time)}` };
  const walk = Math.round(d * 1.3 / (4.5 / 3.6)) + 45, min = Math.max(1, Math.ceil(walk / 60)), marge = p.time - now - walk;
  if (!p.realtime) return { n: "gris", t: marge >= 0 ? "Sans doute" : "Juste", d: `${min} min de marche · horaire théorique, garde une marge` };
  if (marge >= 120) return { n: "vert", t: "Tu l'as", d: `${min} min de marche · ${veh} ${dans(p.time)}` };
  if (marge >= 0) return { n: "orange", t: "Presse le pas", d: `${min} min de marche · ${veh} ${dans(p.time)}, c'est juste` };
  const s2 = ps.slice(1).find(x => x.time - now - walk >= 0);
  return { n: "rouge", t: "Raté", d: s2 ? `le suivant à ${E.hour(s2.time)} (${dans(s2.time)}), tu l'as · ${min} min de marche` : `${min} min de marche` };
}
/** Au-delà de 6 h, « 07:18 » en grand et « demain » en dessous (pas de redite) */
function deux(t, now) {
  if (t - now >= 6 * 3600) { const j = E.hourWithDay(t, now).replace(E.hour(t), "").trim(); return [E.hour(t), j]; }
  return [E.wait(t, now), E.hourWithDay(t, now)];
}
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const metres = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
const arrets = n => n <= 1 ? `${n} arrêt` : `${n} arrêts`;
const PMR = `<span class="pmr" title="Quai accessible en fauteuil roulant" aria-label="accessible"><svg viewBox="0 0 24 24" width="14" height="14" fill="#fff"><circle cx="12" cy="4.2" r="2"/><path d="M10.5 7.5h2.2l-.3 4.3h4.1l2.3 5.2-1.6.7-1.8-4.1h-4.7l.4-6.1zM9 10.6l.3 1.9a4.6 4.6 0 1 0 6.3 5.6l1.6.9A6.4 6.4 0 1 1 9 10.6z"/></svg></span>`;
function suivrePosition() {
  if (S.watch != null || !navigator.geolocation) return;
  S.watch = navigator.geolocation.watchPosition(
    p => { S.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: Date.now() }; S.posErr = null; render(); },
    e => { if (e.code === 1) { S.posErr = "Position refusée : autorise-la pour ce site dans ton navigateur."; try { localStorage.removeItem("ttm.position"); } catch (x) {} navigator.geolocation.clearWatch(S.watch); S.watch = null; render(); } },
    { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 });
  try { localStorage.setItem("ttm.position", "1"); } catch (x) {}
}

function status() {
  if (S.loading && !S.rtAt) return `<span class="dot" style="background:var(--sec)"></span>Connexion au réseau TaM…`;
  if (live()) return `<span class="dot live"></span>En direct · mis à jour à ${E.hour(S.rtAt)}`;
  if (!RELAIS) return `<span class="dot" style="background:var(--warn)"></span>Horaires théoriques · relais non configuré`;
  if (S.rtAt) return `<span class="dot" style="background:var(--warn)"></span>Horaires théoriques · dernier direct à ${E.hour(S.rtAt)}`;
  return `<span class="dot" style="background:var(--warn)"></span>Horaires théoriques · flux TaM injoignable`;
}

function viewHome() {
  const now = S.now;
  let h = `<div class="nav"><span></span>${S.favoris.length ? `<a class="partager" href="#/partage"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.1c-.8 0-1.4.3-2 .8l-7.1-4.2c.1-.2.1-.5.1-.7s0-.5-.1-.7L16 7.2A3 3 0 1 0 15 5c0 .2 0 .5.1.7L8 9.8A3 3 0 1 0 8 14.2l7.1 4.2c-.1.2-.1.4-.1.6a3 3 0 1 0 3-2.9z"/></svg>Partager ${mesArrets().toLowerCase()}</a>` : ""}</div>
    <h1>${document.querySelector(".site-haut") ? mesArrets() : "Time to Move"} <span class="beta">Bêta</span></h1><div class="subtitle">Bus, tram et bustram TaM en temps réel · Montpellier et alentours</div><div class="sub">${status()}</div>`;
  if (S.favoris.length && !S.pos && S.watch == null && navigator.geolocation) h += `<button class="lien posbtn" data-pos>📍 Active ta position pour savoir si tu l'as</button>`;
  else if (S.posErr && !S.pos && S.favoris.length) h += `<div class="dest" style="margin:0 0 10px">${esc(S.posErr)}</div>`;
  // Perturbations : doublons regroupés ; à partir de 2, un bandeau résumé qui ouvre le panneau
  const perturb = E.regrouperAlertes(S.alerts.filter(a => !a.upcoming));
  if (perturb.length === 1) {
    const g = perturb[0];
    h += `<button class="alert" data-pan="1"><div class="i">!</div><div><b>${esc(g.titre)}</b>${g.alert.text && !g.alert.text.startsWith(g.titre.replace(/…$/, "")) ? `<p>${esc(g.alert.text)}</p>` : ""}${finAlerte(g.alert.end) ? `<p class="fin">${finAlerte(g.alert.end)}</p>` : ""}</div></button>`;
  } else if (perturb.length > 1) {
    const mien = perturb.filter(g => alerteMienne(g)), lignes = [...new Set(mien.flatMap(g => g.routes))].map(ligne).filter(Boolean);
    h += `<button class="alert resume" data-pan="1"><div class="i">!</div><div class="grow"><b>${perturb.length} perturbations en cours</b>
      <p>${lignes.slice(0, 5).map(l => pill(l)).join(" ")} ${[mien.length ? "sur tes lignes" : "", perturb.length - mien.length ? `+${perturb.length - mien.length} réseau` : ""].filter(Boolean).join(" · ")}</p></div><span class="chev">›</span></button>`;
  }
  if (S.panneau) h += panneauAlertes(perturb);
  if (!S.favoris.length) {
    h += `<div class="card" style="text-align:center;padding:26px 20px"><div style="font-size:40px">🚏</div>
      <div style="font-weight:600;font-size:17px;margin-top:6px">Bienvenue sur Time to Move</div>
      <div class="dest" style="margin:8px 0 16px">Ajoute les arrêts que tu prends souvent : leurs prochains bus et trams s'affichent ici, en direct. Jusqu'à 10 arrêts, sur la ligne et dans le sens de ton choix. Ils restent dans ce navigateur, même quand tu reviens plus tard.</div>
      <a class="btn" href="#/ajout">Ajouter ton premier arrêt</a></div>`;
  }
  // Cartes regroupées par arrêt ; le titre ouvre toutes les lignes de l'arrêt, la carte ouvre le suivi
  const groupes = [];
  for (const b of boards()) {
    const g = groupes.find(x => norm(x.name) === norm(b.quai.stopName));
    if (g) g.items.push(b); else groupes.push({ name: b.quai.stopName, items: [b] });
  }
  // Arrêt le plus proche de toi (à vol d'oiseau), comme dans l'appli
  let proche = null;
  if (S.pos && Date.now() - S.pos.at < 600000) for (const g of groupes) {
    const p = ici(g.items[0].quai); if (!p) continue;
    const m = distM(S.pos.lat, S.pos.lon, p.lat, p.lon);
    if (m <= 1500 && (!proche || m < proche.m)) proche = { g, m };
  }
  for (const g of groupes) {
  h += `<a class="sthead" href="#/arret/${encodeURIComponent(g.name)}"><span class="sn">${nice(g.name)}${proche && proche.g === g && groupes.length > 1 ? `<span class="proche">➤ Le plus proche · ${metres(proche.m)} à vol d'oiseau</span>` : ""}</span><span class="all">Toutes les lignes ›</span></a>`;
  for (const b of g.items) {
    const f = b.quai, first = b.passages.find(p => !p.canceled);
    const chip = { DIRECT: ["Direct", "var(--live)"], THEORIQUE: ["Théorique", "var(--warn)"], NUIT: ["Nuit", "var(--sec)"] }[b.etat];
    // Lignes à deux destinations (tram 3) sans filtre : la destination de chaque passage
    const branches = b.destinations && b.destinations.length >= 2 && !f.vers;
    const r = b.remplacement, rep = b.nonDesservi;
    let body = "";
    if (r) body += `<div class="trav"><b>${f.type === 0 ? "Tram remplacé par bus" : "Ligne remplacée par un bus"}${r.jusquau ? ` jusqu'au ${r.jusquau.getDate() === 1 ? "1er" : r.jusquau.getDate()} ${MOIS[r.jusquau.getMonth()]}` : ""}</b>
      <span>Travaux · arrêt du bus ${norm(r.quai.stopName) === norm(f.stopName) ? `à ${metres(r.metres)}` : `: ${nice(r.quai.stopName)}, ${metres(r.metres)}`}</span></div>`;
    if (!first && rep) body += `<div class="night">Arrêt non desservi</div><div class="rep">en ce moment, d'après la TaM</div>
      <div class="report"><b>Arrêt le plus proche : ${nice(rep.quai.stopName)} · ${metres(rep.metres)}</b><span>prochain ${f.type === 0 ? "tram" : "bus"} ${esc(f.short)} : ${E.wait(rep.prochain.time, now)}${rep.prochain.time - now < 6 * 3600 ? ` (${E.hourWithDay(rep.prochain.time, now)})` : ""}</span></div>`;
    else if (!first) body += `<div class="rep">${b.sansHoraires ? "Téléchargement des horaires…" : "Aucun passage prévu"}</div>`;
    else if (b.etat === "NUIT") body += `<div class="night">Fin de service</div><div class="rep">Reprise vers ${E.hourWithDay(first.time, now)}${first.time - now < 6 * 3600 ? " · " + E.wait(first.time, now) : ""}</div>`;
    else {
      const [haut, bas] = deux(first.time, now);
      body += `<div class="big">${r ? pill(r.quai) : ""}<span class="w ${first.realtime ? "" : "th"}">${first.realtime ? "" : "≈ "}${haut}</span>
      <span class="h">${first.realtime ? `<span class="dot live" style="width:7px;height:7px"></span>` : ""}${esc(bas)}</span>${branches && first.vers ? `<span class="vers">vers ${short(first.vers)}</span>` : ""}</div>`;
      const a = attrape(b);
      if (a) body += `<div class="att ${a.n}"><i></i><span><b>${a.t}</b> · ${esc(a.d)}</span></div>`;
    }
    const rest = b.passages.filter(p => p !== first).slice(0, 4);
    const next = first && rest.length ? `<div class="line"></div><div class="next">${rest.map(p => {
      if (p.canceled) return `<div class="x"><b>Supprimé</b><span>${E.hour(p.time)}</span></div>`;
      const [haut, bas] = deux(p.time, now);
      return `<div><b class="${p.realtime ? "" : "th"}">${p.realtime ? "" : "≈ "}${haut}</b><span class="ell">${branches && p.vers ? short(p.vers) : esc(bas)}</span></div>`;
    }).join("")}</div>` : "";
    // Annonces « À venir » (7 jours) pour cette ligne ou cet arrêt
    const avenir = S.alerts.filter(a => a.upcoming && (a.routes.includes(f.routeId) || a.stops.includes(f.stopId))).slice(0, 2);
    if (avenir.length) body += avenir.map(a => { const k = f.key + "|" + a.id, ouv = S.avenirOuvert && S.avenirOuvert.has(k);
      return `<div class="avenir" data-avenir="${esc(k)}" role="button" aria-expanded="${ouv}"><b>◷ À venir · ${quandAvenir(a)}</b><span>${esc(a.title)}${a.text && !ouv ? " ›" : ""}</span>${ouv && a.text ? `<p>${esc(a.text)}</p><p class="src">Source : TaM</p>` : ""}</div>`; }).join("");
    const st = stopDe(f.routeId, f.dir, f.stopId);
    h += `<a class="card" href="#/suivi/${encodeURIComponent(f.key)}" style="color:inherit">
      <div class="row">${pill(f)}<div class="grow row" style="gap:6px;min-width:0"><div class="stop ell">→ ${nice(titreQ(f).split(" · par ")[0])}</div>${st && st.pmr === 1 ? PMR : ""}</div>
      ${chip && (first || !rep) ? `<span class="chip" style="color:${chip[1]};background:color-mix(in srgb,${chip[1]} 14%,transparent)">${chip[0]}</span>` : ""}</div>
      ${titreQ(f).includes(" · par ") ? `<div class="par">par ${nice(titreQ(f).split(" · par ")[1])}</div>` : ""}${body}${next}</a>`;
  }
  }
  // Ajouter un arrêt sans passer par « Modifier »
  if (S.favoris.length) h += `<div class="tuiles">
    ${S.favoris.length < MAX ? `<a class="card tuile" href="#/ajout"><span class="rond plus">+</span><span><b>Ajouter</b><small>un arrêt · ${S.favoris.length}/${MAX}</small></span></a>`
      : `<div class="card tuile off"><span class="rond plus">+</span><span><b>Liste complète</b><small>${MAX}/${MAX} arrêts</small></span></div>`}
    <a class="card tuile" href="#/arrets"><span class="rond edit">✎</span><span><b>Modifier</b><small>ordre, sens, retirer</small></span></a></div>`;
  h += `<div class="card android"><b>En plus sur l'appli Android</b><span class="dest">compte à rebours sur l'écran verrouillé · « Ne rate pas ton arrêt » · widget</span><span class="bientot">Bientôt sur Google Play</span></div>
    <div class="foot">≈ heure approximative, d'après les horaires théoriques. Tes arrêts et réglages restent dans ce navigateur, rien n'est envoyé.</div>
    ${APP ? "" : `<div data-don style="margin-top:14px">${cafe()}</div>`}
    ${pied()}`;
  return h;
}

/** Arrêt commun d'une ligne à branches : « Tous » ou « Vers X », modifiable à tout moment */
function versChoix(q, i) {
  const d = dirDe(q.routeId, q.dir);
  if (!d || !d.branches || d.branches.some(b => b.stops.includes(q.stopId))) return "";
  return `<div class="vchips">${[null, ...d.branches.map(b => b.vers)].map(v => `<button class="vchip ${(q.vers || null) === v ? "on" : ""}" data-vers="${i}" data-v="${esc(v || "")}">${v ? "Vers " + short(v) : "Tous"}</button>`).join("")}</div>`;
}

/** Même pied de page que l'accueil du site (sauf si la page porte déjà celui du site : version web /web/) */
function pied() {
  if (document.querySelector("body > footer.pied")) return "";
  return `<footer class="pied">
    <p><strong>Time to Move</strong> · Montpellier · © 2026 Olivier P.</p>
    <p>Application indépendante, non affiliée à la TaM ni à Montpellier Méditerranée Métropole · Site officiel de la TaM : <a href="https://www.tam-voyages.com" rel="noopener" target="_blank">tam-voyages.com</a></p>
    <p>Données TaM sous licence ODbL · <a href="${SITE}confidentialite/">Politique de confidentialité</a> · <a href="${SITE}mentions-legales/">Mentions légales</a> · <a href="mailto:contact@time-to-move.fr">Contact</a>${APP ? "" : ` · <a href="${KOFI}" rel="noopener" target="_blank">Soutenir</a>`}</p>
    <p><a href="${SITE}">time-to-move.fr</a></p>
  </footer>`;
}

function viewArrets() {
  const f = S.favoris;
  let h = `<div class="nav"><a href="#/">‹ ${mesArrets()}</a>${f.length ? `<a class="partager" href="#/partage"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.1c-.8 0-1.4.3-2 .8l-7.1-4.2c.1-.2.1-.5.1-.7s0-.5-.1-.7L16 7.2A3 3 0 1 0 15 5c0 .2 0 .5.1.7L8 9.8A3 3 0 1 0 8 14.2l7.1 4.2c-.1.2-.1.4-.1.6a3 3 0 1 0 3-2.9z"/></svg>Partager</a>` : ""}</div><h1>Modifier ${mesArrets().toLowerCase()}</h1><div class="sub">${f.length}/${MAX} arrêts</div>`;
  if (f.length) {
    h += `<div class="group">${f.map((q, i) => `<div class="item">
      <button class="round del" data-del="${i}" aria-label="Retirer">–</button>${pill(q, true)}
      <div class="grow"><div class="ell" style="font-weight:600;font-size:15px">${nice(q.stopName)}</div><div class="dest ell" style="font-size:12px">→ ${nice(q.vers || q.headsign)}</div>${versChoix(q, i)}</div>
      <button class="round mv" data-mv="${i}" data-d="-1" ${i === 0 ? "disabled" : ""} aria-label="Monter">↑</button>
      <button class="round mv" data-mv="${i}" data-d="1" ${i === f.length - 1 ? "disabled" : ""} aria-label="Descendre">↓</button></div>`).join("")}</div>
      <div class="gfoot">Les flèches règlent l'ordre d'affichage sur l'accueil.</div>`;
  }
  h += `<div class="group">${f.length >= MAX
    ? `<div class="add" style="color:var(--sec)"><span class="plus" style="background:var(--ter)">+</span>Liste complète (10 arrêts)</div>`
    : `<a class="add" href="#/ajout"><span class="plus">+</span>Ajouter un arrêt</a>`}</div>`;
  return h;
}

function viewAjout(q) {
  let h = `<div class="nav"><a href="${S.ajoutFrom || "#/arrets"}">‹ ${S.ajoutFrom === "#/" ? mesArrets() : "Modifier " + mesArrets().toLowerCase()}</a></div><h1>Choisir une ligne</h1><div class="sub">Étape 1 sur 3</div>
    <input class="search" id="q" placeholder="Rechercher une ligne ou un arrêt" value="${esc(q || "")}" autocomplete="off">
    <a class="nearbtn" href="#/pres"><span class="nic">📍</span><span><b>Arrêts près de moi</b><br><span class="dest">Les plus proches, du plus près au plus loin</span></span></a>`;
  if (!S.catalog) return h + `<div class="msg">Réseau TaM en cours de chargement…</div>`;
  const n = s => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
  const k = n((q || "").trim());
  const ls = S.catalog.lignes.filter(l => !k || n(l.short + " " + l.long).includes(k) || l.directions.some(d => d.stops.some(s => n(s.name).includes(k))));
  if (k.length >= 2) {
    const vus = new Set(), arrets = [];
    for (const l of S.catalog.lignes) for (const d of l.directions) for (const st of d.stops) {
      const nn = norm(st.name);
      if (!vus.has(nn) && n(st.name).includes(k)) { vus.add(nn); arrets.push(st.name); }
    }
    arrets.sort((a, b) => (n(a).startsWith(k) ? 0 : 1) - (n(b).startsWith(k) ? 0 : 1));
    if (arrets.length) h += `<div class="stitle">ARRÊTS</div><div class="group">${arrets.slice(0, 8).map(a => `<a class="item" href="#/arret/${encodeURIComponent(a)}" style="color:inherit">📍<div class="grow ell" style="font-size:15px">${nice(a)}${ville(a)}</div><span class="dest">toutes les lignes ›</span></a>`).join("")}</div><div class="stitle">LIGNES</div>`;
  }
  h += `<div class="group">${ls.map(l => `<a class="item" href="#/ajout/${encodeURIComponent(l.routeId)}" style="color:inherit">
    <span style="width:44px">${pill(l)}</span><div class="grow"><div class="ell" style="font-size:15px;font-weight:500">${nice(l.long || l.directions.map(d => d.headsign).join(" ↔ "))}</div>
    <div class="dest" style="font-size:12px">${l.type === 0 ? "Tramway" : "Bus"}</div></div><span class="chev">›</span></a>`).join("") || `<div class="msg">Aucun résultat</div>`}</div>`;
  return h;
}

function viewSens(l) {
  if (l.directions.length === 1) { location.replace(`#/ajout/${encodeURIComponent(l.routeId)}/${l.directions[0].dir}`); return ""; }
  return `<div class="nav"><a href="#/ajout">‹ Lignes</a></div><h1>Quel sens ?</h1><div class="sub">Étape 2 sur 3 · ligne ${esc(l.short)}</div>
    <div class="group">${l.directions.map(d => `<a class="item" href="#/ajout/${encodeURIComponent(l.routeId)}/${d.dir}" style="color:inherit">${pill(l)}
    <div class="grow"><div class="stop ell">→ ${nice(d.headsign)}</div><div class="dest">${d.branches ? `${d.branches.length} destinations` : `depuis ${nice(d.stops[0]?.name)} · ${arrets(d.stops.length)}`}</div></div><span class="chev">›</span></a>`).join("")}</div>`;
}

function viewArret(l, d) {
  const have = new Set(S.favoris.map(f => f.key));
  const liste = stops => `<div class="group" style="--lc:#${esc(l.color)}">${stops.map((s, i) => {
      const k = E.quaiKey(l.routeId, d.dir, s.id), on = have.has(k);
      return `<button class="st ${i === 0 ? "first" : ""} ${i === stops.length - 1 ? "last" : ""}" data-add="${esc(s.id)}" ${on ? "disabled" : ""}>
        <span class="rail"></span><span class="grow ell" style="font-size:15px">${nice(s.name)}${ville(s.name)}</span>${s.pmr === 1 ? PMR : ""}${on ? `<span class="ok">✓</span>` : ""}</button>`;
    }).join("")}</div>`;
  let h = `<div class="nav"><a href="#/ajout/${encodeURIComponent(l.routeId)}">‹ ${l.directions.length > 1 ? "Sens" : "Lignes"}</a></div>
    <h1>Quel arrêt ?</h1><div class="sub">Étape 3 sur 3 · ligne ${esc(l.short)} → ${nice(d.headsign)}</div>`;
  if (d.branches) {
    // Ligne à branches : arrêts communs, puis ceux de chaque branche
    const propres = new Set(d.branches.flatMap(b => b.stops));
    h += `<div class="stitle">ARRÊTS COMMUNS</div>` + liste(d.stops.filter(s => !propres.has(s.id)));
    for (const b of d.branches) if (b.stops.length) h += `<div class="stitle">BRANCHE ${esc(short(b.vers).toUpperCase())}</div>` + liste(d.stops.filter(s => b.stops.includes(s.id)));
  } else h += liste(d.stops);
  h += `<div class="gfoot">Touche un arrêt pour l'ajouter. Les arrêts déjà suivis sont cochés.</div>`;
  if (S.dialogue) {
    const g = S.dialogue;
    h += `<div class="voile" data-annuler></div><div class="dialogue"><b>${nice(g.s.name)}</b><div class="dest" style="margin:4px 0 12px">Quels ${l.type === 0 ? "trams" : "bus"} afficher ?</div>
      ${[null, ...d.branches.map(b => b.vers)].map(v => `<button class="radio ${(g.vers || null) === v ? "on" : ""}" data-choix="${esc(v || "")}"><i></i>${v ? "Seulement vers " + short(v) : `Tous les ${l.type === 0 ? "trams" : "bus"}`}</button>`).join("")}
      <div class="dlg-b"><button class="lien" data-annuler>Annuler</button><button class="lien" data-ok><b>Ajouter</b></button></div></div>`;
  }
  return h;
}

function viewSuivi(key) {
  const f = S.favoris.find(x => x.key === key);
  if (!f) return `<div class="nav"><a href="#/">‹ ${mesArrets()}</a></div><div class="msg">Arrêt introuvable.</div>`;
  const now = S.now, b = boardQ(f);
  const ps = b.passages.filter(p => !p.canceled), first = ps[0];
  // Travaux : on suit le bus de remplacement, sur son propre parcours
  const tq = b.remplacement ? b.remplacement.quai : f;
  const l = ligne(tq.routeId), d = l && l.directions.find(x => x.dir === tq.dir);
  const t = d ? E.track(tq, d.stops, live() ? S.feed : null, b.passages, now, 4, 4, 4, live() ? S.vehicles : []) : null;
  const tram = f.type === 0;
  let h = `<div class="nav"><a href="#/">‹ ${mesArrets()}</a></div>
    <div class="row">${pill(f)}<h1 class="t2 ell">${short(f.stopName)}</h1></div>
    <div class="sub"><span class="dot ${live() ? "live" : ""}" style="${live() ? "" : "background:var(--warn)"}"></span>→ ${short(f.headsign)} · ${live() ? `positions ${t && t.buses.some(b => b.gps) ? "GPS " : ""}en direct · ${E.hour(S.rtAt)}` : "positions indisponibles"}</div>
    <a class="chipbtn" href="#/arret/${encodeURIComponent(f.stopName)}">🚏 Toutes les lignes à ${short(f.stopName)} ›</a>
    <div class="card row" style="padding:14px 16px"><div class="grow">
      <div style="font-size:30px;font-weight:700;letter-spacing:-.7px" class="${first && first.realtime ? "" : "th"}">${first ? (first.realtime ? "" : "≈ ") + E.wait(first.time, now) : "—"}</div>
      ${first ? `<div class="dest">prochain ${tram ? "tram" : "bus"} · ${E.hourWithDay(first.time, now)}</div>` : ""}</div>
      ${ps.length > 1 ? `<div style="text-align:right"><div class="dest">puis</div><div style="font-weight:600">${ps.slice(1, 3).map(p => (p.realtime ? "" : "≈ ") + E.wait(p.time, now)).join(" · ")}</div></div>` : ""}</div>`;
  if (!t) return h + `<div class="msg">Tracé indisponible pour l'instant.</div>`;
  const lc = "#" + f.color;
  h += `<div class="card" style="padding:0;--lc:${lc};--lcf:color-mix(in srgb,${lc} 30%,transparent);--res:${t.buses.length ? "112px" : "14px"}">`;
  if (t.far.length) {
    h += `<div class="far"><span class="lbl">À venir</span>${t.far.map(v => `<span class="v"><span class="mini" style="background:${lc};opacity:${v.realtime ? 1 : .5}">${glyph(tram, 13)}</span>${v.realtime ? "" : "≈ "}${E.wait(v.eta, now)}</span>`).join("")}</div>`;
  }
  h += `<div class="track">${t.stops.map((s, i) => `<div class="tr ${i === 0 ? "first" : ""} ${i === t.stops.length - 1 ? "last" : ""} ${i === t.myIndex ? "me" : ""} ${i > t.myIndex ? "after" : ""}">
    <span class="rail"></span><span class="n nm"><span>${nice(s.name)}</span></span>${i === t.myIndex ? `<span class="me-tag">TON ARRÊT</span>` : ""}${cxHtml(s, tq)}</div>`).join("")}
    ${(() => { // Terminus de la ligne, sous ton arrêt
      const term = d.terminus || d.headsign.split(" · ")[0];
      const lastId = t.stops[t.stops.length - 1].id, li = d.stops.findIndex(x => x.id === lastId);
      const reste = li >= 0 ? Math.max(0, d.stops.length - 1 - li) : 0;
      const tst = d.stops[d.stops.length - 1];
      return `<div class="tr after last term"><span class="rail"></span><span class="grow"><span class="row" style="gap:0;min-width:0"><span class="n nm"><span>${nice(term)}</span></span>${cxHtml(tst, tq)}</span><span class="dest" style="font-size:12px">Terminus${reste ? ` · ${reste} arrêt${reste > 1 ? "s" : ""} plus loin` : ""}</span></span></div>`;
    })()}
    ${t.buses.map(v => `<div class="bus ${v.estimated ? "est" : ""}" style="top:${Math.max(2, 6 + 54 * (v.index - 1) + 27 + 54 * v.frac - 15)}px"><span class="b" style="background:${lc}">${glyph(tram)}${v.gps ? `<i class="gps"></i>` : ""}</span>
      <span class="eta ${v.realtime ? "" : "th"}">${v.realtime ? "" : "≈ "}${E.wait(v.eta, now)}</span></div>`).join("")}</div></div>
    <div class="gfoot">${!t.buses.length && !t.far.length ? "Aucun passage prévu pour l'instant." : "Chaque pastille sur le tracé est un véhicule en route, avec son temps d'arrivée à ton arrêt. Point vert : position GPS réelle. Pastille pâle : position estimée d'après l'horaire. « À venir » : pas encore sur ce tronçon. Mise à jour toutes les 30 s."}</div>`;
  return h;
}

const shareLink = () => location.href.split("#")[0] + "#/import/" + E.encodeShare(S.favoris);

function viewPartage() {
  const link = shareLink();
  let qr = "";
  try { const q = qrcode(0, "M"); q.addData(link); q.make(); qr = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch (e) {}
  return `<div class="nav"><a href="#/arrets">‹ Modifier ${mesArrets().toLowerCase()}</a></div><h1>Partager ${mesArrets().toLowerCase()}</h1>
    <div class="sub">${arrets(S.favoris.length)} et leur ordre</div>
    <div class="card" style="text-align:center"><div class="qr">${qr}</div>
      <p class="dest" style="margin-top:12px;line-height:19px">Scanne ce code avec l'appareil photo de l'autre téléphone, ou ouvre le lien sur un autre appareil : tes arrêts y sont copiés.</p></div>
    <button class="btn" data-copy>Copier le lien</button>
    ${navigator.share ? `<button class="btn s" data-share>Envoyer… (SMS, WhatsApp, e-mail)</button>` : ""}
    <div class="gfoot" style="text-align:center">Le lien contient seulement la liste des arrêts. Aucun compte, rien n'est stocké en ligne.</div>`;
}

let pendingImport = null;
function viewImport(payload) {
  const items = E.decodeShare(payload).slice(0, MAX);
  pendingImport = items.map(x => {
    const l = ligne(x.routeId), d = l && l.directions.find(y => y.dir === x.dir), st = d && d.stops.find(y => y.id === x.stopId);
    return { key: E.quaiKey(x.routeId, x.dir, x.stopId), routeId: x.routeId, short: l ? l.short : x.routeId, color: l ? l.color : "8A8A8E",
      textColor: l ? l.textColor : "FFFFFF", type: l ? l.type : 3, dir: x.dir, stopId: x.stopId, stopName: st ? st.name : x.stopId,
      headsign: d ? d.headsign : "?", star: x.star };
  });
  if (!pendingImport.length) return `<div class="nav"><a href="#/">‹ ${mesArrets()}</a></div><div class="msg">Lien de partage illisible.</div>`;
  const have = new Set(S.favoris.map(f => f.key));
  return `<div class="nav"><a href="#/">‹ Annuler</a></div><h1>Arrêts reçus</h1><div class="sub">${pendingImport.length <= 1 ? `${pendingImport.length} arrêt partagé avec toi` : `${pendingImport.length} arrêts partagés avec toi`}</div>
    <div class="group">${pendingImport.map(q => `<div class="item">${pill(q, true)}<div class="grow"><div class="ell" style="font-weight:600;font-size:15px">${nice(q.stopName)}</div>
      <div class="dest ell" style="font-size:12px">→ ${nice(q.headsign)}</div></div>${have.has(q.key) ? `<span class="dest">déjà suivi</span>` : ""}</div>`).join("")}</div>
    <div style="height:16px"></div>
    <button class="btn" data-import="add">Ajouter à ma liste</button>
    <button class="btn s" data-import="replace">Remplacer ma liste</button>
    ${isAndroid ? `<a class="btn s" href="tamtomove://import/${esc(payload)}">Ouvrir dans l'appli Time to Move</a>
      ` : ""}<a class="btn s" href="${SITE}">Découvrir Time to Move</a>
    <div class="gfoot" style="text-align:center">10 arrêts au maximum. Tes arrêts restent dans ce navigateur.</div>`;
}

// « Arrêts près de moi » : position du navigateur, arrêts triés par distance (rien n'est envoyé en ligne)
function demanderPosition() {
  if (S.posAsk) return;
  if (!navigator.geolocation) { S.posErr = "Ce navigateur ne donne pas la position."; return render(); }
  S.posAsk = true;
  navigator.geolocation.getCurrentPosition(
    p => { S.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: Date.now() }; S.posErr = null; S.posAsk = false; render(); },
    e => { S.posErr = e.code === 1 ? "Position refusée : autorise-la pour ce site dans ton navigateur." : "Position indisponible pour l'instant."; S.posAsk = false; render(); },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}
function distM(a, b, c, d) {
  const x = (d - b) * Math.PI / 180 * Math.cos((a + c) / 2 * Math.PI / 180), y = (c - a) * Math.PI / 180;
  return Math.sqrt(x * x + y * y) * 6371000;
}
function viewPres() {
  const back = `<div class="nav"><a href="#/ajout">‹ Ajouter un arrêt</a></div><h1>Près de moi</h1>`;
  if (!S.pos || Date.now() - S.pos.at > 120000) demanderPosition();
  if (S.posErr && !S.pos) return back + `<div class="msg">${esc(S.posErr)}</div>`;
  if (!S.pos) return back + `<div class="sub">Recherche de ta position…</div>`;
  if (!S.catalog) return back + `<div class="msg">Réseau TaM en cours de chargement…</div>`;
  const par = new Map();
  for (const l of S.catalog.lignes) for (const d of l.directions) for (const st of d.stops) {
    if (!st.lat) continue;
    const m = distM(S.pos.lat, S.pos.lon, st.lat, st.lon);
    if (m > 1500) continue;
    const k = norm(st.name), a = par.get(k) || { name: st.name, d: m, lignes: new Map() };
    a.d = Math.min(a.d, m); a.lignes.set(l.routeId, l); par.set(k, a);
  }
  const liste = [...par.values()].sort((a, b) => a.d - b.d).slice(0, 8);
  const approx = S.pos.acc > 150;
  let h = back + `<div class="sub"><span class="dot ${approx ? "" : "live"}" style="${approx ? "background:var(--warn)" : ""}"></span>Position ${approx ? "approximative" : "exacte"} · précision ${S.pos.acc} m</div>`;
  if (!liste.length) return h + `<div class="msg">Aucun arrêt TaM à moins de 1,5 km.</div>`;
  h += `<div class="group">${liste.map(a => {
    const m = Math.round(a.d / 10) * 10;
    const ls = [...a.lignes.values()].sort((x, y) => (parseInt(x.short) || 999) - (parseInt(y.short) || 999) || String(x.short).localeCompare(y.short));
    return `<a class="item" href="#/arret/${encodeURIComponent(a.name)}" style="color:inherit"><div class="grow"><div class="ell" style="font-weight:600;font-size:15px;margin-bottom:5px">${nice(a.name)}</div><div>${ls.slice(0, 7).map(l => pill(l)).join(" ")}${ville(a.name)}${ls.length > 7 ? ` <span class="dest">+${ls.length - 7}</span>` : ""}</div></div>
      <div style="text-align:right;flex:none"><div style="font-weight:600">${m < 1000 ? (approx ? "≈ " : "") + m + " m" : "≈ " + (m / 1000).toFixed(1).replace(".", ",") + " km"}</div><div class="dest" style="font-size:12px">${Math.max(1, Math.round(a.d * 1.3 / 75))} min</div></div><span class="chev">›</span></a>`;
  }).join("")}</div><div class="gfoot">Distance à vol d'oiseau, temps à pied estimé. Touche un arrêt pour voir toutes ses lignes et en ajouter une avec ＋. Ta position reste dans ton navigateur.</div>`;
  return h;
}

function finAlerte(end) {
  if (!end) return "";
  const d = new Date(end * 1000), auj = new Date(S.now * 1000);
  const h = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  const jour = x => x.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  if (jour(d) === jour(auj)) return `Jusqu'à ${h} aujourd'hui`;
  const dem = new Date((S.now + 86400) * 1000);
  if (jour(d) === jour(dem)) return `Jusqu'à demain ${h}`;
  return "Jusqu'au " + d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" }) + " à " + h;
}
/** « sam. 27/12, 13:00 – 18:30 » ; « demain, 13:00 – 18:30 » ; « aujourd'hui dès 21:00 » */
function quandAvenir(a) {
  const tz = { timeZone: "Europe/Paris" }, d = new Date(a.start * 1000), f = a.end ? new Date(a.end * 1000) : null;
  const jour = x => x.toLocaleDateString("fr-FR", tz), h = x => x.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", ...tz });
  const auj = new Date(S.now * 1000), dem = new Date((S.now + 86400) * 1000);
  const j = jour(d) === jour(auj) ? "aujourd'hui" : jour(d) === jour(dem) ? "demain" : d.toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", ...tz });
  if (!f) return `${j} dès ${h(d)}`;
  if (jour(f) === jour(d)) return `${j}, ${h(d)} – ${h(f)}`;
  return `${j} ${h(d)} → ${f.toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", ...tz })} ${h(f)}`;
}
const alerteMienne = g => S.favoris.some(f => g.routes.includes(f.routeId) || g.stops.includes(f.stopId));
function panneauAlertes(groupes) {
  const part = [["TES LIGNES", groupes.filter(alerteMienne)], ["RÉSEAU", groupes.filter(g => !alerteMienne(g))]];
  return `<div class="voile" data-pan="0"></div><div class="panneau"><div class="grab"></div><div class="row" style="margin-bottom:6px"><h2 class="grow" style="margin:0">Perturbations</h2><button class="lien" data-pan="0">OK</button></div>
    ${part.filter(([, l]) => l.length).map(([t, l]) => `<div class="stitle">${t}</div><div class="group">${l.map(g => {
      const ls = g.routes.map(ligne).filter(Boolean);
      // Titre tiré du texte : on affiche le texte une seule fois
      const tire = g.alert.text && g.alert.text.startsWith(g.titre.replace(/…$/, ""));
      return `<div class="item" style="align-items:flex-start"><span style="width:${ls.length > 1 || !ls.length ? 66 : 44}px;flex:none">${ls.length ? ls.slice(0, 2).map(x => pill(x)).join(" ") : `<span class="pill s" style="background:#8e8e93">Réseau</span>`}</span>
        <div class="grow"><div style="font-weight:600;font-size:15px">${esc(tire ? g.alert.text : g.titre)}${g.nombre > 1 ? ` <span class="nb">×${g.nombre} lignes</span>` : ""}</div>${g.alert.text && !tire ? `<div class="dest" style="font-size:13px;margin-top:3px">${esc(g.alert.text)}</div>` : ""}${finAlerte(g.alert.end) ? `<div class="dest" style="font-size:12px;margin-top:4px">${finAlerte(g.alert.end)}</div>` : ""}</div></div>`;
    }).join("")}</div>`).join("")}
    <div class="gfoot">Les doublons sont regroupés. Source : infos trafic TaM en direct.</div></div>`;
}

// Écran par arrêt : toutes les lignes et sens, ＋ pour suivre
function viewStation(name) {
  const back = `<div class="nav"><a href="#/">‹ ${mesArrets()}</a></div>`;
  if (!S.catalog) return back + `<div class="msg">Réseau TaM en cours de chargement…</div>`;
  const qs = stationQuais(name), now = S.now;
  const rt = live() && S.feed ? E.predictions(S.routes, qs, S.feed, now) : null;
  const suivis = new Set(S.favoris.map(f => f.key));
  let h = back + `<h1>${nice(name)}</h1><div class="sub"><span class="dot ${rt ? "live" : ""}" style="${rt ? "" : "background:var(--warn)"}"></span>${qs.length} ligne${qs.length > 1 ? "s" : ""} et sens · ${rt ? "en direct" : "horaires théoriques"}</div>`;
  if (!qs.length) return h + `<div class="msg">Aucune ligne trouvée pour cet arrêt.</div>`;
  h += `<div class="group">${qs.map(q => {
    const b = E.board(S.routes[q.routeId], rt, now, q, 3);
    const ps = b.passages.filter(p => !p.canceled).slice(0, 3);
    const txt = !S.routes[q.routeId] ? "Chargement…" : ps.length ? ps.map(p => (p.realtime ? "" : "≈ ") + E.wait(p.time, now)).join(" · ") : "Pas de passage prévu";
    const act = suivis.has(q.key) ? `<a class="dest" href="#/suivi/${encodeURIComponent(q.key)}">✓ suivi ›</a>`
      : `<button class="round plusb" data-addq="${esc(q.key)}" aria-label="Suivre">+</button>`;
    return `<div class="item"><span style="width:44px">${pill(q)}</span><div class="grow"><div class="ell" style="font-weight:600;font-size:15px">→ ${nice(q.headsign)}</div><div class="dest ell" style="font-size:13px">${txt}</div></div>${act}</div>`;
  }).join("")}</div><div class="gfoot">Touche ＋ pour suivre une ligne dans ce sens : elle rejoint ton accueil (10 arrêts au maximum). « ≈ » : heure théorique.</div>`;
  return h;
}

// « J'arrive » : la personne qui reçoit le lien voit ce bus arriver, en direct
// « Offre-moi un café » : tasse dont la vapeur monte doucement, ouvre Ko-fi
const KOFI = "https://ko-fi.com/adsodemelk";
function cafe() {
  return `<a class="cafe" href="${KOFI}" target="_blank" rel="noopener">
    <svg class="tasse" viewBox="0 0 48 48" aria-hidden="true"><g class="vapeur" fill="none" stroke-linecap="round" stroke-width="2.2">
      <path d="M17 18 q-3 -4 0 -8 q3 -4 0 -7"/><path d="M24 18 q-3 -4 0 -8 q3 -4 0 -7"/><path d="M31 18 q-3 -4 0 -8 q3 -4 0 -7"/></g>
      <path d="M10 21 h28 v9 a10 10 0 0 1 -10 10 h-8 a10 10 0 0 1 -10 -10z" fill="currentColor"/>
      <path d="M38 24 h3 a4.5 4.5 0 0 1 0 9 h-4" fill="none" stroke="currentColor" stroke-width="3"/>
      <rect x="7" y="42" width="34" height="3" rx="1.5" fill="currentColor" opacity=".25"/></svg>
    <span class="cafe-t"><b>Offre-moi un café</b><small>Time to Move est gratuit et sans pub</small></span><span class="cafe-c">›</span></a>`;
}

function viewArrivee() {
  const a = arriveeInfo();
  const nav = `<div class="nav"><a href="#/">Time to Move</a></div>`;
  if (!a) return nav + `<div class="msg">Lien « J'arrive » illisible.</div>`;
  const l = ligne(a.routeId), d = l && l.directions.find(x => x.dir === a.dir);
  if (!S.catalog) return nav + `<div class="msg">Chargement du réseau TaM…</div>`;
  if (!d) return nav + `<div class="msg">Ligne introuvable.</div>`;
  const stops = [...d.stops, ...(d.terminusId ? [{ id: d.terminusId, name: d.terminus }] : [])];
  const now = S.now, r = E.arrivee(a, S.routes[a.routeId], live() ? S.feed : null, live() ? S.vehicles : [], stops, now);
  const tram = ["1", "2", "3", "4", "5"].includes(String(l.short).trim());
  const veh = tram ? "tram" : String(l.short).trim().toUpperCase() === "A" ? "bustram" : "bus";
  const qui = a.name ? esc(a.name) : "Ton contact";
  const dest = nice(r.dest || "son arrêt");
  let h = nav + `<div class="row" style="gap:10px;margin:6px 0 4px">${pill(l)}<h1 style="margin:0">${qui} arrive</h1></div>
    <div class="sub">en ${veh} ${esc(l.short)} → ${dest}</div>`;
  if (r.arrived) {
    h += `<div class="card"><div style="font-size:30px;font-weight:700">Arrivé ✓</div><div class="dest">${qui} est arrivé${a.name ? "" : "(e)"} à ${dest}${r.eta ? ` vers ${E.hour(r.eta)}` : ""}. Le suivi est terminé.</div></div>`;
  } else {
    h += `<div class="card"><div class="dest">Arrivée prévue à ${dest}</div>
      <div style="font-size:34px;font-weight:700;letter-spacing:-.8px" class="${r.realtime ? "" : "th"}">${r.eta ? (r.realtime ? "" : "≈ ") + E.hour(r.eta) : "—"}</div>
      <div class="dest">${r.eta ? E.wait(r.eta, now) : ""}${r.restants != null ? ` · ${r.restants === 0 ? "prochain arrêt" : `${r.restants} arrêt${r.restants > 1 ? "s" : ""} avant`}` : ""}</div>
      <div class="dest" style="margin-top:6px"><span class="dot ${r.realtime ? "live" : ""}" style="${r.realtime ? "" : "background:var(--warn)"}"></span>${r.realtime ? (r.gps ? "Position GPS en direct" : "En direct") : "Heure prévue (direct TaM indisponible)"}${S.rtAt ? ` · mis à jour à ${E.hour(S.rtAt)}` : ""}</div></div>`;
    if (r.prochains.length) {
      h += `<div class="card" style="padding:6px 0;--lc:#${esc(l.color)};--lcf:color-mix(in srgb,#${esc(l.color)} 30%,transparent)"><div class="track">${r.prochains.slice(-6).map((n, i, all) =>
        `<div class="tr ${i === 0 ? "first" : ""} ${i === all.length - 1 ? "last me" : ""}"><span class="rail"></span><span class="n ell">${nice(n)}</span>${i === all.length - 1 ? `<span class="me-tag">DESCENTE</span>` : ""}</div>`).join("")}</div></div>`;
    }
  }
  h += `<div class="gfoot">Seul le ${veh} est suivi, grâce aux données publiques de la TaM : la position de ${qui} n'est pas partagée. Mise à jour toutes les 30 s.</div>
    <a class="btn s" href="${SITE}">Découvrir Time to Move</a>
    ${cafe()}`;
  return h;
}

let lastQuery = "";
function render() {
  S.now = Date.now() / 1000;
  const p = decodeURIComponent(location.hash.slice(1) || "/").split("/").filter(Boolean);
  let h;
  if (p[0] === "arrets") h = viewArrets();
  else if (p[0] === "ajout" && p[1]) {
    const l = ligne(p[1]);
    if (!l) h = viewAjout(lastQuery);
    else if (p[2] == null) h = viewSens(l);
    else { const d = l.directions.find(x => x.dir === +p[2]); h = d ? viewArret(l, d) : viewSens(l); }
  } else if (p[0] === "ajout") h = viewAjout(lastQuery);
  else if (p[0] === "pres") h = viewPres();
  else if (p[0] === "suivi") h = viewSuivi(p.slice(1).join("/"));
  else if (p[0] === "partage") h = viewPartage();
  else if (p[0] === "import") h = viewImport(p[1] || "");
  else if (p[0] === "arrivee") h = viewArrivee();
  else if (p[0] === "arret" && p[1]) h = viewStation(p.slice(1).join("/"));
  else h = viewHome();
  const app = $("#app");
  // Ne pas reconstruire la page pendant une saisie (garde le clavier ouvert)
  if (document.activeElement && document.activeElement.id === "q" && p[0] === "ajout" && !p[1]) return;
  app.innerHTML = h;
  defiler(app);
  // Les polices arrivent parfois après le premier affichage : on remesure une fois chargées
  if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(() => defiler(app));
}

// Noms trop longs : défilement doux (jamais « … ») ; arrêté si l'utilisateur a demandé moins d'animations
function defiler(root) {
  const calme = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Textes coupés (.ell) : le contenu est mis dans un span et défile comme les noms d'arrêt
  root.querySelectorAll(".ell").forEach(el => {
    const r = document.createRange(); r.selectNodeContents(el);
    if (Math.max(el.scrollWidth, r.getBoundingClientRect().width) - el.clientWidth <= 0) return;
    el.classList.remove("ell"); el.classList.add("nm", "nm-txt");
    if (!(el.childNodes.length === 1 && el.firstElementChild)) { const s = document.createElement("span"); while (el.firstChild) s.appendChild(el.firstChild); el.appendChild(s); }
  });
  root.querySelectorAll(".nm").forEach(el => {
    const inner = el.firstElementChild; if (!inner) return;
    const trop = Math.ceil(Math.max(inner.scrollWidth, inner.getBoundingClientRect().width) - el.clientWidth);
    if (trop > 0 && !calme) { el.classList.add("long"); inner.style.setProperty("--d", -trop - 12 + "px"); inner.style.animationDuration = Math.max(4, (trop + 12) / 25 + 3) + "s"; }
  });
}

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600);
}

// ---------------------------------------------------------------- Actions

document.addEventListener("click", async e => {
  const av = e.target.closest("[data-avenir]");
  if (av) { e.preventDefault(); e.stopPropagation(); S.avenirOuvert = S.avenirOuvert || new Set(); const k = av.dataset.avenir; S.avenirOuvert.has(k) ? S.avenirOuvert.delete(k) : S.avenirOuvert.add(k); render(); return; }
  const pan = e.target.closest("[data-pan]");
  if (pan) { S.panneau = pan.dataset.pan === "1"; render(); return; }
  if (e.target.closest("[data-pos]")) { compte("pos"); suivrePosition(); return; }
  const vc = e.target.closest("[data-vers]");
  if (vc) { const f = S.favoris[+vc.dataset.vers]; if (f) { if (vc.dataset.v) f.vers = vc.dataset.v; else delete f.vers; save(); render(); } return; }
  if (e.target.closest("[data-annuler]")) { S.dialogue = null; render(); return; }
  const ch = e.target.closest("[data-choix]");
  if (ch && S.dialogue) { S.dialogue.vers = ch.dataset.choix || null; render(); return; }
  if (e.target.closest("[data-ok]") && S.dialogue) { const g = S.dialogue; S.dialogue = null; ajouter(g.l, g.d, g.s, g.vers); return; }
  const el = e.target.closest("[data-del],[data-mv],[data-add],[data-addq],[data-copy],[data-share],[data-import]");
  if (!el) return;
  if (el.dataset.copy != null) {
    try { await navigator.clipboard.writeText(shareLink()); toast("Lien copié"); } catch (x) { prompt("Copie ce lien :", shareLink()); }
    return;
  }
  if (el.dataset.share != null) {
    try { await navigator.share({ title: "Mes arrêts TaM", text: "Mes arrêts TaM sur Time to Move", url: shareLink() }); } catch (x) {}
    return;
  }
  if (el.dataset.import != null && pendingImport) {
    const replace = el.dataset.import === "replace";
    const base = replace ? [] : S.favoris;
    const add = pendingImport.filter(n => !base.some(f => f.key === n.key));
    S.favoris = [...base, ...add].slice(0, MAX); save();
    const nb = Math.min(add.length, MAX - base.length);
    toast(replace ? `Liste remplacée : ${arrets(S.favoris.length)}` : nb <= 1 ? `${nb} arrêt ajouté` : `${nb} arrêts ajoutés`);
    pendingImport = null; location.hash = "#/"; refresh();
    return;
  }
  if (el.dataset.addq != null) {
    const q = stationQuais(stationName() || "").find(x => x.key === el.dataset.addq);
    if (!q || S.favoris.some(f => f.key === q.key)) return;
    if (S.favoris.length >= MAX) return toast("10 arrêts maximum : retires-en un d'abord.");
    S.favoris.push(q); save(); compte("ajout"); toast(`Ajouté : ${q.short} → ${q.headsign.split(" · ")[0]}`); refresh();
    return;
  }
  if (el.dataset.del != null) {
    S.favoris.splice(+el.dataset.del, 1); save(); render();
  } else if (el.dataset.mv != null) {
    const i = +el.dataset.mv, j = i + +el.dataset.d;
    if (j >= 0 && j < S.favoris.length) { const [x] = S.favoris.splice(i, 1); S.favoris.splice(j, 0, x); save(); render(); }
  } else if (el.dataset.add != null) {
    const p = decodeURIComponent(location.hash.slice(1)).split("/").filter(Boolean);
    const l = ligne(p[1]), d = l && l.directions.find(x => x.dir === +p[2]), s = d && d.stops.find(x => x.id === el.dataset.add);
    if (!s) return;
    if (S.favoris.length >= MAX) return toast("10 arrêts maximum : retires-en un d'abord.");
    // Ligne à branches : arrêt d'une seule branche → sa destination ; arrêt commun → on demande (« Tous » par défaut)
    const br = d.branches && d.branches.find(b => b.stops.includes(s.id));
    if (d.branches && !br) { S.dialogue = { l, d, s, vers: null }; render(); return; }
    ajouter(l, d, s, br ? br.vers : null);
  }
});
function ajouter(l, d, s, vers) {
  if (S.favoris.length >= MAX) return toast("10 arrêts maximum : retires-en un d'abord.");
  compte("ajout");
  S.favoris.push(quaiDe(l, d, s, vers));
  save(); toast(`Ajouté : ${l.short} · ${s.name}${vers ? " · vers " + vers.split(" - ")[0] : ""}`);
  location.hash = S.ajoutFrom || "#/arrets";
  refresh();
}
document.addEventListener("input", e => {
  if (e.target.id !== "q") return;
  lastQuery = e.target.value;
  const el = e.target, pos = el.selectionStart;
  el.blur(); render(); const n = $("#q"); n.focus(); n.setSelectionRange(pos, pos);
});
addEventListener("hashchange", e => {
  // D'où vient-on pour ajouter un arrêt ? (accueil ou « Mes arrêts ») : on y revient ensuite
  S.dialogue = null;
  const de = (e.oldURL.split("#")[1] || "/"), vers = location.hash.slice(1);
  if (vers.startsWith("/suivi/")) compte("suivi");
  if (vers === "/ajout" && (de === "/" || de === "/arrets")) S.ajoutFrom = "#" + de; render(); scrollTo(0, 0); if (arriveeInfo() || stationName()) refresh(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

// ---------------------------------------------------------------- Démarrage

render();
loadCatalog().then(refresh);
// Commune des arrêts hors de Montpellier (fichier du site, refait chaque nuit) : affichée là où l'on choisit un arrêt
fetch("/montpellier/communes.json").then(r => r.ok ? r.json() : null).then(j => { if (j && j.c) { S.communes = j.c; render(); } }).catch(() => {});
// Compteur anonyme : une ouverture, et un navigateur par jour (repère de date gardé ici, rien d'autre)
compte(arriveeInfo() ? "jarrive" : "ouv");
try { const j = new Date().toDateString(); if (localStorage.getItem("ttm.vu") !== j) { localStorage.setItem("ttm.vu", j); compte("nav"); } } catch (x) {}
if (location.hash.startsWith("#/suivi/")) compte("suivi");
// Position déjà autorisée lors d'une visite précédente : « Tu l'as / Raté » sans redemander
try {
  if (localStorage.getItem("ttm.position") === "1") suivrePosition();
  else if (navigator.permissions) navigator.permissions.query({ name: "geolocation" }).then(r => { if (r.state === "granted") suivrePosition(); }).catch(() => {});
} catch (x) {}
setInterval(() => { if (!document.hidden) refresh(); }, 30000);
setInterval(() => { if (!document.hidden) render(); }, 15000);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
