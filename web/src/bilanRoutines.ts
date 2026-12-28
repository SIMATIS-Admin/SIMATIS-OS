import { useCallback, useEffect, useState } from 'react';
import { fetchBilanRoutines, reconnecterClaude, type BilanRoutines } from './api.js';
import { heureLisible } from './pages/cockpit/outils.js';
import { jourParis } from './pages/taches/creneaux.js';

// Un blocage se lève sans prévenir (Mac réveillé, compte confirmé) : on le suit de près.
const RELECTURE_MS = 5 * 60_000;
const RELECTURE_BLOCAGE_MS = 30_000;

const depuis = (instant: string | null, jour: string) => {
  if (!instant) return '';
  if (jourParis(instant) === jour) return ` depuis ${heureLisible(instant)}`;
  const date = new Date(instant).toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    day: 'numeric',
    month: 'long',
  });
  return ` depuis le ${date}`;
};

// Ce qui empêche les routines d'avancer, en une phrase. Sans blocage : rien.
export function texteBlocage({ blocage, enAttente: n, jour }: BilanRoutines): string | null {
  if (!blocage) return null;
  const s = n > 1;
  const routines = `${n} routine${s ? 's' : ''}`;
  const quand = depuis(blocage.depuis, jour);
  switch (blocage.type) {
    case 'deconnecte':
      return `Claude est déconnecté${quand} : ${n ? `${routines} attend${s ? 'ent' : ''}` : 'les prochaines routines attendront'}.`;
    case 'limite':
      return `Limite d’usage de Claude atteinte : ${routines} attend${s ? 'ent' : ''} et partir${s ? 'ont toutes seules' : 'a toute seule'}.`;
    case 'reseau':
      return `Le Mac n’arrive pas à joindre Claude : ${routines} attend${s ? 'ent' : ''}. Nouvel essai toutes les 10 minutes.`;
    case 'mac':
      return `Le Mac ne répond ${quand ? `plus${quand}` : 'pas'} : ${routines} partir${s ? 'ont' : 'a'} à son réveil.`;
  }
}

export const texteEchecs = (n: number) => `${n} routine${n > 1 ? 's' : ''} en échec aujourd’hui.`;

export type AlerteRoutines = { texte: string; action?: string; agir?: () => void };

// Le bilan du jour, tenu à jour, et l'alerte à montrer quand les routines sont bloquées.
export function useBilanRoutines(slug: string): {
  bilan: BilanRoutines | null;
  alerte: AlerteRoutines | null;
} {
  const [bilan, setBilan] = useState<BilanRoutines | null>(null);
  // Suite du clic « Reconnecter Claude » : la page est ouverte, ou la raison du refus. Elle ne vaut
  // que pour la déconnexion en cours, reconnue à son début.
  const [clic, setClic] = useState<{ ouverte: boolean; texte: string; pour: string } | null>(null);
  const bloque = !!bilan?.blocage;
  const debut = bilan?.blocage?.depuis ?? '';

  useEffect(() => {
    let actif = true;
    const lire = async () => {
      try {
        const recu = await fetchBilanRoutines(slug);
        if (actif) setBilan(recu ?? null);
      } catch {
        // Un bilan illisible ne cache rien du reste de l'écran : on garde le dernier connu.
      }
    };
    void lire();
    const timer = setInterval(() => void lire(), bloque ? RELECTURE_BLOCAGE_MS : RELECTURE_MS);
    return () => {
      actif = false;
      clearInterval(timer);
    };
  }, [slug, bloque]);

  const reconnecter = useCallback(() => {
    reconnecterClaude(slug).then(
      () =>
        setClic({
          pour: debut,
          ouverte: true,
          texte:
            'La page de connexion s’ouvre sur le Mac : confirmez-y votre compte Claude. Les routines partiront ensuite toutes seules.',
        }),
      (e: unknown) =>
        setClic({ pour: debut, ouverte: false, texte: e instanceof Error ? e.message : String(e) }),
    );
  }, [slug, debut]);

  const texte = bilan && texteBlocage(bilan);
  if (!texte) return { bilan, alerte: null };
  if (bilan.blocage?.type !== 'deconnecte') return { bilan, alerte: { texte } };
  const suite = clic?.pour === debut ? clic : null;
  return {
    bilan,
    alerte: {
      texte: suite?.texte ?? texte,
      action: suite?.ouverte ? 'Rouvrir la page' : 'Reconnecter Claude',
      agir: reconnecter,
    },
  };
}
