import { useState } from 'react';
import { fetchRendezVous, trierRdv, type RdvAgenda } from '../../api.js';
import { Fenetre } from '../Fenetre.js';
import { heureParis } from './creneaux.js';

const jourLong = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Paris',
  });

// Un événement de plus de 2 h est rangé comme un créneau réservé. Marc peut décider que c'en est
// un vrai rendez-vous : il rejoint alors les rendez-vous (fiche, compte rendu, suite).
export function DefinirRdv({
  slug,
  creneau,
  onFermer,
  onDefini,
}: {
  slug: string;
  creneau: RdvAgenda;
  onFermer: () => void;
  onDefini: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const definir = () => {
    setBusy(true);
    setErreur(null);
    trierRdv(slug, creneau.id, 'rdv')
      // La lecture des rendez-vous enregistre le titre et les heures du nouveau rendez-vous : il
      // est aussitôt proposé ailleurs (relier un enregistrement à sa visio). Un échec de cette
      // lecture ne défait pas le choix, la prochaine ouverture des Rendez-vous la refera.
      .then(() => fetchRendezVous(slug).catch(() => undefined))
      .then(
        () => {
          onDefini();
          onFermer();
        },
        (e: unknown) => {
          setBusy(false);
          setErreur(e instanceof Error ? e.message : String(e));
        },
      );
  };

  return (
    <Fenetre
      titre={creneau.titre || 'Sans titre'}
      sousTitre={`${jourLong(creneau.debut)}, ${heureParis(creneau.debut)} – ${heureParis(creneau.fin)}`}
      onFermer={onFermer}
    >
      <div className="stack">
        <p>
          Cet événement dure plus de 2 h : il est rangé comme un créneau réservé, pas comme un
          rendez-vous. Si c’en est un, il rejoint vos rendez-vous, avec sa fiche et son compte
          rendu.
        </p>
        {erreur && (
          <p className="enregistrements-erreur" role="alert">
            {erreur}
          </p>
        )}
        <div className="row">
          <button className="btn primary" disabled={busy} onClick={definir}>
            Définir comme RDV
          </button>
          <button className="btn" onClick={onFermer}>
            Annuler
          </button>
        </div>
      </div>
    </Fenetre>
  );
}
