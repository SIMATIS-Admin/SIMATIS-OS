import { useState } from 'react';
import { attribuerReunionSujet } from '../../../api.js';
import { enTete } from '../textes.js';
import { ChercherClient, clientDe } from './ChercherClient.js';
import { DejaFait, Pied, Principal, useDecision } from './Pied.js';
import { nommee } from './regles.js';

// Une réunion enregistrée : avec qui elle a eu lieu. `seule` : c'est toute la décision ; sinon le
// compte rendu vient dessous, avec son propre pied.
export function Reunion({ seule = false }: { seule?: boolean }) {
  const { s, agir, occupe } = useDecision();
  const reunion = s.reunion!;
  const relie = clientDe(s);
  const [choix, setChoix] = useState(relie);
  const [critique, setCritique] = useState(reunion.critique);
  const change = choix?.id !== relie?.id || critique !== reunion.critique;

  const relier = () =>
    void agir({
      faire: async () => {
        await attribuerReunionSujet(s.instance.slug, s.id, {
          contactId: choix?.genre === 'contact' ? choix.id : null,
          entrepriseId: choix?.genre === 'entreprise' ? choix.id : null,
          critique,
        });
        return {
          texte: choix
            ? `Réunion reliée à ${choix.nom}.`
            : `${enTete(nommee(s))} : réunion mise à jour.`,
        };
      },
    });
  return (
    <>
      {reunion.dejaRelie && (
        <p className="inbox-info">
          <span>Son compte rendu est déjà rangé : cette entrée ne sert sans doute plus.</span>
        </p>
      )}
      {reunion.participants.length > 0 && (
        <p className="inbox-aide">Participants : {reunion.participants.join(', ')}</p>
      )}
      <ChercherClient
        slug={s.instance.slug}
        nom="Avec qui était cette réunion ?"
        choix={choix}
        onChoix={setChoix}
      />
      <label className="inbox-coche">
        <input type="checkbox" checked={critique} onChange={() => setCritique(!critique)} />
        <span>
          Garder la transcription complète
          <small>
            {reunion.transcriptStocke ? 'Elle est déjà gardée' : 'Pour une réunion importante'}
          </small>
        </span>
      </label>
      {!seule && change && (
        <button type="button" className="btn sm" disabled={occupe} onClick={relier}>
          Relier la réunion
        </button>
      )}
      {seule && (
        <Pied>
          {change || !relie ? (
            <>
              <Principal icone="check" disabled={!change} onClick={relier}>
                Relier la réunion
              </Principal>
              <DejaFait />
            </>
          ) : (
            <DejaFait principal />
          )}
        </Pied>
      )}
    </>
  );
}
