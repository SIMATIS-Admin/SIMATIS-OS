import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  fetchBrouillonsPrepares,
  fetchMasqueesRelance,
  fetchTaches,
  masquerRelance,
  updateTache,
  type AttenteCockpit,
  type CandidatCockpit,
  type PropositionItem,
} from '../../api.js';
import {
  actionsParPersonne,
  brouillonPour,
  dansJours,
  pointsAVerifier,
  type ActionRelance,
  type Masquees,
} from '../../aideRelance.js';
import {
  abandonner,
  cles,
  concerne,
  departs as enRouteMaintenant,
  enPartance,
  feuilleRouverte,
  garderSaisie,
  oublierPartis,
  programmer,
  reprendreFeuille,
  saisieGardee,
  useDeparts,
  type Depart,
} from '../../departs.js';
import { Icon } from '../../icons.js';
import { VERROU, VoletRelance } from '../AideRelanceVolet.js';
import type { Fenetre } from '../Fenetre.js';
import { jourParis } from '../taches/creneaux.js';
import { avisDepart, Departs } from './Departs.js';
import { adresseDe, aFaire, lots, personneDe, tachesDuLot, titreLigne } from './lots.js';
import { raisonDe } from './outils.js';
import '../../enchainer.css';

type Action = { cle: string; action: ActionRelance; prepare: PropositionItem | null };
type Fait = {
  etat: 'faite' | 'reportee' | 'close' | 'passee';
  simulation: boolean;
  // Jour du retour d'une relance reportée.
  retour?: string;
};

const espaceDe = (a: ActionRelance, slug: string) => a.instance?.slug ?? slug;
const nomDe = (a: ActionRelance) => a.contact ?? a.entreprise;
const s = (n: number) => (n > 1 ? 's' : '');

// La feuille, dans la page plutôt que dans une fenêtre.
function Feuille({ titre, sousTitre, children, pied }: Parameters<typeof Fenetre>[0]) {
  const repere = useRef<HTMLHeadingElement>(null);
  // Le bouton du clavier est parti avec la feuille d'avant : il repart du titre de celle-ci, et
  // l'écran aussi, s'il était descendu jusqu'à l'envoi.
  useEffect(() => {
    const titre = repere.current;
    if (!titre) return;
    if (document.activeElement === document.body) titre.focus({ preventScroll: true });
    const haut = titre.closest('.content')?.getBoundingClientRect().top ?? 0;
    if (titre.getBoundingClientRect().top < haut) titre.scrollIntoView();
  }, []);
  return (
    <article className="en-feuille" aria-label={titre}>
      <header>
        <h2 ref={repere} tabIndex={-1}>
          {titre}
        </h2>
        {sousTitre && <p>{sousTitre}</p>}
      </header>
      {children}
      {pied && <footer>{pied}</footer>}
    </article>
  );
}

// Ce qu'il faut du jour : les tâches à écrire et ce qui attend ensuite. Mon activité y nomme ses
// mandats ; chez un client, il n'y a que lui.
export type LireJour = (
  slug: string,
  jour: string,
) => Promise<{
  selection: { candidats: CandidatCockpit[]; enCours: CandidatCockpit | null };
  attente: AttenteCockpit;
  mandats?: { slug: string; nom: string }[];
}>;

// Les relances d'un lot, une personne après l'autre. L'OS prépare, le pilote relit et envoie ; un
// mail envoyé attend trente secondes, le temps de se raviser.
export function Enchainer({
  slug,
  lot,
  dansBoite,
  lire: lireJour,
}: {
  slug: string;
  lot: string;
  dansBoite: string;
  lire: LireJour;
}) {
  // Le jour de l'arrivée : ni minuit ni une relecture ne changent la liste en route.
  const [jour] = useState(() => jourParis(new Date().toISOString()));
  const [lu, setLu] = useState<{
    actions: Action[];
    masquees: Masquees;
    nomEspace: Record<string, string>;
  } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [faits, setFaits] = useState<Record<string, Fait>>({});
  const [avis, setAvis] = useState<Record<string, string>>({});
  // Feuille ouverte à la main ; sinon, la première à faire après `place`.
  const [choisie, setChoisie] = useState<string | null>(null);
  const [place, setPlace] = useState(-1);
  const [occupe, setOccupe] = useState(false);
  const [libre, setLibre] = useState<string | null>(null);
  const departs = useDeparts();

  const charger = useCallback(() => {
    let actif = true;
    setErreur(null);
    const lire = async () => {
      const luLe = Date.now();
      const { selection, mandats = [] } = await lireJour(slug, jour);
      // Les mails qui partent restent dans la liste : « Annuler » doit y retrouver leur feuille.
      oublierPartis(luLe);
      const taches = tachesDuLot(lot, selection);
      const lireEspace = async (espace: string) => {
        const personnes = new Map<string, string[]>();
        for (const t of taches)
          if (t.espace === espace)
            personnes.set(personneDe(t), [...(personnes.get(personneDe(t)) ?? []), t.sourceId]);
        const [semaine, brouillons] = await Promise.all([
          fetchTaches(espace, jour, jour),
          // En échec, rien ne s'ouvre : l'OS proposerait son texte à la place d'un conseil de Claude.
          fetchBrouillonsPrepares(espace),
        ]);
        return actionsParPersonne([...personnes.values()], semaine, slug).map((action) => ({
          cle: `${espaceDe(action, slug)}:${action.tacheIds.join()}`,
          action,
          prepare: brouillonPour(action, brouillons),
        }));
      };
      const [masquees, actions] = await Promise.all([
        fetchMasqueesRelance(slug).catch((): Masquees => ({})),
        Promise.all([...new Set(taches.map((t) => t.espace))].map(lireEspace)),
      ]);
      return {
        actions: actions.flat(),
        masquees,
        nomEspace: Object.fromEntries(mandats.map((m) => [m.slug, m.nom])),
      };
    };
    lire().then(
      (r) => actif && setLu(r),
      (e: unknown) => actif && setErreur(raisonDe(e)),
    );
    return () => {
      actif = false;
    };
  }, [slug, lot, jour, lireJour]);
  useEffect(charger, [charger]);

  const actions = lu?.actions ?? [];
  const tachesDe = (a: Action) =>
    cles({ espace: espaceDe(a.action, slug), tacheIds: a.action.tacheIds });
  const departDe = (a: Action) => departs.find((d) => concerne(d, tachesDe(a)));
  const enRoute = enPartance(departs, 0);
  const ouverte = (a: Action) => !faits[a.cle] && !tachesDe(a).some((c) => enRoute.has(c));
  const restantes = actions.filter(ouverte);
  const courante =
    restantes.find((a) => a.cle === choisie) ??
    restantes.find((a) => actions.indexOf(a) > place) ??
    restantes[0];
  const cle = courante?.cle ?? null;
  const refus = courante && departDe(courante);
  const pourquoi = (refus && avisDepart(refus)) || (cle && avis[cle]) || '';
  // La feuille montrée le reste : un mail refusé ailleurs ne la remplace pas sous les doigts.
  useLayoutEffect(() => {
    if (cle) setChoisie(cle);
  }, [cle]);
  // Un mail annulé ou refusé rend sa feuille, d'où que vienne le clic.
  const rouverte = feuilleRouverte();
  useLayoutEffect(() => {
    const a = rouverte && lu?.actions.find((x) => concerne(rouverte.depart, tachesDe(x)));
    if (!a) return;
    const { objet, corps, suite, signatureId } = rouverte.depart.relance;
    // Même sans retouche, c'est le texte relu qui revient, pas celui que l'OS prépare depuis.
    const gardee = saisieGardee(tachesDe(a));
    garderSaisie(tachesDe(a), {
      objet: gardee?.objet ?? objet,
      corps: gardee?.corps ?? corps,
      suite: gardee?.suite ?? suite,
      signature: gardee?.signature ?? signatureId ?? '',
      canal: gardee?.canal ?? 'mail',
    });
    reprendreFeuille();
    setAvis((x) => ({ ...x, [a.cle]: rouverte.avis }));
    reprendre(a);
  }, [rouverte, lu]);

  useEffect(() => {
    if (!cle) return;
    const id = setTimeout(() => setLibre(cle), VERROU);
    return () => {
      clearTimeout(id);
      setLibre(null);
    };
  }, [cle]);

  const avancer = (a: Action) => {
    // Une autre feuille ouverte entre-temps le reste.
    setChoisie((c) => (c === a.cle ? null : c));
    setPlace(actions.indexOf(a));
  };
  const noter = (a: Action, etat: Fait['etat'], jours = 0, simulation = false) => {
    const retour = dansJours(jours).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      timeZone: 'Europe/Paris',
    });
    setFaits((f) => ({ ...f, [a.cle]: { etat, simulation, retour } }));
    if (etat !== 'passee') {
      garderSaisie(tachesDe(a), null);
      abandonner(tachesDe(a));
    }
    avancer(a);
  };
  // Même mémoire que l'aide à la relance : elle ne repropose pas tout de suite la même entreprise.
  // Un « Pas pertinent » ou un report plus lointain y reste tel quel.
  const masquer = (a: ActionRelance, jours: number) => {
    const jusqua = dansJours(jours).getTime();
    if ((lu?.masquees[a.id] ?? 0) < jusqua)
      masquerRelance(slug, a.id, jusqua).catch(() => undefined);
  };
  const reporter = async (a: Action, jours: number) => {
    setOccupe(true);
    try {
      for (const id of a.action.tacheIds)
        await updateTache(espaceDe(a.action, slug), id, {
          echeance: dansJours(jours).toISOString(),
          localSeul: true,
        });
      masquer(a.action, jours);
      noter(a, 'reportee', jours);
    } catch (e) {
      setAvis((x) => ({ ...x, [a.cle]: `Le report n'a pas pu s'enregistrer. ${raisonDe(e)}` }));
    }
    setOccupe(false);
  };
  const reprendre = (a: Action) => {
    setFaits((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== a.cle)));
    setChoisie(a.cle);
  };

  const cockpit = `#/${slug}/cockpit`;
  const retour = (
    <a className="en-retour" href={cockpit}>
      <Icon name="left" />
      Cockpit
    </a>
  );
  if (!lu || erreur || actions.length === 0)
    return (
      <section className="en-page seule" aria-label="Relances">
        {retour}
        <Departs />
        <div className="en-vide">
          {erreur ? (
            <>
              <p role="alert">Les relances n'ont pas pu être préparées. {erreur}</p>
              <button type="button" className="btn go" onClick={charger}>
                Réessayer
              </button>
            </>
          ) : (
            <p role="status">
              {lu
                ? 'Plus rien à écrire ici : tout a déjà été traité.'
                : 'Préparation des relances…'}
            </p>
          )}
        </div>
      </section>
    );

  // Le temps d'un rendu, la feuille rendue attend son texte : l'ouvrir sans lui l'effacerait.
  const enRetour = rouverte !== null && actions.some((a) => concerne(rouverte.depart, tachesDe(a)));
  const seule = actions.length === 1;
  const laissees = actions.filter((a) => faits[a.cle]?.etat === 'passee');
  return (
    <section className={`en-page${seule ? ' seule' : ''}`} aria-label="Relances">
      {retour}
      <div className="en-cote">
        {!seule && (
          <nav aria-label="Personnes à relancer">
            <ol className="en-liste">
              {actions.map((a) => (
                <Personne
                  key={a.cle}
                  a={a}
                  espace={lu.nomEspace[espaceDe(a.action, slug)] ?? null}
                  courante={a.cle === cle}
                  depart={departDe(a)}
                  fait={faits[a.cle] ?? (ouverte(a) || departDe(a) ? null : { etat: 'faite' })}
                  onOuvrir={() => reprendre(a)}
                />
              ))}
            </ol>
          </nav>
        )}
        <Departs />
      </div>
      {enRetour ? null : courante ? (
        <VoletRelance
          key={`${courante.cle}:${pourquoi}`}
          slug={slug}
          action={courante.action}
          prepare={courante.prepare}
          ecarter={false}
          cadre={Feuille}
          saisie={saisieGardee(tachesDe(courante))}
          avis={pourquoi}
          occupe={occupe}
          verrou={libre !== courante.cle}
          {...(seule
            ? {}
            : {
                sequence: {
                  n: actions.indexOf(courante) + 1,
                  total: actions.length,
                  onPasser: () => noter(courante, 'passee'),
                },
              })}
          onSaisie={(x) => garderSaisie(tachesDe(courante), x)}
          onEnvoyer={(relance) => {
            setAvis((x) => ({ ...x, [courante.cle]: '' }));
            programmer({
              id: courante.cle,
              nom: nomDe(courante.action),
              relance,
              adresse: location.hash,
              apres: () => {
                garderSaisie(tachesDe(courante), null);
                masquer(courante.action, Math.max(relance.suite.jours, 7));
              },
            });
            avancer(courante);
          }}
          onMasquer={(jours) => void reporter(courante, jours)}
          onFait={(jours, simulation, ecartee) => {
            masquer(courante.action, Math.max(jours, 7));
            noter(
              courante,
              !ecartee ? 'faite' : jours > 0 ? 'reportee' : 'close',
              jours,
              simulation,
            );
          }}
          onFermer={() => {
            location.hash = cockpit;
          }}
        />
      ) : (
        <Fin
          slug={slug}
          jour={jour}
          lire={lireJour}
          lot={lot}
          dansBoite={dansBoite}
          cockpit={cockpit}
          departs={actions.flatMap((a) => (ouverte(a) ? [] : (departDe(a) ?? [])))}
          faits={Object.values(faits)}
          laissees={laissees.map((a) => nomDe(a.action))}
          mises={laissees.flatMap(tachesDe)}
          nomEspace={(e) => (e === slug ? 'Mon activité' : (lu.nomEspace[e] ?? e))}
        />
      )}
    </section>
  );
}

const DEPART: Partial<Record<Depart['etat'], string>> = {
  attente: 'Part bientôt',
  envoi: 'Envoi…',
  parti: 'Envoyé',
  sans_suite: 'Envoyé',
  refuse: 'Non envoyé',
  ferme: 'Non envoyé',
  endormi: 'Non envoyé',
  incertain: 'Envoi incertain',
};
const FAIT = { faite: 'Fait', reportee: 'Reporté', close: 'Clos', passee: 'À reprendre' };
// Ce qui demande un regard avant d'aller plus loin.
const ALERTES = ['À vérifier', 'Non envoyé', 'Envoi incertain'];

function Personne({
  a: { action, prepare },
  espace,
  courante,
  depart,
  fait,
  onOuvrir,
}: {
  a: Action;
  espace: string | null;
  courante: boolean;
  depart: Depart | undefined;
  fait: Pick<Fait, 'etat' | 'retour'> | null;
  onOuvrir: () => void;
}) {
  const ligne = useRef<HTMLLIElement>(null);
  // Une longue liste défile dans son cadre : la personne ouverte y reste visible.
  useEffect(() => {
    const li = ligne.current;
    const cadre = li?.parentElement;
    if (!courante || !li || !cadre) return;
    cadre.scrollLeft = li.offsetLeft;
    const bas = li.offsetTop + li.offsetHeight;
    if (li.offsetTop < cadre.scrollTop || bas > cadre.scrollTop + cadre.clientHeight)
      cadre.scrollTop = li.offsetTop;
  }, [courante]);
  const etat =
    (depart && DEPART[depart.etat]) ??
    (fait
      ? fait.etat === 'reportee'
        ? `Reporté au ${fait.retour}`
        : FAIT[fait.etat]
      : prepare?.type === 'relance.ecartee'
        ? 'Ne pas relancer'
        : prepare
          ? pointsAVerifier(prepare).length > 0
            ? 'À vérifier'
            : 'Prêt'
          : action.canal === 'appel'
            ? 'À appeler'
            : 'À écrire');
  const finie =
    (depart && ['attente', 'envoi', 'parti', 'sans_suite'].includes(depart.etat)) ||
    (fait !== null && fait.etat !== 'passee');
  const texte: ReactNode = (
    <>
      <span className="en-nom">{nomDe(action)}</span>
      <span className="en-detail">
        {[action.contact ? action.entreprise : null, espace].filter(Boolean).join(', ')}
      </span>
      <span className={`en-etat${ALERTES.includes(etat) ? ' alerte' : ''}`}>{etat}</span>
    </>
  );
  return (
    <li ref={ligne} className={finie ? 'finie' : ''}>
      {finie ? (
        <span className="en-personne">{texte}</span>
      ) : (
        <button
          type="button"
          className="en-personne"
          aria-current={courante ? 'step' : undefined}
          onClick={onOuvrir}
        >
          {texte}
        </button>
      )}
    </li>
  );
}

// La fin : ce qui est parti, ce qui reste, et où aller ensuite.
function Fin({
  slug,
  jour,
  lire,
  lot,
  dansBoite,
  cockpit,
  departs,
  faits,
  laissees,
  mises,
  nomEspace,
}: {
  slug: string;
  jour: string;
  lire: LireJour;
  lot: string;
  dansBoite: string;
  cockpit: string;
  departs: Depart[];
  faits: Fait[];
  laissees: string[];
  // Leurs tâches : ce qui vient d'être mis de côté n'est pas la suite.
  mises: string[];
  nomEspace: (espace: string) => string;
}) {
  const repere = useRef<HTMLHeadingElement>(null);
  const [suivant, setSuivant] = useState<{ titre: string; lien: string } | null>(null);
  useEffect(() => {
    repere.current?.focus({ preventScroll: true });
    let actif = true;
    const luLe = Date.now();
    // Sans réponse, il reste « Revenir au Cockpit ».
    lire(slug, jour).then(
      (d) => {
        const partent = enPartance(enRouteMaintenant(), luLe);
        const candidats = d.selection.candidats.filter(
          (c) =>
            !partent.has(`${c.espace}:${c.sourceId}`) &&
            !mises.includes(`${c.espace}:${c.sourceId}`),
        );
        if (actif) setSuivant(ensuite(candidats, d.attente));
      },
      () => undefined,
    );
    const ensuite = (
      candidats: CandidatCockpit[],
      attente: Parameters<typeof lots>[1],
    ): typeof suivant => {
      const ici = `${cockpit}/enchainer/${lot}`;
      const choix = [
        ...lots(candidats, attente, { slug, dansBoite, nomEspace }),
        ...aFaire(candidats).priorites.map((l) => ({
          titre: titreLigne(l),
          lien: adresseDe(slug, l),
        })),
      ];
      for (const { titre, lien } of choix) if (lien && lien !== ici) return { titre, lien };
      return null;
    };
    return () => {
      actif = false;
    };
  }, []);
  const n = (etat: Fait['etat']) => faits.filter((f) => f.etat === etat).length;
  const envoyes = departs.filter((d) => d.etat === 'parti' || d.etat === 'sans_suite').length;
  const enRoute = departs.filter((d) => d.etat === 'attente' || d.etat === 'envoi').length;
  const simules =
    faits.filter((f) => f.simulation).length + departs.filter((d) => d.simulation).length;
  const phrases = [
    envoyes > 0 && `${envoyes} mail${s(envoyes)} envoyé${s(envoyes)}.`,
    enRoute > 0 &&
      `${enRoute} mail${s(enRoute)} ${enRoute > 1 ? 'partent' : 'part'} dans quelques secondes.`,
    n('faite') > 0 && `${n('faite')} relance${s(n('faite'))} faite${s(n('faite'))} autrement.`,
    n('reportee') > 0 && `${n('reportee')} relance${s(n('reportee'))} reportée${s(n('reportee'))}.`,
    n('close') > 0 && `${n('close')} relance${s(n('close'))} close${s(n('close'))} sans mail.`,
    laissees.length > 0 && `À reprendre plus tard : ${laissees.join(', ')}.`,
    simules > 0 && `${simules} dans l'OS seulement : HubSpot n'a pas été modifié.`,
  ].filter((x) => x !== false);
  return (
    <div className="en-fin">
      <h2 ref={repere} tabIndex={-1}>
        {laissees.length > 0 ? "C'est vu" : "C'est terminé"}
      </h2>
      <p role="status">
        {phrases.map((x) => (
          <Fragment key={x}>
            {x}
            <br />
          </Fragment>
        ))}
      </p>
      {suivant && <p className="en-ensuite">Ensuite : {suivant.titre}</p>}
      <div className="en-gestes">
        {suivant && (
          <a className="btn go" href={suivant.lien}>
            Continuer
          </a>
        )}
        <a className={suivant ? 'btn' : 'btn go'} href={cockpit}>
          Revenir au Cockpit
        </a>
      </div>
    </div>
  );
}
