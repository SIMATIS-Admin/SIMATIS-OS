import { useEffect, useState } from 'react';
import { fetchInbox, type SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { CompteRenduRendu } from './CompteRenduRendu.js';
import { adresseMail } from '../onglets.js';
import { enTete, heure, quandDe, quandLong } from '../textes.js';
import type { Gestes } from './gestes.js';
import { Qui, Quoi } from './Ligne.js';
import { ecart, jourParis, provenance } from './regles.js';

// Décidé par le pilote, ou d'avant que l'OS retienne par qui.
const parLui = (s: SujetVue) => s.traitePar === null || s.traitePar === 'pilote';
const partie = (s: SujetVue) => s.issue === 'reponse' || s.issue === 'livre_blanc';
const ISSUES = {
  fait: 'Faite',
  reponse: 'Réponse envoyée',
  livre_blanc: 'Livre blanc envoyé',
  compte_rendu: 'Compte rendu rangé',
  dans_mails: 'Se traite dans Mails',
};
function issue(s: SujetVue): string {
  if (s.type === 'a_valider')
    return s.proposition?.statut === 'ecartee' ? 'Proposition écartée' : 'Proposition validée';
  if (s.statut === 'tache') return 'Tâche créée';
  if (s.issue !== 'dans_mails' && s.statut === 'sans_suite') return 'Classée sans suite';
  return ISSUES[s.issue ?? 'fait'];
}

type Paquet = { cle: string; titre: string; lot: string | null; lignes: SujetVue[] };
function paquets(l: SujetVue[], maintenant: Date): Paquet[] {
  const parCle = new Map<string, Paquet>();
  for (const s of l) {
    const quand = s.traiteAt ?? s.createdAt;
    // Rangée seule, une entrée se lit avec celles de son jour.
    const lot = s.lot && l.filter((x) => x.lot === s.lot).length > 1 ? s.lot : null;
    const cle = lot ?? jourParis(new Date(quand));
    const p = parCle.get(cle) ?? { cle, lot, titre: titre(quand, lot, maintenant), lignes: [] };
    p.lignes.push(s);
    parCle.set(cle, p);
  }
  return [...parCle.values()];
}
function titre(iso: string, lot: string | null, maintenant: Date): string {
  const n = ecart(iso, maintenant);
  if (lot) return `Rangement ${quandDe(iso, maintenant)}`;
  if (n >= -1) return n === -1 ? 'Hier' : 'Aujourd’hui';
  return enTete(
    new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }),
  );
}

// Ce qui a été décidé depuis un mois : par le pilote, ou sans lui.
export function Traitees({
  slug,
  vue,
  tour,
  gestes,
  maintenant,
}: {
  slug: string;
  vue: 'traitees' | 'claude';
  // Augmente à chaque lecture de la liste : celle-ci se relit avec elle.
  tour: number;
  gestes: Gestes;
  maintenant: Date;
}) {
  const [closes, setCloses] = useState<SujetVue[] | null>(null);
  const [echec, setEchec] = useState(false);
  const [essai, setEssai] = useState(0);
  const [occupe, setOccupe] = useState(false);
  useEffect(() => {
    let actuel = true;
    fetchInbox(slug, 'closes').then(
      (l) => {
        if (!actuel) return;
        setCloses(l);
        setEchec(false);
      },
      () => actuel && setEchec(true),
    );
    return () => {
      actuel = false;
    };
  }, [slug, tour, essai]);
  const remettre = (visees: SujetVue[], lot: string | null) => {
    if (occupe) return;
    setOccupe(true);
    void gestes.rouvrir(visees, lot).finally(() => setOccupe(false));
  };

  if (!closes)
    return echec ? (
      <div className="messages-vide">
        <h2>Ces entrées ne se chargent pas</h2>
        <p>Le serveur de l’OS n’a pas répondu.</p>
        <button type="button" className="btn" onClick={() => setEssai(essai + 1)}>
          Réessayer
        </button>
      </div>
    ) : (
      <p className="sr-only" role="status">
        Chargement
      </p>
    );
  const l = closes.filter((s) => parLui(s) === (vue === 'traitees'));
  if (l.length === 0)
    return (
      <div className="messages-vide">
        <h2>Rien ici</h2>
        <p>
          {vue === 'traitees'
            ? 'Ce que vous décidez se retrouve dans cette vue pendant un mois.'
            : 'Ce que Claude fait sans vous demander se retrouve dans cette vue pendant un mois.'}
        </p>
      </div>
    );
  return (
    <>
      {vue === 'claude' && (
        <p className="inbox-intro">
          Ce que Claude a fait sans vous demander. Ouvrez une ligne pour revenir dessus.
        </p>
      )}
      {paquets(l, maintenant).map((p) => (
        <div key={p.cle}>
          <h3 className={p.lot ? 'inbox-lot' : undefined}>
            {p.titre} <span>{p.lignes.length}</span>
            {p.lot && (
              <button
                type="button"
                className="btn sm ghost"
                disabled={occupe}
                onClick={() => remettre(p.lignes, p.lot)}
              >
                <Icon name="undo" />
                Tout remettre
              </button>
            )}
          </h3>
          <ul>
            {p.lignes.map((s) => (
              <Passee
                key={s.id}
                slug={slug}
                s={s}
                maintenant={maintenant}
                occupe={occupe}
                onRemettre={() => remettre([s], null)}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

type Ligne = {
  slug: string;
  s: SujetVue;
  maintenant: Date;
  occupe: boolean;
  onRemettre: () => void;
};
// La ligne s'ouvre sur place.
function Passee(p: Ligne) {
  const { s, slug } = p;
  const [ouverte, setOuverte] = useState(false);
  return (
    <li data-ligne={s.id} className={`inbox-ligne inbox-passee${ouverte ? ' ouverte' : ''}`}>
      <button
        type="button"
        data-entree={s.id}
        aria-expanded={ouverte}
        onClick={() => setOuverte(!ouverte)}
      >
        <Qui s={s} slug={slug} /> <Quoi s={s} icone />{' '}
        <span className="inbox-droite">
          <span className="inbox-attendu">{issue(s)}</span>{' '}
          <span className="inbox-quand">{s.traiteAt && heure(new Date(s.traiteAt))}</span>
        </span>
      </button>
      {ouverte && <Detail {...p} />}
    </li>
  );
}

function Detail({ s, maintenant, occupe, onRemettre }: Ligne) {
  const fil = s.conversation && adresseMail(s.instance.slug, s.conversation);
  const texte = partie(s) ? (s.brouillon ?? s.reponsePreparee?.texte) : null;
  const compteRendu =
    s.issue === 'compte_rendu' ? (s.brouillon ?? s.compteRenduPrepare?.texte) : null;
  const par = parLui(s) ? '' : s.traitePar === 'os' ? ' par l’OS' : ' par Claude';
  return (
    <div className="inbox-passee-d">
      {texte && <blockquote>{texte}</blockquote>}
      {compteRendu && <CompteRenduRendu texte={compteRendu} />}
      <p>
        {provenance(s)}, {quandLong(s.recuLe, maintenant)}.
        {s.traiteAt && ` ${issue(s)}${par} ${quandLong(s.traiteAt, maintenant)}.`}
        {partie(s) && ' Un message parti ne se reprend pas.'}
      </p>
      <div>
        {fil && (
          <a className="btn sm" href={fil}>
            <Icon name="mail" />
            Voir le mail
          </a>
        )}
        {s.tacheId && (
          <a className="btn sm" href={`#/${s.instance.slug}/taches`}>
            <Icon name="tache" />
            Voir la tâche
          </a>
        )}
        {!partie(s) && s.type !== 'a_valider' && s.issue !== 'compte_rendu' && (
          <button type="button" className="btn sm" disabled={occupe} onClick={onRemettre}>
            <Icon name="undo" />
            Remettre à décider
          </button>
        )}
      </div>
    </div>
  );
}
