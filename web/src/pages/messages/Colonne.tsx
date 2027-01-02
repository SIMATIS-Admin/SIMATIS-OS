import { Fragment, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Icon } from '../../icons.js';
import type { ColonneMails, LibelleMail, SectionMail, VueMails } from '../../messages.js';
import type { UneBoite } from './boites.js';
import { gesteDuDepot } from './gestesMails.js';
import type { Glisse } from './glisser.js';
import { Choix, Menu } from './Menu.js';
import { adresseMails } from './onglets.js';
import { NomSection, Section } from './Section.js';
import { nombre, teinteLibelle } from './textes.js';
import { ordreApres, useRanger } from './useRanger.js';
import type { Sections } from './useSections.js';

export const DOSSIERS: { vue: VueMails; icone: string; nom: string }[] = [
  { vue: 'boite', icone: 'inbox', nom: 'Boîte de réception' },
  { vue: 'suivis', icone: 'star', nom: 'Suivis' },
  { vue: 'attente', icone: 'clock', nom: 'En attente' },
  { vue: 'envoyes', icone: 'send', nom: 'Envoyés' },
  { vue: 'brouillons', icone: 'edit', nom: 'Brouillons' },
  { vue: 'tous', icone: 'list', nom: 'Tous les mails' },
  { vue: 'spam', icone: 'indesirable', nom: 'Indésirables' },
  { vue: 'corbeille', icone: 'trash', nom: 'Corbeille' },
];
const TOUJOURS = 5;
// Près d'un bord, ce qu'on emporte fait défiler les libellés.
const BORD = 36;
const PAS = 10;
// Arrêtés sur une section pliée, les mails qu'on emporte la déplient.
const ARRET = 500;

export const nomEntier = (nom: string) => nom.split('/').join(' / ');
export const dernierSegment = (nom: string) => nom.split('/').at(-1)?.trim() || nom;
// Sous « Clients », « Clients/Acme » se lit « Acme ».
const nomDans = (s: SectionMail, nom: string) =>
  nomEntier(
    nom.toLowerCase().startsWith(`${s.nom.toLowerCase()}/`) ? nom.slice(s.nom.length + 1) : nom,
  );

type Props = {
  slug: string;
  // Celles de l'espace affiché ; leur choix ne se propose que s'il y en a plusieurs.
  boites: UneBoite[];
  // La seule montrée, s'il y en a une ; et celle à qui sont les libellés.
  choisie?: string | undefined;
  proprietaire: string;
  // L'écran d'une boîte, ou de toutes.
  versBoite: (boite?: string) => string;
  // null pendant une recherche : aucun dossier n'est alors le bon.
  vue: VueMails | null;
  colonne: ColonneMails | null;
  sections: Sections;
  ouverte: boolean;
  // Des mails emportés depuis la liste, qui cherchent où se ranger.
  glisse: Glisse | null;
  onLacher: () => void;
  onFermer: () => void;
  onEcrire: () => void;
  onSignatures: () => void;
  // Absent sur une boîte dont les libellés se règlent ailleurs. `section` : où en créer un.
  onLibelles?: ((section?: string) => void) | undefined;
};

export function Colonne({
  slug,
  boites,
  choisie,
  proprietaire,
  versBoite,
  vue,
  colonne,
  sections,
  ouverte,
  glisse,
  onLacher,
  onFermer,
  onEcrire,
  onSignatures,
  onLibelles,
}: Props) {
  const [tout, setTout] = useState(false);
  const [survol, setSurvol] = useState<VueMails | null>(null);
  const [depliees, setDepliees] = useState<string[]>([]);
  const arret = useRef(0);
  useEffect(() => {
    setSurvol(null);
    setDepliees([]);
    return () => window.clearTimeout(arret.current);
  }, [glisse]);
  const ranger = useRanger(sections);
  // La section sous laquelle s'écrit le nom d'une nouvelle.
  const [nouvelle, setNouvelle] = useState<string | null>(null);
  // À peine créée, elle prend le clavier.
  const aViser = useRef<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const bas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouverte) return;
    const ici = nav.current?.querySelector<HTMLElement>('[aria-current]');
    (ici ?? nav.current?.querySelector<HTMLElement>('a'))?.focus();
  }, [ouverte]);

  useEffect(() => {
    const creee =
      aViser.current && nav.current?.querySelector(`[data-section="${aViser.current}"]`);
    if (!creee) return;
    creee.querySelector('button')?.focus();
    aViser.current = null;
  });

  const depot = (v: VueMails, nom: string) => {
    const geste = glisse && gesteDuDepot(v, glisse.lignes, vue, new Date());
    // Un libellé ne range que les mails de sa boîte.
    const ailleurs = v.startsWith('l:') && glisse?.lignes.some((l) => l.boite !== proprietaire);
    if (!geste || ailleurs) return {};
    return {
      'data-depot': '',
      // Le navigateur refuse un dépôt tant qu'on ne l'en empêche pas.
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setSurvol(v);
      },
      onDragLeave: () => setSurvol(null),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        onLacher();
        glisse.deposer(geste, nom);
      },
    };
  };
  const defiler = (e: DragEvent<HTMLElement>) => {
    const haut = e.currentTarget.getBoundingClientRect().top;
    // Les derniers dossiers restent collés en bas : la liste s'arrête au-dessus d'eux.
    const fin = bas.current!.getBoundingClientRect().top;
    if (e.clientY < haut + BORD) e.currentTarget.scrollTop -= PAS;
    else if (e.clientY > fin - BORD && e.clientY < fin) e.currentTarget.scrollTop += PAS;
  };
  const deplierEnPassant = (id: string) => ({
    onDragEnter: () => {
      window.clearTimeout(arret.current);
      arret.current = window.setTimeout(() => setDepliees((la) => [...la, id]), ARRET);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
        window.clearTimeout(arret.current);
    },
  });
  const lien = (
    v: VueMails,
    nom: string,
    marque: ReactNode,
    n = 0,
    total = false,
    poignee: ReturnType<typeof ranger.poignee> | object = {},
  ) => (
    <a
      key={v}
      href={adresseMails(slug, { vue: v, boite: choisie })}
      aria-current={vue === v ? 'page' : undefined}
      className={
        [n > 0 && !total && 'fort', survol === v && 'survol'].filter(Boolean).join(' ') || undefined
      }
      onClick={onFermer}
      {...poignee}
      {...depot(v, nom)}
    >
      {marque}
      <span className="mails-nom" title={nom}>
        {nom}
      </span>
      {n > 0 && (
        <span className={total ? 'mails-total' : 'mails-non-lus'}>
          {nombre(n)}{' '}
          <span className="sr-only">{total ? 'au total' : n > 1 ? 'non lus' : 'non lu'}</span>
        </span>
      )}
    </a>
  );
  const dossier = ({ vue: v, icone, nom }: (typeof DOSSIERS)[number]) => {
    const total = v === 'suivis' || v === 'attente' || v === 'brouillons' ? colonne?.[v] : 0;
    return v === 'boite'
      ? lien(v, nom, <Icon name={icone} />, colonne?.nonLus)
      : lien(v, nom, <Icon name={icone} />, total, true);
  };
  const libelles = colonne?.libelles ?? [];
  const { liste } = sections;
  const autresSections = liste.find((s) => s.role === 'autres')?.nom ?? '';
  const libelle = (l: LibelleMail, s: SectionMail) => {
    const nom = nomDans(s, l.nom);
    return (
      <div key={l.id} className="mails-libelle">
        {lien(
          `l:${l.id}`,
          nom,
          <span
            className="mails-pastille"
            style={{ background: teinteLibelle(l.fond) }}
            aria-hidden="true"
          />,
          l.nonLus,
          false,
          ranger.poignee({ quoi: 'libelle', l }),
        )}
        <Menu nom={`Déplacer ${nom}`} icone="points" classe="mails-reglage" droite>
          {(fermer) => (
            <>
              <p className="mails-menu-t">Ranger dans</p>
              {liste.map((x) => (
                <Choix
                  key={x.id}
                  coche={x.id === s.id}
                  onClick={() => {
                    fermer();
                    void sections.deplacer(l, x);
                  }}
                >
                  {x.nom}
                </Choix>
              ))}
            </>
          )}
        </Menu>
      </div>
    );
  };
  const decaler = (i: number, pas: 1 | -1) => {
    const voisine = liste[i + pas];
    if (!voisine) return undefined;
    const ids = ordreApres(
      liste.map((s) => s.id),
      liste[i]!.id,
      voisine.id,
      pas === 1 ? 'apres' : 'avant',
    );
    return () => ids && void sections.ordonner(ids);
  };
  const section = (s: SectionMail, i: number) => {
    const siens = libelles.filter((l) => l.sectionId === s.id);
    // Pour placer une section entre deux autres, on ne voit que leurs titres.
    const pliee =
      ranger.tenu?.quoi === 'section' || (s.pliee && !(glisse && depliees.includes(s.id)));
    const montres = pliee ? siens.filter((l) => vue === `l:${l.id}`) : siens;
    return (
      <Fragment key={s.id}>
        <Section
          s={s}
          pliee={pliee}
          nonLus={siens.some((l) => l.nonLus > 0 && !montres.includes(l))}
          contient={siens.length}
          autres={autresSections}
          poignee={ranger.poignee({ quoi: 'section', id: s.id })}
          accueil={glisse && pliee ? deplierEnPassant(s.id) : ranger.accueil(s)}
          classe={ranger.marque(s)}
          onPlier={(p) => void sections.plier(s, p)}
          onRenommer={(nom) => sections.renommer(s, nom)}
          onMonter={decaler(i, -1)}
          onDescendre={decaler(i, 1)}
          onNouvelle={() => setNouvelle(s.id)}
          onSupprimer={
            s.role === 'autres'
              ? undefined
              : () => void sections.supprimer(s, siens.length, autresSections)
          }
          onLibelle={onLibelles && regler(() => onLibelles(s.id))}
        >
          {montres.map((l) => libelle(l, s))}
        </Section>
        {nouvelle === s.id && (
          <NomSection
            onValider={async (nom) => {
              aViser.current = await sections.creer(nom, s.id);
            }}
            onFermer={() => setNouvelle(null)}
          />
        )}
      </Fragment>
    );
  };
  const regler = (ouvrir: () => void) => () => {
    onFermer();
    ouvrir();
  };
  const autres = DOSSIERS.slice(TOUJOURS);
  // La corbeille et les indésirables doivent être à portée de ce qu'on emporte.
  const deplie = tout || glisse !== null || autres.some((d) => d.vue === vue);

  return (
    <nav
      ref={nav}
      id="mails-colonne"
      className={`mails-colonne${ouverte ? ' ouverte' : ''}${glisse ? ' depot' : ''}${ranger.tenu ? ' rangement' : ''}`}
      aria-label="Dossiers et libellés"
      onDragOver={glisse || ranger.tenu ? defiler : undefined}
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape' || !ouverte) return;
        ev.stopPropagation();
        onFermer();
      }}
    >
      <button
        type="button"
        className="btn primary inbox-ajouter"
        title="Nouveau mail (C)"
        onClick={() => {
          onFermer();
          onEcrire();
        }}
      >
        <Icon name="edit" />
        Nouveau mail
      </button>
      {boites.length > 1 && (
        <div className="mails-boites" role="group" aria-label="Boîtes">
          <a
            href={versBoite()}
            aria-current={choisie === undefined ? 'true' : undefined}
            onClick={onFermer}
          >
            <Icon name="mail" />
            <span className="mails-nom">Toutes les boîtes</span>
            <NonLus n={boites.reduce((n, b) => n + (b.colonne?.nonLus ?? 0), 0)} />
          </a>
          {boites.map((b) => (
            <a
              key={b.slug}
              href={versBoite(b.slug)}
              aria-current={choisie === b.slug ? 'true' : undefined}
              onClick={onFermer}
            >
              <span
                className="mails-pastille ronde"
                style={{ background: b.couleur }}
                aria-hidden="true"
              />
              <span className="mails-nom" title={`${b.nom}, ${b.etat.adresse}`}>
                {b.nom}
              </span>
              <NonLus n={b.colonne?.nonLus ?? 0} />
            </a>
          ))}
        </div>
      )}
      <div>{DOSSIERS.slice(0, TOUJOURS).map(dossier)}</div>
      {liste.map(section)}
      {liste.length > 0 && (
        <button
          type="button"
          className="mails-nouvelle-section"
          onClick={() => setNouvelle(liste.at(-1)!.id)}
        >
          <Icon name="plus" />
          Nouvelle section
        </button>
      )}
      <div className="mails-autres" ref={bas}>
        {deplie && autres.map(dossier)}
        <button type="button" aria-expanded={deplie} onClick={() => setTout(!deplie)}>
          <Icon name="down" />
          <span className="mails-nom">{deplie ? 'Moins de dossiers' : 'Plus de dossiers'}</span>
        </button>
        {onLibelles && (
          <button type="button" onClick={regler(() => onLibelles())}>
            <Icon name="etiquette" />
            <span className="mails-nom">Libellés et filtres</span>
          </button>
        )}
        <button type="button" onClick={regler(onSignatures)}>
          <Icon name="signature" />
          <span className="mails-nom">Signatures</span>
        </button>
      </div>
    </nav>
  );
}

const NonLus = ({ n }: { n: number }) =>
  n > 0 && (
    <span className="mails-non-lus">
      {nombre(n)} <span className="sr-only">{n > 1 ? 'non lus' : 'non lu'}</span>
    </span>
  );
