import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api.js';
import { Icon } from '../../icons.js';
import {
  adressePiece,
  choisirContact,
  creerRedaction,
  fetchConversation,
  fetchImagesMail,
  marquerSansReponse,
  type Adresse,
  type ClaudeMail,
  type ConversationMail,
  type GesteMail,
  type LibelleMail,
  type LigneMail,
  type MessageMail,
  type ModeRedaction,
  type RedactionMail,
} from '../../messages.js';
import type { Marque } from './boites.js';
import { CorpsHtml, CorpsTexte } from './Corps.js';
import { DeBoite } from './DeBoite.js';
import { DemandeClaude } from './DemandeClaude.js';
import { Etiquette } from './Etiquette.js';
import { AutresGestes, gesteDeLaTouche, GestesMail } from './GestesMail.js';
import { InvitationRecue } from './InvitationRecue.js';
import { effet, enAttente, quitte } from './gestesMails.js';
import { quandRevient } from './inbox/regles.js';
import { Silhouettes, Suivi } from './Liste.js';
import { adresseMail } from './onglets.js';
import { Ecrit } from './redaction/Ecrit.js';
import { gardienDe } from './redaction/gardien.js';
import { estVide } from './redaction/nettoyer.js';
import { RdvConfirme } from './RdvConfirme.js';
import { Redaction } from './redaction/Redaction.js';
import { seModifie, type Envois } from './redaction/useEnvois.js';
import { sansContenu } from './redaction/useRedaction.js';
import { aUnRetard, Volet } from './Volet.js';
import { useFiche, useVolet } from './useFiche.js';
import type { Gestes } from './useGestes.js';
import { useTouches } from './useTouches.js';
import { imagesDistantes, initiales, nombre, nomDe, objetDe, quandLong, taille } from './textes.js';

type Props = {
  // L'espace de la conversation : tout ce qu'on en fait s'adresse à lui.
  slug: string;
  // L'espace affiché, où l'on reste en passant d'un mail à l'autre.
  ici?: string;
  // À qui est cette boîte, quand il y en a plusieurs.
  marque?: Marque | undefined;
  id: string;
  // Conversations de la liste d'où l'on vient, dans l'ordre ; `encore` : elle continue.
  ordre: LigneMail[];
  encore: boolean;
  libelles: LibelleMail[];
  // Adresse de la boîte.
  moi: string;
  envoisReels: boolean;
  tour: number;
  retour: string;
  envois: Envois;
  gestes: Gestes;
  // La boîte se classe d'ici.
  possible: boolean;
  onAide: () => void;
  // Classer à l'avenir les mails de cette adresse.
  onFiltrer: (de: string) => void;
  onSuivante: () => void;
  onChange: () => void;
  onInviter: () => void;
  // La fenêtre d'invitation s'ouvre.
  invite: boolean;
};
// Conversations restantes à partir desquelles la suite de la liste se charge.
const AVANCE = 3;
const estReponse = (r: RedactionMail) => r.mode === 'repondre' || r.mode === 'tous';

export function Lecture({
  slug,
  ici = slug,
  marque,
  id,
  ordre,
  encore,
  libelles,
  moi,
  envoisReels,
  tour,
  retour,
  envois,
  gestes,
  possible,
  onAide,
  onFiltrer,
  onSuivante,
  onChange,
  onInviter,
  invite,
}: Props) {
  const [lue, setLue] = useState<ConversationMail | null>(null);
  const [echec, setEchec] = useState<'absente' | 'panne' | null>(null);
  const [retiree, setRetiree] = useState(false);
  const [refus, setRefus] = useState(false);
  const [volet, setVolet] = useVolet();
  const [demandee, setDemandee] = useState(false);
  // Le mail en train de s'écrire sous la conversation. `auto` : le pilote vient de le demander.
  const [ecrite, setEcrite] = useState<{ r: RedactionMail; auto: boolean } | null>(null);
  // Refermés par le pilote : ils ne se rouvrent pas tout seuls à la relecture suivante.
  const [refermes, setRefermes] = useState<string[]>([]);
  const [muette, setMuette] = useState(false);
  const [vide, setVide] = useState(true);
  // Compte les textes venus de Claude : chacun repart d'un éditeur neuf.
  const [arrivee, setArrivee] = useState(0);
  const boutonFiche = useRef<HTMLButtonElement>(null);
  const titre = useRef<HTMLHeadingElement>(null);
  const defile = useRef<HTMLDivElement>(null);
  const jeton = useRef(0);

  const charger = useCallback(async () => {
    const mien = ++jeton.current;
    try {
      const c = await fetchConversation(slug, id);
      if (mien === jeton.current) {
        setLue(c);
        setEchec(null);
      }
      return c;
    } catch (e) {
      if (mien === jeton.current)
        setEchec(e instanceof ApiError && e.status === 404 ? 'absente' : 'panne');
      return null;
    }
  }, [slug, id]);
  const fiche = useFiche(slug, lue?.contact.etat === 'connu' ? lue.contact.id : null, tour);
  const enRetard = !volet && aUnRetard(fiche.fiche);
  const montrer = (ouvert: boolean) => {
    setVolet(ouvert);
    setDemandee(ouvert);
    if (!ouvert) boutonFiche.current?.focus();
  };
  useEffect(() => {
    void charger();
  }, [charger, tour]);
  const affichee = lue !== null;
  useLayoutEffect(() => {
    if (!affichee) return;
    titre.current?.focus({ preventScroll: true });
    // Un long fil s'ouvre sur son dernier message, le seul déplié.
    const d = defile.current;
    const dernier = d?.querySelector<HTMLElement>('.mails-message:last-of-type');
    if (d && dernier && dernier.offsetTop > d.clientHeight * 0.7)
      d.scrollTop = dernier.offsetTop - 12;
  }, [affichee]);

  const rang = ordre.findIndex((l) => l.id === id);
  // Lue, elle peut quitter la liste des non lus : ses voisines restent les mêmes.
  const dernierRang = useRef(-1);
  if (rang >= 0) dernierRang.current = rang;
  const precedente = ordre[(rang >= 0 ? rang : dernierRang.current) - 1];
  const suivante = rang >= 0 ? ordre[rang + 1] : ordre[dernierRang.current];
  const presqueAuBout = encore && rang >= 0 && rang >= ordre.length - AVANCE;
  useEffect(() => {
    if (presqueAuBout) onSuivante();
    // Une demande par page chargée.
  }, [presqueAuBout, ordre.length]);

  const repondu = async (sansReponse: boolean) => {
    setRefus(false);
    try {
      // Jusqu'au dernier mail affiché : celui qui arriverait entre-temps attend encore.
      await marquerSansReponse(slug, id, sansReponse && lue ? lue.ligne.dernierLe : null);
      setRetiree(sansReponse);
      onChange();
    } catch {
      setRefus(true);
    }
  };
  const aller = (l: LigneMail | undefined) => {
    if (l) location.hash = adresseMail(ici, l.id, l.boite);
  };
  /* ---------- Classer ---------- */
  const barre = useRef<HTMLDivElement>(null);
  const { faire } = gestes;
  const classer = useCallback(
    (ligne: LigneMail, geste: GesteMail, muet?: boolean) => {
      // Une relecture déjà partie montrerait encore l'ancien état.
      jeton.current += 1;
      setLue((l) => l && { ...l, ligne: effet(l.ligne, geste) });
      void faire([ligne], geste, muet).then((tenu) => {
        if (!tenu) void charger();
      });
    },
    [faire, charger],
  );
  const marquee = useRef('');
  const ranger = (geste: GesteMail) => {
    if (!lue) return;
    // Déjà vue sous ses yeux : l'afficher encore un instant ne la relit pas.
    if (geste.geste === 'non_lu') marquee.current = lue.ligne.dernierLe;
    classer(lue.ligne, geste);
    if (geste.geste === 'non_lu' || (quitte(geste) && !suivante)) location.hash = retour;
    else if (quitte(geste)) aller(suivante);
  };
  // Lue dès qu'elle s'affiche, une fois par dernier mail : « non lu » demandé ensuite reste.
  const aMarquer = possible && lue?.ligne.nonLu ? lue.ligne : null;
  useEffect(() => {
    if (!aMarquer || marquee.current === aMarquer.dernierLe) return;
    marquee.current = aMarquer.dernierLe;
    classer(aMarquer, { geste: 'lu' }, true);
  }, [aMarquer, classer]);

  /* ---------- Écrire ---------- */
  const { reprise, repris, jete } = envois;
  const redactions = lue?.redactions.filter((r) => !jete(r)) ?? [];
  const setClaude = (suivant: ClaudeMail | null) => setLue((l) => l && { ...l, claude: suivant });
  const remplacer = (r: RedactionMail) =>
    setLue(
      (l) =>
        l && {
          ...l,
          redactions: l.redactions.some((x) => x.id === r.id)
            ? l.redactions.map((x) => (x.id === r.id ? r : x))
            : [...l.redactions, r],
        },
    );
  useEffect(() => {
    if (reprise?.conversation !== id) return;
    setEcrite({ r: reprise, auto: true });
    repris();
  }, [reprise, repris, id]);
  // Une réponse commencée se retrouve là où on l'a laissée.
  const commencee = redactions.find((r) => seModifie(r) && !refermes.includes(r.id));
  const ouverte = ecrite ?? (commencee && !reprise ? { r: commencee, auto: false } : null);
  // Quitter la conversation garde le texte : la liste des brouillons se relit ensuite.
  const enCours = useRef(false);
  enCours.current = ouverte !== null;
  const { relireBientot } = envois;
  useEffect(
    () => () => {
      if (enCours.current) relireBientot();
    },
    [relireBientot],
  );
  const laissee = ouverte ? undefined : redactions.find(seModifie);

  /* ---------- Claude ---------- */
  const claude = lue?.claude ?? null;
  const reponse = [ouverte?.r, ...redactions].find((r) => r && seModifie(r) && estReponse(r));
  const attendClaude = claude?.enCours ?? false;
  const ailleurs = useRef(false);
  ailleurs.current = ouverte !== null && !estReponse(ouverte.r);
  const prendre = useCallback(
    (c: ConversationMail, remplacee = false) => {
      const r = c.redactions.find((x) => seModifie(x) && estReponse(x));
      // Quelques mots au pilote, sans rien rédiger : son texte n'a pas bougé.
      if (!r || !(r.claude || remplacee)) return;
      gardienDe(slug, r.id).oublier();
      setRefermes((x) => x.filter((y) => y !== r.id));
      // Un transfert s'écrit : la réponse attend qu'il soit fini ou refermé.
      if (ailleurs.current) return;
      // Le pilote écrit peut-être ailleurs : le clavier ne lui est repris que s'il attendait ici.
      const actif = document.activeElement;
      setEcrite({
        r,
        auto: !actif || actif === document.body || actif.closest('.inbox-demande') !== null,
      });
      setArrivee((n) => n + 1);
    },
    [slug],
  );
  // La réponse arrive par cette relecture ou par celle de la boîte.
  const attendait = useRef(false);
  // Avant l'affichage : sinon la réponse s'ouvrirait deux fois de suite.
  useLayoutEffect(() => {
    if (attendait.current && lue?.claude && !attendClaude && !lue.claude.erreur) prendre(lue);
    attendait.current = attendClaude;
  }, [lue, attendClaude, prendre]);

  const cible = lue?.messages.filter((m) => !m.brouillon).at(-1);
  const ecrire = async (mode: ModeRedaction) => {
    if (!cible) return;
    setMuette(false);
    try {
      setEcrite({ r: await creerRedaction(slug, mode, cible.id), auto: true });
    } catch {
      setMuette(true);
    }
  };
  const autour = new Set(
    [...(cible?.de ? [cible.de] : []), ...(cible?.a ?? []), ...(cible?.cc ?? [])]
      .map((g) => g.adresse.toLowerCase())
      .filter((adresse) => adresse !== moi.toLowerCase()),
  );
  const plusieurs = autour.size > 1;
  const quitter = (r: RedactionMail) => {
    setEcrite(null);
    if (sansContenu(r))
      setLue((l) => l && { ...l, redactions: l.redactions.filter((x) => x.id !== r.id) });
    else remplacer(r);
    setRefermes((x) => [...x, r.id]);
    titre.current?.focus({ preventScroll: true });
  };

  useTouches(true, (touche) => {
    const mode = { r: 'repondre', a: plusieurs ? 'tous' : 'repondre', f: 'transferer' }[touche];
    if (mode) {
      if (!ouverte && (!attendClaude || mode === 'transferer')) void ecrire(mode as ModeRedaction);
      return true;
    }
    if (touche === 'j' || touche === 'k') {
      aller(touche === 'j' ? suivante : precedente);
      return true;
    }
    if (touche === 'b' || touche === 'l') {
      const menu = barre.current?.querySelector<HTMLElement>(
        `[data-touche="${touche.toUpperCase()}"]`,
      );
      menu?.click();
      return Boolean(menu);
    }
    const geste = lue && gesteDeLaTouche(touche, [lue.ligne], possible);
    if (geste) {
      ranger(geste);
      return true;
    }
    if (touche !== 'u' && touche !== 'Escape') return false;
    // Ouverte par-dessus le mail, la fiche se ferme d'abord.
    if (touche === 'Escape' && volet && demandee) montrer(false);
    else location.hash = retour;
    return true;
  });

  const auteur = lue?.messages.filter((m) => !m.deMoi && !m.brouillon && m.de).at(-1)?.de;
  const outils = (
    <div className="mails-outils" ref={barre}>
      <a
        className="mails-bouton"
        href={retour}
        aria-label="Retour à la liste"
        title="Retour à la liste"
      >
        <Icon name="left" />
      </a>
      {lue && !echec && (
        <>
          <GestesMail
            lignes={[lue.ligne]}
            libelles={libelles}
            possible={possible}
            creer={(nom, fond) => gestes.creer(slug, nom, fond)}
            faire={ranger}
          />
          <AutresGestes
            lignes={[lue.ligne]}
            possible={possible}
            faire={ranger}
            onAide={onAide}
            filtrer={
              possible && auteur
                ? { nom: nomDe(auteur), onClick: () => onFiltrer(auteur.adresse) }
                : undefined
            }
          />
        </>
      )}
      <span className="mails-pousse" />
      {rang >= 0 && (
        <span className="mails-rang">
          {nombre(rang + 1)} sur {encore && 'plus de '}
          {nombre(ordre.length)}
        </span>
      )}
      <button
        type="button"
        className="mails-bouton mails-voisine"
        aria-label="Conversation précédente"
        title="Conversation précédente (K)"
        disabled={!precedente}
        onClick={() => aller(precedente)}
      >
        <Icon name="avant" />
      </button>
      <button
        type="button"
        className="mails-bouton mails-voisine"
        aria-label="Conversation suivante"
        title="Conversation suivante (J)"
        disabled={!suivante}
        onClick={() => aller(suivante)}
      >
        <Icon name="apres" />
      </button>
      {lue && !echec && (
        <button
          ref={boutonFiche}
          type="button"
          className="mails-fiche"
          aria-expanded={volet}
          aria-label={enRetard ? 'Fiche, une tâche est en retard' : 'Fiche'}
          title={enRetard ? 'Une tâche est en retard' : undefined}
          onClick={() => montrer(!volet)}
        >
          <Icon name="personne" />
          <span>Fiche</span>
          {enRetard && <i aria-hidden="true" />}
        </button>
      )}
    </div>
  );

  if (echec === 'absente' || (echec && !lue))
    return (
      <section className="mails-lecture" aria-label="Conversation">
        {outils}
        <div className="messages-vide">
          <h2>
            {echec === 'absente'
              ? 'Cette conversation n’est plus dans votre boîte'
              : 'Cette conversation ne se charge pas'}
          </h2>
          <p>
            {echec === 'absente'
              ? 'Elle a été supprimée depuis la dernière copie.'
              : 'Le serveur de l’OS n’a pas répondu.'}
          </p>
          {echec === 'absente' ? (
            <a className="btn" href={retour}>
              Revenir à la liste
            </a>
          ) : (
            <button type="button" className="btn" onClick={() => void charger()}>
              Réessayer
            </button>
          )}
        </div>
      </section>
    );
  if (!lue)
    return (
      <section className="mails-lecture" aria-label="Conversation">
        {outils}
        <Silhouettes />
      </section>
    );

  const { ligne, messages, lien } = lue;
  const bouton = (
    mode: ModeRedaction,
    nom: string,
    icone: string,
    touche: string,
    fort = false,
  ) => (
    <button
      type="button"
      className={`btn${fort ? ' primary' : ''}`}
      title={`${nom} (${touche})`}
      disabled={attendClaude && mode !== 'transferer'}
      onClick={() => void ecrire(mode)}
    >
      <Icon name={icone} />
      {nom}
    </button>
  );
  const attend = lue.attendReponse && !retiree;
  const confirme = retiree ? null : lue.confirme;
  const maintenant = new Date();
  return (
    <>
      <section className="mails-lecture" aria-label={objetDe(ligne)}>
        {outils}
        <div className="mails-defile" ref={defile}>
          <div className="mails-fil">
            <header>
              <h2 ref={titre} tabIndex={-1}>
                {objetDe(ligne)}
              </h2>
              <Suivi l={ligne} possible={possible} faire={ranger} />
              {marque && (
                <p className="mails-recu">
                  <DeBoite marque={marque} /> {moi}
                </p>
              )}
              <p>
                {enAttente(ligne, maintenant) && (
                  <span className="mails-note attente">
                    <Icon name="clock" />
                    En attente, revient {quandRevient(ligne.attente!, maintenant)}
                  </span>
                )}
                {libelles
                  .filter((l) => ligne.libelles.includes(l.id))
                  .map((l) => (
                    <Etiquette key={l.id} libelle={l} />
                  ))}
              </p>
            </header>
            {messages.map((m, i) => (
              <Message
                key={m.id}
                slug={slug}
                m={m}
                moi={moi}
                ouvertAuDepart={i === messages.length - 1}
              />
            ))}
            {redactions
              .filter((r) => !seModifie(r) && r.id !== ouverte?.r.id)
              .map((r) => (
                <Ecrit
                  key={r.id}
                  slug={slug}
                  r={r}
                  onModifier={(x) => void envois.annuler(x)}
                  onChange={(x) => {
                    remplacer(x);
                    if (seModifie(x)) setEcrite({ r: x, auto: true });
                    onChange();
                  }}
                />
              ))}
            {ouverte && (
              <Redaction
                key={`${ouverte.r.id} ${arrivee}`}
                slug={slug}
                depart={ouverte.r}
                forme="reponse"
                moi={moi}
                envoisReels={envoisReels}
                pour={marque}
                signatures={envois.signatures(slug)}
                plusieurs={plusieurs}
                auto={ouverte.auto}
                occupe={attendClaude && estReponse(ouverte.r)}
                onVide={setVide}
                onPartie={(r) => {
                  setEcrite(null);
                  remplacer(r);
                  setClaude(null);
                  titre.current?.focus({ preventScroll: true });
                  envois.partie(r);
                }}
                onJeter={(r) => {
                  setEcrite(null);
                  titre.current?.focus({ preventScroll: true });
                  envois.jeter(r);
                }}
                onFermer={quitter}
              />
            )}
            {confirme && (
              <RdvConfirme slug={slug} c={confirme} occupe={invite} onCreer={onInviter} />
            )}
            <div className="mails-actions">
              {!ouverte && laissee && (
                <button
                  type="button"
                  className="btn primary"
                  disabled={attendClaude && estReponse(laissee)}
                  onClick={() => setEcrite({ r: laissee, auto: true })}
                >
                  <Icon name="edit" />
                  Reprendre {laissee.mode === 'transferer' ? 'le transfert' : 'ma réponse'}
                </button>
              )}
              {!ouverte && cible && (
                <>
                  {bouton(
                    'repondre',
                    'Répondre',
                    'repondre',
                    'R',
                    attend && !laissee && (!confirme || confirme.cree !== null),
                  )}
                  {plusieurs && bouton('tous', 'Répondre à tous', 'repondreTous', 'A')}
                  {bouton('transferer', 'Transférer', 'transferer', 'F')}
                  {lue.contact.etat !== 'aucun' && (!confirme || confirme.cree) && (
                    <button
                      type="button"
                      className="btn"
                      aria-disabled={invite}
                      onClick={onInviter}
                    >
                      <Icon name="camera" />
                      {invite ? 'Ouverture…' : 'Visio'}
                    </button>
                  )}
                </>
              )}
              {lien && messages.some((m) => m.brouillon) && (
                <a className="btn" href={lien} target="_blank" rel="noopener noreferrer">
                  Finir le brouillon dans Gmail
                  <Icon name="external" />
                  <span className="sr-only">(nouvel onglet)</span>
                </a>
              )}
              {attend && !ouverte && (
                <button type="button" className="btn ghost" onClick={() => void repondu(true)}>
                  Pas de réponse à faire
                </button>
              )}
              {retiree && (
                <p role="status">
                  <span>Retiré de « À répondre ».</span>{' '}
                  <button type="button" className="mails-lien" onClick={() => void repondu(false)}>
                    Annuler
                  </button>
                </p>
              )}
            </div>
            {cible && lue.contact.etat !== 'aucun' && (
              <DemandeClaude
                slug={slug}
                id={id}
                claude={claude}
                ecrit={
                  reponse !== undefined && !(ouverte?.r === reponse ? vide : estVide(reponse.corps))
                }
                longue={messages.length > 2}
                garder={() =>
                  reponse ? gardienDe(slug, reponse.id).garder() : Promise.resolve(true)
                }
                onChange={setClaude}
                relire={(remplacee) =>
                  void charger().then((c) => {
                    if (c && remplacee) prendre(c, true);
                  })
                }
              />
            )}
            {muette && (
              <p role="alert" className="mails-erreur">
                Votre réponse ne s’ouvre pas. Réessayez dans un instant.
              </p>
            )}
            {refus && (
              <p role="alert" className="mails-erreur">
                Votre choix n’a pas été enregistré. Réessayez dans un instant.
              </p>
            )}
          </div>
        </div>
      </section>
      {volet && (
        <Volet
          slug={slug}
          ici={ici}
          contact={lue.contact}
          objet="échange"
          autres={lue.autres}
          entreprise={
            libelles.find((l) => ligne.libelles.includes(l.id) && l.entreprise)?.entreprise?.id
          }
          mail={objetDe(ligne)}
          fiche={fiche}
          demandee={demandee}
          onFermer={() => montrer(false)}
          choisir={(contactId) => choisirContact(slug, id, contactId)}
          relire={async () => (await charger())?.contact ?? null}
        />
      )}
    </>
  );
}

const liste = (gens: Adresse[], moi: string) =>
  gens.map((g) => (g.adresse.toLowerCase() === moi ? 'moi' : nomDe(g))).join(', ');
const AUCUNE: Record<string, string> = {};

function Message({
  slug,
  m,
  moi,
  ouvertAuDepart,
}: {
  slug: string;
  m: MessageMail;
  moi: string;
  ouvertAuDepart: boolean;
}) {
  const [ouvert, setOuvert] = useState(ouvertAuDepart);
  const [distantes, setDistantes] = useState(false);
  const [integrees, setIntegrees] = useState(AUCUNE);
  const [sansImages, setSansImages] = useState(false);
  const html = m.html ?? '';
  const aPlacer = ouvert && /cid:/i.test(html) && m.pieces.some((p) => p.integree);
  useEffect(() => {
    if (!aPlacer) return;
    let actuel = true;
    fetchImagesMail(slug, m.id).then(
      (images) => actuel && setIntegrees(images),
      () => actuel && setSansImages(true),
    );
    return () => {
      actuel = false;
    };
  }, [slug, m.id, aPlacer]);

  const nom = m.deMoi ? 'Moi' : m.de ? nomDe(m.de) : 'Expéditeur inconnu';
  const recu = [
    !m.deMoi && m.de?.nom ? m.de.adresse : '',
    m.a.length > 0 ? `à ${liste(m.a, moi)}` : '',
    m.cc.length > 0 ? `copie à ${liste(m.cc, moi)}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const masquees = useMemo(
    () => ouvert && !distantes && imagesDistantes(html),
    [ouvert, distantes, html],
  );
  const pieces = m.pieces.filter((p) => !p.integree);
  const invite =
    !m.deMoi &&
    m.pieces.some(
      (p) => /^(text\/calendar|application\/ics)/i.test(p.type) || /\.ics$/i.test(p.nom),
    );

  return (
    <article className="mails-message">
      <button type="button" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <span className={`mails-avatar${m.deMoi ? ' moi' : ''}`} aria-hidden="true">
          {initiales(m.deMoi && m.de ? nomDe(m.de) : nom) || <Icon name="personne" />}
        </span>
        <span className="mails-entete">
          <b>
            {nom}
            {m.brouillon && <em> Brouillon</em>}
          </b>{' '}
          <small title={ouvert ? recu : undefined}>{ouvert ? recu : m.extrait}</small>
        </span>{' '}
        <time dateTime={m.recuLe}>{quandLong(m.recuLe)}</time>
      </button>
      {ouvert && (
        <div className="mails-corps">
          {invite && <InvitationRecue slug={slug} messageId={m.id} />}
          {masquees && (
            <p className="mails-images">
              <Icon name="info" />
              <span>Images masquées : les afficher signalerait votre lecture.</span>
              <button type="button" className="mails-lien" onClick={() => setDistantes(true)}>
                Afficher les images
              </button>
            </p>
          )}
          {m.html ? (
            <CorpsHtml html={m.html} integrees={integrees} distantes={distantes} />
          ) : m.texte?.trim() ? (
            <CorpsTexte texte={m.texte} />
          ) : (
            <p className="mails-images">Ce mail n’a pas de texte.</p>
          )}
          {sansImages && (
            <p className="mails-images">Les images jointes au texte ne se chargent pas.</p>
          )}
          {m.tronque && (
            <p className="mails-images">Ce mail est très long : la fin n’est pas copiée ici.</p>
          )}
          {pieces.length > 0 && (
            <ul className="mails-pieces" aria-label="Pièces jointes">
              {pieces.map((p) => (
                <li key={p.id}>
                  <a href={adressePiece(slug, p.id)} download={p.nom} title={p.nom}>
                    <Icon name="file" />
                    <span>{p.nom}</span> <small>{taille(p.taille)}</small>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
