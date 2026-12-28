import { useEffect, useState } from 'react';
import { ApiError } from '../../api.js';
import {
  essayerFiltre,
  type FiltreMail,
  type LibelleMail,
  type NouveauFiltreMail,
} from '../../messages.js';
import { nomEntier } from './Colonne.js';
import { nombre } from './textes.js';
import { useEntree } from './useEntree.js';

const REPOS = 300;

export function phraseFiltre({ de, objet, libelle, horsBoite }: Omit<FiltreMail, 'id'>): string {
  const qui = de?.startsWith('@') ? ` de toute adresse ${de}` : de ? ` de ${de}` : '';
  const quoi = objet ? ` avec « ${objet} » dans l’objet` : '';
  const sujet = `Un mail${qui}${qui && quoi ? `,${quoi},` : quoi}`;
  if (!libelle) return `${sujet} ne passe pas par la boîte de réception.`;
  return `${sujet} est rangé dans ${nomEntier(libelle.nom)}${horsBoite ? ' sans passer par la boîte de réception' : ''}.`;
}

// Ce qui classera les mails à leur arrivée, et au besoin ceux qui sont déjà là.
export function Filtre({
  slug,
  de: depart,
  libelles,
  creer,
  onFermer,
}: {
  slug: string;
  de: string;
  libelles: LibelleMail[];
  creer: (f: NouveauFiltreMail) => Promise<unknown>;
  onFermer: () => void;
}) {
  const [de, setDe] = useState(depart);
  const [objet, setObjet] = useState('');
  const [libelleId, setLibelleId] = useState('');
  const [horsBoite, setHorsBoite] = useState(false);
  const [aussi, setAussi] = useState(false);
  const [n, setN] = useState<number | null>(null);
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState(false);
  const adresse = useEntree<HTMLInputElement>(!depart);
  const rangement = useEntree<HTMLSelectElement>(Boolean(depart));
  useEffect(() => {
    let actuel = true;
    const attente = window.setTimeout(() => {
      if (!de.trim() && !objet.trim()) return setN(null);
      essayerFiltre(slug, { de, objet }).then(
        (r) => actuel && setN(r.conversations),
        // Une adresse encore incomplète : rien à compter.
        () => actuel && setN(null),
      );
    }, REPOS);
    return () => {
      actuel = false;
      window.clearTimeout(attente);
    };
  }, [slug, de, objet]);

  const valider = async () => {
    if (!de.trim() && !objet.trim())
      return setErreur('Donnez une adresse, ou un mot de l’objet du mail.');
    if (!libelleId && !horsBoite)
      return setErreur('Choisissez un libellé, ou cochez « Ne pas passer par la boîte ».');
    setErreur('');
    setEnCours(true);
    try {
      await creer({
        de,
        objet,
        libelleId: libelleId || null,
        horsBoite,
        dejaRecus: aussi && Boolean(n),
      });
      onFermer();
    } catch (e) {
      setErreur(
        e instanceof ApiError
          ? e.message
          : 'Le filtre n’a pas été créé. Réessayez dans un instant.',
      );
      setEnCours(false);
    }
  };
  return (
    <form
      className="libelles"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!enCours) void valider();
      }}
    >
      <label className="field">
        <span>
          De <small>une adresse, ou @societe.fr pour toute une société</small>
        </span>
        <input
          className="input"
          type="text"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          ref={adresse}
          value={de}
          onChange={(e) => setDe(e.target.value)}
        />
      </label>
      <label className="field">
        <span>
          L’objet contient <small>facultatif</small>
        </span>
        <input
          className="input"
          maxLength={200}
          value={objet}
          onChange={(e) => setObjet(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Ranger dans</span>
        <select
          className="input"
          ref={rangement}
          value={libelleId}
          onChange={(e) => setLibelleId(e.target.value)}
        >
          <option value="">Aucun libellé</option>
          {libelles.map((l) => (
            <option key={l.id} value={l.id}>
              {nomEntier(l.nom)}
            </option>
          ))}
        </select>
      </label>
      <label className="libelles-case">
        <input
          type="checkbox"
          checked={horsBoite}
          onChange={(e) => setHorsBoite(e.target.checked)}
        />
        Ne pas passer par la boîte de réception
      </label>
      <div aria-live="polite">
        {n ? (
          <label className="libelles-case">
            <input type="checkbox" checked={aussi} onChange={(e) => setAussi(e.target.checked)} />
            {n > 1
              ? `Classer aussi les ${nombre(n)} conversations déjà reçues`
              : 'Classer aussi la conversation déjà reçue'}
          </label>
        ) : (
          n === 0 && <p className="libelles-aide">Aucun mail déjà reçu ne correspond.</p>
        )}
      </div>
      {erreur && (
        <p role="alert" className="signatures-erreur">
          {erreur}
        </p>
      )}
      <div className="libelles-gestes">
        <button type="submit" className="btn primary" disabled={enCours}>
          {enCours ? 'Création…' : 'Créer le filtre'}
        </button>
        <button type="button" className="btn ghost" onClick={onFermer}>
          Annuler
        </button>
      </div>
    </form>
  );
}
