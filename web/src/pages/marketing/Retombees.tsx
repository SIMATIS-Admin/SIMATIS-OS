import { useCallback, useEffect, useState } from 'react';
import {
  envoyerReactionAuRadar,
  fetchContacts,
  fetchRetombees,
  noterReaction,
  retirerReaction,
  type Contact,
  type ReactionNotee,
  type TypeReaction,
  type VueRetombees,
} from '../../api.js';
import { jourCourt } from '../../marketing.js';
import { Fenetre } from '../Fenetre.js';

const TYPES: Record<TypeReaction, string> = {
  commentaire: 'Commentaire',
  message: 'Message privé',
  aime: 'J’aime',
  autre: 'Autre',
};

const neuve = (publicationId: string): ReactionNotee => ({
  publicationId,
  type: 'commentaire',
  prenom: '',
  nom: '',
  fonction: '',
  entreprise: '',
  lienLinkedin: '',
  note: '',
});

export function Retombees({ slug }: { slug: string }) {
  const [vue, setVue] = useState<VueRetombees>();
  const [saisie, setSaisie] = useState<ReactionNotee | null>(null);
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);

  const charger = useCallback(
    () =>
      fetchRetombees(slug).then(setVue, (e: Error) => {
        setErreur(e.message);
      }),
    [slug],
  );
  useEffect(() => void charger(), [charger]);

  // Un seul envoi à la fois : un double clic ne crée pas deux affaires.
  const agir = async (action: () => Promise<unknown>) => {
    setErreur('');
    setOccupe(true);
    try {
      await action();
      await charger();
      return true;
    } catch (e) {
      setErreur((e as Error).message);
      return false;
    } finally {
      setOccupe(false);
    }
  };

  if (!vue) return <p className="empty">{erreur || 'Chargement…'}</p>;
  const premiere = vue.publications[0];

  return (
    <div className="mkt">
      <div className="mkt-tete">
        <h2>30 derniers jours</h2>
        <button
          className="btn primary"
          disabled={!premiere}
          onClick={() => premiere && setSaisie(neuve(premiere.id))}
        >
          + Quelqu’un a réagi
        </button>
      </div>
      {erreur && (
        <p className="mkt-erreur" role="alert">
          {erreur}
        </p>
      )}
      <div className="mkt-compteurs">
        {(
          [
            [vue.compteurs.publications, 'Publications'],
            [vue.compteurs.personnes, 'Personnes ayant réagi'],
            [vue.compteurs.auRadar, 'Entrées au Radar'],
            [vue.compteurs.rdv, 'Rendez-vous'],
          ] as const
        ).map(([n, libelle]) => (
          <div key={libelle} className="panel">
            <b>{n}</b>
            <span>{libelle}</span>
          </div>
        ))}
      </div>

      {vue.reactions.length === 0 ? (
        <p className="empty">
          Aucune réaction notée. Quand quelqu’un réagit sur LinkedIn, ajoutez-le ici.
        </p>
      ) : (
        <div className="panel mkt-table">
          <table>
            <thead>
              <tr>
                <th>Personne</th>
                <th>Réaction</th>
                <th>Publication</th>
                <th>Suite</th>
              </tr>
            </thead>
            <tbody>
              {vue.reactions.map((r) => {
                const nom = [r.prenom, r.nom].filter(Boolean).join(' ');
                return (
                  <tr key={r.id}>
                    <td>
                      <b>{nom}</b>
                      <br />
                      {r.entreprise}
                    </td>
                    <td>
                      {TYPES[r.type]}
                      <br />
                      {jourCourt(r.reagiLe)}
                    </td>
                    <td>{r.publication.extrait}</td>
                    <td>
                      <div className="mkt-actions">
                        {r.rdv && <b className="mkt-etat publiee">Rendez-vous pris</b>}
                        {r.opportuniteId ? (
                          <a href={`#/${slug}/fiche/affaire/${r.opportuniteId}`}>Au Radar</a>
                        ) : (
                          <button
                            className="btn sm go"
                            disabled={occupe}
                            onClick={() => void agir(() => envoyerReactionAuRadar(slug, r.id))}
                          >
                            Envoyer au Radar
                          </button>
                        )}
                        <button
                          className="btn ghost sm"
                          aria-label={`Retirer la réaction de ${nom}`}
                          disabled={occupe}
                          onClick={() => {
                            if (window.confirm(`Retirer la réaction de ${nom} ?`))
                              void agir(() => retirerReaction(slug, r.id));
                          }}
                        >
                          Retirer
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {vue.themes.length > 0 && (
        <div className="panel mkt-table">
          <table>
            <thead>
              <tr>
                <th>Thème</th>
                <th>Publications</th>
                <th>Réactions</th>
                <th>Rendez-vous</th>
              </tr>
            </thead>
            <tbody>
              {vue.themes.map((t) => (
                <tr
                  key={t.theme}
                  aria-label={`${t.theme} ${t.publications} ${t.reactions} ${t.rdv}`}
                >
                  <td>
                    <b>{t.theme}</b>
                  </td>
                  <td>{t.publications}</td>
                  <td>{t.reactions}</td>
                  <td>{t.rdv}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {saisie && (
        <Saisie
          slug={slug}
          publications={vue.publications}
          saisie={saisie}
          poser={setSaisie}
          occupe={occupe}
          erreur={erreur}
          onFermer={() => setSaisie(null)}
          onEnregistrer={() =>
            void agir(() => noterReaction(slug, saisie)).then((ok) => ok && setSaisie(null))
          }
        />
      )}
    </div>
  );
}

function Saisie({
  slug,
  publications,
  saisie: s,
  poser,
  occupe,
  erreur,
  onFermer,
  onEnregistrer,
}: {
  slug: string;
  publications: VueRetombees['publications'];
  saisie: ReactionNotee;
  poser: (s: ReactionNotee) => void;
  occupe: boolean;
  erreur: string;
  onFermer: () => void;
  onEnregistrer: () => void;
}) {
  const [connus, setConnus] = useState<Contact[]>([]);
  const recherche = s.contactId ? '' : s.nom.trim();
  useEffect(() => {
    if (recherche.length < 3) return setConnus([]);
    let actuel = true;
    fetchContacts(slug, recherche).then(
      (c) => actuel && setConnus(c.slice(0, 4)),
      () => undefined,
    );
    return () => {
      actuel = false;
    };
  }, [slug, recherche]);

  // Modifier l'identité détache le contact choisi.
  const identite = (change: Partial<ReactionNotee>) => {
    const reste = { ...s };
    delete reste.contactId;
    poser({ ...reste, ...change });
  };
  const champ = (
    libelle: string,
    cle: 'prenom' | 'nom' | 'fonction' | 'entreprise' | 'lienLinkedin' | 'note',
  ) => (
    <label className="mkt-champ">
      {libelle}
      <input
        value={s[cle]}
        onChange={(e) =>
          cle === 'note' || cle === 'lienLinkedin'
            ? poser({ ...s, [cle]: e.target.value })
            : identite({ [cle]: e.target.value })
        }
      />
    </label>
  );

  return (
    <Fenetre
      titre="Quelqu’un a réagi"
      onFermer={onFermer}
      pied={
        <button className="btn primary" disabled={!s.nom.trim() || occupe} onClick={onEnregistrer}>
          Enregistrer
        </button>
      }
    >
      <div className="mkt">
        <label className="mkt-champ">
          Publication
          <select
            value={s.publicationId}
            onChange={(e) => poser({ ...s, publicationId: e.target.value })}
          >
            {publications.map((p) => (
              <option key={p.id} value={p.id}>
                {jourCourt(p.jour)} · {p.extrait}
              </option>
            ))}
          </select>
        </label>
        <label className="mkt-champ">
          Réaction
          <select
            value={s.type}
            onChange={(e) => poser({ ...s, type: e.target.value as TypeReaction })}
          >
            {Object.entries(TYPES).map(([v, libelle]) => (
              <option key={v} value={v}>
                {libelle}
              </option>
            ))}
          </select>
        </label>
        {champ('Prénom', 'prenom')}
        {champ('Nom', 'nom')}
        {connus.map((c) => (
          <button
            key={c.id}
            className="btn sm"
            onClick={() => {
              setConnus([]);
              poser({
                ...s,
                contactId: c.id,
                prenom: '',
                nom: c.nom,
                fonction: c.fonction ?? '',
                entreprise: c.entreprise ?? '',
              });
            }}
          >
            Reprendre {c.nom}
            {c.entreprise ? ` (${c.entreprise})` : ''}
          </button>
        ))}
        {champ('Entreprise', 'entreprise')}
        {champ('Fonction', 'fonction')}
        {champ('Lien LinkedIn', 'lienLinkedin')}
        {champ('Note', 'note')}
        {erreur && (
          <p className="mkt-erreur" role="alert">
            {erreur}
          </p>
        )}
      </div>
    </Fenetre>
  );
}
