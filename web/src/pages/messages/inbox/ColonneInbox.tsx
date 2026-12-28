import { useContext, useEffect, useRef } from 'react';
import type { SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { CouleurClient } from '../clients.js';
import { adresseEntree, adresseInbox, NOUVELLE } from '../onglets.js';
import { useLibelles } from '../../../shell/essentiel.js';
import { nombre } from '../textes.js';
import { clients, comptes, NATURES, VUES, type VueInbox } from './regles.js';

type Props = {
  slug: string;
  vue: VueInbox;
  entrees: SujetVue[];
  maintenant: Date;
  ouverte: boolean;
  onFermer: () => void;
};

export function ColonneInbox({ slug, vue, entrees, maintenant, ouverte, onFermer }: Props) {
  const { deBoite } = useLibelles();
  const teinte = useContext(CouleurClient);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ouverte) return;
    const ici = nav.current?.querySelector<HTMLElement>('[aria-current]');
    (ici ?? nav.current?.querySelector<HTMLElement>('a'))?.focus();
  }, [ouverte]);
  const n = comptes(entrees, maintenant);
  const gens = clients(entrees, slug, maintenant);

  const lien = (
    v: VueInbox,
    nom: string,
    marque: { icone: string } | { couleur: string | null },
    total = 0,
  ) => (
    <a
      key={v}
      href={adresseInbox(slug, v)}
      aria-current={vue === v ? 'page' : undefined}
      className={v === 'decider' && total > 0 ? 'fort' : undefined}
      onClick={onFermer}
    >
      {'icone' in marque ? (
        <Icon name={marque.icone} />
      ) : (
        <span
          className="mails-pastille"
          style={{ background: marque.couleur ?? '#56677c' }}
          aria-hidden="true"
        />
      )}
      <span className="mails-nom" title={nom}>
        {nom}
      </span>
      {total > 0 && (
        <>
          {' '}
          <span className={v === 'decider' ? 'mails-non-lus' : 'mails-total'}>{nombre(total)}</span>
        </>
      )}
    </a>
  );

  return (
    <nav
      ref={nav}
      id="inbox-colonne"
      className={`mails-colonne${ouverte ? ' ouverte' : ''}`}
      aria-label={`Vues de ${deBoite}`}
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape' || !ouverte) return;
        ev.stopPropagation();
        onFermer();
      }}
    >
      <a className="btn primary inbox-ajouter" href={adresseEntree(slug, NOUVELLE)}>
        <Icon name="plus" />
        Ajouter une entrée
      </a>
      <div>
        {VUES.map(({ vue: v, icone, nom }) =>
          lien(v, nom, { icone }, v === 'decider' || v === 'suivis' || v === 'attente' ? n[v] : 0),
        )}
      </div>
      {gens.length > 0 && (
        <div role="group" aria-labelledby="inbox-groupe-clients">
          <h2 id="inbox-groupe-clients">Clients</h2>
          {gens.map((c) => lien(c.cle, c.nom, { couleur: teinte(c.cle) ?? c.couleur }, c.n))}
        </div>
      )}
      <div role="group" aria-labelledby="inbox-groupe-natures">
        <h2 id="inbox-groupe-natures">Par nature</h2>
        {NATURES.map(({ nature, icone, nom }) => lien(`n:${nature}`, nom, { icone }, n[nature]))}
      </div>
    </nav>
  );
}
