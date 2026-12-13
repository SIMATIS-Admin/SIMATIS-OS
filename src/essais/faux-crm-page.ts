import { createServer, type Server } from 'node:http';
import type { FauxCrm } from './faux-crm-plan.js';

// La page du faux CRM client : ce que verrait une personne du client dans le module « plan » de son
// CRM, avec de quoi répondre. Outil d'essai, sans aucune donnée réelle.
const echapper = (t: string | number | null | undefined) =>
  String(t ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const ETATS: Record<string, string> = {
  en_attente: 'en attente de la décision de SIMATIS',
  acceptee: 'acceptée',
  ecartee: 'écartée',
};
const STATUTS: Record<string, string> = {
  a_venir: 'à venir',
  en_cours: 'en cours',
  faite: 'faite',
  bloquee: 'bloquée',
  abandonnee: 'abandonnée',
};
const jour = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—');

export function pageFauxCrm(crm: FauxCrm): string {
  const copies = crm.copiesList();
  const sections = copies.map((c) => {
    const { plan, personne, chantiers, actions, propositions, indicateurs, jalons } = c.contenu;
    const champs = (actionId: string) =>
      `<input type="hidden" name="planId" value="${echapper(c.planId)}"><input type="hidden" name="personne" value="${echapper(c.personne)}"><input type="hidden" name="actionId" value="${echapper(actionId)}">`;
    const lignes = chantiers
      .map((ch) => {
        const siennes = actions.filter((a) => a.chantierId === ch.id);
        return `<h3>${ch.numero}. ${echapper(ch.titre)}</h3>${siennes
          .map((a) => {
            const props = propositions.filter((p) => p.actionId === a.id);
            const peutProposer = a.roles.includes('R') || a.roles.includes('A');
            return `<div class="action"><b>${echapper(a.ref)} ${echapper(a.titre)}</b>
<div class="petit">Du ${jour(a.debut)} au ${jour(a.fin)} · ${echapper(STATUTS[a.statut] ?? a.statut)}${a.avancement === null ? '' : ` (${a.avancement} %)`} · votre rôle : ${echapper(a.roles.join(', ') || '—')}</div>
${props.map((p) => `<div class="petit">Votre proposition : fin au ${jour(p.nouvelleFin)} — ${echapper(ETATS[p.etat] ?? p.etat)}</div>`).join('')}
${
  a.signalable
    ? `<form method="post" action="/avancement">${champs(a.id)}Avancement :
<select name="statut"><option value="en_cours">en cours</option><option value="faite">faite</option><option value="bloquee">bloquée</option></select>
<input name="avancement" type="number" min="0" max="100" placeholder="%" style="width:5em"> <button>Signaler</button></form>`
    : ''
}
${
  peutProposer
    ? `<form method="post" action="/proposition">${champs(a.id)}Proposer une autre fin :
<input name="nouvelleFin" type="date" required> <input name="motif" placeholder="Motif" size="30"> <button>Proposer</button></form>`
    : ''
}</div>`;
          })
          .join('')}`;
      })
      .join('');
    return `<section><h2>${echapper(plan.titre)} <small>— vu par ${echapper(personne.libelle)} (${echapper(personne.profil)}, identifiant ${echapper(c.personne)})</small></h2>
<p class="petit">Copie du ${echapper(c.publieLe)}</p>${lignes}
${jalons.length ? `<h3>Jalons</h3><ul>${jalons.map((j) => `<li>${jour(j.date)} — ${echapper(j.libelle)}${j.atteintLe ? ' (atteint)' : ''}</li>`).join('')}</ul>` : ''}
${indicateurs.length ? `<h3>Indicateurs</h3><ul>${indicateurs.map((i) => `<li>${echapper(i.libelle)} : ${i.valeur ?? '—'} ${echapper(i.unite)} (cible ${i.cible ?? '—'})</li>`).join('')}</ul>` : ''}</section>`;
  });
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><title>CRM client fictif — plan d'action</title>
<style>body{font:15px system-ui;max-width:860px;margin:2em auto;padding:0 1em}section{border:1px solid #ccc;border-radius:8px;padding:1em;margin:1em 0}
.action{border-top:1px solid #eee;padding:.6em 0}.petit{color:#555;font-size:13px}form{margin:.3em 0}small{font-weight:normal;color:#555}pre{background:#f5f5f5;padding:.6em;font-size:12px}</style>
<h1>CRM client fictif — module « plan d'action »</h1>
<p class="petit">Essai : ce CRM n'existe pas, il joue le rôle du CRM d'un client relié à SIMATIS OS. <a href="/">Actualiser</a></p>
${sections.length ? sections.join('') : "<p>Aucun plan reçu pour l'instant. Dans SIMATIS OS : onglet Partage du plan, donner l'accès à une personne, puis attendre la prochaine passe (jusqu'à 5 minutes).</p>"}
<h2>Journal</h2><pre>${echapper(crm.journal.join('\n') || '—')}</pre></html>`;
}

const lireFormulaire = async (req: AsyncIterable<Buffer | string>) => {
  let brut = '';
  for await (const morceau of req) brut += String(morceau);
  return Object.fromEntries(new URLSearchParams(brut));
};

export function servirFauxCrm(crm: FauxCrm, port: number): Promise<Server> {
  const serveur = createServer((req, res) => {
    void (async () => {
      try {
        if (req.method === 'POST' && req.url === '/avancement') {
          const f = await lireFormulaire(req);
          const avancement = f['avancement'] ? Number(f['avancement']) : undefined;
          await crm.signalerAvancement({
            planId: f['planId'] ?? '',
            personne: f['personne'] ?? '',
            actionId: f['actionId'] ?? '',
            statut: f['statut'] as 'en_cours' | 'faite' | 'bloquee',
            ...(avancement === undefined ? {} : { avancement }),
          });
        } else if (req.method === 'POST' && req.url === '/proposition') {
          const f = await lireFormulaire(req);
          await crm.proposerDate({
            planId: f['planId'] ?? '',
            personne: f['personne'] ?? '',
            actionId: f['actionId'] ?? '',
            nouvelleFin: f['nouvelleFin'] ?? '',
            motif: f['motif'] ?? '',
          });
        } else if (req.method !== 'GET') {
          res.writeHead(405).end();
          return;
        }
        if (req.method === 'POST') {
          res.writeHead(303, { location: '/' }).end();
          return;
        }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(pageFauxCrm(crm));
      } catch (e) {
        res
          .writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
          .end(e instanceof Error ? e.message : 'Erreur');
      }
    })();
  });
  return new Promise((ok) => serveur.listen(port, '127.0.0.1', () => ok(serveur)));
}
