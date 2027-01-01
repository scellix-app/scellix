// Relevé quotidien : catalogue du scellé Pokémon + prix Cardmarket (fichiers publics, mis à jour une fois par jour).
// Écrit data/catalogue.json et data/h/NN.json (historique des prix, rangé par id % 100).
// Essai hors ligne : node scripts/releve.mjs --essai <dossier>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CM = 'https://downloads.s3.cardmarket.com/productCatalog';
const SOURCES = {
  produits: `${CM}/productList/products_nonsingles_6.json`,
  prix: `${CM}/priceGuide/price_guide_6.json`,
  seriesEn: 'https://api.tcgdex.net/v2/en/sets',
  seriesFr: 'https://api.tcgdex.net/v2/fr/sets',
  noms: 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv',
};
const TYPES = [
  [/elite trainer/i, 'etb'], [/booster bundle/i, 'bundle'], [/display|booster box/i, 'display'],
  [/blister|sleeved/i, 'blister'], [/\btins?\b/i, 'tin'], [/deck|trainer kit/i, 'deck'],
  [/box set|collection|gift box|\bbox\b/i, 'coffret'], [/booster/i, 'booster'],
];
const TERMES = [
  [/Sleeved Booster/gi, 'Booster sous blister'], [/Build & Battle Stadium/gi, 'Coffret Stade (Build & Battle)'], [/Build & Battle Box/gi, 'Coffret Avant-première (Build & Battle)'],
  [/Checklane Blister/gi, 'Blister'], [/\b(\d+) Elite Trainer Box Case/gi, 'Carton de $1 ETB'], [/\b(\d+) Booster Box Case/gi, 'Carton de $1 Displays'],
  [/Battle Deck/gi, 'Deck de combat'], [/Gift Box/gi, 'Coffret cadeau'], [/\((\d+) Cards\)/gi, '($1 cartes)'], [/Pokémon Center Version/gi, '(version Pokémon Center)'],
  [/Elite Trainer Box/gi, 'Coffret Dresseur d’Élite (ETB)'], [/Booster Box/gi, 'Display'],
  [/Booster Bundle/gi, 'Bundle de boosters'], [/3-Pack Blister/gi, 'Tri-pack'], [/1-Pack Blister/gi, 'Blister 1 booster'],
  [/Mini Tins?\b/gi, 'Mini-tin'], [/Poké Ball Tin/gi, 'Boîte Poké Ball'], [/\bTins?\b/g, 'Pokébox'],
  [/Ultra[- ]Premium Collection/gi, 'Coffret Ultra-Premium (UPC)'], [/Premium Collection/gi, 'Coffret Premium'],
  [/Special Collection/gi, 'Coffret Collection spéciale'], [/Poster Collection/gi, 'Coffret Poster'],
  [/Binder Collection/gi, 'Coffret Classeur'], [/Collection/gi, 'Coffret Collection'], [/Theme Deck/gi, 'Deck à thème'],
];
const echappe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mot = (liste) => new RegExp(`(?<![\\p{L}\\d])(${liste.map(echappe).join('|')})(?![\\p{L}\\d])`, 'gu');
const plusLongs = (m) => [...m.keys()].sort((a, b) => b.length - a.length);

const iEssai = process.argv.indexOf('--essai');
const dossierEssai = iEssai > 0 ? process.argv[iEssai + 1] : null;
async function lire(nom, texte = false) {
  if (dossierEssai) {
    const t = fs.readFileSync(path.join(dossierEssai, nom), 'utf8');
    return texte ? t : JSON.parse(t);
  }
  let erreur;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(SOURCES[nom], { signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error(`${nom} : réponse ${r.status}`);
      return texte ? await r.text() : await r.json();
    } catch (e) { erreur = e; await new Promise((f) => setTimeout(f, 3000 * 2 ** i)); }
  }
  throw erreur;
}

// Traductions : facultatives, le relevé continue sans elles.
async function traductions() {
  const series = new Map(), noms = new Map();
  try {
    const [en, fr] = await Promise.all([lire('seriesEn'), lire('seriesFr')]);
    const parId = new Map(fr.map((s) => [s.id, s.name]));
    for (const s of en) if (s.name?.length > 3 && parId.get(s.id)) series.set(s.name, parId.get(s.id));
  } catch (e) { console.log('Noms des séries indisponibles :', e.message); }
  try {
    const en = new Map(), fr = new Map();
    for (const l of (await lire('noms', true)).split('\n')) {
      const [id, langue, nom] = l.split(',');
      if (langue === '9') en.set(id, nom); else if (langue === '5') fr.set(id, nom);
    }
    for (const [id, n] of en) if (fr.get(id) && fr.get(id) !== n) noms.set(n, fr.get(id));
  } catch (e) { console.log('Noms français indisponibles :', e.message); }
  return { series, noms };
}

const ecrire = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(o)); fs.renameSync(f + '.tmp', f); };
const arrondi = (v) => (v > 0 ? Math.round(v * 100) / 100 : null);

const [catalogue, guide, { series, noms }] = await Promise.all([lire('produits'), lire('prix'), traductions()]);
if (!Array.isArray(catalogue.products) || !Array.isArray(guide.priceGuides)) throw new Error('Format Cardmarket inattendu : rien n’est modifié.');
if (!dossierEssai && catalogue.products.length < 1000) throw new Error('Catalogue anormalement petit : rien n’est modifié.');
const prix = new Map(guide.priceGuides.map((g) => [g.idProduct, g]));
const date = /^\d{4}-\d\d-\d\d/.exec(guide.createdAt ?? '')?.[0] ?? new Date().toISOString().slice(0, 10);
const rxSeries = series.size ? mot(plusLongs(series)) : null;
const rxNoms = noms.size ? mot(plusLongs(noms)) : null;

const produits = [];
for (const p of catalogue.products) {
  const cat = p.categoryName ?? '';
  if (/coin/i.test(cat)) continue;
  const type = (TYPES.find(([r]) => r.test(p.name)) ?? TYPES.find(([r]) => r.test(cat)) ?? [0, 'autre'])[1];
  let fr = p.name, serie = '';
  // La série est mise de côté pendant la traduction du reste (« Collection », noms…)
  if (rxSeries) fr = fr.replace(rxSeries, (m) => { if (serie) return m; serie = series.get(m); return '\u0001'; });
  for (const [r, v] of TERMES) fr = fr.replace(r, v);
  if (rxNoms) fr = fr.replace(rxNoms, (m) => noms.get(m));
  fr = fr.replace('\u0001', () => serie);
  const g = prix.get(p.idProduct);
  // Prix retenu : moyenne des ventes, sinon tendance.
  produits.push([p.idProduct, p.name, fr === p.name ? '' : fr, type, serie, arrondi(g?.avg) ?? arrondi(g?.trend), arrondi(g?.low), arrondi(g?.trend)]);
}
produits.sort((a, b) => b[0] - a[0]);

const paquets = Array.from({ length: 100 }, () => []);
for (const p of produits) if (p[5]) paquets[p[0] % 100].push(p);
let points = 0;
paquets.forEach((liste, n) => {
  const f = path.join(RACINE, 'data', 'h', String(n).padStart(2, '0') + '.json');
  const h = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  let change = false;
  for (const p of liste) {
    const l = (h[p[0]] ??= []), der = l.at(-1);
    if (der && der[0] > date) continue;
    if (der?.[0] === date) { if (der[1] !== p[5]) { der[1] = p[5]; change = true; } continue; }
    if (der && Math.abs(der[1] - p[5]) < der[1] * 0.005) continue; // moins de 0,5 % : inchangé
    l.push([date, p[5]]); points++; change = true;
  }
  if (change) ecrire(f, h);
});
ecrire(path.join(RACINE, 'data', 'catalogue.json'), { maj: date, produits });
console.log(`${produits.length} produits, ${produits.filter((p) => p[5]).length} avec un prix, ${points} nouveaux points, prix du ${date}`);
