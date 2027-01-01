// Copie les codes-barres communs dans data/codes.json (secours hors ligne). Évite aussi la mise en veille du serveur gratuit.
import fs from 'node:fs';
const m = /url:\s*'([^']*)',\s*cle:\s*'([^']*)'/.exec(fs.readFileSync(new URL('../config.js', import.meta.url), 'utf8'));
if (!m?.[1]) { console.log('Serveur non configuré.'); process.exit(0); }
const tous = {}; let apres = '';
for (;;) {
  const r = await fetch(m[1] + '/rest/v1/rpc/lire_codes', { method: 'POST', headers: { apikey: m[2], 'Content-Type': 'application/json' }, body: JSON.stringify({ apres }), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('Serveur : ' + r.status);
  const l = await r.json(); for (const { c, p } of l) tous[c] = p; if (l.length < 1000) break; apres = l.at(-1).c;
}
fs.writeFileSync(new URL('../data/codes.json', import.meta.url), JSON.stringify(tous)); console.log(Object.keys(tous).length + ' codes');
