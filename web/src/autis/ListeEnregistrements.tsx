import type { BibliothequeAutis } from './bibliotheque.js';
import { ChampNom } from './ChampNom.js';
import {
  contexteNote,
  dureeLisible,
  dureeNote,
  etatNote,
  nomAffiche,
  nomAutomatique,
} from './classement.js';
import { TYPE_NOTE } from './dossiers.js';
import type { Ancre } from './Fenetre.js';
import { Icone } from './Icone.js';
import type { Brouillon } from './types.js';

export function ListeEnregistrements({
  b,
  notes,
  cheminDe,
  occupe,
  glissable,
  renomme,
  setRenomme,
  nomRefuse,
  setNomRefuse,
  choix,
  cocher,
  ouvrir,
  ranger,
  menu,
}: {
  b: BibliothequeAutis;
  notes: Brouillon[];
  /** Emplacement à rappeler sur la ligne quand la liste mélange les dossiers. */
  cheminDe?: (n: Brouillon) => string;
  occupe: boolean;
  glissable: boolean;
  renomme: string | null;
  setRenomme: (id: string, ouvert: boolean, clavier?: boolean) => void;
  nomRefuse: { id: string; nom: string } | null;
  setNomRefuse: (id: string, nom: string, erreur: string) => void;
  /** Présent pendant une sélection : les lignes se cochent au lieu de s’ouvrir. */
  choix: Set<string> | null;
  cocher: (id: string) => void;
  ouvrir: (id: string) => void;
  ranger: (n: Brouillon, ancre: Ancre) => void;
  menu: (n: Brouillon, ancre: Ancre) => void;
}) {
  return (
    <ul className="autis-liste">
      {notes.map((n) => {
        const nom = nomAffiche(n);
        // Une capture ou un conflit se termine d’abord : le serveur refuserait le rangement.
        const fige = occupe || !b.connecte || !!n.capture || !!n.conflit;
        const etat = etatNote(n);
        const duree = dureeNote(n);
        // Un nom automatique donne déjà la date.
        const details = [
          nomAutomatique(n) ? duree && dureeLisible(duree) : contexteNote(n),
          cheminDe?.(n),
        ].filter(Boolean);
        const extrait = (
          <span className="autis-extrait">
            {n.texte || (etat ? 'Le texte arrive.' : 'Aucun texte pour le moment.')}
          </span>
        );
        if (renomme === n.id)
          return (
            <li key={n.id} className="autis-ligne" data-ligne={n.id}>
              <ChampNom
                etiquette="Nom de l’enregistrement"
                initial={n.titre}
                brouillon={nomRefuse?.id === n.id ? nomRefuse.nom : undefined}
                perdu={(nom, erreur) => setNomRefuse(n.id, nom, erreur)}
                enregistrer={(titre) => b.renommer(n.id, titre)}
                fermer={(clavier) => setRenomme(n.id, false, clavier)}
              />
              {extrait}
            </li>
          );
        const texte = (
          <>
            <span className="autis-ligne-nom">{nom}</span>
            {(!!details.length || etat) && (
              <span className="autis-ligne-meta">
                {details.join(' · ')}
                {!!details.length && etat ? ' · ' : ''}
                {etat && <span className="autis-ligne-etat">{etat}</span>}
              </span>
            )}
          </>
        );
        if (choix)
          return (
            <li key={n.id} data-ligne={n.id}>
              <label className={`autis-ligne autis-ligne-choix ${choix.has(n.id) ? 'cochee' : ''}`}>
                <input
                  type="checkbox"
                  aria-label={`Sélectionner ${nom}`}
                  checked={choix.has(n.id)}
                  disabled={fige}
                  onChange={() => cocher(n.id)}
                />
                <span>{texte}</span>
                {extrait}
              </label>
            </li>
          );
        return (
          <li
            key={n.id}
            className="autis-ligne"
            data-ligne={n.id}
            draggable={glissable && !fige}
            onDragStart={(e) => {
              e.dataTransfer.setData(TYPE_NOTE, n.id);
              e.dataTransfer.effectAllowed = 'move';
            }}
          >
            <button className="autis-nu autis-ouvrir" onClick={() => ouvrir(n.id)}>
              <span>{texte}</span>
              {extrait}
            </button>
            <div className="autis-gestes">
              <button
                className="autis-nu"
                data-geste="renommer"
                aria-label={`Renommer ${nom}`}
                title="Renommer"
                disabled={fige}
                onClick={() => setRenomme(n.id, true)}
              >
                <Icone nom="crayon" />
                <span>Renommer</span>
              </button>
              <button
                className="autis-nu"
                aria-label={`Ranger ${nom}`}
                title="Ranger"
                disabled={fige}
                onClick={(e) => ranger(n, e.currentTarget.getBoundingClientRect())}
              >
                <Icone nom="dossier" />
                <span>Ranger</span>
              </button>
              <button
                className="autis-nu autis-carre"
                aria-label={`Autres actions pour ${nom}`}
                title="Autres actions"
                disabled={fige}
                onClick={(e) => menu(n, e.currentTarget.getBoundingClientRect())}
              >
                <Icone nom="menu" />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
