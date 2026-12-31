import { useEffect, useRef, useState } from 'react';
import { ApiError, fetchEntreprises } from '../../api.js';
import { Icon } from '../../icons.js';
import {
  creerFiltre,
  creerLibelle,
  fetchFiltres,
  modifierLibelle,
  supprimerFiltre,
  supprimerLibelle,
  type FiltreMail,
  type LibelleMail,
  type SectionMail,
} from '../../messages.js';
import { nomEntier } from './Colonne.js';
import { couleurLibre, COULEURS } from './couleurs.js';
import { phraseFiltre } from './Filtres.js';
import { FiltresProposes } from './FiltresProposes.js';
import { nombre, pluriel, teinteLibelle } from './textes.js';
import { useEntree } from './useEntree.js';
import './libelles.css';

type Entreprise = { id: string; nom: string };
type Champs = {
  nom: string;
  fond: string | null;
  entrepriseId: string | null;
  sectionId: string;
};
const NOUVEAU = 'nouveau';
const raison = (e: unknown) =>
  e instanceof ApiError ? e.message : 'Rien n’a été enregistré. Réessayez dans un instant.';

const Pastille = ({ fond }: { fond: string | null }) => (
  <span className="mails-pastille" style={{ background: teinteLibelle(fond) }} aria-hidden="true" />
);

export type DepartLibelles = 'nouveau' | 'filtres' | undefined;

export function Libelles({
  slug,
  libelles,
  sections,
  depart,
  section,
  onChange,
  onFiltrer,
}: {
  slug: string;
  libelles: LibelleMail[];
  // Ce qu'on vient y faire : créer un libellé, ou voir les filtres proposés.
  depart?: DepartLibelles;
  sections: SectionMail[];
  // Celle où créer ce libellé.
  section?: string | undefined;
  onChange: () => Promise<unknown>;
  onFiltrer: () => void;
}) {
  const [ouvert, setOuvert] = useState<string | null>(depart === 'nouveau' ? NOUVEAU : null);
  const [filtres, setFiltres] = useState<FiltreMail[] | null>(null);
  const [tour, setTour] = useState(0);
  const boite = useRef<HTMLDivElement>(null);
  const quitte = useRef<string | null>(null);
  useEffect(() => {
    // Le clavier revient sur ce qui avait ouvert le formulaire.
    if (ouvert !== null || quitte.current === null) return;
    const la = (id: string) => boite.current?.querySelector<HTMLElement>(`[data-ouvre="${id}"]`);
    (la(quitte.current) ?? la(NOUVEAU))?.focus();
    quitte.current = null;
  }, [ouvert]);
  const fermer = () => {
    quitte.current = ouvert;
    setOuvert(null);
  };
  useEffect(() => {
    let actuel = true;
    fetchFiltres(slug).then(
      (f) => actuel && setFiltres(f),
      () => actuel && setFiltres(null),
    );
    return () => {
      actuel = false;
    };
  }, [slug, tour]);
  const fait = async () => {
    await onChange();
    setTour((n) => n + 1);
    fermer();
  };

  return (
    <div className="libelles" ref={boite}>
      <h3 id="libelles-titre">Libellés</h3>
      {ouvert === NOUVEAU ? (
        <Reglages
          slug={slug}
          l={null}
          libelles={libelles}
          sections={sections}
          section={section}
          onFait={fait}
          onAnnuler={fermer}
        />
      ) : (
        <button
          type="button"
          className="btn"
          data-ouvre={NOUVEAU}
          onClick={() => setOuvert(NOUVEAU)}
        >
          <Icon name="plus" />
          Nouveau libellé
        </button>
      )}
      {libelles.length > 0 && (
        <ul aria-labelledby="libelles-titre">
          {libelles.map((l) => (
            <li key={l.id}>
              {ouvert === l.id ? (
                <Reglages
                  slug={slug}
                  l={l}
                  libelles={libelles}
                  sections={sections}
                  filtres={filtres?.filter((f) => f.libelle?.id === l.id).length ?? 0}
                  onFait={fait}
                  onAnnuler={fermer}
                />
              ) : (
                <div className="libelles-ligne">
                  <Pastille fond={l.fond} />
                  <p>
                    <b>{nomEntier(l.nom)}</b>{' '}
                    <small>
                      {pluriel(l.conversations, 'conversation', 'conversations')}
                      {`, dans ${sections.find((s) => s.id === l.sectionId)?.nom ?? ''}`}
                      {l.entreprise && `, relié à ${l.entreprise.nom}`}
                    </small>
                  </p>
                  <button
                    type="button"
                    className="btn sm"
                    data-ouvre={l.id}
                    aria-label={`Modifier ${nomEntier(l.nom)}`}
                    onClick={() => setOuvert(l.id)}
                  >
                    Modifier
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <h3 id="filtres-titre">Filtres</h3>
      <p className="libelles-aide">Un filtre classe les mails tout seul, à leur arrivée.</p>
      {filtres && filtres.length > 0 && (
        <ul aria-labelledby="filtres-titre">
          {filtres.map((f) => (
            <LigneFiltre key={f.id} slug={slug} filtre={f} />
          ))}
        </ul>
      )}
      <button type="button" className="btn" onClick={onFiltrer}>
        <Icon name="plus" />
        Nouveau filtre
      </button>
      <FiltresProposes
        slug={slug}
        attendus={depart === 'filtres'}
        onCree={() => setTour((n) => n + 1)}
      />
    </div>
  );
}

function LigneFiltre({ slug, filtre }: { slug: string; filtre: FiltreMail }) {
  // null : supprimé, et l'écran propose encore de le rendre.
  const [id, setId] = useState<string | null>(filtre.id);
  const [erreur, setErreur] = useState('');
  const agir = async (faire: () => Promise<string | null>) => {
    setErreur('');
    try {
      setId(await faire());
    } catch (e) {
      setErreur(raison(e));
    }
  };
  const phrase = phraseFiltre(filtre);
  return (
    <li className="libelles-ligne">
      <p aria-live="polite">{id ? phrase : 'Filtre supprimé.'}</p>
      <button
        type="button"
        className="btn sm"
        aria-label={id ? `Supprimer ce filtre : ${phrase}` : undefined}
        onClick={() =>
          void agir(async () => {
            if (id) {
              await supprimerFiltre(slug, id);
              return null;
            }
            const { de, objet, libelle, horsBoite } = filtre;
            const libelleId = libelle?.id ?? null;
            return (await creerFiltre(slug, { de, objet, libelleId, horsBoite, dejaRecus: false }))
              .id;
          })
        }
      >
        {id ? 'Supprimer' : 'Annuler'}
      </button>
      {erreur && (
        <p role="alert" className="signatures-erreur">
          {erreur}
        </p>
      )}
    </li>
  );
}

function Reglages({
  slug,
  l,
  libelles,
  sections,
  section,
  filtres = 0,
  onFait,
  onAnnuler,
}: {
  slug: string;
  // null : un libellé à créer.
  l: LibelleMail | null;
  libelles: LibelleMail[];
  sections: SectionMail[];
  section?: string | undefined;
  // Ceux qui rangent dans ce libellé.
  filtres?: number;
  onFait: () => Promise<void>;
  onAnnuler: () => void;
}) {
  const [nom, setNom] = useState(l?.nom ?? '');
  const [fond, setFond] = useState(l ? l.fond : couleurLibre(libelles));
  const [entreprise, setEntreprise] = useState<Entreprise | null>(l?.entreprise ?? null);
  const [sectionId, setSectionId] = useState(
    l?.sectionId ?? section ?? sections.find((s) => s.role === 'autres')?.id ?? '',
  );
  const [confirmer, setConfirmer] = useState(false);
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState(false);
  const entree = useEntree<HTMLInputElement>();
  const agir = async (faire: () => Promise<unknown>) => {
    setErreur('');
    setEnCours(true);
    try {
      await faire();
      await onFait();
    } catch (e) {
      setErreur(raison(e));
      setEnCours(false);
    }
  };
  const enregistrer = () => {
    if (!nom.trim()) return setErreur('Donnez un nom à ce libellé.');
    if (!l)
      // Sans choix de la main, le serveur relie d'office à l'entreprise du même nom.
      return void agir(() =>
        creerLibelle(slug, {
          nom,
          fond,
          sectionId,
          ...(entreprise ? { entrepriseId: entreprise.id } : {}),
        }),
      );
    const change: Partial<Champs> = {
      ...(nom.trim() === l.nom ? {} : { nom }),
      ...(fond === l.fond ? {} : { fond }),
      ...(entreprise?.id === l.entreprise?.id ? {} : { entrepriseId: entreprise?.id ?? null }),
      ...(sectionId === l.sectionId ? {} : { sectionId }),
    };
    if (Object.keys(change).length === 0) return onAnnuler();
    void agir(() => modifierLibelle(slug, l.id, change));
  };
  // Une couleur venue de Gmail peut ne pas être dans la palette.
  const couleurs = COULEURS.some((c) => c.fond === (l?.fond ?? null))
    ? COULEURS
    : [{ nom: 'Couleur actuelle', fond: l!.fond }, ...COULEURS];

  return (
    <form
      className="libelles-reglages"
      aria-label={l ? `Modifier ${nomEntier(l.nom)}` : 'Nouveau libellé'}
      onSubmit={(e) => {
        e.preventDefault();
        if (!enCours) enregistrer();
      }}
    >
      <div className="field">
        <label htmlFor="libelle-nom">Nom</label>
        <input
          id="libelle-nom"
          className="input"
          ref={entree}
          maxLength={120}
          aria-describedby="libelle-aide"
          value={nom}
          onChange={(e) => setNom(e.target.value)}
        />
        <small id="libelle-aide">
          Une barre range l’un dans l’autre : «&nbsp;Clients/Acme&nbsp;» va sous
          «&nbsp;Clients&nbsp;».
        </small>
      </div>
      <fieldset className="libelles-couleurs">
        <legend>Couleur</legend>
        {couleurs.map((c) => (
          <label key={c.nom} title={c.nom}>
            <input
              type="radio"
              name="libelle-couleur"
              aria-label={c.nom}
              checked={fond === c.fond}
              onChange={() => setFond(c.fond)}
            />
            <span style={{ background: teinteLibelle(c.fond) }} aria-hidden="true">
              <Icon name="check" />
            </span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor="libelle-section">Section</label>
        <select
          id="libelle-section"
          className="input"
          value={sectionId}
          onChange={(e) => setSectionId(e.target.value)}
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nom}
            </option>
          ))}
        </select>
      </div>
      <ChoixEntreprise slug={slug} choisie={entreprise} onChoix={setEntreprise} />
      {erreur && (
        <p role="alert" className="signatures-erreur">
          {erreur}
        </p>
      )}
      {confirmer && l ? (
        <div className="libelles-confirmer" role="group" aria-label="Supprimer ce libellé">
          <p>
            {l.conversations > 0 &&
              (l.conversations > 1
                ? `Ses ${nombre(l.conversations)} conversations restent dans vos mails. `
                : 'Sa conversation reste dans vos mails. ')}
            {filtres > 0 &&
              (filtres > 1
                ? `Ses ${nombre(filtres)} filtres sont supprimés avec lui. `
                : 'Son filtre est supprimé avec lui. ')}
            Supprimer « {nomEntier(l.nom)} » ?
          </p>
          <div className="libelles-gestes">
            <button
              type="button"
              className="btn primary"
              disabled={enCours}
              onClick={() => void agir(() => supprimerLibelle(slug, l.id))}
            >
              Supprimer
            </button>
            {/* Le clavier part d'ici : un double appui sur Entrée ne supprime rien. */}
            <button
              type="button"
              className="btn ghost"
              autoFocus
              onClick={() => setConfirmer(false)}
            >
              Garder
            </button>
          </div>
        </div>
      ) : (
        <div className="libelles-gestes">
          <button type="submit" className="btn primary" disabled={enCours}>
            {l ? 'Enregistrer' : 'Créer'}
          </button>
          <button type="button" className="btn ghost" onClick={onAnnuler}>
            Annuler
          </button>
          {l && (
            <button
              type="button"
              className="btn ghost libelles-supprimer"
              aria-label="Supprimer ce libellé"
              onClick={() => setConfirmer(true)}
            >
              <Icon name="trash" />
              Supprimer…
            </button>
          )}
        </div>
      )}
    </form>
  );
}

function ChoixEntreprise({
  slug,
  choisie,
  onChoix,
}: {
  slug: string;
  choisie: Entreprise | null;
  onChoix: (e: Entreprise | null) => void;
}) {
  const [q, setQ] = useState('');
  const [trouvees, setTrouvees] = useState<Entreprise[] | null>(null);
  const cherche = q.trim();
  useEffect(() => {
    if (cherche.length < 2) return setTrouvees(null);
    let actuel = true;
    const attente = window.setTimeout(() => {
      fetchEntreprises(slug, cherche).then(
        (e) => actuel && setTrouvees(e.slice(0, 6)),
        () => actuel && setTrouvees([]),
      );
    }, 200);
    return () => {
      actuel = false;
      window.clearTimeout(attente);
    };
  }, [slug, cherche]);
  if (choisie)
    return (
      <div className="field">
        <span>Entreprise</span>
        <p className="libelles-entreprise">
          {choisie.nom}
          <button
            type="button"
            className="btn sm"
            aria-label={`Détacher ${choisie.nom}`}
            onClick={() => onChoix(null)}
          >
            Détacher
          </button>
        </p>
      </div>
    );
  return (
    <div className="field">
      <label htmlFor="libelle-entreprise">Entreprise</label>
      <input
        id="libelle-entreprise"
        className="input"
        type="search"
        aria-describedby="libelle-entreprise-aide"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          // Entrée choisit la première trouvée, sans enregistrer le reste.
          if (e.key !== 'Enter' || !cherche) return;
          e.preventDefault();
          if (trouvees?.[0]) onChoix(trouvees[0]);
        }}
      />
      <small id="libelle-entreprise-aide">
        Facultatif. Ses rendez-vous prennent la couleur du libellé dans l’agenda.
      </small>
      <ul className="mails-choix" aria-live="polite">
        {trouvees?.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              onClick={() => {
                onChoix({ id: e.id, nom: e.nom });
                setQ('');
              }}
            >
              {e.nom}
            </button>
          </li>
        ))}
        {trouvees?.length === 0 && <li>Aucune entreprise ne correspond.</li>}
      </ul>
    </div>
  );
}
