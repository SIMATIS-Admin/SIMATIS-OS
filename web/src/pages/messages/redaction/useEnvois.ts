import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, fetchSignatures, type SignatureProspection } from '../../../api.js';
import {
  annulerEnvoi,
  creerRedaction,
  fetchRedaction,
  fetchRedactions,
  retirerSiVide,
  supprimerRedaction,
  type RedactionMail,
} from '../../../messages.js';
import type { Fait } from '../Annonce.js';
import { adresseMail } from '../onglets.js';
import { nomDe, quandLong } from '../textes.js';
import type { Boite } from '../useBoite.js';
import { gardienDe } from './gardien.js';
import { sansContenu } from './useRedaction.js';

// Au-delà, ce n'est plus le temps d'annuler : c'est un envoi programmé.
const IMMINENT = 20_000;
const SECONDE = 1_000;
// Le serveur continue seul : on arrête seulement de l'attendre.
const PATIENCE = 90_000;
// Le temps que le dernier texte écrit soit gardé, ou le brouillon vide retiré.
const APRES_DEPART = 600;

export const estProgramme = (r: RedactionMail) =>
  r.etat === 'a_envoyer' &&
  r.envoyerLe !== null &&
  new Date(r.envoyerLe).getTime() - Date.now() > IMMINENT;
export const seModifie = (r: RedactionMail) => r.etat === 'brouillon' || r.etat === 'echec';
// Parti ou non, le pilote doit le savoir.
export const estDouteux = (r: RedactionMail) =>
  r.etat === 'a_verifier' || (r.etat === 'envoye' && r.erreur !== null);
const pourQui = (r: RedactionMail) => (r.a[0] ? ` à ${nomDe(r.a[0])}` : '');
const du = (r: RedactionMail) => (r.envoyerLe ? new Date(r.envoyerLe).getTime() : 0);

// Une suppression annoncée n'a lieu qu'à la fin de l'annonce : `fini` la fait pour de bon.
type Annoncee = Fait & { fini?: () => void };

export type Taille = 'normale' | 'reduite' | 'grande';
export type Envois = ReturnType<typeof useEnvois>;

const AUCUNE: SignatureProspection[] = [];

// Tout ce qui s'écrit dans l'OS, dans chacune des boîtes affichées : la fenêtre d'un nouveau mail, ce
// qui part, ce qui attend.
export function useEnvois(slug: string, boite: Boite, actif: boolean) {
  const [signatures, setSignatures] = useState<Record<string, SignatureProspection[]>>({});
  const [lus, setLus] = useState<RedactionMail[]>([]);
  const [jetes, setJetes] = useState<string[]>([]);
  // Refermés sans rien écrire : cachés aussi, sauf si un autre écran y a écrit.
  const [vides, setVides] = useState<string[]>([]);
  const [fenetre, setFenetre] = useState<RedactionMail | null>(null);
  // Le mail de la fenêtre qui vient de changer de boîte.
  const [passee, setPassee] = useState<string | null>(null);
  const [taille, setTaille] = useState<Taille>('normale');
  const [reprise, setReprise] = useState<RedactionMail | null>(null);
  const [partants, setPartants] = useState<RedactionMail[]>([]);
  const [annonce, setAnnonce] = useState<Annoncee | null>(null);
  const [, setTic] = useState(0);
  const affichee = useRef<Annoncee | null>(null);
  // Heure de la dernière chose annoncée ici : la touche Z annule la plus récente, envoi ou geste.
  const le = useRef(0);
  const { actualiser, relever, tour } = boite;
  const noms = boite.toutes.map((b) => b.slug).join(' ');

  const annoncer = useCallback((a: Annoncee | null) => {
    const avant = affichee.current;
    affichee.current = a;
    le.current = Date.now();
    setAnnonce(a);
    avant?.fini?.();
  }, []);
  // Quitter l'écran vaut accord : ce qui a été supprimé l'est.
  useEffect(() => () => affichee.current?.fini?.(), []);

  useEffect(() => {
    if (!actif) return;
    for (const b of noms.split(' '))
      fetchSignatures(b).then(
        (s) => setSignatures((avant) => ({ ...avant, [b]: s })),
        () => undefined,
      );
  }, [noms, actif]);
  useEffect(() => {
    if (!actif) return;
    let actuel = true;
    for (const b of noms.split(' '))
      fetchRedactions(b).then(
        (siens) =>
          actuel &&
          setLus((avant) =>
            // Les plus récents d'abord, comme chacune les rend.
            [...siens, ...avant.filter((r) => r.boite !== b)].sort((x, y) =>
              y.modifieLe.localeCompare(x.modifieLe),
            ),
          ),
        () => undefined,
      );
    return () => {
      actuel = false;
    };
  }, [noms, actif, tour]);

  const relireBientot = useCallback(
    () => void window.setTimeout(() => void actualiser(), APRES_DEPART),
    [actualiser],
  );
  const reprendre = useCallback(
    (r: RedactionMail) => {
      setPassee(null);
      setJetes((j) => j.filter((id) => id !== r.id));
      setVides((v) => v.filter((id) => id !== r.id));
      if (!r.conversation) {
        setTaille('normale');
        // Déjà ouverte : elle a un texte plus récent que la liste.
        return setFenetre((f) => (f?.id === r.id && f.etat === r.etat ? f : r));
      }
      setReprise(r);
      location.hash = adresseMail(slug, r.conversation, r.boite);
    },
    [slug],
  );
  const annuler = useCallback(
    async (r: RedactionMail): Promise<void> => {
      setPartants((p) => p.filter((x) => x.id !== r.id));
      try {
        reprendre(await annulerEnvoi(r.boite, r.id));
        annoncer(null);
      } catch (e) {
        annoncer({
          texte: '',
          refus: e instanceof ApiError ? e.message : 'L’envoi n’a pas pu être annulé.',
        });
      }
      void actualiser();
    },
    [reprendre, annoncer, actualiser],
  );

  /* ---------- Ce qui part ---------- */
  const partie = (r: RedactionMail) => {
    setFenetre((f) => (f?.id === r.id ? null : f));
    if (estProgramme(r))
      annoncer({ texte: `Partira ${quandLong(r.envoyerLe!)}`, annuler: () => annuler(r) });
    else {
      annoncer(null);
      setPartants((p) => [...p, r]);
    }
    void actualiser();
  };
  const demandes = useRef(new Set<string>());
  const suivre = useCallback(
    async (r: RedactionMail) => {
      if (demandes.current.has(r.id)) return;
      demandes.current.add(r.id);
      const fin = (a: Annoncee | null) => {
        setPartants((p) => p.filter((x) => x.id !== r.id));
        if (a) annoncer(a);
      };
      try {
        const etat = await fetchRedaction(r.boite, r.id).then(
          (x) => x,
          (e: unknown) => {
            // Déjà arrivé dans la copie : l'OS n'a plus besoin de sa version.
            if (e instanceof ApiError && e.status === 404) return { ...r, etat: 'envoye' as const };
            throw e;
          },
        );
        if (etat.etat === 'envoye') {
          fin(etat.erreur ? { texte: '', refus: etat.erreur } : { texte: 'Mail envoyé' });
          await relever(r.boite).catch(() => actualiser());
        } else if (etat.erreur && etat.etat !== 'a_envoyer') {
          const parti = etat.etat === 'a_verifier' ? 'peut-être pas parti' : 'pas parti';
          fin({ texte: '', refus: `Votre mail${pourQui(r)} n’est ${parti}. ${etat.erreur}` });
          await actualiser();
        } else if (etat.etat === 'brouillon') fin(null);
        else if (Date.now() - du(r) > PATIENCE)
          fin({ texte: 'L’envoi prend du temps, il continue tout seul.' });
      } catch {
        if (Date.now() - du(r) > PATIENCE) fin(null);
      } finally {
        demandes.current.delete(r.id);
      }
    },
    [annoncer, relever, actualiser],
  );
  useEffect(() => {
    if (partants.length === 0) return;
    const minuteur = window.setInterval(() => {
      setTic((n) => n + 1);
      for (const r of partants) if (du(r) <= Date.now()) void suivre(r);
    }, SECONDE);
    return () => window.clearInterval(minuteur);
  }, [partants, suivre]);

  const dernier = partants.at(-1);
  const reste = dernier ? Math.ceil((du(dernier) - Date.now()) / SECONDE) : 0;
  const envoi: Fait | null = dernier
    ? reste > 0
      ? {
          texte: 'Envoi',
          compte: `dans ${reste} s`,
          tenir: true,
          annuler: () => annuler(dernier),
        }
      : { texte: 'Envoi en cours', tenir: true }
    : null;
  const fait = annonce?.refus ? annonce : (envoi ?? annonce);

  /* ---------- Écrire, reprendre, jeter ---------- */
  const nouveau = async (depuis = slug) => {
    try {
      setFenetre(await creerRedaction(depuis, 'nouveau'));
      setTaille('normale');
    } catch {
      annoncer({ texte: '', refus: 'Le nouveau mail ne s’ouvre pas. Réessayez dans un instant.' });
    }
  };
  const oublier = (faire: Promise<unknown>) => faire.catch(() => undefined).then(actualiser);
  const jeter = (r: RedactionMail) => {
    setFenetre((f) => (f?.id === r.id ? null : f));
    if (sansContenu(r)) {
      setVides((v) => [...v, r.id]);
      return void oublier(retirerSiVide(r.boite, r.id));
    }
    setJetes((j) => [...j, r.id]);
    annoncer({
      texte: 'Brouillon supprimé',
      fini: () => void oublier(supprimerRedaction(r.boite, r.id)),
      annuler: () => {
        // La dernière frappe n'était peut-être pas encore gardée.
        const { a, cc, cci, objet, corps, citation, signature } = r;
        const gardien = gardienDe(r.boite, r.id);
        gardien.voir(r.modifieLe);
        const texte = r.claude ? {} : { corps };
        gardien.noter({ a, cc, cci, objet, ...texte, citation, signature });
        reprendre(r);
        return Promise.resolve();
      },
    });
  };
  const passer = (avant: RedactionMail, r: RedactionMail) => {
    setPassee(r.id);
    setFenetre((f) => (f?.id === avant.id ? r : f));
    setLus((l) => [r, ...l.filter((x) => x.id !== avant.id)]);
    void actualiser();
  };
  const fermerFenetre = (r: RedactionMail) => {
    setFenetre(null);
    if (sansContenu(r)) setVides((v) => [...v, r.id]);
    else setLus((l) => [r, ...l.filter((x) => x.id !== r.id)]);
    relireBientot();
  };

  const jete = (r: RedactionMail) =>
    jetes.includes(r.id) || (vides.includes(r.id) && sansContenu(r));

  return {
    signatures: (b: string) => signatures[b] ?? AUCUNE,
    setSignatures: (b: string, s: SignatureProspection[]) =>
      setSignatures((avant) => ({ ...avant, [b]: s })),
    // Sans ce qui vient d'être jeté ni ce qui part à l'instant.
    ecrits: lus.filter(
      (r) =>
        !jete(r) &&
        !partants.some((p) => p.id === r.id) &&
        (seModifie(r) || estDouteux(r) || estProgramme(r)),
    ),
    jete,
    fenetre,
    passee,
    passer,
    taille,
    setTaille,
    reprise,
    repris: useCallback(() => setReprise(null), []),
    fait,
    le,
    nouveau,
    reprendre,
    partie,
    jeter,
    fermerFenetre,
    relireBientot,
    annuler,
    // Revient sur ce qui est annoncé.
    revenir: () => {
      const { current } = affichee;
      if (envoi?.annuler && !annonce?.refus) return void envoi.annuler();
      if (!current?.annuler) return;
      affichee.current = null;
      setAnnonce(null);
      void current.annuler();
    },
    fini: useCallback(() => annoncer(null), [annoncer]),
  };
}
