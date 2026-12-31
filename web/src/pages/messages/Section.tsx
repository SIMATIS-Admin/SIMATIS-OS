import { useState, type FocusEvent, type HTMLAttributes, type ReactNode } from 'react';
import { ApiError } from '../../api.js';
import { Icon } from '../../icons.js';
import type { SectionMail } from '../../messages.js';
import { Choix, Menu } from './Menu.js';
import { pluriel } from './textes.js';
import { useEntree } from './useEntree.js';

// Le nom s'écrit à la place du titre. Quitter le champ enregistre, comme Entrée ; Échap renonce.
export function NomSection({
  nom = '',
  onValider,
  onFermer,
}: {
  // Absent : une section à créer.
  nom?: string;
  onValider: (nom: string) => Promise<unknown>;
  onFermer: () => void;
}) {
  const [saisie, setSaisie] = useState(nom);
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState(false);
  const champ = useEntree<HTMLInputElement>();
  const valider = async () => {
    if (enCours) return;
    if (!saisie.trim() || saisie.trim() === nom) return onFermer();
    setErreur('');
    setEnCours(true);
    try {
      await onValider(saisie);
      onFermer();
    } catch (e) {
      setErreur(
        e instanceof ApiError ? e.message : 'Rien n’a été enregistré. Réessayez dans un instant.',
      );
      setEnCours(false);
    }
  };
  return (
    <form
      className="mails-section-nom"
      onSubmit={(e) => {
        e.preventDefault();
        void valider();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // Échap ne ferme pas aussi la colonne.
        e.stopPropagation();
        onFermer();
      }}
      // Refusé, le nom attend qu'on le corrige : quitter le champ ne le redemande pas.
      onBlur={() => !erreur && void valider()}
    >
      <input
        ref={champ}
        className="input"
        aria-label="Nom de la section"
        placeholder="Nom de la section"
        maxLength={60}
        value={saisie}
        onChange={(e) => {
          setSaisie(e.target.value);
          setErreur('');
        }}
        onFocus={(e: FocusEvent<HTMLInputElement>) => e.target.select()}
      />
      {erreur && (
        <p role="alert" className="signatures-erreur">
          {erreur}
        </p>
      )}
    </form>
  );
}

type Gestes = {
  onPlier: (pliee: boolean) => void;
  onRenommer: (nom: string) => Promise<unknown>;
  // Absents quand elle est déjà tout en haut, ou tout en bas.
  onMonter?: (() => void) | undefined;
  onDescendre?: (() => void) | undefined;
  onNouvelle: () => void;
  // Absent pour « Autres ».
  onSupprimer?: (() => void) | undefined;
  // Absent sur une boîte dont les libellés se règlent ailleurs.
  onLibelle?: (() => void) | undefined;
};

export function Section({
  s,
  pliee,
  nonLus,
  contient,
  autres,
  poignee,
  accueil,
  classe,
  children,
  ...gestes
}: Gestes & {
  s: SectionMail;
  // Peut être dépliée le temps d'un geste.
  pliee: boolean;
  // Des mails non lus dans ce que la section pliée cache.
  nonLus: boolean;
  // Nombre de libellés, montrés ou non.
  contient: number;
  // Le nom de la section qui les recueillerait.
  autres: string;
  poignee: HTMLAttributes<HTMLElement>;
  accueil: HTMLAttributes<HTMLElement>;
  classe?: string | undefined;
  children: ReactNode;
}) {
  const [renomme, setRenomme] = useState(false);
  const titre = `mails-section-${s.id}`;
  return (
    <div
      role="group"
      aria-labelledby={titre}
      data-section={s.id}
      className={`mails-section${classe ? ` ${classe}` : ''}`}
      {...accueil}
    >
      {renomme ? (
        <>
          <span id={titre} hidden>
            {s.nom}
          </span>
          <NomSection
            nom={s.nom}
            onValider={gestes.onRenommer}
            onFermer={() => setRenomme(false)}
          />
        </>
      ) : (
        <div className="mails-section-t" {...poignee}>
          <h2>
            <button
              type="button"
              aria-expanded={!pliee}
              title={s.nom}
              onClick={() => gestes.onPlier(!pliee)}
            >
              <Icon name="down" />
              <span id={titre}>{s.nom}</span>
              {nonLus && (
                <span className="mails-section-point">
                  <span className="sr-only">, des mails non lus</span>
                </span>
              )}
            </button>
          </h2>
          <Menu nom={`Régler la section ${s.nom}`} icone="points" classe="mails-reglage" droite>
            {(fermer) => (
              <Actions
                {...gestes}
                s={s}
                contient={contient}
                autres={autres}
                fermer={fermer}
                onRenommer={() => setRenomme(true)}
              />
            )}
          </Menu>
        </div>
      )}
      {children}
      {contient === 0 && !pliee && (
        <p className="mails-section-vide">Vide. Glissez-y un libellé.</p>
      )}
    </div>
  );
}

function Actions({
  s,
  contient,
  autres,
  fermer,
  onRenommer,
  onMonter,
  onDescendre,
  onNouvelle,
  onSupprimer,
  onLibelle,
}: Omit<Gestes, 'onRenommer' | 'onPlier'> & {
  s: SectionMail;
  contient: number;
  autres: string;
  fermer: () => void;
  onRenommer: () => void;
}) {
  const [confirmer, setConfirmer] = useState(false);
  const puis = (faire: () => void) => () => {
    fermer();
    faire();
  };
  if (confirmer && onSupprimer)
    return (
      <>
        <p className="mails-menu-t">
          {contient > 1
            ? `Ses ${pluriel(contient, 'libellé', 'libellés')} passent`
            : 'Son libellé passe'}{' '}
          dans «&nbsp;{autres}&nbsp;». Vos mails ne bougent pas.
        </p>
        <Choix icone="trash" onClick={puis(onSupprimer)}>
          Supprimer «&nbsp;{s.nom}&nbsp;»
        </Choix>
        {/* Le clavier part d'ici : un double appui sur Entrée ne supprime rien. */}
        <button type="button" className="mails-item" autoFocus onClick={fermer}>
          Garder
        </button>
      </>
    );
  return (
    <>
      {onLibelle && (
        <Choix icone="etiquette" onClick={puis(onLibelle)}>
          Nouveau libellé ici
        </Choix>
      )}
      <Choix icone="edit" onClick={puis(onRenommer)}>
        Renommer
      </Choix>
      {onMonter && (
        <Choix icone="monter" onClick={puis(onMonter)}>
          Monter
        </Choix>
      )}
      {onDescendre && (
        <Choix icone="descendre" onClick={puis(onDescendre)}>
          Descendre
        </Choix>
      )}
      <hr />
      <Choix icone="plus" onClick={puis(onNouvelle)}>
        Nouvelle section dessous
      </Choix>
      {onSupprimer && (
        <Choix icone="trash" onClick={contient > 0 ? () => setConfirmer(true) : puis(onSupprimer)}>
          Supprimer la section{contient > 0 && '…'}
        </Choix>
      )}
    </>
  );
}
