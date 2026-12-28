import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icon } from '../../icons.js';
import type { FiltreMails, LibelleMail, LigneMail, RedactionMail } from '../../messages.js';
import { Etiquette } from './Etiquette.js';
import { adresseMail } from './onglets.js';
import { estDouteux, estProgramme } from './redaction/useEnvois.js';
import { interlocuteur, nomDe, objetDe, pluriel, quandCourt, quandLong } from './textes.js';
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
  libelles,
  archive,
  commencee,
}: {
  slug: string;
  l: LigneMail;
  libelles: LibelleMail[];
  archive: boolean;
  // Une réponse écrite dans l'OS attend dans cette conversation.
  commencee: boolean;
}) {
  // Le client compte plus que le reste.
  const vues = [...libelles]
    .sort((a, b) => Number(!a.entreprise) - Number(!b.entreprise))
    .slice(0, 2);
  const tous = libelles.map((x) => x.nom).join(', ');
  return (
    <li data-ligne={l.id} className={l.nonLu ? 'mails-ligne non-lu' : 'mails-ligne'}>
      <a href={adresseMail(slug, l.id)} data-mail={l.id}>
        <span className="mails-suivi">
          {l.suivi && (
            <>
              <Icon name="star" />
              <span className="sr-only">Suivi, </span>
            </>
          )}
        </span>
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
          {commencee && <span className="mails-note commencee">Brouillon</span>}
          {archive && !l.enBoite && <span className="mails-note">Archivé</span>}
          {vues.map((x) => (
            <Etiquette key={x.id} libelle={x} />
          ))}
          {libelles.length > 2 && (
            <span className="mails-note large" title={tous}>
              +{libelles.length - 2}
            </span>
          )}
          {libelles.length > 1 && (
            <span className="mails-note etroit" title={tous}>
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
    </li>
  );
}

// Un mail écrit dans l'OS et pas encore parti.
function LigneEcrite({ r, onReprendre }: { r: RedactionMail; onReprendre: () => void }) {
  const qui = [...r.a, ...r.cc, ...r.cci].map(nomDe).join(', ');
  const programme = estProgramme(r);
  const quand = programme ? r.envoyerLe! : r.modifieLe;
  return (
    <li className="mails-ligne mails-ecrite">
      <button type="button" data-mail={`ecrit-${r.id}`} onClick={onReprendre}>
        <span className="mails-suivi" />
        <span className="mails-qui">
          <span>{qui ? `À : ${qui}` : 'Sans destinataire'}</span>
        </span>
        <span className="mails-quoi">
          <b>{objetDe(r)}</b> <span>{enTexte(r.corps)}</span>
        </span>
        <span className="mails-marques">
          {programme && <span className="mails-note">{quandLong(quand)}</span>}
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
  libelles: LibelleMail[];
  // La première copie n'est pas finie : une vue vide ne prouve rien.
  enCopie: boolean;
  // Écrits dans l'OS et pas encore partis.
  ecrits: RedactionMail[];
  onReprendre: (r: RedactionMail) => void;
  onEcrire: () => void;
  // Conversation affichée à la place de la liste, qui garde alors ses pages et sa hauteur.
  ouverte?: string;
  bandeaux?: ReactNode;
  boutonColonne: RefObject<HTMLButtonElement | null>;
  colonneOuverte: boolean;
  onColonne: () => void;
  onFiltre: (f: FiltreMails) => void;
};

export function Liste({
  slug,
  titre,
  demande,
  pages,
  libelles,
  enCopie,
  ecrits,
  onReprendre,
  onEcrire,
  ouverte,
  bandeaux,
  boutonColonne,
  colonneOuverte,
  onColonne,
  onFiltre,
}: Props) {
  const { vue, filtre, q } = demande;
  const { page, ordre, suivante } = pages;
  const cache = ouverte !== undefined;
  const defile = useRef<HTMLDivElement>(null);
  const haut = useRef(0);
  const ancre = useRef<{ id: string; ecart: number } | null>(null);
  const focus = useRef<string | null>(null);
  const [descendu, setDescendu] = useState(false);
  // Date du mail le plus récent la dernière fois que le haut de la liste était à l'écran.
  const [vuJusqua, setVuJusqua] = useState<string | null>(null);
  const cle = JSON.stringify([vue, filtre, q]);
  const plusRecent = ordre.reduce((max, l) => (l.dernierLe > max ? l.dernierLe : max), '');
  const nouveaux =
    descendu && vuJusqua !== null
      ? ordre.filter((l) => l.dernierLe > vuJusqua && !l.dernierDeMoi).length
      : 0;

  const lien = (id: string) =>
    [...(defile.current?.querySelectorAll<HTMLElement>('[data-mail]') ?? [])].find(
      (a) => a.dataset.mail === id,
    );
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
    focus.current = null;
    haut.current = 0;
    setVuJusqua(null);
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
    if (focus.current && document.activeElement === document.body)
      lien(focus.current)?.focus({ preventScroll: true });
    noter();
  }, [page, cache]);

  useEffect(() => {
    if (!descendu && plusRecent) setVuJusqua(plusRecent);
  }, [descendu, plusRecent]);

  // De retour d'une conversation : même hauteur, même ligne.
  const avant = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const quittee = avant.current;
    avant.current = ouverte;
    if (ouverte !== undefined || quittee === undefined) return;
    if (defile.current) defile.current.scrollTop = haut.current;
    const cible = lien(quittee);
    cible?.focus({ preventScroll: true });
    cible?.scrollIntoView?.({ block: 'nearest' });
  }, [ouverte]);

  useTouches(!cache, (touche) => {
    const liens = [...(defile.current?.querySelectorAll<HTMLElement>('[data-mail]') ?? [])];
    const ici = liens.indexOf(document.activeElement as HTMLElement);
    if (touche === 'o') {
      liens[ici]?.click();
      return ici >= 0;
    }
    if (touche !== 'j' && touche !== 'k') return false;
    // Sans ligne désignée, on part de la première visible.
    const depart = Math.max(
      0,
      liens.findIndex((l) => l.dataset.mail === ancre.current?.id),
    );
    liens[ici < 0 ? depart : ici + (touche === 'j' ? 1 : -1)]?.focus();
    return true;
  });

  const enCours = new Set(ecrits.map((r) => r.conversation));
  const aFinir = vue === 'brouillons' && !q && filtre === 'tous' ? ecrits : [];
  const groupe = (nom: string, liste: RedactionMail[]) =>
    liste.length > 0 && (
      <>
        <h3>
          {nom} <span>{liste.length}</span>
        </h3>
        <ul>
          {liste.map((r) => (
            <LigneEcrite key={r.id} r={r} onReprendre={() => onReprendre(r)} />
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
          commencee={enCours.has(l.id)}
          archive={q !== '' || vue === 'tous' || vue.startsWith('l:')}
          libelles={libelles.filter((x) => l.libelles.includes(x.id) && `l:${x.id}` !== vue)}
        />
      ))}
    </ul>
  );

  return (
    <section className="mails-liste" aria-label={titre} hidden={cache}>
      <div className="mails-outils">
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
            focus.current = (ev.target as HTMLElement).dataset.mail ?? null;
          }}
          onBlur={() => {
            focus.current = null;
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
            aFinir.filter((r) => !estProgramme(r)),
          )}
          {groupe('Programmés', aFinir.filter(estProgramme))}
          {aFinir.length > 0 && page && page.lignes.length > 0 && <h3>Dans votre boîte</h3>}
          {page && ordre.length + aFinir.length === 0 && (
            <Vide demande={demande} enCopie={enCopie} />
          )}
          {page && page.aRepondre.length > 0 && (
            <>
              <h3>
                À répondre <span>{page.aRepondre.length}</span>
              </h3>
              {lignes(page.aRepondre)}
              {page.lignes.length > 0 && <h3>Le reste</h3>}
            </>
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
            : ['Rien ici', 'Aucune conversation dans cette vue pour l’instant.'];
  return (
    <div className="messages-vide">
      <h2>{titre}</h2>
      <p>{texte}</p>
    </div>
  );
}
