import { useEffect, useState } from 'react';
import { fetchFilMail } from '../../messages.js';
import { adresseMail, adresseOnglet } from './onglets.js';
import './messages.css';

// Les fiches, l'Inbox et les routines mènent à un fil : l'écran, lui, ouvre une conversation.
export function VersFil({ slug, cle }: { slug: string; cle: string }) {
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    let actuel = true;
    fetchFilMail(slug, cle).then(
      // À la place de cette adresse : Retour ramène d'où l'on vient.
      ({ id }) => actuel && location.replace(adresseMail(slug, id)),
      (e: unknown) => actuel && setErreur(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      actuel = false;
    };
  }, [slug, cle]);
  return erreur === null ? (
    <p className="empty" role="status">
      Ouverture du mail…
    </p>
  ) : (
    <div className="messages-vide" role="alert">
      <h2>{erreur}</h2>
      <a className="btn" href={adresseOnglet(slug, 'mails')}>
        Voir mes mails
      </a>
    </div>
  );
}
