import { useEffect, useState } from 'react';
import { fetchPageMails, type LigneMail } from '../messages.js';
import { aUneCopie } from '../pages/messages/copie.js';

const PREMIERS = 4;
type Trouves = { mot: string; lignes: LigneMail[] };

// Mails qui parlent du mot cherché ; null sans boîte copiée, où rien n'est demandé.
export function useMailsTrouves(slug: string, mot: string, actif: boolean): Trouves | null {
  const [trouves, setTrouves] = useState<Trouves | null>(null);
  useEffect(() => {
    if (!actif || mot.length < 2) return setTrouves(null);
    let vivant = true;
    const chercher = async () => {
      if (!(await aUneCopie(slug)) || !vivant) return null;
      const page = await fetchPageMails(slug, { vue: 'boite', q: mot });
      return {
        mot,
        lignes: [...page.revenues, ...page.aRepondre, ...page.lignes].slice(0, PREMIERS),
      };
    };
    const minuteur = window.setTimeout(() => {
      chercher().then(
        (t) => vivant && setTrouves(t),
        // Les fiches répondent sans les mails.
        () => vivant && setTrouves(null),
      );
    }, 150);
    return () => {
      vivant = false;
      window.clearTimeout(minuteur);
    };
  }, [slug, mot, actif]);
  return trouves;
}
