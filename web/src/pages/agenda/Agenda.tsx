import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ajouterAgenda,
  fetchPeriode,
  convertirEvenement,
  modifierEvenement,
  reglerAgenda,
  remettreAgenda,
  retirerAgenda,
  supprimerEvenement,
  type EvenementVu,
  type FicheEvenement,
  type NouvelAgenda,
  type Portee,
} from '../../agenda.js';
import { fetchTaches, type AgendaOs, type TacheSaisie, type TacheVue } from '../../api.js';
import { Icon } from '../../icons.js';
import { nouvelleSalle } from '../../../../src/visio/salle.js';
import { Annonce, type Fait } from '../messages/Annonce.js';
import { Choix, Menu } from '../messages/Menu.js';
import { useTouches } from '../messages/useTouches.js';
import { jourParis, memeHeure } from '../taches/creneaux.js';
import { useMasques } from '../taches/masques.js';
import { useActivites } from '../taches/useActivites.js';
import { AjoutAgenda } from './AjoutAgenda.js';
import { Barre } from './Barre.js';
import { Colonne, type ReglageAgenda } from './Colonne.js';
import { dansCombien, heureDe, prochaineVisio } from './evenements.js';
import { Fiche } from './Fiche.js';
import { Formulaire } from './Formulaire.js';
import { DUREE_TACHE, Grille } from './Grille.js';
import { type Creneau, douteSur, occupations, premierLibre, unAgendaCache } from './libre.js';
import { Invitation } from './Invitation.js';
import { Mois } from './Mois.js';
import { Prevenir } from './Prevenir.js';
import { Rejoindre } from './Rejoindre.js';
import type { Depart, Saisie } from './saisie.js';
import { TachesAPlacer, type GroupeTaches } from './TachesAPlacer.js';
import {
  avancer,
  heureDite,
  instantDe,
  joursDe,
  minutesDe,
  quandDit,
  titrePeriode,
  type Vue,
} from './temps.js';
import { converti, useEdition } from './useEdition.js';
import { useGestes } from './useGestes.js';
import { useGrille, type Prise, type Visee } from './useGrille.js';
import { raison, useEcran, useMaintenant, useRelu } from './useRelu.js';
import { VisioImmediate } from './VisioImmediate.js';
import '../messages/messages.css';
import '../messages/inbox/inbox.css';
import './agenda.css';

const CLE_VUE = 'agenda.vue';
const vueRetenue = (): Vue => {
  try {
    const v = localStorage.getItem(CLE_VUE);
    return v === 'jour' || v === 'mois' ? v : 'semaine';
  } catch {
    return 'semaine';
  }
};
const VUE_TOUCHE: Record<string, Vue> = { d: 'jour', w: 'semaine', m: 'mois' };

// `depart` : le jour demandé par un lien ; `annonce` : ce qu'il y a à dire en arrivant.
export function Agenda({
  slug,
  depart,
  annonce = null,
  onAnnoncee,
}: {
  slug: string;
  depart?: string | undefined;
  annonce?: Fait | null;
  onAnnoncee?: () => void;
}) {
  const maintenant = useMaintenant();
  const aujourdhui = jourParis(maintenant.toISOString());
  const etroit = useEcran('(max-width: 767px)');
  const [voulue, setVoulue] = useState(vueRetenue);
  const vue = etroit && voulue === 'semaine' ? 'jour' : voulue;
  const [jour, setJour] = useState(depart ?? aujourdhui);

  const changerVue = (v: Vue) => {
    setVoulue(v);
    try {
      localStorage.setItem(CLE_VUE, v);
    } catch {
      // Navigation privée : la vue dure alors le temps de la page.
    }
  };

  /* ---------- Ce qui est lu ---------- */
  const jours = useMemo(() => joursDe(vue, jour), [vue, jour]);
  // La semaine entière même en vue jour : passer au lendemain n'attend pas.
  const lus = useMemo(() => joursDe(vue === 'mois' ? 'mois' : 'semaine', jour), [vue, jour]);
  const [du, au] = [lus[0]!, lus.at(-1)!];
  const { lu, frais, echec, relire } = useRelu(`${du}:${au}`, async () => {
    const [agenda, taches] = await Promise.allSettled([
      fetchPeriode(slug, du, au),
      fetchTaches(slug, du, au),
    ]);
    if (agenda.status === 'rejected') throw agenda.reason;
    return { agenda: agenda.value, taches: taches.status === 'fulfilled' ? taches.value : null };
  });
  const gestes = useGestes(slug, relire, frais?.agenda.questions);
  const { dire } = gestes;
  // Le même d'un dessin à l'autre : l'annonce compte ses dix secondes.
  const taire = useCallback(() => dire(null), [dire]);
  useEffect(() => {
    if (!annonce) return;
    dire(annonce);
    // Dite une fois : revenir à l'agenda plus tard ne la répète pas.
    onAnnoncee?.();
  }, [annonce, dire, onAnnoncee]);

  // Un réglage se voit avant que le serveur ait répondu.
  const [regles, setRegles] = useState<ReadonlyMap<string, ReglageAgenda>>(new Map());
  const agendas = useMemo(
    () => (lu?.agenda.agendas ?? []).map((a) => ({ ...a, ...regles.get(a.id) })),
    [lu, regles],
  );
  const { provisoires } = gestes;
  const evenements = useMemo(() => {
    const montres = new Set(agendas.filter((a) => a.affiche).map((a) => a.id));
    return (lu?.agenda.evenements ?? []).flatMap((e) => {
      const p = provisoires.get(e.id);
      if (p === null) return [];
      if (e.agendaId && ![e.agendaId, ...e.aussi].some((id) => montres.has(id))) return [];
      return [p ? { ...e, ...p } : e];
    });
  }, [lu, agendas, provisoires]);

  /* ---------- Tâches ---------- */
  const { masques, visible, basculer } = useMasques();
  const [bougees, setBougees] = useState<ReadonlyMap<string, Partial<TacheVue>>>(new Map());
  const filtrees = useMemo(() => {
    const garder = (l: TacheVue[] = []) =>
      l.filter(visible).map((t) => ({ ...t, ...bougees.get(t.id) }));
    const t = lu?.taches;
    return {
      periode: garder(t?.taches),
      retard: garder(t?.enRetard),
      sansDate: garder(t?.sansEcheance),
    };
    // `visible` suit `masques`.
  }, [lu, masques, bougees]);
  const toutes = [...filtrees.retard, ...filtrees.periode, ...filtrees.sansDate];
  const placees = toutes.filter((t) => t.avecHeure && t.echeance);
  const activites = useActivites(slug, {
    hubspot: lu?.taches?.hubspot ?? false,
    relire: async () => void (await relire(true)),
    dire: useCallback((m: string | null) => m && dire({ texte: '', refus: m }), [dire]),
  });
  const ouvertes = [...filtrees.retard, ...filtrees.periode]
    .filter((t) => !t.fait)
    .map((t) => ({ t, le: jourParis(t.echeance!) }))
    // Déjà dans la grille, à son heure.
    .filter(({ t, le }) => !t.avecHeure || !jours.includes(le));
  const retard = ouvertes.filter(({ le }) => le < aujourdhui).map(({ t }) => t);
  const nomGroupe = () => {
    const actuel = jours.includes(aujourdhui);
    if (vue === 'jour') return actuel ? 'Aujourd’hui' : titrePeriode(vue, jour, aujourdhui);
    if (vue === 'mois') return actuel ? 'Ce mois-ci' : 'Mois affiché';
    return actuel ? 'Cette semaine' : 'Semaine affichée';
  };
  const groupes: GroupeTaches[] = [
    { titre: 'En retard', taches: retard, retard: true },
    {
      titre: nomGroupe(),
      taches: ouvertes.filter(({ le }) => le >= aujourdhui && jours.includes(le)).map(({ t }) => t),
    },
    { titre: 'Sans date', taches: filtrees.sansDate },
  ];
  // Rien n'est libre tant que rien n'a été lu.
  const libre = (duree: number, dans = 0): Creneau | null =>
    lu &&
    premierLibre(
      jours,
      duree,
      (j) => occupations(j, evenements, agendas, placees),
      new Date(maintenant.getTime() + dans * 60_000),
    );
  const placer = async (t: TacheVue, { jour: j, de }: Creneau, duree?: number) => {
    const dureeMinutes = duree ?? t.dureeMinutes ?? DUREE_TACHE;
    const patch = { echeance: instantDe(j, de), avecHeure: true, dureeMinutes };
    const avant = {
      echeance: t.echeance,
      avecHeure: t.avecHeure,
      dureeMinutes: t.dureeMinutes,
    };
    dire(null);
    setBougees(new Map([[t.id, patch]]));
    const fait = await activites.modifier(t, patch);
    setBougees(new Map());
    if (fait)
      dire((f) =>
        // Une simulation a déjà dit que rien n'a changé.
        f?.refus
          ? f
          : {
              texte: `« ${t.titre} », ${quandDit(patch.echeance)}.`,
              annuler: async () => void (await activites.modifier(t, avant)),
            },
      );
  };

  const deplacerTaches = async (moves: [TacheVue, TacheSaisie][]) => {
    for (const [t, patch] of moves) if (!(await activites.modifier(t, patch, false))) break;
    await relire(true);
  };
  const toutReporter = async () => {
    dire(null);
    const avant = retard.map((t): [TacheVue, TacheSaisie] => [t, { echeance: t.echeance }]);
    await deplacerTaches(retard.map((t) => [t, { echeance: memeHeure(t.echeance, aujourdhui) }]));
    dire(
      (f) =>
        f ?? {
          texte: `${avant.length} tâches reportées à aujourd’hui.`,
          annuler: () => deplacerTaches(avant),
        },
    );
  };

  /* ---------- Créer, modifier ---------- */
  const [ouvert, setOuvert] = useState<{ id: string; depuis: HTMLElement } | null>(null);
  const { edition, ...saisies } = useEdition(slug, gestes);
  const [ajout, setAjout] = useState(false);
  const [immediate, setImmediate] = useState<string | null>(null);
  const vuOuvert = ouvert && evenements.find((e) => e.id === ouvert.id);

  const nouveau = (genre: Saisie['genre'] = 'rdv', depart: Partial<Depart> = {}) => {
    setOuvert(null);
    const propose = depart.jour === undefined;
    const heure = propose ? libre(60, genre === 'rdv' ? 60 : 0) : null;
    saisies.nouveau(genre, { jour, de: 9 * 60, propose, ...heure, ...depart });
  };
  const supprimer = async (e: EvenementVu, portee: Portee) => {
    setOuvert(null);
    const refus = await gestes.geste(
      () => supprimerEvenement(slug, e.id, { version: e.version, portee }),
      portee === 'tout' && e.serie ? 'Série supprimée.' : `${e.titre} : supprimé.`,
      { id: e.id, provisoire: null },
    );
    if (refus) dire({ texte: '', refus: refus.texte });
  };

  const convertir = async (f: FicheEvenement) => {
    setOuvert(null);
    // Personne à prévenir : il n'y a rien à relire.
    if (f.participants.length > 0) return saisies.reinviter(f, 'convertir');
    const refus = await gestes.geste(
      () => convertirEvenement(slug, f.id, { version: f.version, saisie: {} }),
      converti(f.titre, f.serie),
      { id: f.id },
    );
    if (refus) dire({ texte: '', refus: refus.texte });
  };

  /* ---------- À la souris ---------- */
  const deplacer = async (
    e: EvenementVu,
    prise: Prise & { jour: string; de: number },
    v: Visee,
  ) => {
    const ms = (j: string, m: number) => Date.parse(instantDe(j, m));
    const iso = (t: number) => new Date(t).toISOString();
    const etire = prise.genre === 'etirer';
    const ecart = etire ? 0 : ms(v.jour, v.de) - ms(prise.jour, prise.de);
    const debut = iso(Date.parse(e.debut) + ecart);
    const fin = etire ? iso(ms(v.jour, v.a)) : iso(Date.parse(e.fin) + ecart);
    if (Date.parse(debut) === Date.parse(e.debut) && Date.parse(fin) === Date.parse(e.fin)) return;
    setOuvert(null);
    const horaire = { debut, fin, journee: false };
    const refus = await gestes.geste(
      () => modifierEvenement(slug, e.id, { version: e.version, portee: 'une', saisie: horaire }),
      etire
        ? `${e.titre} se termine à ${heureDite(minutesDe(fin))}.`
        : `${e.titre} : ${quandDit(debut)}, au lieu de ${quandDit(e.debut)}.`,
      { id: e.id, provisoire: horaire },
    );
    if (refus) dire({ texte: '', refus: refus.texte });
  };
  const grille = useRef<HTMLDivElement>(null);
  const { visee, prendre } = useGrille(grille, (prise, v) => {
    if (prise.genre === 'tracer')
      return nouveau('rdv', {
        jour: v.jour,
        de: v.de,
        duree: v.a - v.de,
        agendaId: prise.agendaId,
      });
    const t = toutes.find((x) => x.id === prise.id);
    if (t) {
      if (prise.genre !== 'poser' && prise.jour === v.jour && prise.de === v.de && prise.a === v.a)
        return;
      const duree = prise.genre === 'etirer' ? v.a - v.de : undefined;
      return void placer(t, { jour: v.jour, de: v.de }, duree);
    }
    const e = evenements.find((x) => x.id === prise.id);
    if (e && prise.genre !== 'poser') void deplacer(e, prise, v);
  });

  /* ---------- Agendas ---------- */
  const regler = async (changes: [AgendaOs, ReglageAgenda][]): Promise<boolean> => {
    setRegles(new Map(changes.map(([a, r]) => [a.id, r])));
    try {
      for (const [a, r] of changes) await reglerAgenda(slug, a.id, r);
      return true;
    } catch (e) {
      dire({ texte: '', refus: raison(e) });
      return false;
    } finally {
      await relire(true);
      setRegles(new Map());
    }
  };
  const montrerSeul = async (seul: AgendaOs) => {
    const change = agendas.filter((a) => a.affiche !== (a.id === seul.id));
    if (change.length === 0) return;
    if (await regler(change.map((a) => [a, { affiche: a.id === seul.id }])))
      dire({
        texte: `${seul.nom} est seul affiché.`,
        annuler: async () => void (await regler(change.map((a) => [a, { affiche: a.affiche }]))),
      });
  };
  const retirer = async (a: AgendaOs) => {
    try {
      await retirerAgenda(slug, a.id);
      dire({
        texte: `${a.nom} est retiré.`,
        annuler: async () => {
          await remettreAgenda(slug, a.id);
          await relire(true);
        },
      });
    } catch (e) {
      dire({ texte: '', refus: raison(e) });
    }
    await relire(true);
  };
  const ajouter = async (demande: NouvelAgenda): Promise<string | null> => {
    try {
      await ajouterAgenda(slug, demande);
    } catch (e) {
      return raison(e);
    }
    setAjout(false);
    await relire(true);
    dire({ texte: 'Agenda ajouté.' });
    return null;
  };

  /* ---------- Écran ---------- */
  const [colonne, setColonne] = useState(false);
  const [volet, setVolet] = useState(false);
  const aller = (j: string) => {
    setOuvert(null);
    setJour(j);
  };
  const voirJour = (j: string) => {
    aller(j);
    changerVue('jour');
  };
  const pas = (n: number) => aller(avancer(vue, jour, n));
  useTouches(edition === null && !ajout && !immediate, (touche) => {
    const t = touche.length === 1 ? touche.toLowerCase() : touche;
    if (t === 't') aller(aujourdhui);
    else if (VUE_TOUCHE[t]) changerVue(VUE_TOUCHE[t]);
    else if (t === 'j' || t === 'ArrowRight') pas(1);
    else if (t === 'k' || t === 'ArrowLeft') pas(-1);
    else if (t === 'c') nouveau();
    else if (t === 'z' && gestes.fait?.annuler) void gestes.revenir();
    else return false;
    return true;
  });

  // La prochaine visio se dit même quand on regarde une autre semaine.
  const ailleurs = !lus.includes(aujourdhui);
  const duJour = useRelu(aujourdhui, () => fetchPeriode(slug, aujourdhui, aujourdhui), ailleurs);
  const suivante = prochaineVisio(
    ailleurs ? (duJour.lu?.evenements ?? []) : evenements,
    agendas,
    maintenant,
  );

  const releve = lu?.agenda;
  const panne = echec ?? (releve && releve.etat !== 'non_configure' ? releve.erreur : undefined);
  const releveLe = releve && releve.etat !== 'non_configure' ? releve.releveLe : null;
  const creer = (
    <Menu
      nom="Créer"
      touche="C"
      classe="btn primary inbox-ajouter"
      contenu={
        <>
          <Icon name="plus" />
          Créer
        </>
      }
    >
      {(fermer) => {
        const puis = (faire: () => void) => () => {
          fermer();
          setColonne(false);
          faire();
        };
        return (
          <>
            <Choix icone="users" onClick={puis(() => nouveau('rdv', { nature: 'rdv' }))}>
              Rendez-vous
            </Choix>
            <Choix icone="camera" onClick={puis(() => nouveau('rdv', { nature: 'visio' }))}>
              Visio
            </Choix>
            <Choix
              icone="camera"
              aide="Un lien tout de suite, sans rien planifier"
              onClick={puis(() => setImmediate(nouvelleSalle()))}
            >
              Visio immédiate
            </Choix>
            <Choix
              icone="clock"
              aide="Du temps pour travailler"
              onClick={puis(() => nouveau('creneau'))}
            >
              Créneau réservé
            </Choix>
            <Choix icone="check" onClick={puis(() => activites.nouvelle())}>
              Tâche
            </Choix>
          </>
        );
      }}
    </Menu>
  );
  const commun = {
    jours,
    etroit,
    aujourdhui,
    maintenant,
    agendas,
    evenements,
    taches: placees,
    pret: lu !== null,
    ouvert: ouvert?.id ?? null,
    onOuvrir: (e: EvenementVu, depuis: HTMLElement) =>
      setOuvert(ouvert?.id === e.id ? null : { id: e.id, depuis }),
    onTache: activites.ouvrir,
    onJour: voirJour,
  };

  const formulaire = edition && {
    slug,
    depart: edition.saisie,
    reprise: edition.reprise,
    agendas,
    jours: lu ? lus : [],
    lue: {
      evenements,
      taches: lu?.taches ? placees : null,
      doute: lu && douteSur(lu.agenda, echec),
    },
    visible,
    maintenant,
    onVider: saisies.vider,
    onFermer: saisies.fermer,
    onEnregistrer: saisies.enregistrer,
  };

  return (
    <div className="messages pleine">
      <div className="messages-feuille agenda-feuille">
        <div className={`mails agenda${volet ? ' avec-taches' : ''}`}>
          <Colonne
            jour={jour}
            aujourdhui={aujourdhui}
            montres={jours}
            agendas={agendas}
            ouverte={colonne}
            espaces={lu?.taches?.instances ?? []}
            masques={masques}
            creer={creer}
            onJour={aller}
            onFermer={() => setColonne(false)}
            onEspace={basculer}
            onRegler={(a, choix) => void regler([[a, choix]])}
            onSeul={(a) => void montrerSeul(a)}
            onRetirer={(a) => void retirer(a)}
            onAjouter={() => setAjout(true)}
          />
          {colonne && (
            <button
              type="button"
              className="mails-voile"
              aria-label="Fermer la colonne des agendas"
              tabIndex={-1}
              onClick={() => setColonne(false)}
            />
          )}
          <section className="agenda-c" aria-label="Agenda">
            <Barre
              vue={vue}
              jour={jour}
              aujourdhui={aujourdhui}
              etroit={etroit}
              colonneOuverte={colonne}
              aPlacer={groupes[0]!.taches.length + groupes[1]!.taches.length}
              tachesOuvertes={volet}
              onVue={changerVue}
              onAvancer={pas}
              onAujourdhui={() => aller(aujourdhui)}
              onColonne={() => setColonne(!colonne)}
              onTaches={() => setVolet(!volet)}
              onCreer={() => nouveau()}
            />
            {suivante && (
              <div className="agenda-suivant">
                <span>{dansCombien(suivante.debut, maintenant)}</span>
                <b>{suivante.titre}</b>
                <span className="agenda-large">{heureDe(suivante)}</span>
                <Rejoindre slug={slug} rdvId={suivante.rdvId} lien={suivante.lienVisio!} />
              </div>
            )}
            {releve?.etat === 'non_configure' && (
              <p className="agenda-bandeau">
                Votre agenda n’est pas branché.{' '}
                <a href={`#/${slug}/parametres/onglet/connexions`}>Le brancher dans Paramètres</a>
              </p>
            )}
            {panne && (
              <p className="agenda-bandeau mal" role="alert">
                <Icon name="alerte" />
                <span>
                  {panne}
                  {releveLe && ` Agenda affiché : celui du ${quandDit(releveLe)}.`}
                </span>
                <button type="button" className="btn" onClick={() => void relire()}>
                  Réessayer
                </button>
              </p>
            )}
            {!lu && !panne && (
              <p className="sr-only" role="status">
                Lecture de l’agenda…
              </p>
            )}
            {vue === 'mois' ? (
              <Mois
                {...commun}
                jour={jour}
                onChoisir={aller}
                onCreer={(j, de) => nouveau('rdv', { jour: j, de })}
              />
            ) : (
              <Grille
                {...commun}
                vue={vue}
                grille={grille}
                visee={visee}
                onPrendre={prendre}
                onCreer={(j, de, agendaId) => nouveau('rdv', { jour: j, de, agendaId })}
              />
            )}
          </section>
          {volet && (
            <TachesAPlacer
              slug={slug}
              groupes={groupes}
              aujourdhui={aujourdhui}
              libre={(t) => libre(t.dureeMinutes ?? DUREE_TACHE)}
              agendaCache={unAgendaCache(agendas)}
              glisser={vue !== 'mois' && !etroit}
              echec={lu !== null && lu.taches === null}
              onPrendre={(ev, t) =>
                prendre(ev, { genre: 'poser', id: t.id, duree: t.dureeMinutes ?? DUREE_TACHE })
              }
              onPlacer={(t, c) => void placer(t, c)}
              onOuvrir={activites.ouvrir}
              onCocher={(t) => void activites.cocher(t)}
              onToutReporter={() => void toutReporter()}
              onNouvelle={() => activites.nouvelle()}
              onFermer={() => setVolet(false)}
            />
          )}
          <div className="mails-annonces">
            {/* En s'effaçant, elle ne doit pas déplacer les questions sous la souris. */}
            <Annonce fait={gestes.fait} onAnnuler={() => void gestes.revenir()} onFini={taire} />
            {gestes.questions.map((q) => (
              <Prevenir
                key={q.jeton}
                question={q}
                occupee={gestes.occupees.has(q.jeton)}
                onPrevenir={() => void gestes.prevenir(q)}
                onSans={() => void gestes.sansPrevenir(q)}
                onAnnuler={() => void gestes.annulerQuestion(q)}
              />
            ))}
          </div>
        </div>
      </div>
      {ouvert && vuOuvert && (
        <Fiche
          key={vuOuvert.id}
          slug={slug}
          e={vuOuvert}
          agenda={agendas.find((a) => a.id === vuOuvert.agendaId)}
          depuis={ouvert.depuis}
          onFermer={() => setOuvert(null)}
          onModifier={(f: FicheEvenement) => {
            setOuvert(null);
            saisies.modifier(f);
          }}
          onConvertir={(f) => void convertir(f)}
          onRenvoyer={(f) => {
            setOuvert(null);
            saisies.reinviter(f, 'renvoyer');
          }}
          onSupprimer={(e, portee) => void supprimer(e, portee)}
          onTrie={() => void relire(true)}
        />
      )}
      {formulaire &&
        (edition.saisie.courrier ? (
          <Invitation {...formulaire} key={edition.id} invite={edition.invite} etroit={etroit} />
        ) : (
          <Formulaire
            {...formulaire}
            key={edition.id}
            base={edition.base}
            modifie={edition.modifie}
          />
        ))}
      {ajout && (
        <AjoutAgenda
          feries={agendas.some((a) => a.genre === 'feries')}
          onAjouter={ajouter}
          onFermer={() => setAjout(false)}
        />
      )}
      {immediate && <VisioImmediate lien={immediate} onFermer={() => setImmediate(null)} />}
      {activites.fenetres}
    </div>
  );
}
