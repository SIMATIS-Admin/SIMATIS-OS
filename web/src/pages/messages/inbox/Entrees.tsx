// Avant les composants : à force égale, l'Inbox reprend les règles des Mails.
import '../messages.css';
import './inbox.css';
import './entree.css';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SujetVue } from '../../../api.js';
import { Annonce } from '../Annonce.js';
import { CouleurClient } from '../clients.js';
import { adresseEntree, adresseInbox, NOUVELLE } from '../onglets.js';
import { Ajout } from './Ajout.js';
import { ColonneInbox } from './ColonneInbox.js';
import { DemandeListe } from './Demande.js';
import { Entree } from './Entree.js';
import { FinRevue } from './FinRevue.js';
import { gestesInbox } from './gestes.js';
import { ListeInbox } from './ListeInbox.js';
import {
  clients,
  enAttente,
  groupes,
  NATURES,
  pourQuand,
  VUES,
  type OrdreInbox,
  type VueInbox,
} from './regles.js';
import { Traitees } from './Traitees.js';
import { useAjout, type ClientRepris } from './useAjout.js';
import { useAssistant } from './useAssistant.js';
import { useEntrees } from './useEntrees.js';

type Props = {
  slug: string;
  vue: VueInbox;
  // Entrée ouverte, ou « nouvelle » pour en ajouter une.
  entree?: string;
  // Le client de cette vue, quand il n'a aucune entrée pour dire son nom.
  nomClient?: string;
  // Vers les mails du même client.
  pont?: ReactNode;
  // Augmente quand une source vient d'être relevée.
  releve?: number;
  // Prévient le menu, dont la pastille compte les entrées.
  onChange?: () => void;
};

const CLE_ORDRE = 'simatis.inbox.ordre';
const ordreGarde = (): OrdreInbox => {
  try {
    return localStorage.getItem(CLE_ORDRE) === 'arrivee' ? 'arrivee' : 'echeance';
  } catch {
    return 'echeance';
  }
};

export function Entrees({
  slug,
  vue: demandee,
  entree,
  nomClient,
  pont,
  releve = 0,
  onChange,
}: Props) {
  const source = useEntrees(slug, onChange);
  const { entrees, annonce, relire } = source;
  useEffect(() => {
    if (releve > 0) void relire();
  }, [releve, relire]);
  const teinte = useContext(CouleurClient);
  const assistant = useAssistant(slug);
  const gestes = gestesInbox(slug, source);
  // Une entrée ouverte garde derrière elle la vue d'où elle vient.
  const [vue, setVue] = useState(demandee);
  if (!entree && vue !== demandee) setVue(demandee);
  const [ordre, setOrdre] = useState(ordreGarde);
  const [colonneOuverte, setColonneOuverte] = useState(false);
  const boutonColonne = useRef<HTMLButtonElement>(null);
  const maintenant = new Date();

  const l = entrees ?? [];
  const client = clients(l, slug, maintenant).find((c) => c.cle === vue);
  const titre =
    VUES.find((v) => v.vue === vue)?.nom ??
    NATURES.find((n) => `n:${n.nature}` === vue)?.nom ??
    client?.nom ??
    nomClient ??
    'Client';
  const triees = groupes(l, vue, ordre, maintenant);
  const retour = adresseInbox(slug, vue);
  const aller = (adresse: string) => {
    location.hash = adresse;
  };

  /* ---------- L'entrée ouverte ---------- */
  // Celle qu'on vient de décider quitte la liste avant que la page change : elle reste à l'écran.
  const gardee = useRef<SujetVue | null>(null);
  const trouvee = l.find((s) => s.id === entree);
  if (trouvee) gardee.current = trouvee;
  const ouverte = trouvee ?? (gardee.current?.id === entree ? gardee.current : null);
  const [partie, setPartie] = useState<string | null>(null);
  const [envois, setEnvois] = useState<ReadonlySet<string>>(new Set());
  // Son envoi est en route ; les autres entrées se décident pendant ce temps.
  const occupe = entree !== undefined && envois.has(entree);

  // La revue : les entrées dans l'ordre où elles étaient. Ce qui est décidé se lit dans la liste, une
  // annulation compte donc de nouveau comme à faire.
  const [revue, setRevue] = useState<{ ids: string[]; finie: boolean } | null>(null);
  const restante = (id: string) => l.some((s) => s.id === id && !enAttente(s, maintenant));
  const enRevue = revue && !revue.finie && entree && revue.ids.includes(entree) ? revue : null;
  const faites = revue ? revue.ids.filter((id) => !restante(id)).length : 0;
  useEffect(() => {
    // Une autre vue ou une entrée prise ailleurs met fin à la revue.
    setRevue((r) => (r && (entree ? r.ids.includes(entree) && !r.finie : r.finie) ? r : null));
  }, [entree, vue]);

  const plat = enRevue
    ? enRevue.ids.flatMap(
        (id) => l.find((s) => s.id === id) ?? (id === entree ? ouverte : null) ?? [],
      )
    : triees.flatMap((g) => g.lignes);
  const ids = useRef<string[]>([]);
  // Une fois décidée, elle n'a plus de place dans la liste : c'est celle qu'elle avait qui compte.
  if (plat.some((s) => s.id === entree)) ids.current = plat.map((s) => s.id);
  const rang = entree ? ids.current.indexOf(entree) : -1;
  const encore = (id: string) =>
    enRevue ? restante(id) : l.some((s) => s.id === id && s.id !== entree);
  const voisine = (sens: 1 | -1): SujetVue | undefined => {
    if (rang < 0) return undefined;
    const cote = sens > 0 ? ids.current.slice(rang + 1) : ids.current.slice(0, rang).reverse();
    const id = cote.find(encore);
    return l.find((s) => s.id === id);
  };
  const suivante = voisine(1);
  // Lu au moment d'avancer : un envoi a pu durer, et le pilote ouvrir autre chose.
  const present = useRef({ entree, suivante });
  present.current = { entree, suivante };
  const avancer = () => {
    const s = present.current.suivante;
    if (s) return aller(adresseEntree(slug, s.id));
    if (enRevue) setRevue({ ...enRevue, finie: true });
    aller(retour);
  };
  const decider = (geste: () => Promise<boolean>, attendre = false) => {
    if (occupe || partie === entree) return;
    if (!attendre) {
      const id = entree ?? null;
      setPartie(id);
      avancer();
      void geste().finally(() => setPartie((p) => (p === id ? null : p)));
      return;
    }
    const id = entree!;
    const enRoute = (oui: boolean) =>
      setEnvois((e) => new Set(oui ? [...e, id] : [...e].filter((x) => x !== id)));
    enRoute(true);
    void geste()
      .then((fait) => {
        if (fait && present.current.entree === entree) avancer();
      })
      .finally(() => enRoute(false));
  };
  /* ---------- Ajouter ---------- */
  const [aCorriger, setACorriger] = useState<string | null>(null);
  const ajout = useAjout(slug, async (s, claude) => {
    const nom = s.entreprise?.nom ?? s.contact?.nom;
    await source.agir({
      faire: () =>
        Promise.resolve({
          texte: claude
            ? `Ajoutée, ${nom ? `rattachée à ${nom}` : 'sans client reconnu'}${s.echeance ? `, ${pourQuand(s.echeance, new Date())}` : ''}.`.replace(
                /\.\.$/,
                '.',
              )
            : 'Ajoutée telle quelle.',
        }),
    });
    if (present.current.entree !== NOUVELLE) return;
    setACorriger(claude ? s.id : null);
    aller(adresseEntree(slug, s.id));
  });
  const sien = client && { nom: client.nom, couleur: teinte(client.cle) ?? client.couleur };
  const repris: ClientRepris | null =
    !client || !sien
      ? null
      : client.cle.startsWith('i:')
        ? { ...sien, espace: client.cle.slice(2) }
        : { ...sien, espace: slug, entreprise: client.cle.slice(2) };

  const lancerRevue = (choisies: string[]) => {
    const [premiere] = choisies;
    if (!premiere) return;
    setRevue({ ids: choisies, finie: false });
    aller(adresseEntree(slug, premiere));
  };

  const fermer = () => {
    if (!colonneOuverte) return;
    setColonneOuverte(false);
    boutonColonne.current?.focus();
  };

  return (
    <div className="mails inbox">
      <ColonneInbox
        slug={slug}
        vue={vue}
        entrees={l}
        maintenant={maintenant}
        ouverte={colonneOuverte}
        onFermer={fermer}
      />
      {colonneOuverte && (
        <button
          type="button"
          className="mails-voile"
          aria-label="Fermer les vues"
          onClick={fermer}
        />
      )}
      <ListeInbox
        slug={slug}
        vue={vue}
        titre={titre}
        entrees={entrees}
        echec={source.echec}
        relire={source.relire}
        groupes={triees}
        ordre={ordre}
        onOrdre={(o) => {
          setOrdre(o);
          try {
            localStorage.setItem(CLE_ORDRE, o);
          } catch {
            // Fenêtre privée : l'ordre vaut pour cette visite.
          }
        }}
        maintenant={maintenant}
        gestes={gestes}
        annuler={source.annuler}
        ouverte={entree ?? (revue?.finie ? '' : undefined)}
        boutonColonne={boutonColonne}
        colonneOuverte={colonneOuverte}
        onColonne={() => setColonneOuverte(true)}
        onRevue={() => lancerRevue(triees.flatMap((g) => g.lignes.map((s) => s.id)))}
        pont={pont}
        faites={
          (vue === 'traitees' || vue === 'claude') && (
            <Traitees
              key={vue}
              slug={slug}
              vue={vue}
              tour={source.tour}
              gestes={gestes}
              maintenant={maintenant}
            />
          )
        }
        demande={(affichees, choisies) => (
          <DemandeListe
            slug={slug}
            affichees={affichees}
            choisies={choisies}
            entrees={l}
            maintenant={maintenant}
            assistant={assistant}
            gestes={gestes}
            onCommencer={lancerRevue}
          />
        )}
      />
      {revue?.finie && !entree && (
        <FinRevue
          slug={slug}
          faites={faites}
          passees={revue.ids.length - faites}
          onRevoir={() => lancerRevue(revue.ids.filter(restante))}
          onListe={() => setRevue(null)}
        />
      )}
      {entree && ouverte && (
        <Entree
          key={entree}
          slug={slug}
          s={ouverte}
          source={source}
          gestes={gestes}
          maintenant={maintenant}
          retour={retour}
          place={rang >= 0 ? { rang: rang + 1, total: ids.current.length } : null}
          revue={enRevue && { faites, total: enRevue.ids.length }}
          precedente={voisine(-1)}
          suivante={suivante}
          aller={(s) => aller(adresseEntree(slug, s.id))}
          passer={avancer}
          assistant={assistant}
          aCorriger={aCorriger === entree}
          decider={decider}
          occupe={occupe}
        />
      )}
      {entree === NOUVELLE && (
        <Ajout slug={slug} ajout={ajout} client={repris} arret={assistant.arret} retour={retour} />
      )}
      {entree && entree !== NOUVELLE && !ouverte && entrees && (
        <section className="mails-lecture" aria-label="Entrée">
          <div className="messages-vide">
            <h2>Cette entrée n’est plus à décider</h2>
            <p>Elle a été rangée ou traitée entre-temps.</p>
            <a className="btn" href={retour}>
              Revenir à la liste
            </a>
          </div>
        </section>
      )}
      <Annonce fait={annonce} onAnnuler={source.annuler} onFini={source.oublier} />
    </div>
  );
}
