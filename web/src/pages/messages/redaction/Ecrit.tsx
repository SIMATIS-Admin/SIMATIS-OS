import { useState } from 'react';
import { ApiError } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { trancherEnvoi, type RedactionMail } from '../../../messages.js';
import { CorpsHtml } from '../Corps.js';
import { nomDe, quandLong } from '../textes.js';
import { estDouteux, estProgramme } from './useEnvois.js';

const SANS_IMAGE: Record<string, string> = {};

// Un mail écrit dans l'OS qui ne se modifie plus : il part, il est parti, ou l'OS n'en est pas sûr.
export function Ecrit({
  slug,
  r,
  onModifier,
  onChange,
}: {
  slug: string;
  r: RedactionMail;
  onModifier: (r: RedactionMail) => void;
  onChange: (r: RedactionMail) => void;
}) {
  const [erreur, setErreur] = useState('');
  const trancher = async (parti: boolean) => {
    setErreur('');
    try {
      const v = await trancherEnvoi(slug, r.id, parti);
      onChange(v);
    } catch (e) {
      setErreur(e instanceof ApiError ? e.message : 'Votre réponse n’a pas été notée. Réessayez.');
    }
  };
  const programme = estProgramme(r);
  const doute = r.etat === 'a_verifier';
  const etat = programme
    ? `Partira ${quandLong(r.envoyerLe!)}`
    : r.etat === 'envoye'
      ? 'Envoyé'
      : doute
        ? 'À vérifier'
        : 'Envoi en cours';
  return (
    <article className={`mails-message mails-ecrit-ici`}>
      <header>
        <span className="mails-avatar moi" aria-hidden="true">
          <Icon name={programme ? 'clock' : 'send'} />
        </span>
        <span className="mails-entete">
          <b>Moi</b> <small>à {[...r.a, ...r.cc].map(nomDe).join(', ')}</small>
        </span>
        <span className="mails-note">{etat}</span>
      </header>
      <div className="mails-corps">
        {estDouteux(r) && (
          <div className="mails-refus" role="alert">
            <Icon name="alerte" />
            <div>
              <p>
                {r.erreur ?? 'L’OS ne sait pas si ce mail est parti.'}
                {doute && ' Regardez dans vos mails envoyés, puis dites-le ici.'}
              </p>
              <p>
                <button type="button" className="btn sm" onClick={() => void trancher(true)}>
                  {doute ? 'Il est parti' : 'Compris'}
                </button>{' '}
                {doute && (
                  <button type="button" className="btn sm" onClick={() => void trancher(false)}>
                    Il n’est pas parti, le reprendre
                  </button>
                )}
              </p>
            </div>
          </div>
        )}
        {erreur && (
          <p role="alert" className="mails-erreur">
            {erreur}
          </p>
        )}
        <CorpsHtml html={r.corps} integrees={SANS_IMAGE} distantes={false} />
        {programme && (
          <button type="button" className="btn sm" onClick={() => onModifier(r)}>
            <Icon name="edit" />
            Modifier avant l’envoi
          </button>
        )}
      </div>
    </article>
  );
}
