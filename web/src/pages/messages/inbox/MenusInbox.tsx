import { useId, useState } from 'react';
import type { SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { Choix, Menu } from '../Menu.js';
import { enTete } from '../textes.js';
import {
  aParis,
  apresPromesse,
  echeanceDuJour,
  ecart,
  jourDit,
  jourParis,
  jourPlus,
  retours,
} from './regles.js';

type Bouton = {
  classe?: string;
  droite?: boolean;
  mot?: string;
  contenu?: string;
  touche?: string;
};

// Une date tapée au clavier passe par des années à deux ou trois chiffres : on attend la vraie.
const lisible = (v: string) => /^2\d{3}-\d\d-\d\d$/.test(v);

export function ChoixJour({
  nom,
  min,
  onChoix,
}: {
  nom: string;
  min?: string;
  onChoix: (jour: string) => void;
}) {
  const id = useId();
  return (
    <div className="mails-menu-jour">
      <label htmlFor={id}>{nom}</label>
      <input
        id={id}
        type="date"
        min={min}
        onChange={(e) => {
          const v = e.target.value;
          if (lisible(v) && (!min || v >= min)) onChoix(v);
        }}
      />
    </div>
  );
}

// Sort l'entrée de la liste jusqu'à une date. Le même menu partout, mêmes choix, même place.
export function MenuAttente({
  nom = 'Mettre en attente',
  promise,
  onChoix,
  ...bouton
}: Bouton & {
  nom?: string;
  // Échéance de l'entrée, quand il n'y en a qu'une.
  promise?: string | null;
  onChoix: (retour: Date) => void;
}) {
  const maintenant = new Date();
  return (
    <Menu nom={nom} icone="clock" {...bouton}>
      {(fermer) => {
        const choisir = (d: Date) => {
          fermer();
          onChoix(d);
        };
        return (
          <>
            <p className="mails-menu-t">Sort de la liste et revient</p>
            {retours(maintenant).map((r) => (
              <Choix
                key={r.nom}
                onClick={() => choisir(r.date)}
                aide={
                  apresPromesse(r.date, promise ?? null) ? (
                    <span className="tard">
                      <Icon name="alerte" />
                      Après la date promise, {jourDit(promise!, maintenant)}
                    </span>
                  ) : (
                    r.aide
                  )
                }
              >
                {r.nom}
              </Choix>
            ))}
            <ChoixJour
              nom="À une date"
              min={jourPlus(maintenant, 1)}
              onChoix={(jour) => choisir(aParis(jour, 8))}
            />
          </>
        );
      }}
    </Menu>
  );
}

// Une tâche se crée sur place : son titre et sa date suffisent.
export function MenuTache({
  s,
  nom = 'En faire une tâche',
  onCreer,
  ...bouton
}: Bouton & {
  s: SujetVue;
  nom?: string;
  onCreer: (titre: string, echeance: string | null) => void;
}) {
  return (
    <Menu nom={nom} icone="tache" large {...bouton}>
      {(fermer) => (
        <FormTache
          s={s}
          onCreer={(titre, echeance) => {
            fermer();
            onCreer(titre, echeance);
          }}
        />
      )}
    </Menu>
  );
}
function FormTache({
  s,
  onCreer,
}: {
  s: SujetVue;
  onCreer: (titre: string, echeance: string | null) => void;
}) {
  const depart = s.tri?.echeance ?? s.echeance;
  const [titre, setTitre] = useState(s.titre);
  const [jour, setJour] = useState(depart ? jourParis(new Date(depart)) : '');
  const id = useId();
  return (
    <form
      className="inbox-tache"
      onSubmit={(e) => {
        e.preventDefault();
        if (titre.trim()) onCreer(titre.trim(), lisible(jour) ? echeanceDuJour(jour) : null);
      }}
    >
      <label htmlFor={`${id}-titre`}>{s.contact ? `Tâche pour ${s.contact.nom}` : 'Tâche'}</label>
      <input
        id={`${id}-titre`}
        className="input"
        value={titre}
        onChange={(e) => setTitre(e.target.value)}
      />
      <label htmlFor={`${id}-jour`}>
        Pour quand <small>(facultatif)</small>
      </label>
      <input
        id={`${id}-jour`}
        className="input"
        type="date"
        value={jour}
        onChange={(e) => setJour(e.target.value)}
      />
      <button type="submit" className="btn primary" disabled={!titre.trim()}>
        <Icon name="tache" />
        Créer la tâche
      </button>
    </form>
  );
}

export function MenuEcheance({
  echeance,
  nom = 'Changer l’échéance',
  onChoix,
  ...bouton
}: Bouton & {
  // undefined : plusieurs entrées, donc rien de coché.
  echeance?: string | null;
  nom?: string;
  onChoix: (echeance: string | null) => void;
}) {
  const maintenant = new Date();
  const n = echeance ? ecart(echeance, maintenant) : null;
  return (
    <Menu nom={nom} icone="cal" {...bouton}>
      {(fermer) => {
        const choisir = (v: string | null) => {
          fermer();
          onChoix(v);
        };
        return (
          <>
            {[0, 1, 2].map((jours) => {
              const iso = echeanceDuJour(jourPlus(maintenant, jours));
              return (
                <Choix key={jours} coche={n === jours} onClick={() => choisir(iso)}>
                  {enTete(jourDit(iso, maintenant))}
                </Choix>
              );
            })}
            <ChoixJour nom="À une date" onChoix={(jour) => choisir(echeanceDuJour(jour))} />
            {echeance !== null && (
              <Choix icone="x" onClick={() => choisir(null)}>
                Sans échéance
              </Choix>
            )}
          </>
        );
      }}
    </Menu>
  );
}
