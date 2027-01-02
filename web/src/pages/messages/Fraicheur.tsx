import { useState } from 'react';
import { ApiError } from '../../api.js';
import { Icon } from '../../icons.js';
import type { BoiteCopiee } from '../../messages.js';
import { MenuPlus } from '../cockpit/MenuPlus.js';
import { Modal } from '../Overlay.js';
import { pluriel, quandA } from './textes.js';
import type { Boite } from './useBoite.js';

function dateDeCopie(etat: BoiteCopiee): string {
  if (etat.etat === 'copie' || !etat.releveLe) return 'Première copie en cours';
  return `À jour ${quandA(etat.releveLe)}`;
}
// La plus en retard : ce qui est affiché date au moins d'elle.
const enRetard = (a: BoiteCopiee, b: BoiteCopiee) =>
  (a.releveLe ?? '') <= (b.releveLe ?? '') ? a : b;
const enPanne = (etat: BoiteCopiee) => etat.erreur !== null || etat.aReconnecter;

// À droite des onglets : de quand datent les mails, les relever, arrêter la copie.
export function Fraicheur({
  slug,
  choisie,
  boite,
}: {
  slug: string;
  // La seule boîte montrée, s'il y en a une.
  choisie: string | undefined;
  boite: Boite;
}) {
  const montrees = boite.toutes.filter((b) => !choisie || b.slug === choisie);
  const [enCours, setEnCours] = useState(false);
  const [suite, setSuite] = useState<'faite' | 'ratee' | null>(null);
  const [effacer, setEffacer] = useState(false);
  const relever = async () => {
    if (enCours) return;
    setEnCours(true);
    setSuite(null);
    try {
      await boite.relever(choisie);
      setSuite('faite');
    } catch {
      setSuite('ratee');
    }
    setEnCours(false);
  };
  if (montrees.length === 0) return null;
  const etat = montrees.map((b) => b.etat).reduce(enRetard);
  const panne = montrees.some((b) => enPanne(b.etat));
  return (
    <div className="mails-fraicheur">
      {suite === 'ratee' && <p role="alert">Actualisation impossible</p>}
      <span role="status" className="sr-only">
        {suite === 'faite' && !panne && 'Vos mails sont à jour.'}
      </span>
      <MenuPlus
        classe={`mails-date${panne ? ' mal' : ''}`}
        bouton={
          <>
            <span>{dateDeCopie(etat)}</span>
            <Icon name="down" />
          </>
        }
        entete={
          <p className="mails-source">
            <span className="etroit">
              {dateDeCopie(etat)}
              <br />
            </span>
            {montrees.map((b) => (
              <Detail key={b.slug} etat={b.etat} nom={montrees.length > 1 ? b.nom : ''} />
            ))}
          </p>
        }
        // Une copie s'efface depuis son espace, jamais pour plusieurs à la fois.
        entrees={
          montrees.length === 1 && montrees[0]!.slug === slug
            ? [{ titre: 'Arrêter et effacer la copie', agir: () => setEffacer(true) }]
            : []
        }
      />
      <button
        type="button"
        className="mails-bouton"
        aria-label="Actualiser les mails"
        title="Actualiser les mails"
        aria-busy={enCours}
        onClick={() => void relever()}
      >
        <Icon name="refresh" />
      </button>
      {effacer && (
        <Effacer seulIci={etat.seulIci} boite={boite} onClose={() => setEffacer(false)} />
      )}
    </div>
  );
}

const Detail = ({ etat, nom }: { etat: BoiteCopiee; nom: string }) => (
  <span className="mails-source-boite">
    {nom && (
      <>
        <b>{nom}</b>, {dateDeCopie(etat).toLowerCase()}
        <br />
      </>
    )}
    {pluriel(etat.copies, 'mail copié', 'mails copiés')} depuis {etat.adresse}
    {etat.nonCopies > 0 && (
      <>
        <br />
        {pluriel(etat.nonCopies, 'mail non copié', 'mails non copiés')}. L’OS réessaie seul.
      </>
    )}
    {etat.sansOriginal !== null && etat.sansOriginal > 0 && (
      <>
        <br />
        {pluriel(etat.sansOriginal, 'mail reste', 'mails restent')} à garder en entier, pièces
        jointes comprises.
      </>
    )}
  </span>
);

function Effacer({
  seulIci,
  boite,
  onClose,
}: {
  seulIci: number;
  boite: Boite;
  onClose: () => void;
}) {
  const [enCours, setEnCours] = useState(false);
  const [refus, setRefus] = useState('');
  const confirmer = async () => {
    setEnCours(true);
    setRefus('');
    try {
      await boite.effacer();
      onClose();
    } catch (e) {
      setRefus(
        e instanceof ApiError && e.status === 409
          ? e.message
          : 'La copie n’a pas été effacée. Réessayez dans un instant.',
      );
      setEnCours(false);
    }
  };
  return (
    <Modal title="Effacer la copie ?" onClose={onClose}>
      <p>La copie sera effacée de l’OS. Vos mails restent dans votre boîte.</p>
      {seulIci > 0 && (
        <p>
          <b>
            {pluriel(seulIci, 'mail n’est pas', 'mails ne sont pas')} chez Infomaniak : l’OS n’en
            gardera rien.
          </b>
        </p>
      )}
      {refus && (
        <p role="alert" className="mails-erreur">
          {refus}
        </p>
      )}
      <div className="mails-fin">
        <button
          type="button"
          className="btn danger"
          disabled={enCours}
          onClick={() => void confirmer()}
        >
          Arrêter et effacer
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Annuler
        </button>
      </div>
    </Modal>
  );
}
