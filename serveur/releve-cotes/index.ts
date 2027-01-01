// Relève les offres françaises (Data: ValoTCG). Appelée seulement par la base, avec une clé interne.
// Offre gratuite : 250 produits distincts par mois, 500 crédits par mois, 10 demandes par minute. Ne jamais parcourir le catalogue entier.
import postgres from 'npm:postgres@3.4.5';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 });
const VALO = 'https://api.valotcg.com/data/v1', CATALOGUE = 'https://scellix-app.github.io/scellix/data/catalogue.json';
const MAX_MOIS = 245, MAX_RECHERCHES = 6;
// deno-lint-ignore no-explicit-any
type Objet = Record<string, any>;

async function valo(chemin: string, corps?: unknown): Promise<Objet> {
  const r = await fetch(VALO + chemin, {
    method: corps ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + Deno.env.get('VALO_DATA_API_KEY'), 'Content-Type': 'application/json' },
    body: corps ? JSON.stringify(corps) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const texte = await r.text();
  await sql`insert into prive.valo_journal (action, credits, restants, detail) values (${decodeURIComponent(chemin).slice(0, 200)}, ${Number(r.headers.get('x-credits-used') ?? 0)}, ${Number(r.headers.get('x-credits-remaining') ?? -1)}, ${r.ok ? 'ok' : `${r.status} ${texte.slice(0, 300)}`})`;
  if (!r.ok) throw new Error('Valo ' + r.status);
  const j = JSON.parse(texte);
  return j.data && !j.items ? j.data : j;
}
function egal(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const quote = (it: Objet, metric: string, langue: string) => (it.prices ?? []).find((p: Objet) => p.source === 'cardmarket' && p.metric === metric && p.market_language === langue);

async function chercher(q: string, type: string | undefined, n: number): Promise<Objet[]> {
  const u = new URLSearchParams({ game: 'pokemon', language: 'fr', q, page_size: String(n) });
  if (type) u.set('product_type', type);
  const items = (await valo('/sealed?' + u)).items ?? [];
  for (const p of items) {
    await sql`insert into prive.valo_produits (sealed_id, nom, type, edition, slug, sortie) values (${p.sealed_id}, ${p.name}, ${p.product_type ?? null}, ${p.edition?.name ?? null}, ${p.slug ?? null}, ${p.release_date ?? null})
      on conflict (sealed_id) do update set nom = excluded.nom, type = excluded.type, edition = excluded.edition, slug = excluded.slug, sortie = excluded.sortie, vu = now()`;
  }
  return items;
}
async function prix(ids: number[]): Promise<Map<number, Objet>> {
  const res = new Map<number, Objet>();
  for (let i = 0; i < ids.length; i += 100) {
    for (const it of (await valo('/cards/batch', { ids: ids.slice(i, i + 100).map((x) => 'sealed:' + x) })).items ?? []) {
      const id = Number(String(it.id ?? it.sealed_id ?? '').replace('sealed:', ''));
      if (!id) continue;
      const fr = quote(it, 'low', 'fr');
      await sql`insert into prive.valo_prix (sealed_id, prix, observe, statut, brut) values (${id}, ${fr?.amount ?? null}, ${fr?.observed_at ?? null}, ${fr?.status ?? it.status ?? null}, ${sql.json(it)})
        on conflict (sealed_id) do update set prix = excluded.prix, observe = excluded.observe, statut = excluded.statut, brut = excluded.brut, le = now()`;
      res.set(id, it);
    }
  }
  return res;
}
// Mots à chercher d'après l'item du catalogue : [id, nom anglais, nom français, type, série, moyenne, plus bas, tendance]
function recherche(p: Objet): [string, string | undefined] | null {
  const fr = String(p[2] || p[1]), serie = String(p[4] || ''), sujet = (fr.split(':')[1] ?? '').replace(/Mini-tin|Tri-pack|Pokébox|Coffret.*|Blister.*|\bex\b/gi, '').trim();
  const court = serie.split(' ').filter((m) => m.length > 3).at(-1) ?? '';
  if (/case|carton|display de/i.test(fr)) return null;
  if (/mini-tin/i.test(fr)) return sujet && court ? [`${court} - ${sujet.split(' ')[0]}`, undefined] : null;
  if (/tri-pack/i.test(fr)) return sujet ? [sujet, 'tripack'] : null;
  if (/2-pack/i.test(fr)) return sujet ? [sujet, 'duopack'] : null;
  if (/\(UPC\)/.test(fr)) return ['UPC ' + (sujet || fr.replace(/^Mega /, 'Méga-').split(' ')[0]), undefined];
  if (['etb', 'display', 'bundle', 'booster'].includes(p[3])) return /pokémon center|sleeved|sous blister|\(/i.test(fr.replace('(ETB)', '')) ? null : serie ? [serie, p[3]] : fr.startsWith('151') ? ['151', p[3]] : null;
  return sujet ? [sujet, 'coffret'] : null;
}

async function quotidien() {
  const cat = await (await fetch(CATALOGUE, { signal: AbortSignal.timeout(30000) })).json();
  const parId = new Map<number, Objet>(cat.produits.map((p: Objet) => [p[0], p]));
  const aTrouver = (await sql`select pid from prive.pids_suivis() where pid not in (select pid from prive.valo_liens)
    and pid not in (select pid from prive.valo_essais where fois >= 3 or le > now() - interval '5 days')`).map((x) => parId.get(x.pid)).filter((p) => p && p[7] > 0) as Objet[];
  aTrouver.sort((a, b) => b[7] - a[7]);
  const candidats = new Map<number, number[]>();
  const [{ n }] = await sql`select prive.lus_ce_mois() n`;
  let faites = 0, lus = n;
  for (const p of aTrouver) {
    const r = recherche(p);
    if (!r) { await sql`insert into prive.valo_essais (pid, fois) values (${p[0]}, 3) on conflict (pid) do update set fois = 3, le = now()`; continue; }
    if (faites >= MAX_RECHERCHES || lus + 3 > MAX_MOIS) break;
    faites++; lus += 3;
    try { candidats.set(p[0], (await chercher(r[0], r[1], 3)).map((x) => x.sealed_id)); } catch { break; }
  }
  // Un lien n'est créé que si la tendance Cardmarket est identique des deux côtés : c'est le même produit.
  let relies = 0;
  if (candidats.size) {
    const tous = [...new Set([...candidats.values()].flat())];
    const lu = tous.length ? await prix(tous) : new Map<number, Objet>();
    for (const [pid, ids] of candidats) {
      const t = parId.get(pid)![7], bons = ids.filter((id) => { const v = quote(lu.get(id) ?? {}, 'trend', 'global')?.amount; return v && Math.abs(v - t) < 0.011; });
      if (bons.length === 1) { await sql`insert into prive.valo_liens (pid, sealed_id) values (${pid}, ${bons[0]}) on conflict (pid) do nothing`; relies++; }
      else await sql`insert into prive.valo_essais (pid) values (${pid}) on conflict (pid) do update set fois = prive.valo_essais.fois + 1, le = now()`;
    }
  }
  const suivis = (await sql`select distinct l.sealed_id from prive.valo_liens l join prive.pids_suivis() s on s.pid = l.pid order by 1 limit 240`).map((x) => x.sealed_id);
  const maj = suivis.length ? (await prix(suivis)).size : 0;
  await sql`delete from prive.valo_journal where le < now() - interval '60 days'`;
  return { recherches: faites, relies, maj };
}

Deno.serve(async (req) => {
  const [cle] = await sql`select valeur from prive.reglages where cle = 'cle_releve'`;
  if (req.method !== 'POST' || !egal(req.headers.get('x-cle-releve') ?? '', cle.valeur)) return new Response('refuse', { status: 403 });
  if (!Deno.env.get('VALO_DATA_API_KEY')) return Response.json({ erreur: 'cle Valo absente' }, { status: 500 });
  try {
    const c = await req.json();
    if (c.action === 'quotidien') return Response.json(await quotidien());
    return Response.json({ erreur: 'action inconnue' }, { status: 400 });
  } catch (e) {
    console.error(e);
    return Response.json({ erreur: String(e).slice(0, 200) }, { status: 500 });
  }
});
