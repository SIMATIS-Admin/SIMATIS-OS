import { useState } from 'react';
import type { SujetVue, TypeSujet } from '../../../api.js';
import { corrigerSujet, type Correction } from '../../../inbox.js';
import { enTete } from '../textes.js';
import { ChercherClient, clientDe } from './ChercherClient.js';
import { Champ } from './CompteRendu.js';
import { nommee } from './regles.js';
import type { Entrees } from './useEntrees.js';

const NATURES: [Exclude<TypeSujet, 'a_valider'>, string][] = [
  ['mail_a_repondre', 'Message à répondre'],
  ['brouillon_non_envoye', 'Brouillon non envoyé'],
  ['compte_rendu', 'Compte rendu à écrire'],
  ['devis', 'Devis à produire'],
  ['diagnostic', 'Diagnostic à produire'],
  ['autre', 'Note'],
];

// Ce que Claude a mal lu se corrige ici, d'un coup.
export function Corriger({
  s,
  agir,
  onFini,
}: {
  s: SujetVue;
  agir: Entrees['agir'];
  onFini: () => void;
}) {
  const [titre, setTitre] = useState(s.titre);
  const [type, setType] = useState(s.type);
  const avant = clientDe(s);
  const [client, setClient] = useState(avant);
  const [occupe, setOccupe] = useState(false);

  const enregistrer = async () => {
    const c: Correction = {};
    if (titre.trim() !== s.titre) c.titre = titre.trim();
    if (type !== s.type && type !== 'a_valider') c.type = type;
    if (client?.id !== avant?.id) {
      if (client?.genre === 'contact') c.contactId = client.id;
      else {
        c.contactId = null;
        c.entrepriseId = client?.id ?? null;
      }
    }
    if (Object.keys(c).length === 0) return onFini();
    setOccupe(true);
    const fait = await agir({
      faire: async () => {
        await corrigerSujet(s, c);
        return { texte: `${enTete(nommee(s))} : entrée corrigée.` };
      },
    });
    setOccupe(false);
    if (fait) onFini();
  };
  return (
    <form
      className="inbox-corriger"
      role="group"
      aria-label="Corriger cette entrée"
      onSubmit={(e) => {
        e.preventDefault();
        if (titre.trim() && !occupe) void enregistrer();
      }}
    >
      <Champ nom="Titre">
        {(id) => (
          <input
            id={id}
            className="input"
            autoFocus
            value={titre}
            onChange={(e) => setTitre(e.target.value)}
          />
        )}
      </Champ>
      <Champ nom="Nature">
        {(id) => (
          <select
            id={id}
            className="input"
            value={type}
            onChange={(e) => setType(e.target.value as TypeSujet)}
          >
            {NATURES.map(([v, nom]) => (
              <option key={v} value={v}>
                {nom}
              </option>
            ))}
          </select>
        )}
      </Champ>
      <ChercherClient slug={s.instance.slug} nom="Client" choix={client} onChoix={setClient} />
      <div className="inbox-corriger-a">
        <button type="submit" className="btn primary" disabled={!titre.trim() || occupe}>
          C’est bon
        </button>
        <button type="button" className="btn ghost" onClick={onFini}>
          Annuler
        </button>
      </div>
    </form>
  );
}
