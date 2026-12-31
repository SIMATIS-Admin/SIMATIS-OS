import { useCallback, useEffect, useState } from 'react';
import { fetchBilanRoutines, reconnecterClaude, type BilanRoutines } from './api.js';
import { heureLisible } from './pages/cockpit/outils.js';
import { jourParis } from './pages/taches/creneaux.js';

// Un blocage se lève sans prévenir (Mac réveillé, compte confirmé) : on le suit de près.
const RELECTURE_MS = 5 * 60_000;
const RELECTURE_BLOCAGE_MS = 30_000;
// La page de connexion se ferme sur le Mac au bout de 5 minutes ; un refus se lit, puis se réessaie.
const PAGE_OUVERTE_MS = 5 * 60_000;
const REFUS_MS = 30_000;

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
      return `Claude ne répond pas : ${routines} attend${s ? 'ent' : ''}. Nouvel essai toutes les 10 minutes.`;
    case 'mac':
      return `Le Mac ne répond ${quand ? `plus${quand}` : 'pas'} : ${routines} partir${s ? 'ont' : 'a'} à son réveil.`;
  }
}

// L'état du Mac et de Claude quand rien n'attend : ce qui se passera au prochain passage.
export function texteEtat({ etat, claude }: BilanRoutines['poste']): string {
  if (etat === 'jamais')
    return "L'exécuteur n'a jamais tourné sur le Mac : les routines sont demandées mais personne ne les lance.";
  if (etat === 'muet')
    return 'Le Mac ne répond pas : les prochaines routines partiront à son réveil.';
  switch (claude) {
    case 'ok':
      return 'Le Mac et Claude répondent.';
    case 'deconnecte':
      return 'Claude est déconnecté : les prochaines routines attendront.';
    case 'limite':
      return 'Limite d’usage de Claude atteinte : les prochaines routines attendront.';
    case 'reseau':
      return 'Claude ne répond pas : les prochaines routines attendront.';
  }
}

const SUITE_NOTES = {
  github:
    'L’envoi vers GitHub échoue, nouvel essai toutes les 5 minutes. Si cela dure, demandez à Claude de regarder.',
  conflit:
    'Une même note a changé sur deux postes : demandez à Claude de réunir les deux versions.',
  dossier: 'Un autre travail bloque le dossier : demandez à Claude de regarder.',
};

// Les notes qui restent sur le Mac au lieu de partir sur GitHub. Rien en retard : rien à dire.
export function texteNotes({ notes, jour }: BilanRoutines): string | null {
  if (!notes) return null;
  const s = notes.nombre > 1;
  if (notes.raison === 'suppressions')
    return `Second cerveau : ${notes.nombre} notes ont disparu du dossier${depuis(notes.depuis, jour)}, rien n’a été effacé sur GitHub. Demandez à Claude de les remettre, ou de confirmer leur suppression.`;
  if (notes.raison === 'volume')
    return s
      ? `Second cerveau : ${notes.nombre} fichiers dépassent 100 Mo et ne peuvent pas partir sur GitHub. Rangez-les plutôt dans kDrive.`
      : 'Second cerveau : 1 fichier dépasse 100 Mo et ne peut pas partir sur GitHub. Rangez-le plutôt dans kDrive.';
  const attente = `${notes.nombre} note${s ? 's attendent d’être envoyées' : ' attend d’être envoyée'}`;
  return `Second cerveau : ${attente}${depuis(notes.depuis, jour)}. ${SUITE_NOTES[notes.raison]}`;
}

export const texteEchecs = (n: number) => `${n} routine${n > 1 ? 's' : ''} en échec aujourd’hui.`;

type Clic = { ouverte: boolean; texte: string; pour: string; le: number };
const perime = (c: Clic) => Date.now() - c.le >= (c.ouverte ? PAGE_OUVERTE_MS : REFUS_MS);

export type AlerteRoutines = { texte: string; action?: string; agir?: () => void };

// Le bilan du jour, tenu à jour, et l'alerte à montrer quand les routines sont bloquées.
export function useBilanRoutines(slug: string): {
  bilan: BilanRoutines | null;
  alerte: AlerteRoutines | null;
  relire: () => void;
} {
  const [bilan, setBilan] = useState<BilanRoutines | null>(null);
  // Suite du clic « Reconnecter Claude » : la page est ouverte, ou la raison du refus. Elle ne vaut
  // que pour la déconnexion en cours, reconnue à son début.
  const [clic, setClic] = useState<Clic | null>(null);
  const [lecture, setLecture] = useState(0);
  const relire = useCallback(() => setLecture((n) => n + 1), []);
  const bloque = !!bilan?.blocage;
  const debut = bilan?.blocage?.depuis ?? '';

  useEffect(() => {
    let actif = true;
    const lire = async () => {
      try {
        const recu = await fetchBilanRoutines(slug);
        if (!actif) return;
        setBilan(recu ?? null);
        setClic((c) => (c && perime(c) ? null : c));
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
  }, [slug, bloque, lecture]);

  const reconnecter = useCallback(() => {
    reconnecterClaude(slug).then(
      () =>
        setClic({
          pour: debut,
          le: Date.now(),
          ouverte: true,
          texte:
            'La page de connexion s’ouvre sur le Mac : confirmez-y votre compte Claude. Les routines partiront ensuite toutes seules.',
        }),
      (e: unknown) =>
        setClic({
          pour: debut,
          le: Date.now(),
          ouverte: false,
          texte: e instanceof Error ? e.message : String(e),
        }),
    );
  }, [slug, debut]);

  const texte = bilan && texteBlocage(bilan);
  if (!texte) return { bilan, alerte: null, relire };
  if (bilan.blocage?.type !== 'deconnecte') return { bilan, alerte: { texte }, relire };
  const suite = clic?.pour === debut ? clic : null;
  return {
    bilan,
    relire,
    alerte: {
      texte: suite?.texte ?? texte,
      action: suite?.ouverte ? 'Rouvrir la page' : 'Reconnecter Claude',
      agir: reconnecter,
    },
  };
}
