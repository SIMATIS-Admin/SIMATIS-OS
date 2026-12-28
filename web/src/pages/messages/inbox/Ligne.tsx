import { useContext, type ReactNode } from 'react';
import type { SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { Bouton, Case, sansDouble } from '../Boutons.js';
import { CouleurClient } from '../clients.js';
import { adresseEntree } from '../onglets.js';
import { quandCourt } from '../textes.js';
import { useGlisser } from '../useGlisser.js';
import type { Gestes } from './gestes.js';
import { MenuAttente, MenuTache } from './MenusInbox.js';
import {
  apresPromesse,
  attendu,
  cleClient,
  echeance,
  enAttente,
  genre,
  jourDit,
  qui,
  retours,
} from './regles.js';

export function Qui({ s, slug }: { s: SujetVue; slug: string }) {
  const [nom, sous] = qui(s, slug);
  const teinte = useContext(CouleurClient);
  const cle = cleClient(s, slug);
  const espace = s.instance.slug !== slug ? s.instance.couleur : null;
  const couleur = (cle && teinte(cle)) ?? espace;
  return (
    <span className="inbox-qui">
      <b>{nom}</b>{' '}
      <small>
        {couleur && (
          <i className="mails-pastille" style={{ background: couleur }} aria-hidden="true" />
        )}
        <span>{sous}</span>
      </small>
    </span>
  );
}
// Ce que c'est, et pourquoi c'est là : ce que Claude en dit quand il l'a lue.
export function Quoi({ s, icone = false }: { s: SujetVue; icone?: boolean }) {
  const g = genre(s);
  return (
    <span className="inbox-quoi">
      <b>
        {icone && (
          <>
            <Icon name={g.icone} />
            <span className="sr-only">{g.nom} : </span>
          </>
        )}
        <span>{s.titre}</span>
      </b>{' '}
      <small>{s.tri?.raison || s.resume}</small>
    </span>
  );
}

type Props = {
  slug: string;
  s: SujetVue;
  groupe: string | null;
  maintenant: Date;
  coche: boolean;
  onCocher: () => void;
  gestes: Gestes;
  droite?: ReactNode;
};

export function Ligne({ slug, s, groupe, maintenant, coche, onCocher, gestes }: Props) {
  const demain = () => {
    const retour = retours(maintenant).find((r) => r.nom === 'Demain');
    if (retour) void gestes.attendre([s.id], retour.date, maintenant);
  };
  // Une proposition se valide ou s'écarte une fois ouverte : la ranger d'ici ne déciderait rien.
  const rangeable = s.type !== 'a_valider';
  const glisse = useGlisser(rangeable ? () => void gestes.sansSuite([s.id]) : null, demain);
  const absente = enAttente(s, maintenant);
  const a = attendu(s);
  const e = echeance(s, groupe, maintenant);
  const tard = absente && apresPromesse(s.revientLe!, s.echeance);
  return (
    <li
      data-ligne={s.id}
      data-droite="Sans suite"
      data-gauche="Demain"
      className={`mails-ligne inbox-ligne${s.jamaisOuverte ? ' non-lu' : ''}${coche ? ' choisie' : ''}`}
      {...glisse}
    >
      {rangeable ? (
        <Case nom={`Sélectionner : ${s.titre}`} coche={coche} onChange={onCocher} />
      ) : (
        <span className="inbox-case-vide" />
      )}
      <Bouton
        icone="star"
        nom={s.suivi ? 'Ne plus suivre' : 'Suivre'}
        actif={s.suivi}
        classe="inbox-etoile"
        onClick={() => void gestes.suivre(s)}
      />
      <a href={adresseEntree(slug, s.id)} data-entree={s.id}>
        <Qui s={s} slug={slug} /> <Quoi s={s} icone />{' '}
        <span className="inbox-droite">
          {absente ? (
            <span className="inbox-note">
              <Icon name="clock" />
              Revient {jourDit(s.revientLe!, maintenant)}
            </span>
          ) : (
            <span className={a.pret ? 'inbox-prete' : 'inbox-attendu'}>{a.texte}</span>
          )}{' '}
          {tard ? (
            <span className="inbox-quand retard">
              <Icon name="alerte" />
              Promis {jourDit(s.echeance!, maintenant)}
            </span>
          ) : (
            <span className={`inbox-quand ${e.ton}`}>
              {groupe === 'Les plus récentes d’abord' ? quandCourt(s.recuLe) : e.texte}
            </span>
          )}
        </span>
        {s.jamaisOuverte && <span className="sr-only">, jamais ouverte</span>}
      </a>
      <span className="inbox-rapides" onClickCapture={sansDouble}>
        {absente && (
          <Bouton icone="undo" nom="Remettre à décider" onClick={() => void gestes.reprendre(s)} />
        )}
        {rangeable && (
          <Bouton
            icone="archive"
            nom="Classer sans suite"
            touche="E"
            onClick={() => void gestes.sansSuite([s.id])}
          />
        )}
        <MenuAttente
          droite
          touche="B"
          promise={s.echeance}
          onChoix={(retour) => void gestes.attendre([s.id], retour, maintenant)}
        />
        {rangeable && (
          <MenuTache
            droite
            touche="T"
            s={s}
            onCreer={(titre, date) => void gestes.enTache(s.id, titre, date, maintenant)}
          />
        )}
      </span>
    </li>
  );
}
