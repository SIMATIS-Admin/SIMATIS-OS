import { useEffect, useRef, useState } from 'react';
import {
  annulerReportChezClient,
  changerDureeChezClient,
  fetchCockpitClient,
  fetchRadar,
  lancerRoutine,
  reporterChezClient,
  type ActionDuPlan,
  type CandidatCockpit,
} from '../../api.js';
import { useBilanRoutines } from '../../bilanRoutines.js';
import { Fenetre } from '../Fenetre.js';
import { adresseOnglet } from '../messages/onglets.js';
import { Alertes, type Alerte } from './Alertes.js';
import type { Rubrique } from './Aujourdhui.js';
import { AValider, Preparation } from './AValider.js';
import { messageDeRelance, phraseDuClient } from './phraseClient.js';
import { Chargement, Depliant } from './Depliant.js';
import { BoutonPhrase, EnTete } from './EnTete.js';
import { cocher, datesDAvant, direFait, direReport, tachesDe } from './gestes.js';
import { Ligne, type GestesLigne } from './Ligne.js';
import { adresseDe, aFaire, aPreparer, lots, lotsFinis, type LigneCockpit } from './lots.js';
import { MenuPlus } from './MenuPlus.js';
import { Message } from './Message.js';
import { MessageACopier } from './MessageACopier.js';
import { dateDeReport, dateLongue } from './outils.js';
import type { Geste } from './phrase.js';
import { DepuisLeDebut, PlanDAction, ProchainesDates } from './PlanDuClient.js';
import { useJour } from './useJour.js';

const lire = (slug: string) => fetchCockpitClient(slug);

// Le Cockpit d'un client : la même phrase et les mêmes listes que Mon activité, sur ce seul espace,
// avec son plan d'action et ses prochaines dates.
export function Client({
  slug,
  nom,
  dansBoite,
  aConfirmer,
  rubriques,
}: {
  slug: string;
  nom: string;
  // « dans l'Inbox » : la boîte ne porte pas le même nom pour tous les pilotes.
  dansBoite: string;
  // Blocs de l'agenda que l'OS n'a pas su classer.
  aConfirmer: number;
  rubriques: Rubrique[];
}) {
  const titre = useRef<HTMLHeadingElement>(null);
  const {
    maintenant,
    jour,
    donnees: d,
    enPlace,
    erreur,
    erreurAction,
    message,
    setMessageTenu,
    attente,
    charger,
    relire,
    agir,
  } = useJour(slug, lire, () => {
    if (document.activeElement === document.body) titre.current?.focus({ preventScroll: true });
  });
  const [fenetre, setFenetre] = useState<string | null>(null);
  const [aRelancer, setARelancer] = useState<ActionDuPlan | null>(null);
  const { bilan } = useBilanRoutines(slug);
  // Contacts qui ont répondu à la prospection (Radar). Sans réponse du Radar, rien ne s'affiche.
  const [reponses, setReponses] = useState(0);
  useEffect(() => {
    let actif = true;
    fetchRadar(slug)
      .then((r) => r.ontRepondu.total)
      .then(
        (n) => actif && setReponses(n),
        () => actif && setReponses(0),
      );
    return () => {
      actif = false;
    };
  }, [slug]);

  const nomEspace = () => nom;
  const report = d ? dateDeReport(d.selection.reporterAu, jour) : { quand: '', court: '' };
  const candidats = (d?.selection.candidats ?? []).filter(enPlace);
  // Sous un lot, son nom n'apprendrait rien : tout ici est à lui.
  const aValider = d ? lots(candidats, d.attente, { slug, dansBoite, nomEspace: () => '' }) : [];
  const finis = d ? lotsFinis(`${slug}:${jour}`, aValider) : [];
  const { priorites, plusTard } = aFaire(candidats);
  const preparations = aPreparer(candidats, d?.selection.relances ?? {});

  const ouvrirLigne = (l: LigneCockpit) => {
    const page = adresseDe(slug, l);
    if (page) location.hash = page;
    else if (l.genre !== 'mails')
      location.hash =
        l.genre === 'sujet'
          ? adresseOnglet(slug, 'inbox')
          : (l.ecran ?? l.fiche ?? `#/${slug}/taches`);
  };
  const reporter = (cle: string, cartes: CandidatCockpit[]) => {
    if (!d) return;
    const taches = tachesDe(cartes);
    const avant = datesDAvant(taches);
    const ids = taches.map((c) => c.sourceId);
    void agir(cle, () => reporterChezClient(slug, d.selection.reporterAu, ids), {
      dire: () => direReport(taches, report.quand, () => annulerReportChezClient(slug, avant)),
    });
  };
  const gestes: GestesLigne = {
    nomEspace,
    report,
    attente,
    onCommencer: ouvrirLigne,
    onLancer: ouvrirLigne,
    onFait: (c) =>
      void agir(c.id, () => cocher(c, true), {
        genre: 'fait',
        dire: (r) => direFait(c, r, () => cocher(c, false)),
      }),
    onReporter: reporter,
    onDuree: (c, m) => void agir(c.id, () => changerDureeChezClient(slug, c.sourceId, m)),
  };
  const geste = (g: Geste) => {
    if (g.genre === 'ligne') ouvrirLigne(g.ligne);
    if (g.genre === 'action') setARelancer(d?.plan?.actions.find((a) => a.id === g.id) ?? null);
  };

  const phrase =
    d &&
    phraseDuClient({
      slug,
      nom,
      maintenant,
      rdv: d.rdv,
      plan: d.plan,
      lots: aValider,
      lignes: [...priorites, ...plusTard],
      aPreparer: preparations.reduce((n, p) => n + p.n, 0),
    });
  const alertes: Alerte[] = [
    ...(erreur
      ? [
          {
            texte: d ? `L'écran n'est plus à jour. ${erreur}` : erreur,
            action: 'Réessayer',
            agir: charger,
          },
        ]
      : []),
    ...(d?.agenda === 'erreur'
      ? [
          {
            texte: 'Agenda indisponible : des rendez-vous peuvent manquer.',
            action: 'Réessayer',
            agir: charger,
          },
        ]
      : []),
    ...(aConfirmer > 0
      ? [
          {
            texte: `${aConfirmer} rendez-vous à confirmer`,
            action: 'Voir les rendez-vous',
            lien: `#/${slug}/rendez-vous`,
          },
        ]
      : []),
  ];
  const ouverte = rubriques.find((r) => r.id === fenetre);
  const menu = [
    ...rubriques.map((r) => ({ titre: r.titre, agir: () => setFenetre(r.id) })),
    ...(reponses > 0
      ? [
          {
            titre: `Contacts qui ont répondu (${reponses})`,
            agir: () => (location.hash = `#/${slug}/radar`),
          },
        ]
      : []),
  ];

  return (
    <section className="aj aj-client" aria-label={`Cockpit de ${nom}`}>
      <Alertes alertes={alertes} />
      {erreurAction && (
        <p className="alert amber" role="alert">
          {erreurAction}
        </p>
      )}
      {!d && !erreur ? (
        <Chargement texte={`Chargement du Cockpit de ${nom}`} />
      ) : (
        <EnTete
          jour={dateLongue(jour)}
          titre={phrase?.titre ?? "Le Cockpit n'a pas pu s'afficher"}
          sous={phrase?.sous ?? null}
          repere={titre}
        >
          {phrase?.bouton && <BoutonPhrase bouton={phrase.bouton} onGeste={geste} />}
          <MenuPlus entrees={menu} />
        </EnTete>
      )}

      {d && (
        <div className="aj-duo">
          <div>
            {d.plan && <PlanDAction slug={slug} plan={d.plan} onRelancer={setARelancer} />}
            <AValider lots={aValider} finis={finis}>
              {preparations.map((p) => (
                <Preparation
                  key={p.espace}
                  prep={p}
                  blocage={bilan?.blocage?.type ?? null}
                  espace={nom}
                  occupe={!!attente.preparer}
                  onPreparer={() =>
                    void agir('preparer', () => lancerRoutine(slug, 'quotidienne'), {
                      dire: () => ({
                        texte: 'Claude prépare les relances. Elles arriveront ici.',
                      }),
                    })
                  }
                >
                  {candidats
                    .filter((c) => c.mail === 'attendue')
                    .map((c) => (
                      <Ligne key={c.id} l={c} secondaire {...gestes} />
                    ))}
                </Preparation>
              ))}
            </AValider>
            <section className="aj-bloc" aria-labelledby="aj-a-faire">
              <header>
                <h3 id="aj-a-faire">À faire vous-même</h3>
              </header>
              {priorites.length > 0 ? (
                <ul className="aj-panneau">
                  {priorites.map((l) => (
                    <Ligne key={l.id} l={l} {...gestes} />
                  ))}
                </ul>
              ) : (
                <p className="aj-vide">Aucune tâche pour aujourd’hui.</p>
              )}
              {plusTard.length > 0 && (
                <Depliant titre={`Plus tard (${plusTard.length})`}>
                  {plusTard.map((l) => (
                    <Ligne key={l.id} l={l} secondaire {...gestes} />
                  ))}
                </Depliant>
              )}
            </section>
          </div>
          <div>
            {d.plan && <DepuisLeDebut plan={d.plan} />}
            <ProchainesDates d={d} jour={jour} />
          </div>
        </div>
      )}

      <Message
        message={message}
        onTenir={setMessageTenu}
        onAnnuler={() => {
          const annuler = message?.annuler;
          setMessageTenu(false);
          if (annuler) void agir('annuler', annuler);
        }}
      />
      {ouverte && (
        <Fenetre
          titre={ouverte.titre}
          large
          onFermer={() => {
            setFenetre(null);
            relire().catch(() => undefined);
          }}
        >
          {ouverte.contenu}
        </Fenetre>
      )}
      {aRelancer && (
        <Fenetre titre={`Relancer ${aRelancer.qui?.nom}`} onFermer={() => setARelancer(null)}>
          <MessageACopier
            nom={`Message à ${aRelancer.qui?.nom}`}
            depart={messageDeRelance(aRelancer)}
          />
        </Fenetre>
      )}
    </section>
  );
}
