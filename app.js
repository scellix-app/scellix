'use strict';
{
/* ---------- outils ---------- */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sansAccent = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ').toLowerCase();
const nombre = (v) => { const n = parseFloat(String(v ?? '').replace(/[\s\u202f€]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const fmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }), fmt0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eur = (v) => (v == null ? '–' : fmt.format(v)), eur0 = (v) => fmt0.format(v);
const signe = (v) => (v > 0 ? '+' : '') + eur(v), cls = (v) => (v > 0.004 ? 'plus' : v < -0.004 ? 'moins' : '');
const jour = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dateFr = (s, o = { day: 'numeric', month: 'short', year: 'numeric' }) => { const [a, m, j] = String(s).split('-').map(Number); return a ? new Date(a, m - 1, j || 1).toLocaleDateString('fr-FR', o) : '–'; };
const pct = (g, c) => (c > 0 ? ` (${g > 0 ? '+' : ''}${(100 * g / c).toFixed(0)} %)` : '');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const TYPES = { etb: 'ETB', display: 'Display', booster: 'Booster', bundle: 'Bundle', coffret: 'Coffret', tin: 'Pokébox', blister: 'Blister', deck: 'Deck', autre: 'Autre' };
const LANGUES = ['Français', 'Anglais', 'Japonais', 'Autre'];

/* ---------- stockage sur l'appareil ---------- */
let base = null; const memoire = new Map();
const ouvrir = () => new Promise((ok) => { try { const r = indexedDB.open('scellix', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => ok(null); } catch { ok(null); } });
const acces = (mode, f) => new Promise((ok, non) => { const t = base.transaction('kv', mode), r = f(t.objectStore('kv')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => non(t.error); });
const lireKv = async (k) => (base ? acces('readonly', (s) => s.get(k)) : memoire.get(k));
const ecrireKv = async (k, v) => (base ? acces('readwrite', (s) => (v === undefined ? s.delete(k) : s.put(v, k))) : void memoire.set(k, v));

let etat = { v: 2, lots: [], codes: {} }, cat = { maj: null, produits: [] }, parId = new Map(), codesCommuns = {}, hist = new Map(), vue = 'coffre', filtre = { q: '', tri: 'vendre', statut: 'scelle' };
const photos = new Map();
let session = null, refLots = new Map(); // session : { acces, rafraichir, exp, uid, pseudo }
const cleEtat = () => (session ? 'etat:' + session.uid : 'etat'), sansM = (l) => JSON.stringify({ ...l, m: undefined });
const memoriser = () => { refLots = new Map(etat.lots.map((l) => [l.id, sansM(l)])); };
// Date chaque changement : c'est ce qui permet de fusionner plusieurs téléphones sans rien perdre.
function dater() {
  const t = Date.now(), ici = new Set(); etat.sup ??= {};
  for (const l of etat.lots) { ici.add(l.id); if (refLots.get(l.id) !== sansM(l)) { l.m = t; delete etat.sup[l.id]; } }
  for (const id of refLots.keys()) if (!ici.has(id)) etat.sup[id] = t;
  memoriser();
}
async function sauver() { dater(); await ranger(); bientot(); }
async function ranger() { try { await ecrireKv(cleEtat(), etat); } catch { toast('Enregistrement impossible : la mémoire du téléphone est peut-être pleine.'); } }

/* ---------- calculs ---------- */
const P = (id) => { const p = parId.get(id); return p && { id: p[0], en: p[1], nom: p[2] || p[1], type: p[3], serie: p[4], prix: p[5], bas: p[6], tendance: p[7] }; };
// Valeur d'un item français, dans l'ordre : valeur forcée, ajustement de la fiche, cote FR relevée, réglage général, estimation d'après les cotes FR connues.
const francais = (l) => (l.langue || 'Français') === 'Français';
let cotesCommunes = {}, ventesCommunes = {}, estim = null;
function coteDe(pid) {
  const a = etat.cotes?.[pid]; let b = cotesCommunes[pid]; const m = P(pid)?.prix; if (b && m && (b.p < m * 0.3 || b.p > m * 4)) b = null;
  return a && b ? (b.d > a.d ? b : a) : a ?? b ?? null;
}
const coteFR = (l) => (l.pid && francais(l) ? coteDe(l.pid) : null);
// Médiane des ventes françaises sur 30 jours : c'est elle qui donne la valeur, dès 3 ventes.
function venteFR(l) { const v = l.pid && francais(l) ? ventesCommunes[l.pid] : null, m = v && P(l.pid)?.prix; return !v || ageJours(v.d) > 35 || (m && (v.p < m * 0.3 || v.p > m * 4)) ? null : v; }
// Moyenne des 7 derniers jours au plus : rien de plus ancien ne pèse sur la valeur ni sur la tendance.
const decaler = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return jour(x); };
function lisse(pid, d) { if (!hist.get(pid)?.length) return null; let t = 0, n = 0; for (let k = 0; k < 7; k++) { const v = prixAu(pid, decaler(d, -k)); if (v != null) { t += v; n++; } } return n ? t / n : null; }
function tendance7(pid) { const a = prixAu(pid, jour()), h = hist.get(pid) ?? []; if (!a || h.length < 2) return null; const d = decaler(jour(), -7), b = prixAu(pid, d) ?? h[0][1]; return { v: (a / b - 1) * 100, j: Math.min(7, ageJours(h[0][0])) }; }
function suivre(pid, c, d) { const a = lisse(pid, d), b = lisse(pid, c.d) ?? hist.get(pid)?.[0]?.[1]; return a && b ? c.p * Math.min(2, Math.max(0.5, a / b)) : c.p; }
function estimation(type) {
  if (!estim) { estim = {}; for (const pid of new Set([...Object.keys(etat.cotes ?? {}), ...Object.keys(cotesCommunes)])) { const c = coteDe(+pid), p = P(+pid); if (!c || !p?.prix) continue; const x = (c.p / (prixAu(+pid, c.d) ?? p.prix) - 1) * 100; (estim[p.type] ??= []).push(x); } }
  const a = estim[type]?.length >= 3 ? estim[type] : null; if (!a) return 0;
  const t = [...a].sort((x, y) => x - y), k = t.length >> 1; return Math.round((t.length % 2 ? t[k] : (t[k - 1] + t[k]) / 2) * 10) / 10;
}
const ajustDe = (l) => l.ajust ?? (francais(l) && l.pid ? estimation(l.type) : 0);
const corrige = (l, v) => (v == null ? null : v * (1 + ajustDe(l) / 100));
const pctTxt = (v) => `${v > 0 ? '+' : ''}${String(v).replace('.', ',')} %`;
function valeurAu(l, d, marche) { if (l.manuel > 0) return l.manuel; const m = l.ajust == null ? venteFR(l) : null; if (m) return d === jour() ? m.p : marche == null ? null : suivre(l.pid, m, d); const c = l.ajust == null ? coteFR(l) : null; return c ? (marche == null && d !== jour() ? null : suivre(l.pid, c, d)) : corrige(l, marche); }
const valeurU = (l) => valeurAu(l, jour(), lisse(l.pid, jour()) ?? P(l.pid)?.prix ?? null);
const origine = (l) => { const c = l.ajust == null ? coteFR(l) : null, a = ajustDe(l); return l.manuel > 0 ? 'Valeur saisie par toi' : l.ajust == null && venteFR(l) ? 'Médiane des ventes en français, 30 jours' : c ? `Cote FR relevée le ${dateFr(c.d, { day: 'numeric', month: 'short' })}` : !P(l.pid)?.prix ? '' : l.ajust != null ? `Cardmarket ajusté de ${pctTxt(l.ajust)}` : a ? `Cote FR estimée (${pctTxt(a)})` : 'Cardmarket, moyenne 7 jours, toutes langues'; };
const ageJours = (d) => Math.round((new Date(jour() + 'T12:00') - new Date(d + 'T12:00')) / 864e5);
function aRelever(l) { if (!l.pid || !francais(l) || l.manuel > 0 || l.ajust != null || venteFR(l)) return false; const c = coteFR(l); if (!c || ageJours(c.d) > 14) return true; const a = lisse(l.pid, jour()), b = lisse(l.pid, c.d); return !!(a && b && Math.abs(a / b - 1) > 0.2); }
const cout = (l) => l.prix * l.qte;
const valeur = (l) => { const v = valeurU(l); return v == null ? null : v * l.qte; };
// Même article = même produit (ou même nom et type si ajouté à la main), même langue, même statut. Les achats restent séparés en mémoire.
const cleGroupe = (l) => [l.statut, l.langue || 'Français', l.pid ? 'p' + l.pid : `${l.type}:${sansAccent(l.nom).trim()}`].join('|');
function grouper(lots) { const m = new Map(); for (const l of lots) { const k = cleGroupe(l); m.has(k) ? m.get(k).push(l) : m.set(k, [l]); } return [...m.values()].map(resume); }
function resume(lots) {
  const t = [...lots].sort((a, b) => b.date.localeCompare(a.date)), g = { lots: t, tete: t.find((l) => photos.has(l.id)) ?? t[0], qte: 0, cout: 0, val: 0, connu: false };
  for (const l of t) { const v = l.statut === 'vendu' ? l.venteU * l.qte : valeur(l); g.qte += l.qte; g.cout += cout(l); g.val += v ?? cout(l); g.connu ||= v != null; }
  return g;
}
const enStock = () => etat.lots.filter((l) => l.statut === 'scelle');
function bilan() {
  const s = enStock(); let val = 0, c = 0, sansPrix = 0, n = 0;
  for (const l of s) { const v = valeur(l); n += l.qte; c += cout(l); val += v ?? cout(l); if (v == null) sansPrix += l.qte; }
  const vendus = etat.lots.filter((l) => l.statut === 'vendu');
  return { val, c, n, sansPrix, gain: val - c, realise: vendus.reduce((t, l) => t + (l.venteU - l.prix) * l.qte, 0), depense: etat.lots.reduce((t, l) => t + cout(l), 0) };
}
async function chargerHist() {
  const besoin = [...new Set(etat.lots.filter((l) => l.pid).map((l) => l.pid % 100))].filter((n) => !hist.has('p' + n));
  await Promise.all(besoin.map(async (n) => { try { const r = await fetch(`data/h/${String(n).padStart(2, '0')}.json`); if (!r.ok) return; hist.set('p' + n, 1); for (const [id, l] of Object.entries(await r.json())) hist.set(+id, l); } catch { /* hors ligne */ } }));
}
const prixAu = (pid, d) => { let v = null; for (const [j, p] of hist.get(pid) ?? []) { if (j > d) break; v = p; } return v; };
// Courbe : commence au premier relevé réel, aucun prix passé n'est inventé.
function serieCoffre() {
  const dates = new Set(); let debut = '9999';
  for (const l of etat.lots) for (const [d] of hist.get(l.pid) ?? []) { if (d < debut) debut = d; if (d >= l.date) dates.add(d); }
  for (const l of etat.lots) for (const d of [l.date, l.venteDate, l.ouvertDate]) if (d && d >= debut && d <= jour()) dates.add(d);
  if (debut !== '9999') dates.add(jour());
  return [...dates].filter((d) => d >= debut).sort().map((d) => {
    let v = 0, c = 0;
    for (const l of etat.lots) {
      if (l.date > d || (l.venteDate && l.venteDate <= d) || (l.ouvertDate && l.ouvertDate <= d)) continue;
      const u = d === jour() ? valeurU(l) : valeurAu(l, d, lisse(l.pid, d));
      c += cout(l); v += u == null ? cout(l) : u * l.qte;
    }
    return [d, v, c];
  });
}

/* ---------- dessins ---------- */
const COUL = [['#e5352b', '#ffd9d4'], ['#1f6fd6', '#d3e7ff'], ['#0d8f6f', '#c9f5e6'], ['#8b3fc4', '#eed9ff'], ['#f07a13', '#ffe3c4'], ['#10839c', '#c8f2fb'], ['#c42a78', '#ffd5ea'], ['#47506b', '#dde2f2']];
function dessin(type, graine, h, holo) {
  let x = 7; for (const c of String(graine)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  const [f, c] = holo ? ['url(#gholo)', '#10143a'] : COUL[x % COUL.length], k = '#0a0d28', cl = holo ? '#ffffff' : c;
  const logo = (cx, cy, r) => `<path fill="${c}" d="M${cx} ${cy - r}l${r * .3} ${r * .7} ${r * .7} ${r * .3}-${r * .7} ${r * .3}-${r * .3} ${r * .7}-${r * .3}-${r * .7}-${r * .7}-${r * .3} ${r * .7}-${r * .3}z"/>`;
  const reflet = (d) => `<path d="${d}" fill="#fff" opacity=".32"/>`, film = (a, b2, w, h2) => `<path d="M${a} ${b2}h${w}M${a} ${b2 + h2}h${w}" stroke="#fff" stroke-opacity=".35"/>`;
  const txt = (a, b2, w) => `<path fill="${c}" opacity=".75" d="M${a} ${b2}h${w}v3H${a}zM${a} ${b2 + 6}h${w * .6}v3H${a}z"/>`;
  const D = {
    etb: [84, 92, `<path fill="${f}" d="M2 11h66v79H2z"/><path fill="${f}" d="M68 11l14-9v79l-14 9z"/><path fill="${k}" opacity=".45" d="M68 11l14-9v79l-14 9z"/><path fill="${cl}" d="M2 11l14-9h66l-14 9z"/>${logo(35, 37, 22)}<path fill="${c}" d="M2 64h66v9H2z"/>${txt(10, 79, 28)}<path fill="${c}" opacity=".5" d="M68 64l14-9v9l-14 9z"/>${reflet('M9 11h12L2 50V27z')}${film(2, 12, 66, 77)}`],
    display: [104, 74, `<path fill="${cl}" d="M2 26L15 3h74l13 23z"/>${[15, 31, 47, 63, 79].map((a) => `<path fill="${f}" d="M${a - 1} 9h13v17h-13z"/><path fill="${c}" opacity=".8" d="M${a + 2} 14h7v7h-7z"/>`).join('')}<path fill="${f}" d="M2 26h100v46H2z"/>${logo(30, 48, 18)}${txt(54, 40, 38)}<path fill="${c}" d="M2 63h100v5H2z"/>${reflet('M8 26h13L2 58V36z')}${film(2, 27, 100, 44)}`],
    booster: [50, 84, `<path fill="${f}" d="M3 5l4-3 4 3 4-3 4 3 4-3 4 3 4-3 4 3 4-3 4 3 4-3v77l-4 3-4-3-4 3-4-3-4 3-4-3-4 3-4-3-4 3-4-3-4 3z"/><path stroke="${c}" stroke-opacity=".6" d="M3 10h44M3 74h44"/>${logo(25, 34, 18)}<path fill="${c}" d="M3 57h44v7H3z"/>${reflet('M9 11h8L3 46V28z')}`],
    bundle: [70, 78, `<path fill="${f}" d="M2 10h54v66H2zM56 10l12-8v66l-12 8z"/><path fill="${k}" opacity=".45" d="M56 10l12-8v66l-12 8z"/><path fill="${cl}" d="M2 10l12-8h54l-12 8z"/>${logo(29, 36, 18)}${txt(9, 62, 26)}${reflet('M8 10h9L2 42V26z')}${film(2, 11, 54, 64)}`],
    coffret: [108, 84, `<path fill="${f}" d="M2 3h104v78H2z"/><path fill="${c}" d="M9 11h42v62H9z"/><path fill="${f}" d="M14 17h32v28H14zM14 50h32v4H14zM14 58h20v4H14z"/>${logo(79, 32, 20)}${txt(60, 60, 36)}${reflet('M9 3h15L2 52V24z')}${film(2, 4, 104, 76)}`],
    tin: [64, 88, `<rect fill="${f}" x="2" y="8" width="60" height="78" rx="9"/><rect fill="${cl}" x="1" y="3" width="62" height="14" rx="6"/><path stroke="${k}" stroke-opacity=".3" d="M4 20h56"/>${logo(32, 48, 22)}${txt(18, 74, 28)}${reflet('M10 21h9L4 60V36z')}`],
    blister: [66, 92, `<path fill="${cl}" d="M2 2h62v88H2z"/><circle cx="33" cy="10" r="4" fill="${k}"/><path fill="${f}" d="M9 22h21v44H9zM36 22h21v44H36z"/>${logo(19.5, 43, 10)}${logo(46.5, 43, 10)}<path fill="${f}" d="M9 73h48v9H9z"/><rect x="6" y="18" width="54" height="52" rx="5" fill="#fff" opacity=".14"/>`],
    deck: [54, 76, `<path fill="${f}" d="M2 2h50v72H2z"/><path fill="${cl}" d="M2 2h50v15L27 27 2 17z"/>${logo(27, 48, 17)}${reflet('M8 26h8L2 52V38z')}`],
    autre: [72, 72, `<path fill="${f}" d="M2 14h68v56H2z"/><path fill="${c}" d="M30 14h12v56H30z"/><path fill="${cl}" d="M2 14l8-11h52l8 11z"/>`],
  };
  const [w, H, s] = D[type] ?? D.autre, hh = h * H / 92;
  return `<svg ${holo ? 'class="holo" ' : ''}viewBox="0 0 ${w} ${H}" width="${(hh * w / H).toFixed(0)}" height="${hh.toFixed(0)}" stroke="none" style="stroke:none" aria-hidden="true">${s}</svg>`;
}
// Ma photo, sinon celle qu'un utilisateur a partagée pour cet item, sinon le dessin.
const partages = new Map(), photoDe = (l) => photos.get(l.id) ?? (l.pid ? partages.get(l.pid)?.url : undefined);
const vignette = (p) => `<span class="vign" data-vig="${p[0]}">${partages.has(p[0]) ? `<img src="${partages.get(p[0]).url}" alt="">` : dessin(p[3], p[4] || p[2] || p[1], 54)}</span>`;
const visuel = (l, h, holo) => (photoDe(l) ? `<img src="${photoDe(l)}" alt="" ${h > 60 ? `width="76" height="${h}"` : ''}>` : dessin(l.type, l.serie || l.nom, h, holo));
const grosPrix = (v) => (v >= 10000 ? eur0(v) : eur(Math.max(0, v)));
let toutVoir = false, neuf = null; // dernier item rangé : il brille une fois dans la vitrine

function graphe(el, lu, pts, deux) {
  const dessiner = () => {
    const W = el.clientWidth || 320, H = 190, g = 4, d = 50, h = 14, b = 24;
    const t = pts.map((p) => new Date(p[0] + 'T12:00').getTime()), vs = pts.flatMap((p) => (deux ? [p[1], p[2]] : [p[1]]));
    let mn = Math.min(...vs), mx = Math.max(...vs); const m = (mx - mn) * .12 || mx * .1 || 1; mn = Math.max(0, mn - m); mx += m;
    const X = (i) => g + (t.at(-1) === t[0] ? 1 : (t[i] - t[0]) / (t.at(-1) - t[0])) * (W - g - d), Y = (v) => h + (1 - (v - mn) / (mx - mn)) * (H - h - b);
    const trace = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p[k]).toFixed(1)}`).join('');
    el.setAttribute('viewBox', `0 0 ${W} ${H}`);
    el.innerHTML = [mn + (mx - mn) * .1, (mn + mx) / 2, mx - (mx - mn) * .1].map((v) => `<path stroke="var(--trait)" stroke-width="1" d="M${g} ${Y(v)}H${W - d}"/><text x="${W}" y="${Y(v) + 4}" text-anchor="end">${eur0(v)}</text>`).join('')
      + (deux ? `<path d="${trace(2)}" stroke="var(--doux)" stroke-width="2" stroke-dasharray="2 5"/>` : '') + `<path d="${trace(1)}" stroke="var(--rouge)" stroke-width="3"/>`
      + `<circle cx="${X(pts.length - 1)}" cy="${Y(pts.at(-1)[1])}" r="5" fill="var(--rouge)" stroke="none"/><g class="c"></g><text x="${g}" y="${H - 4}">${dateFr(pts[0][0], { day: 'numeric', month: 'short' })}</text><text x="${W - d}" y="${H - 4}" text-anchor="end">${dateFr(pts.at(-1)[0], { day: 'numeric', month: 'short' })}</text>`;
    const montrer = (i) => { lu.textContent = `${dateFr(pts[i][0])} : ${eur(pts[i][1])}` + (deux ? `, payé ${eur(pts[i][2])}` : ''); };
    montrer(pts.length - 1);
    el.onpointermove = el.onpointerdown = (ev) => { const x = ev.clientX - el.getBoundingClientRect().left; let i = 0; pts.forEach((_, j) => { if (Math.abs(X(j) - x) < Math.abs(X(i) - x)) i = j; }); $('.c', el).innerHTML = `<path d="M${X(i)} ${h}V${H - b}" stroke="var(--texte)" stroke-width="1"/>`; montrer(i); };
  };
  dessiner(); const ro = new ResizeObserver(() => { if (!el.isConnected) return ro.disconnect(); dessiner(); }); ro.observe(el);
}

/* ---------- vues ---------- */
const attrG = (g) => (g.lots.length > 1 ? `data-groupe="${e(cleGroupe(g.tete))}"` : `data-lot="${e(g.tete.id)}"`);
function ligne(g) {
  const l = g.tete, ouvert = l.statut === 'ouvert', d = g.val - g.cout;
  return `<li><button ${attrG(g)}><span class="vign">${visuel(l, 54)}</span><span><span class="nom">${e(l.nom)}</span><span class="petit"><b class="qte">×${g.qte}</b> ${eur(g.cout / g.qte)}${g.lots.length > 1 ? ' en moyenne' : ''}${l.langue && l.langue !== 'Français' ? ', ' + e(l.langue.toLowerCase()) : ''}</span>${g.lots.some(cibleAtteinte) ? `<span class="cible">Cible ${eur(l.cible)} atteinte</span>` : ''}</span><span class="droite"><b>${ouvert ? 'Ouvert' : g.connu ? eur(g.val) : 'Sans prix'}</b>${ouvert || !g.connu ? '' : `<span class="petit ${cls(d)}">${signe(d)}</span>`}</span></button></li>`;
}
const marque = (droite = '') => `<div class="marque"><img src="icones/logo.svg" alt="">Scellix${droite ? `<span>${droite}</span>` : ''}</div>`;
const nomCourt = (l) => e(l.nom.replace(/Coffret Dresseur d[’']Élite \(ETB\)/i, 'ETB').replace(/Coffret Ultra-Premium \(UPC\)/i, 'UPC').replace(/Bundle de boosters/i, 'Bundle'));
/* Classement « à vendre » : les prix cibles atteints d'abord, puis le gain par boîte, du plus fort au plus faible. */
const gainBoite = (g) => (g.connu ? (g.val - g.cout) / g.qte : -Infinity), cibleG = (g) => g.lots.some(cibleAtteinte);
const aVendre = (a, b) => cibleG(b) - cibleG(a) || gainBoite(b) - gainBoite(a) || b.val - a.val;
const classement = () => grouper(enStock()).sort(aVendre), surPodium = (gs) => gs.filter((g) => gainBoite(g) > 0).slice(0, 3);
// Sans cote française relevée ni prix saisi, la valeur d'un item français reste une approximation.
const environ = (l) => (francais(l) && !(l.manuel > 0) && !coteFR(l) && !venteFR(l) ? 'env. ' : '');
const gainTxt = (v) => `${v > 0 ? '+' : ''}${eur0(v)}`;
function podium(gs) {
  const etoile = (x, y, t) => `<path d="M${x} ${y - t}l${t * .25} ${t * .75} ${t * .75} ${t * .25}-${t * .75} ${t * .25}-${t * .25} ${t * .75}-${t * .25}-${t * .75}-${t * .75}-${t * .25} ${t * .75}-${t * .25}z"/>`;
  return `<svg class="astres" viewBox="0 0 80 150" aria-hidden="true">${etoile(50, 62, 15)}${etoile(20, 16, 7)}${etoile(30, 122, 5)}</svg><h2>À vendre en premier</h2><p>Gain par boîte, avant frais de vente</p><div class="podium">${gs.map((g, n) => `<button ${attrG(g)} class="m${n + 1}${g.lots.some((l) => l.id === neuf) ? ' neuf' : ''}" aria-label="Numéro ${n + 1} : ${e(g.tete.nom)}, gain ${gainTxt(gainBoite(g))} par boîte"><span class="boite">${visuel(g.tete, 84, cibleG(g))}${g.qte > 1 ? `<b class="pastille">×${g.qte}</b>` : ''}</span><span class="marche"><em>${n + 1}</em><b>${gainTxt(gainBoite(g))}</b><span class="n">${nomCourt(g.tete)}</span><span class="petit">vaut ${environ(g.tete)}${eur0(g.val / g.qte)}</span>${cibleG(g) ? '<span class="cible">Cible atteinte</span>' : ''}</span></button>`).join('')}</div>`;
}
function rang(g, n) {
  const d = gainBoite(g), nv = g.lots.some((l) => l.id === neuf);
  return `<li><button ${attrG(g)} class="rang${nv ? ' neuf' : ''}"><em>${n}</em><span class="vign">${visuel(g.tete, 54)}</span><span><span class="nom">${nomCourt(g.tete)}</span><span class="petit"><b class="qte">×${g.qte}</b> ${g.connu ? `vaut ${environ(g.tete)}${eur0(g.val / g.qte)}` : 'sans prix'}</span>${cibleG(g) ? '<span class="cible">Cible atteinte</span>' : ''}</span><span class="droite">${g.connu ? `<b class="${cls(d)}">${gainTxt(d)}</b><span class="petit">par boîte</span>` : ''}</span></button></li>`;
}
/* Dernier relevé : ce qui a changé par rapport au relevé précédent, avec la même règle de prix des deux côtés. */
let releve = {};
function mouvement(l) { // [avant, après] pour une boîte, ou null si la comparaison n'a pas de sens
  if (l.manuel > 0 || !l.pid) return null; const q = releve[l.pid], libre = l.ajust == null, m = libre ? venteFR(l) : null;
  if (m) return q?.m === m.p && q.pm > 0 ? [q.pm, m.p] : null;
  const d1 = cat.maj && cat.maj < jour() ? cat.maj : jour(), d0 = decaler(d1, -1), a0 = lisse(l.pid, d0), a1 = lisse(l.pid, d1); if (a0 == null || a1 == null) return null;
  const c = libre ? coteFR(l) : null; if (!c) return [valeurAu(l, d0, a0), valeurAu(l, d1, a1)];
  const av = c.s !== 'v' ? c : q?.pb > 0 && q.pbd ? { p: q.pb, d: q.pbd } : null; return av ? [suivre(l.pid, av, d0), suivre(l.pid, c, d1)] : null;
}
function bougent() {
  const gs = grouper(enStock()).map((g) => ({ g, x: mouvement(g.tete) })), vus = gs.filter((t) => t.x);
  const l = vus.map(({ g, x }) => ({ g, x, d: (x[1] - x[0]) * g.qte })).filter((t) => Math.abs(t.x[1] - t.x[0]) >= 0.05).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  return { l, compares: vus.length, total: l.reduce((t, y) => t + y.d, 0) };
}
const ligneMvt = ({ g, x, d }) => `<li><button ${attrG(g)}><span class="vign">${visuel(g.tete, 54)}</span><span><span class="nom">${nomCourt(g.tete)}</span><span class="petit">${eur(x[0])} → ${eur(x[1])}${g.qte > 1 ? ' la boîte' : ''}</span></span><span class="droite"><b class="${cls(d)}">${signe(d)}</b>${g.qte > 1 ? `<span class="petit">pour ${g.qte}</span>` : ''}</span></button></li>`;
const heure = (t) => t.toLocaleTimeString('fr-FR', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');
const jourMois = (d) => dateFr(d, { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ');
const quand = (t) => { const n = ageJours(jour(t)); return `${n === 0 ? 'aujourd’hui' : n === 1 ? 'hier' : n === -1 ? 'demain' : `le ${jourMois(jour(t))}`}`; };
function blocReleve() {
  const gs = grouper(enStock()).filter((g) => g.tete.pid); if (!gs.length || !S) return '';
  const t = Math.max(0, ...Object.values(releve).map((q) => q.t)), der = t ? new Date(t) : null, fr = gs.filter((g) => !(g.tete.manuel > 0) && g.tete.ajust == null && (venteFR(g.tete) || coteFR(g.tete))).length, autres = gs.length - fr;
  const pro = [5, 11, 17, 29].map((h) => { const x = new Date(); x.setUTCHours(h, 41, 0, 0); return x; }).find((x) => x > Date.now());
  // Date des prix français reçus : le relevé peut passer avant que la source ait publié du neuf.
  const frais = gs.flatMap((g) => [venteFR(g.tete)?.d, coteFR(g.tete)?.d]).filter(Boolean).sort().at(-1), neuf = frais && frais >= jour();
  const { l, compares, total } = bougent(), retard = der && Date.now() - t > 30 * 36e5;
  return `<section id="releve"><h2>${der ? `Relevé ${ageJours(jour(der)) === 0 ? 'du jour' : ageJours(jour(der)) === 1 ? 'd’hier' : `du ${jourMois(jour(der))}`}` : 'Relevé des prix'}</h2>
      ${l.length ? `<p class="mvt"><b class="${cls(total)}">${signe(total)}</b> <span>depuis la veille</span></p><ul class="liste">${l.slice(0, 3).map(ligneMvt).join('')}</ul>${l.length > 3 ? `<div class="pile"><button class="b" data-act="toutbouge">Voir les ${l.length} changements</button></div>` : ''}` : `<p>${compares ? (frais && !neuf ? `Rien n’a bougé pour l’instant : la source n’a pas encore publié de nouveaux prix français. Les plus récents datent ${ageJours(frais) === 1 ? 'd’hier' : `du ${jourMois(frais)}`}.` : 'Aucun prix n’a bougé depuis le relevé d’hier.') : 'Il faut deux relevés pour comparer. Les changements de prix s’afficheront après le prochain.'}</p>`}
      ${retard ? '<p class="info">Le dernier relevé automatique n’est pas passé. Les prix affichés datent du relevé précédent.</p>' : ''}
      <p class="petit">${der ? `Prix français vérifiés ${quand(der)} à ${heure(der)}. ` : ''}${cat.maj ? `Prix Cardmarket du ${jourMois(cat.maj)}. ` : ''}Prochain passage ${quand(pro)} vers ${heure(pro)}.</p>
      <p class="petit">${fr} item${fr > 1 ? 's' : ''} au prix français${autres ? `, ${autres} au prix toutes langues, estimé ou saisi par toi` : ''}.</p></section>`;
}
function toutBouge() { const { l, total } = bougent(); feuille('Ce qui a bougé', `<p class="mvt"><b class="${cls(total)}">${signe(total)}</b> <span>depuis la veille</span></p><ul class="liste">${l.map(ligneMvt).join('')}</ul>`); }
// Un compte est nécessaire pour entrer. Une session expirée ou un téléphone hors ligne laisse l'accès à la collection déjà ouverte.
const ferme = () => !!S && !session && !cat.demo;
function accueil() {
  const nb = etat.lots.reduce((t, l) => t + l.qte, 0);
  return `<div class="haut"><div class="etq">${marque()}<h1>Ta collection scellée, au juste prix</h1><p>Scanne tes boîtes, suis leur valeur et vois lesquelles vendre.</p></div><div><div class="podium vide3">${['etb', 'display', 'tin'].map((t, i) => `<span class="m${i + 1}"><span class="boite">${dessin(t, 'x' + i * 3, 84)}</span><span class="marche"><em>${i + 1}</em></span></span>`).join('')}</div></div></div>
    <section class="vide">${nb ? `<p class="info">${nb > 1 ? `Tes ${nb} items sont toujours là` : 'Ton item est toujours là'}. Crée ton compte pour ${nb > 1 ? 'les' : 'le'} retrouver.</p>` : ''}<button class="b fort" data-act="inscription">Créer mon compte</button><button class="b" data-act="connexion">J’ai déjà un compte</button><p class="petit">Gratuit. Un identifiant et un mot de passe suffisent, sans adresse e-mail.</p>${nb ? '<button class="lien" data-act="sauvegarder">Télécharger mes items sans créer de compte</button>' : ''}</section>`;
}
const VUES = {
  coffre() {
    if (!etat.lots.some((l) => l.statut === filtre.statut)) filtre.statut = 'scelle';
    const b = bilan(), s = enStock(), pod = surPodium(classement());
    if (!etat.lots.length) return `<div class="haut"><div class="etq">${marque()}<h1>Ta vitrine t’attend</h1><p>Scanne une boîte pour la faire monter sur le podium.</p></div><div><div class="podium vide3">${['etb', 'display', 'tin'].map((t, i) => `<span class="m${i + 1}"><span class="boite">${dessin(t, 'x' + i * 3, 84)}</span><span class="marche"><em>${i + 1}</em></span></span>`).join('')}</div></div></div>
      <section class="vide"><button class="b fort" data-act="scan">Scanner un item</button><button class="b" data-act="chercher">Chercher par nom</button></section>`;
    return `<div class="haut"><div class="etq">${marque(`${b.n} pièce${b.n > 1 ? 's' : ''}`)}<h1 class="prix">${grosPrix(b.val)}</h1><p>Payé ${eur(b.c)}, soit <b>${signe(b.gain)}${pct(b.gain, b.c)}</b></p></div>
      ${pod.length ? `<div>${podium(pod)}</div>` : ''}</div>
      ${blocReleve()}
      <section><div class="entete"><h2>Mes items</h2></div>${etat.lots.some((l) => l.statut !== 'scelle') ? `<div class="seg">${[['scelle', 'Scellés'], ['ouvert', 'Ouverts'], ['vendu', 'Vendus']].map(([k, n]) => [k, n, etat.lots.filter((l) => l.statut === k).reduce((t, l) => t + l.qte, 0)]).filter(([k, , q]) => q || k === 'scelle').map(([k, n, q]) => `<button data-statut="${k}" aria-pressed="${filtre.statut === k}">${n} ${q}</button>`).join('')}</div>` : ''}
      <div class="filtres"><input id="q" type="search" placeholder="Chercher" aria-label="Chercher dans mes items" value="${e(filtre.q)}"><select id="tri" aria-label="Trier">${[['vendre', 'À vendre'], ['valeur', 'Valeur'], ['gain', 'Plus-value'], ['recent', 'Plus récents'], ['nom', 'Nom']].map(([k, n]) => `<option value="${k}" ${filtre.tri === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div><ul class="liste" id="items"></ul><div class="pile" id="suite" hidden><button class="b" data-act="toutvoir"></button></div></section>
      <section><div class="chiffres"><div><b>${eur0(b.depense)}</b><span class="petit">Dépensé au total</span></div><div><b class="${cls(b.gain)}">${b.gain > 0 ? '+' : ''}${eur0(b.gain)}</b><span class="petit">Plus-value en stock</span></div><div><b class="${cls(b.realise)}">${b.realise > 0 ? '+' : ''}${eur0(b.realise)}</b><span class="petit">Gagné à la vente</span></div></div>
      ${b.sansPrix ? `<p class="info">${b.sansPrix} item${b.sansPrix > 1 ? 's' : ''} sans prix connu, compté${b.sansPrix > 1 ? 's' : ''} au prix payé.</p>` : ''}</section>
      <section id="evo"><h2>Évolution</h2><svg class="graph" role="img" aria-label="Valeur de la collection dans le temps"></svg><p class="lu"></p><p class="petit">Trait bleu : valeur. Pointillés : prix payé.</p></section>`;
  },
  achats() {
    const l = [...etat.lots].sort((a, b) => b.date.localeCompare(a.date)), mois = new Map(), mag = new Map();
    for (const x of l) { const m = x.date.slice(0, 7); mois.set(m, (mois.get(m) ?? []).concat(x)); const k = x.magasin?.trim() || 'Non précisé'; mag.set(k, (mag.get(k) ?? 0) + cout(x)); }
    const somme = (a) => a.reduce((t, x) => t + cout(x), 0), barres = (r) => { const mx = Math.max(...r.map((x) => x[1]), 1); return r.map(([n, v]) => `<div class="mois"><span>${e(n)}</span><i style="width:${Math.max(1, 100 * v / mx)}%"></i><b>${eur0(v)}</b></div>`).join(''); };
    const an = jour().slice(0, 4), va = ventesAnnee(an);
    return `<div class="haut"><div class="etq">${marque()}<h1>Mes achats</h1><p class="prix">${grosPrix(somme(l))}</p><p>dont <b>${eur(somme(l.filter((x) => x.date.startsWith(an))))}</b> en ${an}</p></div></div>
      ${va.n ? `<section><h2>Ventes en ${an}</h2><p><b>${va.n} vente${va.n > 1 ? 's' : ''}, ${eur(va.total)}</b>, gain net <b class="${cls(va.net)}">${signe(va.net)}</b></p><p class="petit">Une plateforme signale un vendeur au fisc à partir de 30 ventes ou au-delà de 2 000 € dans l’année. Ce compteur ne compte que les ventes notées ici.</p></section>` : ''}
      ${l.length ? `<section><h2>Par mois</h2>${barres([...mois].slice(0, 12).map(([m, a]) => [dateFr(m, { month: 'short', year: 'numeric' }), somme(a)]))}</section>
      <section><h2>Par magasin</h2>${barres([...mag].sort((a, b) => b[1] - a[1]).slice(0, 8))}</section>
      <section><h2>Journal</h2>${[...mois].map(([m, a]) => `<h3 style="margin-top:16px">${e(dateFr(m, { month: 'long', year: 'numeric' }))}</h3><ul class="liste">${a.map((x) => `<li><button data-lot="${e(x.id)}"><span class="vign">${visuel(x, 54)}</span><span><span class="nom">${e(x.nom)}</span><span class="petit">${dateFr(x.date, { day: 'numeric', month: 'short' })}${x.magasin ? ', ' + e(x.magasin) : ''}${x.qte > 1 ? `, ${x.qte} × ${eur(x.prix)}` : ''}</span></span><span class="droite"><b>${eur(cout(x))}</b></span></button></li>`).join('')}</ul>`).join('')}</section>` : '<section class="vide"><p>Tes achats s’afficheront ici, mois par mois.</p><button class="b fort" data-act="scan">Scanner un item</button></section>'}`;
  },
  reglages() {
    const age = cat.maj ? ageJours(cat.maj) : null, n = fileCotes().length, nc = Object.keys({ ...cotesCommunes, ...(etat.cotes ?? {}) }).length;
    return `<div class="haut"><div class="etq">${marque()}<h1>Réglages</h1></div></div>
      ${blocCompte()}
      <section><h2>Prix</h2><p>${cat.maj ? `Prix du ${dateFr(cat.maj)}, ${nc} cote${nc > 1 ? 's' : ''} française${nc > 1 ? 's' : ''} connue${nc > 1 ? 's' : ''}.` : 'Les prix ne sont pas encore chargés.'}</p>${age > 3 ? '<p class="info">Les prix n’ont pas été mis à jour depuis plusieurs jours : le relevé automatique est peut-être arrêté.</p>' : ''}
      ${n ? `<div class="pile"><button class="b" data-act="tour">Compléter ${n} cote${n > 1 ? 's' : ''} manquante${n > 1 ? 's' : ''}</button></div>` : ''}
      <details style="margin-top:14px"><summary>D’où viennent les prix ?</summary><div class="petit"><p>Pour tes items français : la médiane des ventes eBay en français des 30 derniers jours, dès 3 ventes. Sinon, l’offre en français la moins chère sur Cardmarket, relevée automatiquement (Data: ValoTCG) ou par un utilisateur. S’il n’y en a pas, c’est la cote Cardmarket toutes langues, corrigée seulement si au moins 3 boîtes du même type ont une cote française.</p><p style="margin-top:8px">La cote Cardmarket est la moyenne des 7 derniers jours au plus. Aucun de ces prix n’est une garantie de revente.</p></div></details></section>
      <section><h2>Mes données</h2><p>${session ? 'Ta collection est enregistrée dans ton compte. Tes photos restent sur ce téléphone, sauf celles que tu choisis de partager.' : 'Ta collection est enregistrée seulement sur ce téléphone.'}</p>
      ${peutPartager({ pid: 1 }) ? '<div class="pile"><button class="b" data-act="mesPhotos">Mes photos partagées</button></div>' : ''}
      <details style="margin-top:14px"><summary>Sauvegarde et export</summary><div class="pile"><button class="b" data-act="sauvegarder">Télécharger une sauvegarde</button><label class="b">Restaurer une sauvegarde<input type="file" id="restaurer" accept=".json,application/json"></label><button class="b" data-act="csv">Exporter pour un tableur</button></div></details>
      ${S ? `<details><summary>Ce qui est partagé</summary><p class="petit" style="padding-bottom:16px">${session ? 'Les codes-barres que tu associes, les cotes françaises que tu saisis et les photos que tu choisis de partager servent à tous les utilisateurs.' : 'Avec un compte, les codes-barres que tu associes servent à tous les utilisateurs.'} Jamais tes prix d’achat, ta collection ni ton identifiant.</p></details>` : ''}</section>
      <section><p class="petit">Appli indépendante, non affiliée à Nintendo, The Pokémon Company, Cardmarket ni ValoTCG.</p></section>`;
  },
};
function listeItems() {
  const ul = $('#items'); if (!ul) return;
  const mots = sansAccent(filtre.q).split(/\s+/).filter(Boolean);
  const tri = { vendre: aVendre, valeur: (a, b) => b.val - a.val, gain: (a, b) => b.val - b.cout - (a.val - a.cout), recent: (a, b) => b.lots[0].date.localeCompare(a.lots[0].date), nom: (a, b) => a.tete.nom.localeCompare(b.tete.nom, 'fr') }[filtre.tri];
  const r = grouper(etat.lots.filter((l) => l.statut === filtre.statut)).filter((g) => mots.every((m) => sansAccent(`${g.tete.nom} ${g.tete.serie ?? ''} ${TYPES[g.tete.type]} ${g.lots.map((l) => l.magasin ?? '').join(' ')}`).includes(m))).sort(tri);
  const classe = filtre.tri === 'vendre' && filtre.statut === 'scelle', places = new Map(classe ? classement().map((g, n) => [cleGroupe(g.tete), n + 1]) : []);
  const reste = classe && !mots.length ? r.slice(surPodium(r).length) : r, iNeuf = neuf ? reste.findIndex((g) => g.lots.some((l) => l.id === neuf)) : -1, max = toutVoir || mots.length ? Infinity : Math.max(5, iNeuf + 1), bout = reste.length - max > 1 ? reste.slice(0, max) : reste;
  ul.innerHTML = bout.map((g) => (classe ? rang(g, places.get(cleGroupe(g.tete))) : ligne(g))).join('') || (classe && r.length ? '<li class="petit" style="padding-top:12px">Tous tes items sont sur le podium.</li>' : '<li class="vide petit">Aucun item ici.</li>');
  const z = $('#suite'); z.hidden = bout.length === reste.length; $('button', z).textContent = `Voir les ${reste.length - bout.length} autres`;
}
function afficher(v = vue, haut = v !== vue) {
  estim = null;
  document.body.classList.toggle('ferme', ferme()); if (ferme()) { vue = 'coffre'; $('#vue').innerHTML = accueil(); if (haut) scrollTo(0, 0); return; }
  vue = v; $('#vue').innerHTML = VUES[v]();
  $$('nav [data-vue]').forEach((b) => (b.dataset.vue === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  if (v === 'coffre' && etat.lots.length) {
    listeItems();
    const s = $('#evo'), pts = serieCoffre(); if (new Set(pts.map((p) => p[0])).size > 1) graphe($('.graph', s), $('.lu', s), pts, true); else s.innerHTML = '<h2>Évolution</h2><p class="petit">La courbe se dessine dès le deuxième jour de relevé des prix.</p>';
  }
  if (haut) scrollTo(0, 0);
}

/* ---------- feuille ---------- */
const dlg = $('#feuille'), corps = $('#contenu'); let arretCam = null, brouillon = null;
function feuille(titre, html) { arretCam?.(); corps.innerHTML = `<div class="tete"><h2>${e(titre)}</h2><button class="x" data-act="fermer" aria-label="Fermer">×</button></div>${html}`; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
dlg.addEventListener('close', () => { arretCam?.(); corps.innerHTML = ''; brouillon = null; });
let minuteur; function toast(t, action, f) { const z = $('#toast'); z.textContent = t; if (action) { const b = document.createElement('button'); b.textContent = action; b.onclick = () => { z.classList.remove('on'); f(); }; z.append(b); } (dlg.open ? dlg : document.body).append(z); z.classList.add('on'); clearTimeout(minuteur); minuteur = setTimeout(() => z.classList.remove('on'), action ? 7000 : 3500); }
dlg.addEventListener('close', () => document.body.append($('#toast')));

/* ---------- code-barres ---------- */
function nettoyer(t) {
  let c = String(t).replace(/\D/g, ''); if (c.length === 12) c = '0' + c;
  if (c.length !== 13 && c.length !== 8) return null;
  const s = [...c].reverse().slice(1).reduce((a, d, i) => a + d * (i % 2 ? 1 : 3), 0); return (10 - s % 10) % 10 === +c.at(-1) ? c : null;
}
let zx; const zxing = () => (zx ??= new Promise((ok, non) => { const s = document.createElement('script'); s.src = 'lib/zxing.min.js'; s.onload = () => ok(window.ZXing); s.onerror = () => { zx = null; non(new Error('lecteur')); }; document.head.append(s); }));
let natif; async function detecteur() {
  if (natif !== undefined) return natif;
  try { const f = await window.BarcodeDetector.getSupportedFormats(); natif = f.includes('ean_13') ? new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'].filter((x) => f.includes(x)) }) : null; } catch { natif = null; }
  return natif;
}
async function lireImage(c, rapide) {
  const d = await detecteur();
  if (d) try { for (const r of await d.detect(c)) { const k = nettoyer(r.rawValue); if (k) return k; } if (rapide) return null; } catch { natif = null; }
  const Z = await zxing(), lect = new Z.MultiFormatReader(), h = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A]], [Z.DecodeHintType.TRY_HARDER, true]]);
  for (const ang of rapide ? [0] : [0, 90, 15, -15, 30, -30]) for (const t of rapide ? [800] : [1200, 700, 1800]) {
    const k = Math.min(1, t / Math.max(c.width, c.height)), w = Math.round(c.width * k), H = Math.round(c.height * k), a = ang * Math.PI / 180, cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
    const o = document.createElement('canvas'); o.width = Math.ceil(w * cs + H * sn); o.height = Math.ceil(w * sn + H * cs); const x = o.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, o.width, o.height); x.translate(o.width / 2, o.height / 2); x.rotate(a); x.drawImage(c, -w / 2, -H / 2, w, H);
    try { const r = lect.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(o))), h), n = nettoyer(r.getText()); if (n) return n; } catch { /* rien sur cette image */ }
    if (!rapide) await new Promise((f) => setTimeout(f));
  }
  return null;
}
function scan() {
  brouillon = null;
  feuille('Scanner un item', `<div class="cam"><video playsinline muted></video><i></i><p>Place tout le code dans le cadre, recule s’il dépasse</p></div><p class="info" id="aide" hidden></p>
    <div class="pile"><label class="b">Prendre le code en photo<input type="file" id="photocode" accept="image/*" capture="environment"></label><form id="fcode" class="filtres" style="grid-template-columns:minmax(0,1fr) auto"><input id="code" inputmode="numeric" autocomplete="off" placeholder="Ou tape les 13 chiffres" aria-label="Chiffres du code-barres"><button class="b fort">Valider</button></form><button class="b sobre" data-act="chercher">Chercher par nom</button></div>`);
  camera();
}
async function camera() {
  const boite = $('.cam'), v = $('video', boite); let flux, fini = false;
  const arret = () => { fini = true; flux?.getTracks().forEach((t) => t.stop()); if (arretCam === arret) arretCam = null; }; arretCam = arret;
  try { flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } }); } catch {
    if (!fini) { boite.hidden = true; aide('La caméra en direct n’est pas disponible ici. Prends le code en photo ou tape les chiffres.'); } return;
  }
  if (fini) return flux.getTracks().forEach((t) => t.stop());
  const piste = flux.getVideoTracks()[0], cap = piste.getCapabilities?.() ?? {}, regl = {}; if (cap.zoom) regl.zoom = cap.zoom.min; if (cap.focusMode?.includes('continuous')) regl.focusMode = 'continuous'; if (Object.keys(regl).length) piste.applyConstraints({ advanced: [regl] }).catch(() => {});
  v.srcObject = flux; await v.play().catch(() => {});
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  setTimeout(() => { if (!fini) aide('Le film plastique gêne la lecture ? Incline un peu la boîte, ou tape les chiffres écrits sous le code-barres.'); }, 6000);
  const vus = new Map(); // une lecture isolée peut être fausse à travers le film : on attend plusieurs lectures identiques
  while (!fini) {
    if (v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0); let k = null; try { k = await lireImage(c, true); } catch { aide('Le lecteur n’a pas pu se charger. Vérifie ta connexion ou tape les chiffres.'); return arret(); } if (k) vus.set(k, (vus.get(k) ?? 0) + 1); if (k && !fini && vus.get(k) >= (etat.codes[k] ?? codesCommuns[k] ? 2 : 3)) { arret(); navigator.vibrate?.(60); return trouve(k); } }
    await new Promise((f) => setTimeout(f, 180));
  }
}
const aide = (t) => { const a = $('#aide'); if (a) { a.textContent = t; a.hidden = false; } };
// Les mini-tins d'une même série peuvent partager un code : on demande lequel c'est.
const moule = (p) => /^(.+:\s*).+?(\s+(?:mini )?tin)$/i.exec(p[1])?.slice(1).join('|').toLowerCase();
const modeles = (id) => { const p = parId.get(id), m = p && p[3] === 'tin' && moule(p); return m ? cat.produits.filter((x) => x[3] === 'tin' && moule(x) === m) : []; };
function quelModele(liste, connu, code) {
  const tri = [...liste].sort((a, b) => (b[0] === connu) - (a[0] === connu) || (a[2] || a[1]).localeCompare(b[2] || b[1], 'fr'));
  feuille('Quel modèle ?', `<p class="info">Plusieurs modèles existent dans cette série. Regarde le dessin sur ta boîte.</p><ul class="liste" id="res">${tri.map((p) => `<li><button data-pid="${p[0]}">${vignette(p)}<span><span class="nom">${e((p[2] || p[1]).replace(/^.+?:\s*/, ''))}</span><span class="petit">${e(p[4] || p[1])}</span></span><span class="droite"><b>${p[5] ? eur(p[5]) : 'Sans prix'}</b></span></button></li>`).join('')}</ul><div class="pile"><button class="b" id="autre">C’est un autre item</button></div>`);
  garnir();
  $('#res').onclick = (ev) => { const b = ev.target.closest('[data-pid]'); if (b) { const p = P(+b.dataset.pid); fiche({ pid: p.id, nom: p.nom, type: p.type, serie: p.serie, code }, true); } };
  $('#autre').onclick = () => chercher(code);
}
async function trouve(code) {
  let a = etat.codes[code] ?? codesCommuns[code];
  if (a == null && S) { aide('Recherche du code…'); const ouverte = $('.tete'); a = await chercherCodeCommun(code); if (!dlg.open || $('.tete') !== ouverte) return; }
  const mod = typeof a === 'number' ? modeles(a) : []; if (mod.length > 1) return quelModele(mod, a, code);
  if (typeof a === 'number' && P(a)) { const p = P(a); return fiche({ pid: p.id, nom: p.nom, type: p.type, serie: p.serie, code }, true); }
  if (a?.nom) return fiche({ nom: String(a.nom), type: a.type, code }, true);
  chercher(code);
}
let index; function trouver(q) {
  index ??= cat.produits.map((p) => [sansAccent(`${p[1]} ${p[2]} ${TYPES[p[3]]} ${p[4]}`), p]);
  const m = sansAccent(q).split(/[^a-z0-9]+/).filter(Boolean); return m.length ? index.filter(([t]) => m.every((x) => t.includes(x))).map((x) => x[1]).sort((x, y) => /\bcase\b/i.test(x[1]) - /\bcase\b/i.test(y[1]) || x[1].length - y[1].length).slice(0, 60) : [];
}
function chercher(code) {
  const garde = brouillon;
  feuille(code ? 'Quel est cet item ?' : 'Chercher un item', `${code ? `<p class="info">Premier scan du code <b>${e(code)}</b>. Vérifie que ce sont bien les chiffres de la boîte, puis choisis l’item : il sera reconnu tout seul la prochaine fois. <a href="https://www.google.com/search?q=${e(code)}" target="_blank" rel="noopener">Chercher ce code sur le web</a></p>` : ''}
    <input id="qp" type="search" placeholder="ETB, Dracaufeu, nom de la série" aria-label="Nom de l’item" autocomplete="off"><ul class="liste" id="res"></ul><div class="pile"><button class="b" id="alamain">Pas dans la liste : l’ajouter à la main</button></div>`);
  const voir = () => { const q = $('#qp').value, r = trouver(q); $('#res').innerHTML = r.map((p) => `<li><button data-pid="${p[0]}">${vignette(p)}<span><span class="nom">${e(p[2] || p[1])}</span><span class="petit">${e(p[2] ? p[1] : TYPES[p[3]])}</span></span><span class="droite"><b>${p[5] ? eur(p[5]) : 'Sans prix'}</b></span></button></li>`).join('') || (q.trim() ? `<li class="vide petit">${cat.produits.length ? 'Aucun résultat. Essaie le nom anglais, ou un seul mot.' : 'Le catalogue n’est pas encore chargé. Ajoute l’item à la main pour l’instant.'}</li>` : ''); };
  let pause; $('#qp').oninput = () => { voir(); clearTimeout(pause); pause = setTimeout(garnir, 500); }; $('#qp').focus();
  const suite = (o) => fiche({ ...(garde ?? {}), ...o, code: code || garde?.code || '' });
  $('#res').onclick = (ev) => { const b = ev.target.closest('[data-pid]'); if (b) { const p = P(+b.dataset.pid); suite({ pid: p.id, nom: p.nom, type: p.type, serie: p.serie }); } };
  $('#alamain').onclick = () => suite({ pid: null, nom: garde?.nom && !garde.pid ? garde.nom : $('#qp').value.trim(), type: garde?.type ?? 'etb', serie: '' });
}

/* ---------- fiche d'achat ---------- */
function fiche(l, reconnu) {
  const nomL = sansAccent(l.nom ?? '').trim(), deja = l.id || !nomL ? [] : enStock().filter((x) => (l.pid ? x.pid === l.pid : !x.pid && x.type === l.type && sansAccent(x.nom).trim() === nomL)).sort((a, b) => b.date.localeCompare(a.date)), nDeja = deja.reduce((t, x) => t + x.qte, 0);
  if (deja.length && l.langue === undefined) l = { ...l, langue: deja[0].langue, ajust: deja[0].ajust, manuel: deja[0].manuel, cible: deja[0].cible };
  brouillon = { ...l }; const p = P(l.pid), magasins = [...new Set(etat.lots.map((x) => x.magasin).filter(Boolean))];
  const ch = (id, n, v, o = '') => `<label>${n}<input id="${id}" value="${e(v ?? '')}" autocomplete="off" ${o}></label>`, dec = (v) => (v == null ? '' : String(v).replace('.', ','));
  feuille(l.id ? 'Modifier' : reconnu ? 'Reconnu !' : 'Nouvel achat', `<form id="fiche" novalidate>${nDeja ? `<p class="info" style="margin-top:0">Tu en as déjà <b>${nDeja}</b>. Cet achat s’ajoutera aux autres.</p>` : ''}
    ${p ? `<div class="fichehaut" style="margin-bottom:16px"><span data-vig="${photos.has(l.id) ? 0 : p.id}">${visuel(l, 84)}</span><div><b>${e(l.nom)}</b><p class="petit">${venteFR(l) ? `Vendu en général : ${eur(venteFR(l).p)}` : coteFR(l) ? `Cote FR : ${eur(coteFR(l).p)}` : p.prix ? `Cardmarket, toutes langues : ${eur(p.prix)}` : 'Pas encore de prix de marché'}</p><button type="button" id="changer" style="background:none;border:0;padding:0;text-decoration:underline;color:var(--accent)">Ce n’est pas le bon item</button></div></div>` : ''}
    <div class="grille">${p ? '' : `<div class="large">${ch('f-nom', 'Nom de l’item', l.nom, 'required')}</div><label class="large">Type<select id="f-type">${Object.entries(TYPES).map(([k, n]) => `<option value="${k}" ${k === l.type ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`}
    ${ch('f-prix', 'Prix payé l’unité', dec(l.prix), 'inputmode="decimal" placeholder="54,99"')}${ch('f-qte', 'Quantité', l.qte ?? 1, 'inputmode="numeric"')}
    ${ch('f-date', 'Date d’achat', l.date ?? jour(), 'type="date"')}${ch('f-mag', 'Magasin', l.magasin, 'list="mags"')}<datalist id="mags">${magasins.map((m) => `<option value="${e(m)}">`).join('')}</datalist>
    <label>Langue<select id="f-lang">${LANGUES.map((x) => `<option ${x === (l.langue ?? 'Français') ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
    <details style="margin-top:16px" ${p ? '' : 'open'}><summary>Plus d’options</summary><div class="grille">
    <div class="large">${ch('f-cible', 'Prix cible de revente l’unité', dec(l.cible), 'inputmode="decimal" placeholder="ex. 180"')}</div>
    <div class="large">${ch('f-code', 'Code-barres (les chiffres sous les barres)', l.code, 'inputmode="numeric" placeholder="13 chiffres"')}</div>
    <div class="large">${ch('f-man', p ? 'Forcer ma propre valeur' : 'Valeur estimée l’unité', dec(l.manuel), 'inputmode="decimal"')}</div>
    ${p && !francais(l) ? `<div class="large">${ch('f-vu', 'Prix constaté dans ma langue', '', 'inputmode="decimal"')}<p class="petit" id="vu-aide">${l.ajust != null ? `Écart actuel : ${pctTxt(l.ajust)}.` : 'Tape le prix vu sur Cardmarket : Scellix garde l’écart et suit le marché.'}</p></div><input type="hidden" id="f-aj" value="${e(dec(l.ajust))}">` : ''}
    <label class="large b" style="display:flex">${photos.has(l.id) ? 'Changer la photo' : 'Ajouter une photo'}<input type="file" id="f-photo" accept="image/*"></label><label class="large coche" id="z-part" ${peutPartager(l) && photos.has(l.id) ? '' : 'hidden'}><input type="checkbox" id="f-part" ${partages.get(l.pid)?.m ? 'checked' : ''}><span>Partager cette photo avec tous les utilisateurs</span></label><label class="large">Note<textarea id="f-note" rows="2">${e(l.note)}</textarea></label></div></details>
    <p class="info" id="err" role="alert" hidden></p><div class="pile"><button class="b fort">${l.id ? 'Enregistrer' : 'Ranger dans la vitrine'}</button></div></form>`);
  garnir(); let photo; $('#f-photo').onchange = async (ev) => { const f = ev.target.files[0]; if (!f) return; try { photo = await reduire(f); ev.target.parentElement.firstChild.textContent = 'Photo prête'; $('#z-part').hidden = !peutPartager(l); } catch { toast('Cette photo n’a pas pu être lue.'); } };
  if ($('#f-vu')) $('#f-vu').oninput = () => { const v = nombre($('#f-vu').value); if (!(v > 0)) return; const a = Math.round((v / p.prix - 1) * 1000) / 10; $('#f-aj').value = dec(a); $('#vu-aide').textContent = `Ajustement : ${pctTxt(a)} par rapport au marché toutes langues (${eur(p.prix)}).`; };
  if ($('#changer')) $('#changer').onclick = () => { brouillon = { ...l, ...saisie() }; chercher(brouillon.code); };
  const val = (id) => $('#' + id)?.value.trim() ?? '';
  const saisie = () => ({ prix: nombre(val('f-prix')), qte: Math.trunc(nombre(val('f-qte')) ?? 0), date: val('f-date'), magasin: val('f-mag'), langue: val('f-lang'), ajust: val('f-lang') === 'Français' ? null : nombre(val('f-aj')), manuel: nombre(val('f-man')), cible: nombre(val('f-cible')), note: val('f-note'), code: nettoyer(val('f-code')) ?? l.code ?? '' });
  $('#fiche').onsubmit = async (ev) => {
    ev.preventDefault(); $('#err').hidden = true; const { code: _, ...s } = saisie(), nom = p ? l.nom : val('f-nom'), err = (t, id) => { const z = $('#err'); z.textContent = t; z.hidden = false; const d = $('#' + id).closest('details'); if (d) d.open = true; $('#' + id).focus(); };
    if (!nom) return err('Donne un nom à l’item.', 'f-nom'); if (s.prix == null || s.prix < 0) return err('Indique le prix payé (0 si c’est un cadeau).', 'f-prix');
    if (!(s.qte >= 1 && s.qte < 10000)) return err('La quantité doit être d’au moins 1.', 'f-qte'); if (!/^\d{4}-\d\d-\d\d$/.test(s.date) || s.date > jour()) return err('Vérifie la date d’achat.', 'f-date');
    const tape = val('f-code'), code = tape ? nettoyer(tape) : ''; if (code == null) return err('Ce code-barres contient une erreur : vérifie les chiffres, ou laisse vide.', 'f-code');
    if (s.ajust != null && s.ajust <= -100) return err('L’ajustement doit rester au-dessus de -100 %.', 'f-aj');
    const lot = { statut: 'scelle', ...l, ...s, code, nom, type: p ? l.type : val('f-type'), id: l.id ?? uid(), pid: p ? l.pid : l.pid ?? null };
    const i = etat.lots.findIndex((x) => x.id === lot.id); if (i < 0) etat.lots.push(lot); else etat.lots[i] = lot;
    if (lot.pid) for (const x of etat.lots) if (x.pid === lot.pid && (x.langue || 'Français') === (lot.langue || 'Français')) { x.ajust = lot.ajust; if (x.statut === 'scelle') x.cible = lot.cible; }
    const part = $('#z-part').hidden ? null : $('#f-part').checked;
    if (l.code && l.code !== lot.code) { delete etat.codes[l.code]; if (etat.envoyes) delete etat.envoyes[l.code]; }
    if (lot.code) etat.codes[lot.code] = lot.pid ?? { nom: lot.nom, type: lot.type };
    if (photo) try { await ecrireKv('photo:' + lot.id, photo); photos.set(lot.id, URL.createObjectURL(photo)); } catch { toast('La photo n’a pas pu être enregistrée.'); }
    if (part && (photo || !partages.get(lot.pid)?.m)) partagerPhoto(lot).catch(() => toast('La photo n’a pas pu être partagée. Réessaie depuis la fiche.')); else if (part === false && partages.get(lot.pid)?.m) retirerPhoto(lot.pid).catch(() => toast('La photo est encore partagée : réessaie plus tard.'));
    await sauver(); navigator.storage?.persist?.().catch(() => {}); dlg.close(); await chargerHist(); neuf = l.id ? null : lot.id; afficher(l.id ? vue : 'coffre', !l.id); neuf = null; if (l.id) guetterCibles(); else setTimeout(guetterCibles, 1600); toast(l.id ? 'Modifié.' : nDeja ? `Ajouté : tu en as maintenant ${nDeja + lot.qte}.` : 'Rangé dans la vitrine.');
  };
}
async function reduire(f, t = 900) { const u = URL.createObjectURL(f); try { const i = new Image(); i.src = u; await i.decode(); const k = Math.min(1, t / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, i.naturalWidth * k); c.height = Math.max(1, i.naturalHeight * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); return await new Promise((ok, non) => c.toBlob((b) => (b ? ok(b) : non()), 'image/jpeg', .82)); } finally { URL.revokeObjectURL(u); } }

/* ---------- revente ---------- */
const cibleAtteinte = (l) => l.statut === 'scelle' && l.cible > 0 && valeurU(l) >= l.cible;
function lienEbay(l) {
  const n = l.nom.replace(/Coffret Dresseur d[’']Élite \(ETB\)/i, 'ETB').replace(/Coffret Ultra-Premium \(UPC\)/i, 'UPC').replace(/Bundle de boosters/i, 'bundle').replace(/Blister 1 booster/i, 'blister').replace(/[():,\-–]/g, ' ');
  const q = `pokemon ${n} ${{ Anglais: 'anglais', Japonais: 'japonais' }[l.langue] ?? ''}`.replace(/pokémon/gi, '').replace(/\s+/g, ' ').trim();
  return `https://www.ebay.fr/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1&_sop=13`;
}
// Les deux marchés côte à côte ; sans produit du catalogue, Cardmarket s'ouvre sur une recherche par nom.
const boutonsMarche = (l) => `<div class="duo"><a class="b" target="_blank" rel="noopener" href="${e(lienEbay(l))}" aria-label="Voir les ventes eBay">eBay</a><a class="b" target="_blank" rel="noopener" href="${e(l.pid ? lienCM(l) : 'https://www.cardmarket.com/fr/Pokemon/Products/Search?searchString=' + encodeURIComponent(l.nom))}" aria-label="Voir sur Cardmarket">Cardmarket</a></div>`;
function ventesAnnee(an) { const v = etat.lots.filter((l) => l.statut === 'vendu' && l.venteDate?.startsWith(an)); return { n: v.length, total: v.reduce((t, l) => t + (l.venteBrut ?? l.venteU) * l.qte, 0), net: v.reduce((t, l) => t + (l.venteU - l.prix) * l.qte, 0) }; }

/* ---------- cote française ---------- */
const lienCM = (l) => `https://www.cardmarket.com/fr/Pokemon/Products?idProduct=${+l.pid}${{ Français: '&language=2', Anglais: '&language=1', Japonais: '&language=7' }[l.langue || 'Français'] ?? ''}`;
const champCote = '<label>Offre française la moins chère<input id="cote" inputmode="decimal" autocomplete="off" placeholder="ex. 399"></label>';
const blocCote = (l, ouvert) => {
  if (!l.pid || !francais(l)) return ''; const c = coteFR(l), j = c && ageJours(c.d), pct = c ? 0 : estimation(l.type), marche = lisse(l.pid, jour()) ?? P(l.pid)?.prix, est = pct && marche ? marche * (1 + pct / 100) : null;
  const saisie = `<a class="b" target="_blank" rel="noopener" href="${lienCM(l)}">Voir les offres françaises</a><form id="fcote" novalidate>${champCote}<button class="b fort">OK</button></form><p class="petit" id="cote-err" role="alert" hidden></p>`;
  const titre = c ? `Cote FR : ${eur(c.p)}` : est ? `Cote FR estimée : ${eur(est)}` : 'Pas encore de cote française';
  const texte = c ? `Offre en français la moins chère, relevée ${j > 0 ? `il y a ${j} jour${j > 1 ? 's' : ''}` : 'aujourd’hui'}${c.s === 'v' ? '. Data: ValoTCG' : ''}`
    : est ? `Pas encore d’offre française relevée. Calcul : ${eur(marche)} toutes langues, ${pctTxt(pct)} d’après les boîtes du même type.` : 'Ouvre Cardmarket, regarde le prix « De », et tape-le ici.';
  const m = venteFR(l), k = m && c ? c.p / m.p : 1;
  if (m) return `<div class="info cote"><div class="deux"><div><span>Vendu en général</span><b>${eur(m.p)}</b><span class="petit">Médiane de ${m.n} ventes eBay en français, 30 jours</span></div><div><span>Pour vendre vite</span><b>${c ? eur(c.p) : '?'}</b><span class="petit">${c ? `Offre en français la moins chère, ${j > 0 ? `il y a ${j} jour${j > 1 ? 's' : ''}` : 'aujourd’hui'}` : 'Pas encore d’offre française relevée'}</span></div></div>${k > 1.05 ? '<p class="signal">L’offre la moins chère dépasse les ventes récentes : le prix monte peut-être.</p>' : k < .8 ? '<p class="signal">Une offre est nettement sous les ventes récentes : un vendeur brade, ou le prix baisse.</p>' : ''}<p class="petit">Data: ValoTCG</p>${ouvert ? saisie : `<details><summary>Corriger l’offre la moins chère</summary><div>${saisie}</div></details>`}</div>`;
  return `<div class="info cote"><b>${titre}</b><p class="petit">${texte}</p>${(c || est) && !ouvert ? `<details><summary>Vérifier ou corriger</summary><div>${saisie}</div></details>` : saisie}</div>`;
};
function noterCote(l, v) {
  etat.cotes ??= {}; etat.cotes[l.pid] = { p: Math.round(v * 100) / 100, d: jour(), t: Date.now() };
  for (const x of etat.lots) if (x.pid === l.pid && francais(x)) x.ajust = null;
}
function brancherCote(l, apres) {
  const f = $('#fcote'); if (!f) return; let doute = null;
  f.onsubmit = async (ev) => { ev.preventDefault(); const v = nombre($('#cote').value), z = $('#cote-err'), m = P(l.pid)?.prix, dire = (t) => { z.textContent = t; z.hidden = false; };
    if (!(v >= 0.5 && v <= 100000)) return dire('Tape un prix, par exemple 399.');
    if (m && (v < m * 0.4 || v > m * 3) && doute !== v) { doute = v; return dire(`${eur(v)} est très loin du marché (${eur(m)}). Vérifie que c’est la bonne boîte, puis touche encore OK pour confirmer.`); }
    noterCote(l, v); await sauver(); afficher(); apres(v); };
}
const fileCotes = () => grouper(enStock().filter(aRelever)).sort((a, b) => b.val - a.val).map((g) => g.tete);
function tour() {
  const file = fileCotes(); let i = 0, faits = 0;
  const suivant = () => {
    if (i >= file.length) { dlg.close(); toast(faits ? `${faits} cote${faits > 1 ? 's' : ''} mise${faits > 1 ? 's' : ''} à jour.` : 'Aucune cote modifiée.'); return guetterCibles(); }
    const l = file[i]; feuille(`Cote ${i + 1} sur ${file.length}`, `<div class="fichehaut" style="margin-bottom:6px"><span>${visuel(l, 84)}</span><div><b>${e(l.nom)}</b><p class="petit">Cardmarket, toutes langues : ${eur(P(l.pid)?.prix)}</p></div></div>${blocCote(l, true)}<div class="pile"><button class="b" id="passer">Passer</button></div>`);
    brancherCote(l, () => { faits++; i++; suivant(); }); $('#passer').onclick = () => { i++; suivant(); };
  };
  suivant();
}

/* ---------- grands moments ---------- */
const mom = $('#moment'); let momFin = null;
mom.addEventListener('close', () => { $('div', mom).innerHTML = ''; const f = momFin; momFin = null; f?.(); });
function moment(l, { titre, prix, sous, gauche, droite, boutons }) {
  $('div', mom).innerHTML = `<p>${e(l.nom)}</p><h1>${titre}</h1><div class="scene"><svg class="etoiles" viewBox="0 0 360 300" preserveAspectRatio="xMidYMid meet" stroke="none" style="stroke:none" aria-hidden="true"><path fill="#2a3bff" d="M36 70l5 14 14 5-14 5-5 14-5-14-14-5 14-5zM326 36l7 18 18 7-18 7-7 18-7-18-18-7 18-7zM316 196l4 12 12 4-12 4-4 12-4-12-12-4 12-4zM48 210l3 10 10 3-10 3-3 10-3-10-10-3 10-3z"/></svg>${dessin(l.type, l.nom, 230, true)}</div><p class="prix">${prix}</p><p class="petit">${sous}</p><div class="bilan"><div>${gauche[0]}<b>${gauche[1]}</b></div><div>${droite[0]}<b class="plus">${droite[1]}</b></div></div>${boutons}`;
  if (!mom.open) mom.showModal(); mom.scrollTop = 0;
}
// Prix cible : plein écran une seule fois par cible, puis l'item reste holo dans la vitrine.
function guetterCibles() {
  if (ferme() || dlg.open || mom.open) return; etat.vus ??= {}; let change = false; const neufs = [];
  const cles = new Set(); for (const l of enStock()) { const c = cleGroupe(l); if (!cibleAtteinte(l)) continue; cles.add(c); if (etat.vus[c] !== l.cible) { etat.vus[c] = l.cible; neufs.push(l); change = true; } }
  for (const c of Object.keys(etat.vus)) if (!cles.has(c)) { delete etat.vus[c]; change = true; }
  if (change) sauver(); if (!neufs.length) return; const l = neufs[0], v = valeurU(l), autres = neufs.length - 1;
  const m = resume(enStock().filter((x) => cleGroupe(x) === cleGroupe(l))), moy = m.cout / m.qte;
  moment(l, { titre: 'Prix cible atteint', prix: eur(v), sous: `Ta cible était à ${eur(l.cible)}${autres ? `. ${autres} autre${autres > 1 ? 's' : ''} item${autres > 1 ? 's' : ''} aussi` : ''}`, gauche: ['Payé', eur(moy)], droite: ['Écart', signe(v - moy)], boutons: `<div class="pile" style="margin-top:0"><a class="b fort" target="_blank" rel="noopener" href="${e(lienEbay(l))}">Voir les ventes eBay</a><button class="b sobre" data-act="fermerMoment">${m.qte > 1 ? 'Je les garde encore' : 'Je la garde encore'}</button></div>` });
}

/* ---------- plusieurs achats du même article ---------- */
const nouvelAchat = (l) => ({ pid: l.pid, nom: l.nom, type: l.type, serie: l.serie, code: l.code, langue: l.langue, ajust: l.ajust, manuel: l.manuel, cible: l.cible });
function groupe(cle) {
  const lots = etat.lots.filter((l) => cleGroupe(l) === cle); if (!lots.length) return; if (lots.length === 1) return detail(lots[0].id);
  const g = resume(lots), l = g.tete, d = g.val - g.cout, h = hist.get(l.pid) ?? [], ouvert = l.statut === 'ouvert';
  feuille(l.nom, `<div class="fichehaut"><span>${photoDe(l) ? `<img src="${photoDe(l)}" alt="${photos.has(l.id) ? 'Ma photo' : 'Photo partagée'}">` : dessin(l.type, l.serie || l.nom, 112)}</span><div><p class="prix">${ouvert ? 'Ouverts' : g.connu ? eur(g.val) : 'Sans prix'}</p>${ouvert || !g.connu ? '' : `<b class="${cls(d)}">${signe(d)}${pct(d, g.cout)}</b>`}<p>${g.qte} exemplaires, payés ${eur(g.cout / g.qte)} en moyenne</p>${ouvert || l.statut === 'vendu' ? '' : `<p class="petit">${e(origine(l))}</p>`}</div></div>
    ${lienPhoto(l)}
    ${h.length > 1 ? '<h3 style="margin-top:20px">Prix du marché à l’unité</h3><svg class="graph" role="img" aria-label="Prix du marché dans le temps"></svg><p class="lu"></p>' : ''}
    ${l.statut === 'scelle' ? blocCote(l) : ''}
    <h3 style="margin-top:20px">Mes ${lots.length} achats</h3><p class="petit">Touche un achat pour le modifier, le vendre ou l’ouvrir.</p><ul class="liste">${g.lots.map((x) => `<li><button data-lot="${e(x.id)}" style="grid-template-columns:minmax(0,1fr) auto"><span><span class="nom">${x.qte} × ${eur(x.prix)}</span><span class="petit">${dateFr(x.date)}${x.magasin ? ', ' + e(x.magasin) : ''}</span></span><span class="droite"><b>${eur(cout(x))}</b></span></button></li>`).join('')}</ul>
    <div class="pile">${l.statut === 'scelle' ? boutonsMarche(l) : ''}<button class="b fort" id="encore">Ajouter un achat</button></div>`);
  if (h.length > 1) graphe($('.graph', corps), $('.lu', corps), h, false);
  brancherCote(l, () => groupe(cle)); brancherPhoto(l, () => groupe(cle));
  $('#encore').onclick = () => fiche(nouvelAchat(l), true);
}

/* ---------- détail d'un item ---------- */
function detail(id) {
  const l = etat.lots.find((x) => x.id === id); if (!l) return; const p = P(l.pid), v = l.statut === 'vendu' ? l.venteU * l.qte : valeur(l), g = v == null ? null : v - cout(l), h = hist.get(l.pid) ?? [];
  const r = (a, b) => (b == null || b === '' ? '' : `<dt>${a}</dt><dd>${b}</dd>`);
  feuille(l.nom, `<div class="fichehaut"><span>${photoDe(l) ? `<img src="${photoDe(l)}" alt="${photos.has(l.id) ? 'Ma photo' : 'Photo partagée'}">` : dessin(l.type, l.serie || l.nom, 112)}</span><div>${l.statut === 'ouvert' ? '<p class="prix">Ouvert</p>' : `<p class="prix">${v == null ? 'Sans prix' : eur(v)}</p>${g == null ? '' : `<b class="${cls(g)}">${signe(g)}${pct(g, cout(l))}</b>`}<p class="petit">${l.statut === 'vendu' ? `Vendu le ${dateFr(l.venteDate)}` : e(origine(l))}</p>`}</div></div>
    ${lienPhoto(l)}
    ${h.length > 1 ? '<h3 style="margin-top:20px">Prix du marché à l’unité</h3><svg class="graph" role="img" aria-label="Prix du marché dans le temps"></svg><p class="lu"></p>' : ''}
    ${l.statut === 'scelle' ? blocCote(l) : ''}
    <dl>${r('Payé', `${l.qte} × ${eur(l.prix)}`)}${r('Acheté le', dateFr(l.date))}${r('Magasin', e(l.magasin))}${r('Langue', e(l.langue))}${r('Type', TYPES[l.type])}${r('Série', e(l.serie))}${p?.prix ? r('Cardmarket du jour, toutes langues', eur(p.prix)) : ''}${p?.bas > (p?.prix ?? 0) * 0.5 ? r('Offre la plus basse, toutes langues', eur(p.bas)) : ''}${(() => { const t = tendance7(l.pid); return t && t.j ? r(`Tendance ${t.j} jour${t.j > 1 ? 's' : ''}`, `<span class="${cls(t.v)}">${t.v > 0 ? '+' : ''}${t.v.toFixed(1).replace('.', ',')} %</span>`) : ''; })()}${l.statut === 'scelle' && l.cible > 0 ? r('Prix cible', `${eur(l.cible)}${cibleAtteinte(l) ? ' (atteint)' : ''}`) : ''}${l.venteBrut != null ? r('Prix de vente', `${l.qte} × ${eur(l.venteBrut)}`) + r('Port et frais', eur(l.frais || 0)) : ''}${r('Code-barres', e(l.code))}${r('Note', e(l.note))}</dl>
    <div class="pile">${l.statut === 'scelle' ? '<div class="duo"><button class="b fort" id="vendre">Vendre</button><button class="b" id="ouvrir">Je l’ai ouvert</button></div>' + boutonsMarche(l) : '<button class="b" id="remettre">Remettre en scellé</button>'}<div class="duo"><button class="b" id="modifier">Modifier</button><button class="b" id="encore">Ajouter un achat</button></div><button class="b sobre danger" id="supprimer">Supprimer</button></div>`);
  if (h.length > 1) graphe($('.graph', corps), $('.lu', corps), h, false);
  brancherCote(l, () => detail(id)); brancherPhoto(l, () => detail(id));
  const fin = async (t, avant) => { await sauver(); dlg.close(); afficher(); toast(t, 'Annuler', async () => { etat.lots = avant; await sauver(); afficher(); }); }, copie = () => structuredClone(etat.lots);
  const sortir = (n, champs) => { if (n === l.qte) Object.assign(l, champs); else { l.qte -= n; etat.lots.push({ ...l, id: uid(), qte: n, ...champs }); } };
  $('#modifier').onclick = () => fiche(l);
  $('#encore').onclick = () => fiche(nouvelAchat(l), true);
  $('#supprimer').onclick = () => { const a = copie(); etat.lots = etat.lots.filter((x) => x !== l); fin('Supprimé.', a); };
  if ($('#remettre')) $('#remettre').onclick = () => { const a = copie(); l.statut = 'scelle'; delete l.venteU; delete l.venteBrut; delete l.frais; delete l.venteDate; delete l.ouvertDate; fin('Remis en scellé.', a); };
  const sortie = (vente) => {
    if (!vente && l.qte === 1) { const a = copie(); sortir(1, { statut: 'ouvert', ouvertDate: jour() }); return fin('Marqué comme ouvert.', a); }
    feuille(vente ? 'Vendre' : 'Ouvrir', `<form id="fs" novalidate><p style="margin-bottom:14px"><b>${e(l.nom)}</b></p><div class="grille"><label>Quantité (sur ${l.qte})<input id="s-q" inputmode="numeric" value="${vente ? l.qte : 1}"></label>${vente ? '<label>Prix de vente l’unité<input id="s-p" inputmode="decimal"></label><label class="large">Port et frais à ta charge, au total<input id="s-f" inputmode="decimal" placeholder="0"></label>' : ''}<label class="large">Date<input id="s-d" type="date" value="${jour()}"></label></div><p class="info" id="net" aria-live="polite" hidden></p><p class="info" id="err" role="alert" hidden></p><div class="pile"><button class="b fort">${vente ? 'Noter la vente' : 'Marquer comme ouvert'}</button></div></form>`);
    if (vente) $('#fs').oninput = () => { const n = nombre($('#s-q').value), pr = nombre($('#s-p').value), f = nombre($('#s-f').value) ?? 0, z = $('#net'); z.hidden = !(n >= 1 && pr != null); if (z.hidden) return; const g = n * pr - f - n * l.prix; z.innerHTML = `Tu reçois <b>${eur(n * pr - f)}</b>, soit <b class="${cls(g)}">${signe(g)}${pct(g, n * l.prix)}</b> par rapport au prix payé.`; };
    $('#fs').onsubmit = (ev) => { ev.preventDefault(); const n = nombre($('#s-q').value), pr = vente ? nombre($('#s-p').value) : 0, d = $('#s-d').value, err = (t) => { $('#err').textContent = t; $('#err').hidden = false; };
      if (!Number.isInteger(n) || n < 1 || n > l.qte) return err(`Indique une quantité entre 1 et ${l.qte}.`); if (pr == null || pr < 0) return err('Indique le prix de vente.'); const fr = vente ? nombre($('#s-f').value) ?? 0 : 0; if (fr < 0) return err('Les frais ne peuvent pas être négatifs.'); if (!d || d < l.date || d > jour()) return err('La date doit être entre l’achat et aujourd’hui.');
      const a = copie(); sortir(n, vente ? { statut: 'vendu', venteU: pr - fr / n, venteBrut: pr, frais: fr, venteDate: d } : { statut: 'ouvert', ouvertDate: d }); 
      const g = n * pr - fr - n * l.prix; if (!vente || g <= 0) return fin(vente ? 'Vente notée.' : 'Marqué comme ouvert.', a);
      sauver(); dlg.close(); afficher();
      moment(l, { titre: 'Belle vente !', prix: signe(g), sous: `${n} boîte${n > 1 ? 's' : ''} vendue${n > 1 ? 's' : ''}, frais déduits`, gauche: ['Payé', eur(n * l.prix)], droite: ['Reçu', eur(n * pr - fr)], boutons: '<div class="pile" style="margin-top:0"><button class="b fort" data-act="fermerMoment">Continuer</button><button class="b sobre" id="annulerVente">Annuler la vente</button></div>' });
      $('#annulerVente').onclick = async () => { etat.lots = a; await sauver(); mom.close(); afficher(); toast('Vente annulée.'); }; };
  };
  if ($('#vendre')) { $('#vendre').onclick = () => sortie(true); $('#ouvrir').onclick = () => sortie(false); }
}

/* ---------- sauvegarde, export, partage ---------- */
function telecharger(nom, contenu, type) { if (cat.demo) return toast('Le téléchargement marchera dans la vraie appli, pas dans cette démo.'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([contenu], { type })); a.download = nom; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
const enTexte = (b) => new Promise((ok, non) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = non; r.readAsDataURL(b); });
async function sauvegarder() { const ph = {}; for (const l of etat.lots) { const b = await lireKv('photo:' + l.id).catch(() => null); if (b) ph[l.id] = await enTexte(b); } telecharger(`scellix-${jour()}.json`, JSON.stringify({ appli: 'scellix', ...etat, sup: undefined, vus: undefined, envoyes: undefined, cotesEnvoyees: undefined, photos: ph }), 'application/json'); }
const codeValide = (c, a) => nettoyer(c) === c && ((Number.isInteger(a) && a > 0) || (typeof a?.nom === 'string' && a.nom.length < 200));
function verifierLot(l) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null), t = (v) => (typeof v === 'string' ? v.slice(0, 500) : ''), d = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) ? v : undefined);
  if (!l || !t(l.nom) || n(l.prix) == null || !(l.qte >= 1) || !d(l.date)) return null;
  const st = ['scelle', 'ouvert', 'vendu'].includes(l.statut) ? l.statut : 'scelle';
  return { m: n(l.m) ?? 1, id: /^[a-z0-9]{6,24}$/.test(l.id) ? l.id : uid(), pid: Number.isInteger(l.pid) ? l.pid : null, nom: t(l.nom), type: l.type in TYPES ? l.type : 'autre', serie: t(l.serie), code: nettoyer(l.code ?? '') ?? '', prix: l.prix, qte: Math.trunc(l.qte), date: d(l.date), magasin: t(l.magasin), langue: t(l.langue), ajust: !francais(l) && n(l.ajust) > -100 ? n(l.ajust) : null, manuel: n(l.manuel), cible: n(l.cible), note: t(l.note), statut: st, ...(st === 'vendu' ? { venteU: n(l.venteU) ?? 0, venteBrut: n(l.venteBrut) ?? undefined, frais: n(l.frais) ?? undefined, venteDate: d(l.venteDate) ?? d(l.date) } : {}), ...(st === 'ouvert' ? { ouvertDate: d(l.ouvertDate) ?? d(l.date) } : {}) };
}
async function restaurer(f) {
  try {
    const o = JSON.parse(await f.text()); if (o.appli !== 'scellix' || !Array.isArray(o.lots)) throw 0;
    const la = new Set(etat.lots.map((l) => l.id)); let n = 0;
    for (const x of o.lots) { const l = verifierLot(x); if (l && !(o.v >= 2) && l.ajust === 0) l.ajust = null; if (!l || la.has(l.id)) continue; etat.lots.push(l); n++; const ph = o.photos?.[l.id]; if (typeof ph === 'string' && ph.startsWith('data:image/jpeg;base64,')) { const b = new Blob([Uint8Array.from(atob(ph.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }); await ecrireKv('photo:' + l.id, b); photos.set(l.id, URL.createObjectURL(b)); } }
    prendreCotes(o.cotes);
    for (const [c, a] of Object.entries(o.codes ?? {})) if (codeValide(c, a)) etat.codes[c] ??= typeof a === 'number' ? a : { nom: a.nom, type: a.type in TYPES ? a.type : 'autre' };
    await sauver(); await chargerHist(); afficher('coffre', true); toast(n ? `${n} achat${n > 1 ? 's' : ''} restauré${n > 1 ? 's' : ''}.` : 'Tout était déjà là, rien à ajouter.');
  } catch { toast('Ce fichier n’est pas une sauvegarde de Scellix.'); }
}
function csv() {
  const q = (v) => { let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }, a2 = (v) => (v == null ? '' : Math.round(v * 100) / 100);
  telecharger(`scellix-${jour()}.csv`, '\ufeff' + [['Nom', 'Type', 'Série', 'Langue', 'Statut', 'Quantité', 'Prix payé unité', 'Total payé', 'Date achat', 'Magasin', 'Valeur unité', 'Prix de vente unité', 'Frais de vente', 'Date vente', 'Code-barres', 'Note'], ...etat.lots.map((l) => [l.nom, TYPES[l.type], l.serie, l.langue, { scelle: 'Scellé', ouvert: 'Ouvert', vendu: 'Vendu' }[l.statut], l.qte, l.prix, a2(cout(l)), l.date, l.magasin, l.statut === 'scelle' ? a2(valeurU(l)) : '', l.venteBrut ?? l.venteU ?? '', l.frais ?? '', l.venteDate ?? '', l.code, l.note])].map((r) => r.map(q).join(';')).join('\r\n'), 'text/csv');
}
/* ---------- comptes et synchronisation ---------- */
const CONF = self.SCELLIX ?? {}, S = /^https?:\/\/[^/]+$/.test(CONF.url ?? '') && CONF.cle ? CONF.url : null;
const courriel = (p) => `${p}@scellix-app.github.io`; // adresse technique : aucun e-mail n'est envoyé ni demandé
async function api(chemin, { methode = 'GET', corps, jeton: j, entetes, delai = 12000 } = {}) {
  const rep = await fetch(S + chemin, { method: methode, signal: AbortSignal.timeout(delai), cache: 'no-store', referrerPolicy: 'no-referrer', headers: { apikey: CONF.cle, ...(j ? { Authorization: 'Bearer ' + j } : {}), ...(corps ? { 'Content-Type': 'application/json' } : {}), ...entetes }, body: corps && JSON.stringify(corps) });
  const t = await rep.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { /* réponse illisible */ }
  if (!rep.ok) throw Object.assign(new Error('serveur'), { statut: rep.status, code: d?.error_code ?? d?.code }); return d;
}
const versSession = (d, pseudo) => ({ acces: d.access_token, rafraichir: d.refresh_token, exp: Date.now() + (d.expires_in ?? 3600) * 1000, uid: d.user.id, pseudo });
let renouvellement = null;
async function jeton() {
  if (!session || session.expiree) throw Object.assign(new Error('session'), { statut: 401 });
  if (session.exp - Date.now() > 60000) return session.acces;
  renouvellement ??= (async () => { const avant = session; try { const d = await api('/auth/v1/token?grant_type=refresh_token', { methode: 'POST', corps: { refresh_token: avant.rafraichir } }); if (session === avant) { session = versSession(d, avant.pseudo); await ecrireKv('session', session); } } catch (x) { if (x.statut >= 400 && x.statut < 500 && x.statut !== 429 && session === avant) { session = { ...avant, expiree: true }; await ecrireKv('session', session); } throw x; } finally { renouvellement = null; } })();
  await renouvellement; return session.acces;
}
const coteValide = (c) => c && c.p >= 0.5 && c.p <= 100000 && /^\d{4}-\d\d-\d\d$/.test(c.d) && c.d <= jour();
function prendreCotes(o) { etat.cotes ??= {}; for (const [i, c] of Object.entries(o ?? {})) if (/^[1-9]\d{0,8}$/.test(i) && coteValide(c) && Number.isFinite(c.t) && (etat.cotes[i]?.t ?? 0) < c.t) etat.cotes[i] = { p: c.p, d: c.d, t: c.t }; }
const signature = (o) => JSON.stringify([(o.lots ?? []).map((l) => l.id + ':' + l.m).sort(), Object.entries(o.sup ?? {}).sort(), Object.entries(o.codes ?? {}).map(([c, a]) => c + ':' + (a?.nom ?? a)).sort(), Object.entries(o.cotes ?? {}).map(([i, c]) => i + ':' + c.t).sort()]);
function fusionner(d) {
  const sup = { ...(etat.sup ?? {}) }; for (const [id, t] of Object.entries(d.sup ?? {})) if (/^[a-z0-9]{6,24}$/.test(id) && Number.isFinite(t)) sup[id] = Math.max(sup[id] ?? 0, t);
  const m = new Map(etat.lots.map((l) => [l.id, l]));
  for (const x of d.lots ?? []) { const l = verifierLot(x); if (l && (!m.has(l.id) || (m.get(l.id).m ?? 1) < l.m)) m.set(l.id, l); }
  etat.lots = [...m.values()].filter((l) => !(sup[l.id] >= (l.m ?? 1))); etat.sup = sup;
  for (const [c, a] of Object.entries(d.codes ?? {})) if (codeValide(c, a) && !(c in etat.codes)) etat.codes[c] = typeof a === 'number' ? a : { nom: a.nom, type: a.type in TYPES ? a.type : 'autre' };
  // L'item choisi sur la fiche la plus récente décide de ce que désigne son code-barres.
  for (const l of [...etat.lots].sort((a, b) => (a.m ?? 1) - (b.m ?? 1))) if (l.code && l.pid) etat.codes[l.code] = l.pid;
  prendreCotes(d.cotes);
  memoriser();
}
let retente = false, synchroEnCours = null, refaire = false, attente, etatSynchro = '';
const bientot = () => { if (S && session) { clearTimeout(attente); attente = setTimeout(() => synchro(), 1500); } };
function synchro() { if (!S || !session || session.expiree) return Promise.resolve(false); if (synchroEnCours) { refaire = true; return synchroEnCours; } return (synchroEnCours = faireSynchro().finally(() => { synchroEnCours = null; if (refaire) { refaire = false; bientot(); } })); }
async function faireSynchro() {
  const qui = session.uid, encore = () => session?.uid === qui;
  try {
    for (let i = 0; i < 5; i++) {
      const j = await jeton(), [d] = await api('/rest/v1/collections?select=donnees,version', { jeton: j }); if (!encore()) return false;
      const avant = signature(etat); if (d) fusionner(d.donnees);
      if (signature(etat) !== avant) { await ranger(); await chargerHist(); if (!dlg.open && !mom.open) afficher(); }
      if (d && signature(etat) === signature(d.donnees)) break;
      const donnees = { v: 2, lots: etat.lots, sup: etat.sup ?? {}, codes: etat.codes, cotes: etat.cotes ?? {} };
      if (!d) { try { await api('/rest/v1/collections', { methode: 'POST', jeton: j, corps: { donnees } }); break; } catch (x) { if (x.statut === 409) continue; throw x; } }
      const ok = await api(`/rest/v1/collections?version=eq.${d.version}&user_id=eq.${qui}`, { methode: 'PATCH', jeton: j, corps: { donnees, version: d.version + 1, maj: new Date().toISOString() }, entetes: { Prefer: 'return=representation' } });
      if (ok?.length) break; // sinon un autre téléphone vient d'écrire : on relit et on refusionne
    }
    await envoyerCodes(qui); await envoyerCotes(qui); if (!encore()) return false; etatSynchro = 'Synchronisé à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    retente = false;
  } catch (x) {
    if (x.statut === 401 && encore() && !session.expiree && !retente) { retente = true; session.exp = 0; await jeton().catch(() => {}); if (encore() && !session.expiree) { refaire = true; return false; } } // accès révoqué : un seul renouvellement
    etatSynchro = session?.expiree ? 'Session expirée : reconnecte-toi.' : x.statut ? 'La synchronisation a échoué, nouvel essai plus tard.' : 'Hors ligne : la synchronisation reprendra toute seule.'; majCompte(); return false; }
  majCompte(); photosDesItems(); return true;
}
const majCompte = () => { const z = $('#etat-synchro'); if (z) z.textContent = etatSynchro; };
async function envoyerCodes(qui) {
  etat.envoyes ??= {}; const a = Object.entries(etat.codes).filter(([c, p]) => typeof p === 'number' && etat.envoyes[c] !== p); if (!a.length) return;
  for (let i = 0; i < a.length; i += 500) { const lot = a.slice(i, i + 500); await api('/rest/v1/rpc/proposer_codes', { methode: 'POST', jeton: await jeton(), corps: { liste: lot.map(([c, p]) => ({ c, p })) } }); if (session?.uid !== qui) return; for (const [c, p] of lot) etat.envoyes[c] = p; }
  await ranger();
}
async function envoyerCotes(qui) {
  etat.cotesEnvoyees ??= {}; const a = Object.entries(etat.cotes ?? {}).filter(([i, c]) => etat.cotesEnvoyees[i] !== c.t && ageJours(c.d) < 60); if (!a.length || session?.uid !== qui) return;
  for (let k = 0; k < a.length; k += 500) { const b = a.slice(k, k + 500); await api('/rest/v1/rpc/proposer_cotes', { methode: 'POST', jeton: await jeton(), corps: { liste: b.map(([i, c]) => ({ i: +i, p: c.p, t: c.t })) } }); if (session?.uid !== qui) return; for (const [i, c] of b) etat.cotesEnvoyees[i] = c.t; }
  await ranger();
}
async function chargerReleve() {
  if (!session || session.expiree) return; try {
    const n = (v) => (v == null ? null : +v), d = (v) => (/^\d{4}-\d\d-\d\d$/.test(v ?? '') ? v : null), tous = {};
    for (const x of await api('/rest/v1/rpc/lire_releve', { methode: 'POST', jeton: await jeton(), corps: {} })) if (Number.isInteger(x.i) && Date.parse(x.le)) tous[x.i] = { t: Date.parse(x.le), m: n(x.m), pm: n(x.pm), pb: n(x.pb), pbd: d(x.pbd) };
    releve = tous; await ecrireKv('releve', tous);
  } catch { /* la copie locale suffit */ }
}
async function chargerCotes() {
  if (!S) return; await Promise.all([chargerVentes(), chargerReleve()]); try { const tous = {}; let apres = 0; for (let k = 0; k < 10; k++) { const r = await api('/rest/v1/rpc/lire_cotes', { methode: 'POST', corps: { apres } }); for (const { i, p, d, s } of r) if (Number.isInteger(i) && coteValide({ p: +p, d })) tous[i] = { p: +p, d, s: s === 'v' ? 'v' : 'm' }; if (r.length < 1000) break; apres = r.at(-1).i; } cotesCommunes = tous; await ecrireKv('cotesCommunes', tous); if (!dlg.open && !mom.open) { afficher(); guetterCibles(); } } catch { /* la copie locale suffit */ }
}
/* photos partagées : rien ne part sans un geste explicite, photo par photo */
const peutPartager = (l) => !!(S && session && !session.expiree && l.pid), vusPhotos = new Map();
const appelPhoto = async (f, corps) => api('/rest/v1/rpc/' + f, { methode: 'POST', jeton: await jeton(), corps, delai: 30000 });
const enBlob = (b64) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' });
async function garderPartage(pid, f, m, b) { partages.set(pid, { f, m, url: URL.createObjectURL(b) }); vusPhotos.set(pid, Date.now()); await ecrireKv('part:' + pid, { f, m, b }).catch(() => {}); }
async function oublierPartage(pid) { partages.delete(pid); await ecrireKv('part:' + pid, undefined).catch(() => {}); }
async function chargerPhotos(pids) {
  if (!session) return false; const voulus = [...new Set(pids)].filter((p) => p > 0 && !(Date.now() - (vusPhotos.get(p) ?? 0) < 6e5)).slice(0, 200); if (!S || !voulus.length) return false;
  let change = false; const qui = session?.uid;
  try {
    const j = session && !session.expiree ? await jeton() : undefined, r = new Map((await api('/rest/v1/rpc/lire_photos', { methode: 'POST', jeton: j, corps: { pids: voulus } })).map((x) => [x.i, x])), file = [];
    if (session?.uid !== qui) return false;
    for (const pid of voulus) { const n = r.get(pid), a = partages.get(pid); vusPhotos.set(pid, Date.now()); if (!n) { if (a) { await oublierPartage(pid); change = true; } } else if (a?.f === n.f) a.m = n.m; else file.push(n); }
    await Promise.all([0, 1, 2, 3].map(async () => { for (let n; (n = file.shift());) try { const b = await api('/rest/v1/rpc/lire_photo', { methode: 'POST', jeton: j, corps: { photo: n.f }, delai: 30000 }); if (b && session?.uid === qui) { await garderPartage(n.i, n.f, n.m, enBlob(b)); change = true; } } catch { vusPhotos.delete(n.i); } }));
  } catch { /* hors ligne : les photos déjà reçues restent */ }
  return change;
}
async function garnir() {
  const z = $$('[data-vig]', corps).filter((x) => +x.dataset.vig).slice(0, 24); await chargerPhotos(z.map((x) => +x.dataset.vig));
  for (const x of z) { const q = partages.get(+x.dataset.vig); if (q && x.isConnected && !$('img', x)) x.innerHTML = `<img src="${q.url}" alt="">`; }
}
const photosDesItems = () => chargerPhotos(etat.lots.map((l) => l.pid)).then((c) => { if (c && !dlg.open && !mom.open) afficher(); });
async function partagerPhoto(l) {
  const src = await lireKv('photo:' + l.id); if (!src) throw new Error('photo');
  let b = await reduire(src, 640); if (b.size > 190000) b = await reduire(src, 420);
  const f = await appelPhoto('partager_photo', { item: l.pid, image: (await enTexte(b)).split(',')[1] }); await garderPartage(l.pid, f, true, b);
}
async function retirerPhoto(pid) { await appelPhoto('retirer_photo', { item: pid }); await oublierPartage(pid); vusPhotos.delete(pid); }
const lienPhoto = (l) => { const q = partages.get(l.pid); return !peutPartager(l) || (!q && !photos.has(l.id)) ? '' : `<button class="lien" id="lienphoto">${q?.m ? 'Ne plus partager ma photo' : photos.has(l.id) ? 'Partager ma photo avec tout le monde' : 'Signaler cette photo'}</button>`; };
function brancherPhoto(l, apres) {
  const b = $('#lienphoto'); if (!b) return;
  b.onclick = async () => {
    const q = partages.get(l.pid), titre = $('.tete'), dire = (t, a, f) => { if ($('.tete') === titre) apres(); toast(t, a, f); }; b.disabled = true;
    try {
      if (q?.m) { await retirerPhoto(l.pid); dire('Ta photo n’est plus partagée.'); }
      else if (photos.has(l.id)) { await partagerPhoto(l); dire('Photo partagée.', 'Annuler', () => retirerPhoto(l.pid).then(() => toast('Ta photo n’est plus partagée.')).catch(() => toast('Ça n’a pas marché. Retire-la dans Réglages.'))); }
      else { await appelPhoto('signaler_photo', { f: q.f }); await oublierPartage(l.pid); vusPhotos.delete(l.pid); dire('Photo signalée : tu ne la verras plus.'); afficher(); }
    } catch { b.disabled = false; toast('Ça n’a pas marché. Vérifie ta connexion.'); }
  };
}
// Photos déjà prises : on les passe en revue une par une.
async function aProposer() { const non = new Set(await lireKv('photosNon').catch(() => null) ?? []), m = new Map(); for (const l of etat.lots) if (l.pid && photos.has(l.id) && !partages.get(l.pid)?.m && !non.has(l.pid) && !m.has(l.pid)) m.set(l.pid, l); return [...m.values()]; }
async function mesPhotos() {
  feuille('Mes photos partagées', '<p class="petit">Chargement…</p>'); const titre = $('.tete');
  let r; try { r = await appelPhoto('mes_photos', {}); } catch { if ($('.tete') === titre) feuille('Mes photos partagées', '<p class="info">Impossible de charger la liste. Vérifie ta connexion.</p>'); return; }
  const miens = new Set(r.map((x) => x.i)); for (const [pid, q] of partages) q.m = miens.has(pid); for (const i of miens) if (!partages.get(i)?.m) vusPhotos.delete(i);
  await chargerPhotos([...miens]); const reste = await aProposer(); if ($('.tete') !== titre) return;
  feuille('Mes photos partagées', `${reste.length ? `<p>Tu as ${reste.length} photo${reste.length > 1 ? 's' : ''} d’item pas encore partagée${reste.length > 1 ? 's' : ''}. Tu décides pour chacune.</p><div class="pile"><button class="b fort" id="trier">Choisir les photos à partager</button></div>` : ''}
    ${r.length ? `<ul class="liste" style="margin-top:14px">${r.map(({ i }) => { const p = P(i), q = partages.get(i); return `<li class="parta"><span class="vign">${q ? `<img src="${q.url}" alt="">` : ''}</span><span class="nom">${e(p?.nom ?? 'Item')}</span><button class="b" data-retirer="${i}">Retirer</button></li>`; }).join('')}</ul>` : `<p class="petit" style="margin-top:14px">${reste.length ? 'Aucune photo partagée pour l’instant.' : 'Aucune photo partagée. Ajoute une photo à un item avec « Modifier », puis partage-la depuis sa fiche.'}</p>`}`);
  if ($('#trier')) $('#trier').onclick = () => trierPhotos(reste);
  corps.querySelectorAll('[data-retirer]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { await retirerPhoto(+b.dataset.retirer); b.closest('li').remove(); toast('Ta photo n’est plus partagée.'); } catch { b.disabled = false; toast('Ça n’a pas marché. Vérifie ta connexion.'); } }));
}
function trierPhotos(file) {
  let i = 0, n = 0; const suivant = () => {
    if (i >= file.length) { dlg.close(); return toast(n ? `${n} photo${n > 1 ? 's' : ''} partagée${n > 1 ? 's' : ''}.` : 'Aucune photo partagée.'); }
    const l = file[i]; feuille(`Photo ${i + 1} sur ${file.length}`, `<img class="grande" src="${photos.get(l.id)}" alt="Ma photo"><p style="margin-top:12px"><b>${e(l.nom)}</b></p><p class="petit">Si tu la partages, tous ceux qui ont un compte Scellix pourront la voir. Vérifie qu’on ne voit rien de personnel autour de la boîte.</p><div class="pile"><button class="b fort" id="oui">Partager</button><button class="b" id="non">Garder pour moi</button></div>`);
    $('#oui').onclick = async () => { const b = $('#oui'), titre = $('.tete'); b.disabled = $('#non').disabled = true; b.textContent = 'Envoi…'; try { await partagerPhoto(l); n++; i++; if ($('.tete') === titre && dlg.open) suivant(); } catch { b.disabled = $('#non').disabled = false; b.textContent = 'Partager'; toast('L’envoi a échoué. Réessaie.'); } };
    $('#non').onclick = async () => { const a = new Set(await lireKv('photosNon').catch(() => null) ?? []); a.add(l.pid); await ecrireKv('photosNon', [...a]).catch(() => {}); i++; suivant(); };
  };
  suivant();
}
async function chargerVentes() {
  if (!S) return; try { const tous = {}; let apres = 0; for (let k = 0; k < 10; k++) { const r = await api('/rest/v1/rpc/lire_ventes', { methode: 'POST', corps: { apres } }); for (const { i, p, n, d } of r) if (Number.isInteger(i) && Number.isInteger(n) && n >= 3 && coteValide({ p: +p, d })) tous[i] = { p: +p, n, d }; if (r.length < 1000) break; apres = r.at(-1).i; } ventesCommunes = tous; await ecrireKv('ventesCommunes', tous); } catch { /* la copie locale suffit */ }
}
const lireCodes = (corps, delai) => api('/rest/v1/rpc/lire_codes', { methode: 'POST', corps, delai });
async function chargerCodes() {
  if (!S) return; try { let apres = ''; const tous = {}; for (let i = 0; i < 40; i++) { const r = await lireCodes({ apres }); for (const { c, p } of r) if (codeValide(c, p)) tous[c] = p; if (r.length < 1000) break; apres = r.at(-1).c; } codesCommuns = { ...codesCommuns, ...tous }; await ecrireKv('codesCommuns', codesCommuns); } catch { /* la copie locale suffit */ }
}
async function chercherCodeCommun(code) { try { const [r] = await lireCodes({ un: code }, 3000); if (r && codeValide(r.c, r.p)) return (codesCommuns[code] = r.p); } catch { /* hors ligne */ } return null; }
const neufEtat = () => ({ v: 2, lots: [], codes: {} });
async function chargerEtat() {
  const lu = await lireKv(cleEtat()); etat = { ...neufEtat(), ...(lu ?? {}) };
  if (lu && !(lu.v >= 2)) { for (const l of etat.lots) if (l.ajust === 0) l.ajust = null; etat.v = 2; }
  for (const l of etat.lots) { l.m ??= 1; if (francais(l)) l.ajust = null; if (!photos.has(l.id)) { const b = await lireKv('photo:' + l.id).catch(() => null); if (b) photos.set(l.id, URL.createObjectURL(b)); } }
  vusPhotos.clear(); partages.clear(); for (const pid of new Set(etat.lots.map((l) => l.pid))) if (pid) { const q = await lireKv('part:' + pid).catch(() => null); if (q?.b) partages.set(pid, { f: q.f, m: !!session && q.m, url: URL.createObjectURL(q.b) }); }
  memoriser();
}
const blocCompte = () => (!S ? '' : `<section><h2>Mon compte</h2>${session ? `<p>Connecté : <b>${e(session.pseudo)}</b></p><p class="petit" id="etat-synchro" role="status">${e(session.expiree ? 'Session expirée : reconnecte-toi.' : etatSynchro || 'Synchronisation…')}</p>${session.expiree ? '<div class="pile"><button class="b fort" data-act="connexion">Se reconnecter</button></div>' : ''}<details style="margin-top:14px"><summary>Gérer mon compte</summary><div class="pile">${session.expiree ? '' : '<button class="b" data-act="motdepasse">Changer le mot de passe</button>'}<button class="b" data-act="deconnexion">Se déconnecter</button><button class="b danger" data-act="supprimerCompte">Supprimer le compte</button></div></details>` : '<p>Retrouve ta collection sur tous tes appareils, avec les cotes françaises de tes items.</p><div class="pile"><button class="b fort" data-act="inscription">Créer un compte</button><button class="b" data-act="connexion">J’ai déjà un compte</button></div>'}</section>`);
const champMdp = (id, nom, auto) => `<label class="large">${nom}<input id="${id}" type="password" autocomplete="${auto}" maxlength="72" required></label>`;
function formulaire(titre, champs, bouton, envoyer, classe = 'fort') {
  feuille(titre, `<form id="fcompte" novalidate><div class="grille">${champs}<label class="large" style="display:flex;gap:10px;align-items:center;font-weight:400"><input type="checkbox" id="voir" style="width:22px;min-height:22px;margin:0">Afficher le mot de passe</label></div><p class="info" id="err" role="alert" hidden></p><div class="pile"><button class="b ${classe}">${bouton}</button></div></form>`);
  const f = $('#fcompte'), z = $('#err'), dire = (t) => { z.textContent = t; z.hidden = false; }; $('#voir').onchange = (ev) => $$('[autocomplete*=password]', f).forEach((i) => (i.type = ev.target.checked ? 'text' : 'password'));
  f.onsubmit = async (ev) => { ev.preventDefault(); z.hidden = true; const b = $('button', f); if (b.disabled) return; b.disabled = true; try { await envoyer(dire); } catch (x) { dire(x.statut === 429 ? 'Trop d’essais. Attends quelques minutes.' : x.code === 'user_already_exists' || x.code === 'email_exists' ? 'Cet identifiant est déjà pris.' : x.code === 'weak_password' ? 'Ce mot de passe est trop facile à deviner.' : x.code === 'same_password' ? 'Choisis un mot de passe différent de l’ancien.' : x.statut === 400 || x.statut === 401 ? 'Identifiant ou mot de passe incorrect.' : x.statut ? 'Le serveur a refusé. Réessaie plus tard.' : 'Pas de connexion au serveur. Vérifie ton réseau.'); } finally { b.disabled = false; } };
}
const mdpCorrect = (m, p, dire) => (m.length < 10 ? dire('Le mot de passe doit faire au moins 10 caractères.') : p && m.toLowerCase().includes(p) ? dire('Le mot de passe ne doit pas contenir ton identifiant.') : /^(.)\1+$/.test(m) || /^(0123456789|1234567890|azertyuiop|qwertyuiop|motdepasse)/i.test(m) ? dire('Ce mot de passe est trop facile à deviner.') : true) === true;
const seConnecter = (p, m) => api('/auth/v1/token?grant_type=password', { methode: 'POST', corps: { email: courriel(p), password: m } });
function connexion(creer) {
  const ici = session ? [] : etat.lots, nb = ici.reduce((t, l) => t + l.qte, 0);
  formulaire(creer ? 'Créer un compte' : 'Se connecter', `<label class="large">Identifiant<input id="c-id" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="24" value="${e(session?.pseudo ?? '')}"></label>${champMdp('c-mdp', 'Mot de passe', creer ? 'new-password' : 'current-password')}${creer ? champMdp('c-mdp2', 'Le même, encore une fois', 'new-password') + '<p class="petit large">10 caractères minimum. Trois mots au hasard font un bon mot de passe. Note-le bien : aucun e-mail n’est demandé, donc il ne peut pas être récupéré en cas d’oubli.</p>' : ''}${nb ? `<label class="large" style="display:flex;gap:10px;align-items:center;font-weight:400"><input type="checkbox" id="c-prendre" checked style="width:22px;min-height:22px;margin:0;flex:none">${nb > 1 ? `Mettre les ${nb} items` : 'Mettre l’item'} de ce téléphone dans ce compte</label>` : ''}`, creer ? 'Créer mon compte' : 'Se connecter', async (dire) => {
    const p = $('#c-id').value.trim().toLowerCase(), m = $('#c-mdp').value; if (!/^[a-z0-9](?:[a-z0-9_-]{1,22})[a-z0-9]$/.test(p)) return dire('L’identifiant doit faire 3 à 24 caractères : lettres sans accent, chiffres, tiret.');
    if (creer) { if (!mdpCorrect(m, p, dire)) return; if (m !== $('#c-mdp2').value) return dire('Les deux mots de passe sont différents.'); } else if (!m) return dire('Tape ton mot de passe.');
    if (creer && !(await api('/auth/v1/settings'))?.mailer_autoconfirm) return dire('Les inscriptions ne sont pas encore ouvertes. Réessaie un peu plus tard.');
    const prendre = $('#c-prendre')?.checked ? structuredClone(etat.lots) : [], codes = prendre.length ? { ...etat.codes } : {}, cotesIci = prendre.length ? { ...(etat.cotes ?? {}) } : {}, invite = !session;
    const d = creer ? await api('/auth/v1/signup', { methode: 'POST', corps: { email: courriel(p), password: m } }) : await seConnecter(p, m);
    if (!d?.access_token) return dire('Le compte est créé mais le serveur attend une confirmation. Préviens la personne qui gère Scellix.');
    clearTimeout(attente); session = versSession(d, p); await ecrireKv('session', session); etatSynchro = ''; await chargerEtat();
    if (prendre.length) { const la = new Set(etat.lots.map((l) => l.id)); etat.lots.push(...prendre.filter((l) => !la.has(l.id))); etat.codes = { ...codes, ...etat.codes }; prendreCotes(cotesIci); dater(); }
    await ranger(); if (prendre.length && invite) await ecrireKv('etat', undefined);
    dlg.close(); await chargerHist(); afficher('coffre', true); toast(creer ? 'Compte créé.' : 'Connecté.'); await synchro(); chargerCotes(); guetterCibles();
  });
}
async function deconnexion() {
  const ok = await synchro(), j = session && !session.expiree ? session.acces : null; const partir = async () => { clearTimeout(attente); if (j) api('/auth/v1/logout?scope=local', { methode: 'POST', jeton: j }).catch(() => {}); session = null; await ecrireKv('session', undefined); await chargerEtat(); await chargerHist(); afficher('coffre', true); toast('Déconnecté.'); };
  if (ok) return partir(); toast('Les derniers changements ne sont pas synchronisés.', 'Quitter quand même', partir);
}
function motdepasse() {
  formulaire('Changer le mot de passe', champMdp('c-old', 'Mot de passe actuel', 'current-password') + champMdp('c-mdp', 'Nouveau mot de passe', 'new-password') + champMdp('c-mdp2', 'Le même, encore une fois', 'new-password'), 'Changer', async (dire) => {
    const m = $('#c-mdp').value; if (!mdpCorrect(m, session.pseudo, dire)) return; if (m !== $('#c-mdp2').value) return dire('Les deux mots de passe sont différents.');
    const d = await seConnecter(session.pseudo, $('#c-old').value); session = versSession(d, session.pseudo); await ecrireKv('session', session);
    await api('/auth/v1/user', { methode: 'PUT', jeton: session.acces, corps: { password: m } }); await api('/auth/v1/logout?scope=others', { methode: 'POST', jeton: session.acces }).catch(() => {}); dlg.close(); toast('Mot de passe changé. Les autres appareils seront déconnectés.');
  });
}
function supprimerCompte() {
  formulaire('Supprimer le compte', `<p class="large">Ton compte, la collection enregistrée en ligne et tes photos partagées seront effacés définitivement. Sans compte, tu n’auras plus accès à l’appli : télécharge d’abord une sauvegarde si tu veux garder ta collection.</p>${champMdp('c-old', 'Mot de passe', 'current-password')}`, 'Supprimer définitivement', async () => {
    const d = await seConnecter(session.pseudo, $('#c-old').value), cle = cleEtat(); await api('/rest/v1/rpc/supprimer_mon_compte', { methode: 'POST', jeton: d.access_token, corps: {} });
    clearTimeout(attente); const garde = { ...etat, envoyes: {}, cotesEnvoyees: {}, sup: {} }, inv = await lireKv('etat'); session = null; await ecrireKv('session', undefined); etat = garde; if (inv?.lots?.length) fusionner(inv); await ranger(); await ecrireKv(cle, undefined); await chargerEtat(); dlg.close(); afficher('coffre', true); toast('Compte supprimé.');
  }, 'danger');
}

/* ---------- événements ---------- */
const ACT = { toutbouge: toutBouge, toutvoir() { toutVoir = true; const n = $$('#items li').length; listeItems(); $$('#items button')[n]?.focus({ preventScroll: true }); }, tour, fermerMoment: () => mom.close(), inscription: () => connexion(true), connexion: () => connexion(false), deconnexion, motdepasse, supprimerCompte, mesPhotos, scan, chercher: () => chercher(), fermer: () => dlg.close(), sauvegarder, csv };
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.id === 'ajouter') scan(); else if (b.dataset.vue) afficher(b.dataset.vue, true); else if (b.dataset.act) ACT[b.dataset.act](); else if (b.dataset.groupe) groupe(b.dataset.groupe); else if (b.dataset.lot) detail(b.dataset.lot);
  else if (b.dataset.statut) { filtre.statut = b.dataset.statut; $$('[data-statut]').forEach((x) => x.setAttribute('aria-pressed', x === b)); listeItems(); }
});
document.addEventListener('input', (ev) => { if (ev.target.id === 'q') { filtre.q = ev.target.value; listeItems(); } if (ev.target.id === 'tri') { filtre.tri = ev.target.value; listeItems(); } });
document.addEventListener('submit', (ev) => { if (ev.target.id !== 'fcode') return; ev.preventDefault(); const c = nettoyer($('#code').value); c ? trouve(c) : aide('Ce code n’est pas complet ou contient une erreur. Il faut 13 chiffres (ou 12, ou 8).'); });
document.addEventListener('change', async (ev) => {
  const f = ev.target.files?.[0]; if (!f) return;
  if (ev.target.id === 'restaurer') { await restaurer(f); ev.target.value = ''; }
  if (ev.target.id === 'photocode') { aide('Lecture de la photo…'); const u = URL.createObjectURL(f); try { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'), k = Math.min(1, 2400 / Math.max(i.naturalWidth, i.naturalHeight)); c.width = i.naturalWidth * k; c.height = i.naturalHeight * k; c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); const r = await lireImage(c); if (!$('#photocode')) return; r ? trouve(r) : aide('Aucun code lisible sur cette photo. Rapproche-toi, évite les reflets du film plastique, ou tape les chiffres.'); } catch { aide('Cette photo n’a pas pu être lue. Tape les chiffres.'); } finally { URL.revokeObjectURL(u); ev.target.value = ''; } }
});

/* ---------- démarrage ---------- */
async function catalogue() {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw 0; return r.json(); };
  try { cat = await get('data/catalogue.json'); parId = new Map(cat.produits.map((p) => [p[0], p])); index = null; } catch { toast('Prix indisponibles : vérifie ta connexion.'); }
  releve = await lireKv('releve').catch(() => null) ?? {};
  ventesCommunes = await lireKv('ventesCommunes').catch(() => null) ?? {};
  cotesCommunes = await lireKv('cotesCommunes').catch(() => null) ?? {};
  try { codesCommuns = { ...await get('data/codes.json'), ...(await lireKv('codesCommuns').catch(() => null) ?? {}) }; } catch { /* facultatif */ }
}
(async () => {
  base = await ouvrir();
try { if (S) session = await lireKv('session') ?? null; await chargerEtat(); } catch { base = null; etat = neufEtat(); }
  await catalogue();
  if (cat.demo) { $('#demo').hidden = false; if (!etat.lots.length) etat.lots = structuredClone(cat.demo); }
  afficher('coffre'); await chargerHist(); if (!dlg.open && vue === 'coffre') afficher(); guetterCibles(); chargerCodes(); chargerCotes(); synchro(); photosDesItems();
  addEventListener('online', () => synchro()); document.addEventListener('visibilitychange', () => { if (!document.hidden) { synchro(); chargerCotes(); photosDesItems(); } });
  if (!cat.demo && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  let vu = jour(); document.addEventListener('visibilitychange', async () => { if (document.hidden || jour() === vu) return; vu = jour(); hist.clear(); await catalogue(); await chargerHist(); if (!dlg.open) afficher(); guetterCibles(); });
})();
}
