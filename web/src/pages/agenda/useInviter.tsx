import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchDepart, fetchPeriode, type SourceInvitation } from '../../agenda.js';
import { fetchTaches } from '../../api.js';
import { Annonce } from '../messages/Annonce.js';
import { plusJours } from '../taches/commun.js';
import { jourParis } from '../taches/creneaux.js';
import { useMasques } from '../taches/masques.js';
import { Invitation } from './Invitation.js';
import { douteSur, occupations, premierLibre } from './libre.js';
import { Prevenir } from './Prevenir.js';
import { minutesDe } from './temps.js';
import { useEdition } from './useEdition.js';
import { useGestes } from './useGestes.js';
import { raison, useEcran, useMaintenant, useRelu } from './useRelu.js';
import '../messages/messages.css';
import '../messages/inbox/inbox.css';
import './agenda.css';

// Deux semaines : de quoi trouver un premier créneau libre.
const HORIZON = 14;
// Personne n'est invité pour dans cinq minutes.
const DELAI = 3_600_000;
const CLE_VIDE = 'visio';

// La fenêtre d'invitation, ouverte par-dessus l'écran où l'on est : un mail, une fiche, Rendez-vous.
// `onFait` : quelque chose a été créé, envoyé ou annulé.
// `ici` : la conversation ou la fiche affichée ; la quitter renonce à la fenêtre pas encore ouverte.
// `enCours` : pour `aria-disabled` ; `disabled` ferait perdre le focus que la fenêtre rend en se fermant.
export function useInviter(espace: string, onFait?: () => void, ici?: string) {
  const [slug, setSlug] = useState(espace);
  const maintenant = useMaintenant();
  const etroit = useEcran('(max-width: 767px)');
  const { visible } = useMasques();
  const aujourdhui = jourParis(maintenant.toISOString());
  const jours = useMemo(
    () => Array.from({ length: HORIZON }, (_, n) => plusJours(aujourdhui, n)),
    [aujourdhui],
  );
  const lire = async () => {
    const [agenda, taches] = await Promise.allSettled([
      fetchPeriode(slug, jours[0]!, jours.at(-1)!),
      fetchTaches(slug, jours[0]!, jours.at(-1)!),
    ]);
    if (agenda.status === 'rejected') throw agenda.reason;
    const t = taches.status === 'fulfilled' ? taches.value : null;
    return {
      agenda: agenda.value,
      taches:
        t &&
        [...t.enRetard, ...t.taches].filter(
          (x) => visible(x) && x.avecHeure && x.echeance !== null,
        ),
    };
  };
  // Lu à la demande : la plupart des mails se lisent sans inviter personne.
  const { lu, echec, relire } = useRelu(`${slug} ${aujourdhui}`, lire, false);
  const gestes = useGestes(slug, relire, lu?.agenda.questions);
  const { fait, dire } = gestes;
  const { edition, ...saisies } = useEdition(slug, gestes);
  const taire = useCallback(() => dire(null), [dire]);
  // Une invitation ouverte part de l'espace où elle est née, même si l'on passe à un mail d'un autre.
  if (slug !== espace && !edition) setSlug(espace);

  const prevenu = useRef(onFait);
  prevenu.current = onFait;
  useEffect(() => {
    if (fait) prevenu.current?.();
  }, [fait]);

  // Ce qu'on attend d'ouvrir. Une demande plus récente la remplace.
  const [enCours, setEnCours] = useState<string | null>(null);
  const tour = useRef(0);
  const [manque, setManque] = useState<string | null>(null);
  // Demandée, la fenêtre attend l'agenda : c'est lui qui donne la première heure libre.
  const [demande, setDemande] = useState<{
    cle: string;
    depart: Awaited<ReturnType<typeof fetchDepart>> | null;
  } | null>(null);
  useEffect(
    () => () => {
      tour.current += 1;
      setEnCours(null);
      setDemande(null);
    },
    [ici],
  );
  const inviter = (source: SourceInvitation | null) => {
    const cle = source ? Object.entries(source)[0]!.join(':') : CLE_VIDE;
    if (enCours === cle) return;
    const n = ++tour.current;
    setEnCours(cle);
    dire(null);
    const lecture = relire(true);
    void (source ? fetchDepart(slug, source) : Promise.resolve(null))
      .then(async (depart) => {
        await lecture;
        if (n === tour.current) setDemande({ cle, depart });
      })
      .catch((e: unknown) => {
        if (n !== tour.current) return;
        setEnCours(null);
        dire({ texte: '', refus: raison(e) });
      });
  };
  const { nouveau } = saisies;
  useEffect(() => {
    if (!demande) return;
    const { cle, depart } = demande;
    setDemande(null);
    setEnCours(null);
    const confirme = depart?.confirme
      ? { jour: jourParis(depart.confirme), de: minutesDe(depart.confirme), journee: false }
      : null;
    const libre =
      lu &&
      premierLibre(
        jours,
        60,
        (j) => occupations(j, lu.agenda.evenements, lu.agenda.agendas, lu.taches ?? []),
        new Date(maintenant.getTime() + DELAI),
      );
    const { jour, de } = confirme ?? libre ?? { jour: plusJours(aujourdhui, 1), de: 9 * 60 };
    const invites = depart?.invites ?? [];
    setManque(
      depart?.fiche
        ? `La fiche de ${depart.fiche.nom} n’a pas d’adresse mail. Écrivez-la ici.`
        : null,
    );
    nouveau(
      'rdv',
      {
        jour,
        de,
        nature: 'visio',
        invites,
        fiche: depart?.fiche ?? null,
        propose: !confirme,
        confirme,
        reponse: depart?.reponse && {
          ...depart.reponse,
          a: invites.map((i) => i.adresse.toLowerCase()),
        },
      },
      cle,
    );
  }, [demande, lu, jours, maintenant, aujourdhui, nouveau]);

  const annonces = (
    <>
      <Annonce fait={fait} onAnnuler={() => void gestes.revenir()} onFini={taire} />
      {/* Les autres questions attendent dans l'agenda. */}
      {gestes.questions
        .filter((q) => q.ratee)
        .map((q) => (
          <Prevenir
            key={q.jeton}
            question={q}
            occupee={gestes.occupees.has(q.jeton)}
            onPrevenir={() => void gestes.prevenir(q)}
            onSans={() => void gestes.sansPrevenir(q)}
            onAnnuler={() => void gestes.annulerQuestion(q)}
          />
        ))}
    </>
  );
  const fenetre = edition && (
    <Invitation
      key={edition.id}
      slug={slug}
      depart={edition.saisie}
      reprise={edition.reprise}
      manque={edition.saisie.invites.length === 0 ? manque : null}
      etroit={etroit}
      agendas={lu?.agenda.agendas ?? []}
      jours={lu ? jours : []}
      lue={{
        evenements: lu?.agenda.evenements ?? [],
        taches: lu?.taches ?? null,
        doute: lu && douteSur(lu.agenda, echec),
      }}
      visible={visible}
      maintenant={maintenant}
      onVider={saisies.vider}
      onFermer={saisies.fermer}
      onEnregistrer={saisies.enregistrer}
    />
  );
  return { inviter, enCours: enCours !== null, annonces, fenetre };
}
