import { useState } from 'react';
import type { EtapeCockpit, JourCockpit, TauxCockpit, TempsEspaceCockpit } from '../../api.js';
import { ReglagesObjectif } from './ReglagesObjectif.js';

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

const duree = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`;
  const reste = minutes % 60;
  return `${Math.floor(minutes / 60)} h${reste ? ` ${String(reste).padStart(2, '0')}` : ''}`;
};
const jourCourt = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

// Le temps prévu et réalisé de chaque espace : le prévu est la durée des tâches échues dans la
// période, le réalisé celle des tâches cochées. La barre montre le réalisé sur le prévu.
export function TempsParEspace({ temps }: { temps: Donnees['temps'] }) {
  const [periode, setPeriode] = useState<'semaine' | 'mois'>('semaine');
  const p = temps[periode];
  const part = (e: TempsEspaceCockpit) =>
    e.prevu > 0 ? Math.min(100, Math.round((e.realise / e.prevu) * 100)) : 0;
  return (
    <>
      <div className="cockpit-jour-temps-tete">
        <h3 className="cockpit-jour-sous-titre">Temps par espace</h3>
        <div className="seg" role="group" aria-label="Période du temps">
          {(['semaine', 'mois'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={periode === k ? 'on' : ''}
              aria-pressed={periode === k}
              onClick={() => setPeriode(k)}
            >
              {k === 'semaine' ? 'Semaine' : 'Mois'}
            </button>
          ))}
        </div>
      </div>
      <p className="muted small cockpit-jour-temps-periode">
        Du {jourCourt(p.debut)} au {jourCourt(p.fin)}
      </p>
      {p.espaces.length === 0 ? (
        <p className="muted small">Rien de planifié sur cette période.</p>
      ) : (
        <ul className="cockpit-jour-temps">
          {p.espaces.map((e) => (
            <li key={e.slug}>
              <span>{e.nom}</span>
              <div
                className="cockpit-barre"
                role="img"
                aria-label={`${e.nom} : ${duree(e.realise)} faites sur ${duree(e.prevu)} prévues`}
              >
                <i style={{ width: `${part(e)}%` }} />
              </div>
              <span className="num">
                {duree(e.realise)} / {duree(e.prevu)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// « Cap du mois » : l'objectif du mois et seulement les étapes en retard sur le rythme nécessaire.
// Le détail des cinq étapes, les taux et leurs sources s'ouvrent d'un clic. Sans objectif, un seul
// bouton remplace les barres vides. `onReglages` recharge le programme après un enregistrement.
export function OuJenSuis({
  donnees,
  slug,
  mandats,
  onReglages,
}: {
  donnees: Donnees;
  slug: string;
  mandats: JourCockpit['mandats'];
  onReglages: () => void;
}) {
  const { rythme, raison, reel, actifs, objectifMensuel, exceptionnelsDuMois, taux } = donnees;
  const [reglages, setReglages] = useState(false);
  const sur = (reel: number, necessaire: number | undefined) =>
    necessaire && necessaire > 0 ? Math.min(100, Math.round((reel / necessaire) * 100)) : 0;
  const partRecurrent =
    objectifMensuel > 0
      ? Math.min(100, Math.round((actifs.recurrentMensuel / objectifMensuel) * 100))
      : 0;
  const mandatsEnCours = `${actifs.nombre} mandat${actifs.nombre > 1 ? 's' : ''}`;

  const ligne = (e: (typeof ETAPES)[number]) => {
    const fait = e.reel(reel);
    const necessaire = rythme ? rythme.parSemaine[e.cle] : undefined;
    return (
      <li key={e.cle}>
        <span>{e.libelle}</span>
        <div
          className="cockpit-barre"
          role="img"
          aria-label={`${e.libelle} : ${fait} sur ${necessaire === undefined ? 'un objectif non défini' : nombre.format(necessaire)}`}
        >
          <i style={{ width: `${sur(fait, necessaire)}%` }} />
        </div>
        <span className="num">
          {fait} / {necessaire === undefined ? '—' : nombre.format(necessaire)}
        </span>
      </li>
    );
  };
  const enRetard = rythme ? ETAPES.filter((e) => e.reel(reel) < rythme.parSemaine[e.cle]) : [];

  return (
    <section className="cockpit-jour-bilan" aria-label="Cap du mois">
      <div className="cockpit-jour-bilan-tete">
        <h3>Cap du mois</h3>
        <button className="btn sm ghost" onClick={() => setReglages(true)}>
          Réglages
        </button>
      </div>
      {reglages && (
        <ReglagesObjectif
          slug={slug}
          mandats={mandats}
          tauxEffectifs={taux}
          onFermer={() => setReglages(false)}
          onEnregistre={onReglages}
        />
      )}
      {objectifMensuel <= 0 ? (
        <div className="cockpit-cap-vide">
          <p className="cockpit-cap-vide-titre">Fixez votre objectif du mois</p>
          <p className="muted small">
            Déjà en cours : {euros.format(actifs.recurrentMensuel)} par mois, {mandatsEnCours}.
            L&apos;objectif donne le rythme de prospection à tenir chaque semaine.
          </p>
          <button type="button" className="btn primary sm" onClick={() => setReglages(true)}>
            Définir l&apos;objectif
          </button>
        </div>
      ) : (
        <>
          <p className="cockpit-jour-objectif">
            <strong>{euros.format(actifs.recurrentMensuel)}</strong>
            <span className="muted"> sur {euros.format(objectifMensuel)} par mois</span>
          </p>
          <div className="cockpit-barre" role="img" aria-label={`${partRecurrent} % de l'objectif`}>
            <i style={{ width: `${partRecurrent}%` }} />
          </div>
          <p className="cockpit-jour-mandats muted small">
            {mandatsEnCours} en cours
            {rythme ? ` sur ${rythme.mandatsNecessaires} à signer` : ''}
            {exceptionnelsDuMois > 0
              ? ` · ${euros.format(exceptionnelsDuMois)} d'exceptionnels`
              : ''}
          </p>
          {rythme === null && raison && <p className="cockpit-jour-raison">{raison}</p>}
          {rythme?.entretien && (
            <p className="muted small">
              Objectif atteint : le rythme affiché maintient les mandats.
            </p>
          )}
          {rythme && (
            <>
              <h4 className="cockpit-jour-sous-titre">
                {enRetard.length > 0 ? 'En retard sur le rythme' : 'Rythme tenu cette semaine'}
              </h4>
              {enRetard.length > 0 && (
                <ul className="cockpit-jour-rythme">{enRetard.map(ligne)}</ul>
              )}
            </>
          )}
        </>
      )}
      <details className="cockpit-jour-replie">
        <summary>Voir les 5 étapes et les taux</summary>
        <h4 className="cockpit-jour-sous-titre">Rythme, 7 derniers jours</h4>
        <ul className="cockpit-jour-rythme">{ETAPES.map(ligne)}</ul>
        <h4 className="cockpit-jour-sous-titre">Taux de passage et sources</h4>
        <ul className="cockpit-jour-taux">
          {ETAPES.map((e) => {
            const t = taux.find((x) => x.de === e.cle);
            return (
              <li key={e.cle}>
                <span>{e.libelle}</span>
                {t ? (
                  <span>
                    {pourcent.format(t.valeur)}{' '}
                    <span className="badge cockpit-jour-origine">{ORIGINES[t.origine]}</span>
                    {/* Texte venu du web : affiché tel quel, jamais interprété ni cliquable. */}
                    {t.source && <span className="cockpit-jour-source">{t.source}</span>}
                  </span>
                ) : (
                  <span>—</span>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
