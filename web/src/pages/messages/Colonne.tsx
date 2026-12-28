import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../icons.js';
import type { ColonneMails, VueMails } from '../../messages.js';
import { adresseMails } from './onglets.js';
import { nombre, teinteLibelle } from './textes.js';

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

export const nomEntier = (nom: string) => nom.split('/').join(' / ');
export const dernierSegment = (nom: string) => nom.split('/').at(-1)?.trim() || nom;

type Props = {
  slug: string;
  // null pendant une recherche : aucun dossier n'est alors le bon.
  vue: VueMails | null;
  colonne: ColonneMails | null;
  ouverte: boolean;
  onFermer: () => void;
  onEcrire: () => void;
  onSignatures: () => void;
  // Absent sur une boîte dont les libellés se règlent ailleurs.
  onLibelles?: ((nouveau: boolean) => void) | undefined;
};

export function Colonne({
  slug,
  vue,
  colonne,
  ouverte,
  onFermer,
  onEcrire,
  onSignatures,
  onLibelles,
}: Props) {
  const [tout, setTout] = useState(false);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ouverte) return;
    const ici = nav.current?.querySelector<HTMLElement>('[aria-current]');
    (ici ?? nav.current?.querySelector<HTMLElement>('a'))?.focus();
  }, [ouverte]);

  const lien = (v: VueMails, nom: string, marque: ReactNode, n = 0, total = false) => (
    <a
      key={v}
      href={adresseMails(slug, { vue: v })}
      aria-current={vue === v ? 'page' : undefined}
      className={n > 0 && !total ? 'fort' : undefined}
      onClick={onFermer}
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
  const groupe = (
    titre: string,
    membres: typeof libelles,
    nomme: (nom: string) => string,
    ajouter?: () => void,
  ) =>
    (membres.length > 0 || ajouter) && (
      <div role="group" aria-labelledby={`mails-groupe-${titre}`}>
        <h2 id={`mails-groupe-${titre}`}>{titre}</h2>
        {ajouter && (
          <button
            type="button"
            className="mails-ajouter"
            aria-label="Nouveau libellé"
            title="Nouveau libellé"
            onClick={ajouter}
          >
            <Icon name="plus" />
          </button>
        )}
        {membres.map((l) =>
          lien(
            `l:${l.id}`,
            nomme(l.nom),
            <span
              className="mails-pastille"
              style={{ background: teinteLibelle(l.fond) }}
              aria-hidden="true"
            />,
            l.nonLus,
          ),
        )}
      </div>
    );
  const regler = (ouvrir: () => void) => () => {
    onFermer();
    ouvrir();
  };
  const autres = DOSSIERS.slice(TOUJOURS);
  const deplie = tout || autres.some((d) => d.vue === vue);

  return (
    <nav
      ref={nav}
      id="mails-colonne"
      className={`mails-colonne${ouverte ? ' ouverte' : ''}`}
      aria-label="Dossiers et libellés"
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
      <div>{DOSSIERS.slice(0, TOUJOURS).map(dossier)}</div>
      {groupe(
        'Clients',
        libelles.filter((l) => l.entreprise),
        dernierSegment,
      )}
      {groupe(
        'Libellés',
        libelles.filter((l) => !l.entreprise),
        nomEntier,
        onLibelles && regler(() => onLibelles(true)),
      )}
      <div className="mails-autres">
        {deplie && autres.map(dossier)}
        <button type="button" aria-expanded={deplie} onClick={() => setTout(!deplie)}>
          <Icon name="down" />
          <span className="mails-nom">{deplie ? 'Moins de dossiers' : 'Plus de dossiers'}</span>
        </button>
        {onLibelles && (
          <button type="button" onClick={regler(() => onLibelles(false))}>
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
