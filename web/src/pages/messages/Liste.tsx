import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icon } from '../../icons.js';
import type {
  FiltreMails,
  GesteMail,
  LibelleMail,
  LigneMail,
  RedactionMail,
} from '../../messages.js';
import { melees, type Marque } from './boites.js';
import { Bouton, Case, sansDouble } from './Boutons.js';
import { DeBoite, teinte } from './DeBoite.js';
import { Etiquette } from './Etiquette.js';
import { AutresGestes, gesteDeLaTouche, GestesMail } from './GestesMail.js';
import { actions, enAttente, quitte } from './gestesMails.js';
import { useEmporter, type Glisse } from './glisser.js';
import { jourDit, retours } from './inbox/regles.js';
import { adresseMail } from './onglets.js';
import { estDouteux, estProgramme } from './redaction/useEnvois.js';
import {
  interlocuteur,
  laisseDepuis,
  nombre,
  nomDe,
  objetDe,
  pluriel,
  quandCourt,
  quandLong,
} from './textes.js';
import type { Boite } from './useBoite.js';
import type { Gestes } from './useGestes.js';
import { useGlisser } from './useGlisser.js';
import type { DemandeListe, Pages } from './usePages.js';
import { useTouches } from './useTouches.js';

const FILTRES: { filtre: FiltreMails; nom: string }[] = [
  { filtre: 'nonlus', nom: 'Non lus' },
  { filtre: 'pj', nom: 'Avec pièce jointe' },
];
// Distance au bas de la liste à partir de laquelle la suite se charge.
const AVANCE = 600;

function Ligne({
  slug,
  l,
  marque,
  nommee,
  libelles,
  tous,
  archive,
  brouillons,
  reponse,
  possible,
  coche,
  onCocher,
  creer,
  faire,
  emporter,
  lacher,
}: {
  slug: string;
  l: LigneMail;
  // À qui est la boîte, quand il y en a plusieurs. `nommee` : elles sont mêlées ici.
  marque: Marque | undefined;
  nommee: boolean;
  // Ceux à montrer, et tous ceux de la boîte.
  libelles: LibelleMail[];
  tous: LibelleMail[];
  archive: boolean;
  // Dans la vue Brouillons.
  brouillons: boolean;
  // Une réponse attend dans cette conversation : préparée par Claude, ou commencée.
  reponse: 'prete' | 'commencee' | undefined;
  possible: boolean;
  coche: boolean;
  onCocher: (suite: boolean) => void;
  creer: (nom: string, fond: string | null) => Promise<string>;
  faire: (geste: GesteMail) => void;
  // Vers un dossier de la colonne : rend tout ce qui part avec cette ligne. null : rien ne peut partir.
  emporter: (() => LigneMail[]) | null;
  lacher: () => void;
}) {
  const maintenant = new Date();
  const permises = actions([l], possible, maintenant);
  const demain = () => {
    const retour = retours(maintenant).find((r) => r.nom === 'Demain');
    if (retour) faire({ geste: 'attente', jusqua: retour.date.toISOString() });
  };
  const glisse = useGlisser(
    permises.includes('archiver') ? () => faire({ geste: 'archiver' }) : null,
    permises.includes('attente') ? demain : null,
  );
  const { noter, poignee } = useEmporter(emporter, lacher);
  // Le client compte plus que le reste.
  const vues = [...libelles]
    .sort((a, b) => Number(!a.entreprise) - Number(!b.entreprise))
    .slice(0, 2);
  const noms = libelles.map((x) => x.nom).join(', ');
  const laisse = brouillons && l.brouillonLe && laisseDepuis(l.brouillonLe, maintenant);
  return (
    <li
      data-ligne={l.id}
      data-droite="Archiver"
      data-gauche="Demain"
      className={`mails-ligne mails-conv${l.nonLu ? ' non-lu' : ''}${coche ? ' choisie' : ''}${marque ? ' de-boite' : ''}`}
      style={teinte(marque)}
      {...glisse}
      {...poignee}
      onPointerDown={(e) => {
        noter(e);
        glisse.onPointerDown(e);
      }}
    >
      <Case nom={`Sélectionner : ${objetDe(l)}`} coche={coche} onChange={onCocher} />
      <Suivi l={l} possible={possible} faire={faire} />
      {/* Sinon le navigateur emporterait le lien, pas la ligne. */}
      <a href={adresseMail(slug, l.id, l.boite)} data-mail={l.id} draggable={false}>
        <span className="mails-qui">
          <span>{interlocuteur(l)}</span>
          {l.nbMessages > 1 && (
            <small>
              {l.nbMessages} <span className="sr-only">messages</span>
            </small>
          )}
          {l.nonLu && <span className="sr-only">, non lu</span>}
        </span>
        <span className="mails-quoi">
          <b>{objetDe(l)}</b> <span>{l.extrait}</span>
        </span>
        <span className="mails-marques">
          {marque && nommee && <DeBoite marque={marque} />}
          {l.aCreer && (
            <span className="mails-note a-creer">
              <Icon name="camera" />
              Visio à créer
            </span>
          )}
          {reponse && (
            <span className={`mails-note ${reponse}`}>
              {reponse === 'prete' ? 'Réponse prête' : 'Brouillon'}
            </span>
          )}
          {laisse && <span className="mails-note commencee">{laisse}</span>}
          {enAttente(l, maintenant) ? (
            <span className="mails-note attente">
              <Icon name="clock" />
              Revient {jourDit(l.attente!, maintenant)}
            </span>
          ) : (
            archive && !l.enBoite && <span className="mails-note">Archivé</span>
          )}
          {vues.map((x) => (
            <Etiquette key={x.id} libelle={x} />
          ))}
          {libelles.length > 2 && (
            <span className="mails-note large" title={noms}>
              +{libelles.length - 2}
            </span>
          )}
          {libelles.length > 1 && (
            <span className="mails-note etroit" title={noms}>
              +{libelles.length - 1}
            </span>
          )}
          {l.pieces && (
            <>
              <Icon name="trombone" />
              <span className="sr-only">Pièce jointe</span>
            </>
          )}
        </span>
        <time dateTime={l.dernierLe}>{quandCourt(l.dernierLe)}</time>
      </a>
      <span className="inbox-rapides" onClickCapture={sansDouble}>
        <GestesMail
          lignes={[l]}
          libelles={tous}
          possible={possible}
          creer={creer}
          faire={faire}
          droite
        />
      </span>
    </li>
  );
}

// L'étoile de Gmail. Sur une boîte qui ne se classe pas d'ici, elle se montre seulement.
export const Suivi = ({
  l,
  possible,
  faire,
}: {
  l: LigneMail;
  possible: boolean;
  faire: (geste: GesteMail) => void;
}) =>
  possible ? (
    <Bouton
      icone="star"
      nom={l.suivi ? 'Ne plus suivre' : 'Suivre'}
      touche="S"
      actif={l.suivi}
      classe="inbox-etoile"
      onClick={() => faire({ geste: l.suivi ? 'ne_plus_suivre' : 'suivre' })}
    />
  ) : (
    <span className="mails-suivi">
      {l.suivi && (
        <>
          <Icon name="star" />
          <span className="sr-only">Suivi</span>
        </>
      )}
    </span>
  );

// Un mail écrit dans l'OS et pas encore parti.
function LigneEcrite({
  r,
  marque,
  nommee,
  onReprendre,
}: {
  r: RedactionMail;
  marque: Marque | undefined;
  nommee: boolean;
  onReprendre: () => void;
}) {
  const qui = [...r.a, ...r.cc, ...r.cci].map(nomDe).join(', ');
  const programme = estProgramme(r);
  const quand = programme ? r.envoyerLe! : r.modifieLe;
  const laisse = r.etat === 'brouillon' && !programme && !r.claude && laisseDepuis(r.modifieLe);
  return (
    <li className={`mails-ligne mails-ecrite${marque ? ' de-boite' : ''}`} style={teinte(marque)}>
      <button type="button" data-mail={`ecrit-${r.id}`} onClick={onReprendre}>
        <span className="mails-suivi" />
        <span className="mails-qui">
          <span>{qui ? `À : ${qui}` : 'Sans destinataire'}</span>
        </span>
        <span className="mails-quoi">
          <b>{objetDe(r)}</b> <span>{enTexte(r.corps)}</span>
        </span>
        <span className="mails-marques">
          {marque && nommee && <DeBoite marque={marque} />}
          {programme && <span className="mails-note">{quandLong(quand)}</span>}
          {laisse && <span className="mails-note commencee">{laisse}</span>}
          {r.etat === 'echec' && <span className="mails-note commencee">Pas parti</span>}
          {estDouteux(r) && <span className="mails-note commencee">À vérifier</span>}
          {r.pieces.length > 0 && (
            <>
              <Icon name="trombone" />
              <span className="sr-only">Pièce jointe</span>
            </>
          )}
        </span>
        {!programme && <time dateTime={quand}>{quandCourt(quand)}</time>}
      </button>
    </li>
  );
}
const enTexte = (html: string) =>
  new DOMParser().parseFromString(html.replace(/<(br|\/(p|div|li))\b/gi, ' $&'), 'text/html').body
    .textContent;

type Props = {
  slug: string;
  titre: string;
  demande: DemandeListe;
  pages: Pages;
  // Chaque conversation se range dans la sienne.
  boite: Boite;
  // La première copie n'est pas finie : une vue vide ne prouve rien.
  enCopie: boolean;
  // Écrits dans l'OS et pas encore partis.
  ecrits: RedactionMail[];
  onReprendre: (r: RedactionMail) => void;
  onEcrire: () => void;
  gestes: Gestes;
  onAide: () => void;
  // Conversation affichée à la place de la liste, qui garde alors ses pages et sa hauteur.
  ouverte?: string;
  bandeaux?: ReactNode;
  boutonColonne: RefObject<HTMLButtonElement | null>;
  colonneOuverte: boolean;
  onColonne: () => void;
  onFiltre: (f: FiltreMails) => void;
  // Des lignes s'emportent vers la colonne ; null : lâchées.
  onGlisser: (g: Glisse | null) => void;
};

export function Liste({
  slug,
  titre,
  demande,
  pages,
  boite,
  enCopie,
  ecrits,
  onReprendre,
  onEcrire,
  gestes,
  onAide,
  ouverte,
  bandeaux,
  boutonColonne,
  colonneOuverte,
  onColonne,
  onFiltre,
  onGlisser,
}: Props) {
  const { vue, filtre, q } = demande;
  const { page, ordre, suivante } = pages;
  const cache = ouverte !== undefined;
  const defile = useRef<HTMLDivElement>(null);
  const barre = useRef<HTMLDivElement>(null);
  const haut = useRef(0);
  const ancre = useRef<{ id: string; ecart: number } | null>(null);
  // Ligne désignée, et son rang : si elle quitte la liste, celle qui prend sa place la remplace.
  const designee = useRef<{ id: string; rang: number } | null>(null);
  const [descendu, setDescendu] = useState(false);
  // Date du mail le plus récent la dernière fois que le haut de la liste était à l'écran.
  const [vuJusqua, setVuJusqua] = useState<string | null>(null);
  const plusieurs = boite.toutes.length > 1;
  const marque = (slug: string) => (plusieurs ? boite.de(slug) : undefined);
  const nommee = demande.boite === undefined;
  const libellesDe = (l: LigneMail | undefined) =>
    (l && boite.de(l.boite)?.colonne?.libelles) ?? [];
  // Un choix ne se classe que si toutes ses boîtes le permettent : aucun geste à moitié fait.
  const classables = (lignes: LigneMail[]) =>
    lignes.every((l) => boite.de(l.boite)?.etat.classement.possible);
  const cle = JSON.stringify([vue, filtre, q, demande.boite]);
  const plusRecent = ordre.reduce((max, l) => (l.dernierLe > max ? l.dernierLe : max), '');
  const nouveaux =
    descendu && vuJusqua !== null
      ? ordre.filter((l) => l.dernierLe > vuJusqua && !l.dernierDeMoi).length
      : 0;

  /* ---------- Choisir plusieurs conversations ---------- */
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const derniere = useRef<string | null>(null);
  const vider = () => setSelection(new Set());
  const cleActuelle = useRef(cle);
  cleActuelle.current = cle;
  // Ce qui a quitté la liste ne compte plus, même coché avant.
  const choisies = ordre.filter((l) => selection.has(l.id));
  const n = choisies.length;
  const toutes = n > 0 && n === ordre.length;
  const choisirTout = () => setSelection(new Set(ordre.map((l) => l.id)));
  const cocher = (id: string, suite: boolean) => {
    const ids = ordre.map((l) => l.id);
    const [de = -1, a = 0] = [ids.indexOf(derniere.current ?? ''), ids.indexOf(id)].sort(
      (x, y) => x - y,
    );
    const touches = suite && de >= 0 ? ids.slice(de, a + 1) : [id];
    derniere.current = id;
    setSelection((avant) => {
      const apres = new Set(avant);
      for (const x of touches)
        if (avant.has(id)) apres.delete(x);
        else apres.add(x);
      return apres;
    });
  };
  const faire = (surQuoi: LigneMail[], geste: GesteMail, vers?: string) => {
    // Le choix est réglé : il ne doit pas revenir avec les conversations si l'on annule.
    const regle = surQuoi === choisies && quitte(geste) ? selection : null;
    if (regle) vider();
    void gestes.faire(surQuoi, geste, false, vers).then((tenu) => {
      // Refusé, il est à refaire : le voici de nouveau, sauf si le pilote est passé à autre chose.
      if (!tenu && regle && cleActuelle.current === cle)
        setSelection((avant) => (avant.size > 0 ? avant : regle));
    });
  };

  // Une ligne du choix emporte tout le choix.
  const emporter = (l: LigneMail) => {
    const emportees = selection.has(l.id) ? choisies : [l];
    onGlisser({ lignes: emportees, deposer: (geste, vers) => faire(emportees, geste, vers) });
    return emportees;
  };

  const liens = () => [...(defile.current?.querySelectorAll<HTMLElement>('[data-mail]') ?? [])];
  const lien = (id: string) => liens().find((a) => a.dataset.mail === id);
  const noter = () => {
    const d = defile.current;
    if (!d) return;
    haut.current = d.scrollTop;
    setDescendu(d.scrollTop > 8);
    const premiere = [...d.querySelectorAll<HTMLElement>('[data-ligne]')].find(
      (l) => l.offsetTop + l.offsetHeight > d.scrollTop,
    );
    ancre.current =
      d.scrollTop > 8 && premiere
        ? { id: premiere.dataset.ligne!, ecart: premiere.offsetTop - d.scrollTop }
        : null;
    if (page?.suite && d.scrollHeight - d.scrollTop - d.clientHeight < AVANCE) suivante();
  };

  useLayoutEffect(() => {
    // Un autre dossier s'ouvre par le haut.
    ancre.current = null;
    designee.current = null;
    haut.current = 0;
    setVuJusqua(null);
    vider();
    if (defile.current) defile.current.scrollTop = 0;
  }, [cle]);

  // Une actualisation ne déplace ni la ligne regardée, ni le focus.
  useLayoutEffect(() => {
    const d = defile.current;
    if (!d || cache || !page) return;
    const a = ancre.current;
    const ligne =
      a &&
      [...d.querySelectorAll<HTMLElement>('[data-ligne]')].find((l) => l.dataset.ligne === a.id);
    if (ligne) d.scrollTop = ligne.offsetTop - a.ecart;
    const x = designee.current;
    if (x && document.activeElement === document.body)
      (lien(x.id) ?? liens()[x.rang] ?? liens().at(-1))?.focus({ preventScroll: true });
    noter();
  }, [page, cache]);

  useEffect(() => {
    if (!descendu && plusRecent) setVuJusqua(plusRecent);
  }, [descendu, plusRecent]);

  // De retour d'une conversation : même hauteur, même ligne, ou celle qui a pris sa place.
  const avant = useRef<string | undefined>(undefined);
  const rangOuverte = useRef(0);
  const rang = ordre.findIndex((l) => l.id === ouverte);
  if (rang >= 0) rangOuverte.current = rang;
  useLayoutEffect(() => {
    const quittee = avant.current;
    avant.current = ouverte;
    if (ouverte !== undefined || quittee === undefined) return;
    if (defile.current) defile.current.scrollTop = haut.current;
    const cible = lien(quittee) ?? liens()[rangOuverte.current] ?? liens().at(-1);
    cible?.focus({ preventScroll: true });
    cible?.scrollIntoView?.({ block: 'nearest' });
  }, [ouverte]);

  useTouches(!cache, (touche) => {
    const tous = liens();
    const li = document.activeElement?.closest('li');
    const ici = tous.findIndex((a) => li?.contains(a));
    const l = ordre.find((x) => x.id === tous[ici]?.dataset.mail);
    if (touche === 'o') {
      tous[ici]?.click();
      return ici >= 0;
    }
    if (touche === 'x') {
      if (l) cocher(l.id, false);
      return l !== undefined;
    }
    if (touche === 'Escape') {
      vider();
      return n > 0;
    }
    if (touche === 'b' || touche === 'l') {
      // Le même menu que la souris : dans la barre s'il y a un choix, sinon sur la ligne.
      const bouton = (n > 0 ? barre.current : l && li)?.querySelector<HTMLElement>(
        `[data-touche="${touche.toUpperCase()}"]`,
      );
      bouton?.click();
      return Boolean(bouton);
    }
    if (touche === 'j' || touche === 'k') {
      // Sans ligne désignée, on part de la première visible.
      const depart = Math.max(
        0,
        tous.findIndex((a) => a.dataset.mail === ancre.current?.id),
      );
      tous[ici < 0 ? depart : ici + (touche === 'j' ? 1 : -1)]?.focus();
      return true;
    }
    const surQuoi = n > 0 ? choisies : l ? [l] : [];
    const geste = gesteDeLaTouche(touche, surQuoi, classables(surQuoi));
    if (geste) faire(surQuoi, geste);
    return geste !== null;
  });

  const reponses = new Map(
    ecrits.map((r) => [r.conversation, r.claude ? ('prete' as const) : ('commencee' as const)]),
  );
  const aFinir = vue === 'brouillons' && !q && filtre === 'tous' ? ecrits : [];
  const groupe = (nom: string, liste: RedactionMail[]) =>
    liste.length > 0 && (
      <>
        <h3>
          {nom} <span>{liste.length}</span>
        </h3>
        <ul>
          {liste.map((r) => (
            <LigneEcrite
              key={r.id}
              r={r}
              marque={marque(r.boite)}
              nommee={nommee}
              onReprendre={() => onReprendre(r)}
            />
          ))}
        </ul>
      </>
    );
  const lignes = (liste: LigneMail[]) => (
    <ul>
      {liste.map((l) => (
        <Ligne
          key={l.id}
          slug={slug}
          l={l}
          marque={marque(l.boite)}
          nommee={nommee}
          tous={libellesDe(l)}
          possible={classables([l])}
          coche={selection.has(l.id)}
          onCocher={(suite) => cocher(l.id, suite)}
          creer={(nom, fond) => gestes.creer(l.boite, nom, fond)}
          faire={(geste) => faire([l], geste)}
          emporter={classables(selection.has(l.id) ? choisies : [l]) ? () => emporter(l) : null}
          lacher={() => onGlisser(null)}
          reponse={reponses.get(l.id)}
          brouillons={vue === 'brouillons'}
          archive={q !== '' || vue === 'tous' || vue.startsWith('l:')}
          libelles={libellesDe(l).filter((x) => l.libelles.includes(x.id) && `l:${x.id}` !== vue)}
        />
      ))}
    </ul>
  );

  return (
    <section className="mails-liste" aria-label={titre} hidden={cache}>
      <div className="mails-outils" ref={barre}>
        {ordre.length > 0 && (
          <Case
            nom={toutes ? 'Tout désélectionner' : 'Tout sélectionner'}
            coche={toutes}
            partiel={n > 0 && !toutes}
            onChange={() => (toutes ? vider() : choisirTout())}
          />
        )}
        {n > 0 ? (
          <>
            <h2 className="sr-only">{titre}</h2>
            <b className="inbox-compte" role="status">
              {nombre(n)} <span>{n > 1 ? 'conversations' : 'conversation'}</span>
            </b>
            <GestesMail
              lignes={choisies}
              libelles={melees(choisies) ? [] : libellesDe(choisies[0])}
              possible={classables(choisies)}
              creer={(nom, fond) => gestes.creer(choisies[0]!.boite, nom, fond)}
              faire={(geste) => faire(choisies, geste)}
            />
            <AutresGestes
              lignes={choisies}
              possible={classables(choisies)}
              faire={(geste) => faire(choisies, geste)}
              onAide={onAide}
            />
            <span className="mails-pousse" />
            <Bouton icone="x" nom="Annuler la sélection" onClick={vider} />
          </>
        ) : (
          <>
            <h2 className="mails-titre">{titre}</h2>
            <button
              ref={boutonColonne}
              type="button"
              className="mails-changer"
              aria-label={`${titre}, changer de dossier`}
              aria-expanded={colonneOuverte}
              aria-controls="mails-colonne"
              onClick={onColonne}
            >
              <span>{titre}</span>
              <Icon name="down" />
            </button>
            <span className="mails-pousse" />
            <button
              type="button"
              className="mails-bouton mails-nouveau"
              aria-label="Nouveau mail"
              title="Nouveau mail (C)"
              onClick={onEcrire}
            >
              <Icon name="edit" />
            </button>
            {FILTRES.map((f) => (
              <button
                key={f.filtre}
                type="button"
                className={`mails-filtre ${f.filtre}`}
                aria-pressed={filtre === f.filtre}
                onClick={() => onFiltre(filtre === f.filtre ? 'tous' : f.filtre)}
              >
                {f.nom}
              </button>
            ))}
            <AutresGestes
              lignes={[]}
              possible={false}
              faire={() => undefined}
              onAide={onAide}
              onTout={ordre.length > 0 ? choisirTout : undefined}
            />
          </>
        )}
      </div>
      {bandeaux}
      <div className="mails-zone">
        {nouveaux > 0 && (
          <button
            type="button"
            className="mails-nouveaux"
            onClick={() =>
              defile.current?.scrollTo({
                top: 0,
                behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                  ? 'auto'
                  : 'smooth',
              })
            }
          >
            <Icon name="avant" />
            {pluriel(nouveaux, 'nouveau mail', 'nouveaux mails')}
          </button>
        )}
        <div
          ref={defile}
          className="mails-defile"
          onScroll={noter}
          onFocus={(ev) => {
            const a = ev.target.closest('li')?.querySelector<HTMLElement>('[data-mail]');
            designee.current = a ? { id: a.dataset.mail!, rang: liens().indexOf(a) } : null;
          }}
        >
          {!page && !pages.echec && <Silhouettes />}
          {pages.echec && (
            <div className="messages-vide">
              <h2>Vos mails ne se chargent pas</h2>
              <p>Le serveur de l’OS n’a pas répondu.</p>
              <button type="button" className="btn" onClick={pages.recharger}>
                Réessayer
              </button>
            </div>
          )}
          {groupe(
            'À finir',
            aFinir.filter((r) => !estProgramme(r) && !r.claude),
          )}
          {groupe(
            'Écrites par Claude',
            aFinir.filter((r) => !estProgramme(r) && r.claude),
          )}
          {groupe('Programmés', aFinir.filter(estProgramme))}
          {aFinir.length > 0 && page && page.lignes.length > 0 && <h3>Dans votre boîte</h3>}
          {page && !page.suite && ordre.length + aFinir.length === 0 && (
            <Vide demande={demande} enCopie={enCopie} />
          )}
          {page && page.revenues.length > 0 && (
            <>
              <h3>
                De retour <span>{page.revenues.length}</span>
              </h3>
              {lignes(page.revenues)}
            </>
          )}
          {page && page.aRepondre.length > 0 && (
            <>
              <h3>
                À répondre <span>{page.aRepondre.length}</span>
              </h3>
              {lignes(page.aRepondre)}
            </>
          )}
          {page && page.revenues.length + page.aRepondre.length > 0 && page.lignes.length > 0 && (
            <h3>Le reste</h3>
          )}
          {page && page.lignes.length > 0 && lignes(page.lignes)}
          {page?.suite && (
            <p className="mails-suite" role="status">
              {pages.echecSuite ? (
                <>
                  La suite ne se charge pas.{' '}
                  <button type="button" className="btn sm" onClick={suivante}>
                    Réessayer
                  </button>
                </>
              ) : (
                'Chargement de la suite…'
              )}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export const Silhouettes = () => (
  <div role="status" aria-busy="true" aria-label="Chargement des mails">
    {[62, 48, 70, 55, 66, 44, 58, 50].map((largeur) => (
      <div className="mails-ligne mails-os" key={largeur}>
        <i style={{ width: 130 }} />
        <i style={{ width: `${largeur}%` }} />
      </div>
    ))}
  </div>
);

function Vide({
  demande: { vue, filtre, q },
  enCopie,
}: {
  demande: DemandeListe;
  enCopie: boolean;
}) {
  const [titre, texte] = q
    ? [
        'Aucun mail trouvé',
        enCopie
          ? 'La première copie continue : les mails plus anciens ne sont pas encore là.'
          : `Rien ne correspond à « ${q} ». Essayez un nom, ou un seul mot de l’objet.`,
      ]
    : enCopie
      ? ['Vos mails arrivent', 'La première copie est en cours. Cette vue se remplit toute seule.']
      : filtre !== 'tous'
        ? ['Rien ici', 'Aucune conversation ne correspond à ce filtre.']
        : vue === 'boite'
          ? ['Votre boîte est vide', 'Tout est lu et classé. Les nouveaux mails arriveront ici.']
          : vue === 'brouillons'
            ? ['Aucun brouillon', 'Un mail commencé et pas envoyé se retrouve ici.']
            : vue === 'attente'
              ? [
                  'Rien en attente',
                  'Une conversation mise en attente quitte la boîte, puis revient en tête à la date choisie.',
                ]
              : ['Rien ici', 'Aucune conversation dans cette vue pour l’instant.'];
  return (
    <div className="messages-vide">
      <h2>{titre}</h2>
      <p>{texte}</p>
    </div>
  );
}
