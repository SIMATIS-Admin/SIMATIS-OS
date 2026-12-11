import type { EtapeCockpit, JourCockpit, TauxCockpit } from '../../api.js';

type Donnees = JourCockpit['ouJenSuis'];

const ETAPES: { cle: EtapeCockpit; libelle: string; reel: (r: Donnees['reel']) => number }[] = [
  // Un contact, c'est un mail envoyé ou une demande de connexion : le rythme les compte ensemble.
  { cle: 'contact', libelle: 'Contacts', reel: (r) => r.mails + r.demandes },
  { cle: 'reponse', libelle: 'Réponses', reel: (r) => r.reponses },
  { cle: 'rdv', libelle: 'Rendez-vous', reel: (r) => r.rdv },
  { cle: 'proposition', libelle: 'Propositions', reel: (r) => r.propositions },
  { cle: 'signe', libelle: 'Signatures', reel: (r) => r.signes },
];

const ORIGINES: Record<TauxCockpit['origine'], string> = {
  estime: 'estimé',
  saisi: 'saisi',
  mesure: 'mesuré',
};

const euros = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
});
// Le rythme nécessaire est fractionnaire (0,25 signature par semaine) : une décimale suffit.
const nombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const pourcent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 0 });

// « Où j'en suis » : l'objectif du mois, les mandats et le rythme réel face au rythme nécessaire.
export function OuJenSuis({ donnees }: { donnees: Donnees }) {
  const { rythme, raison, reel, actifs, objectifMensuel, exceptionnelsDuMois, taux } = donnees;
  return (
    <section className="cockpit-jour-bilan" aria-label="Où j'en suis">
      <h3>Où j&apos;en suis</h3>
      <dl className="cockpit-jour-chiffres">
        <div>
          <dt>Récurrent du mois</dt>
          <dd>
            {euros.format(actifs.recurrentMensuel)} / {euros.format(objectifMensuel)}
          </dd>
        </div>
        <div>
          <dt>Mandats en cours</dt>
          <dd>
            {actifs.nombre} / {rythme ? rythme.mandatsNecessaires : '—'}
          </dd>
        </div>
        <div>
          <dt>Exceptionnels du mois</dt>
          <dd>{exceptionnelsDuMois > 0 ? euros.format(exceptionnelsDuMois) : 'aucun'}</dd>
        </div>
      </dl>
      {rythme === null && raison && <p className="cockpit-jour-raison">{raison}</p>}
      {rythme?.entretien && (
        <p className="muted small">Objectif atteint : le rythme affiché maintient les mandats.</p>
      )}
      <table className="cockpit-jour-rythme">
        <caption>Rythme : réel des 7 derniers jours / nécessaire</caption>
        <thead>
          <tr>
            <th scope="col">Étape</th>
            <th scope="col">Réel / nécessaire</th>
            <th scope="col">Taux de passage</th>
          </tr>
        </thead>
        <tbody>
          {ETAPES.map((e) => {
            const t = taux.find((x) => x.de === e.cle);
            return (
              <tr key={e.cle}>
                <th scope="row">{e.libelle}</th>
                <td>
                  {e.reel(reel)} / {rythme ? nombre.format(rythme.parSemaine[e.cle]) : '—'}
                </td>
                <td>
                  {t ? (
                    <>
                      {pourcent.format(t.valeur)}{' '}
                      <span className="badge cockpit-jour-origine">{ORIGINES[t.origine]}</span>
                      {/* Texte venu du web : affiché tel quel, jamais interprété ni cliquable. */}
                      {t.source && <span className="cockpit-jour-source">{t.source}</span>}
                    </>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
