import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ajouterSignatureProspection,
  ApiError,
  fetchSignatures,
  modifierSignatureProspection,
  remplacerImageSignature,
  supprimerSignatureProspection,
  urlImageSignature,
  type SignatureProspection,
} from '../../api.js';
import { Icon } from '../../icons.js';
import { preparerImage } from './image.js';
import './signatures.css';

const LARGEURS = { min: 120, max: 600 };
// Le temps que le curseur s'arrête.
const REPOS = 400;
const IMAGES = 'image/png,image/jpeg';

type Champs = Partial<Omit<SignatureProspection, 'id' | 'typeMime'>>;
type Agir = (faire: () => Promise<unknown>) => Promise<boolean>;

const usage = (s: SignatureProspection) =>
  s.defaut && s.defautReponse
    ? 'Nouveaux mails et réponses'
    : s.defaut
      ? 'Nouveaux mails'
      : s.defautReponse
        ? 'Réponses'
        : '';
const nomLibre = (fichier: string, pris: string[]) => {
  const nom =
    fichier
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim()
      .slice(0, 50) || 'Signature';
  let libre = nom;
  for (let n = 2; pris.includes(libre); n += 1) libre = `${nom} ${n}`;
  return libre;
};
const adresse = (lien: string) => {
  const l = lien.trim();
  return l && !/^https?:/i.test(l) ? `https://${l}` : l;
};

function Image({ nom, onChoix }: { nom: string; onChoix: (f: File) => void }) {
  return (
    <input
      type="file"
      accept={IMAGES}
      aria-label={nom}
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        // La même image se choisit deux fois de suite.
        e.target.value = '';
        if (f) onChoix(f);
      }}
    />
  );
}
const parcourir = (e: React.MouseEvent<HTMLButtonElement>) =>
  e.currentTarget.parentElement?.querySelector<HTMLInputElement>('input[type="file"]')?.click();

function Reglages({ slug, s, agir }: { slug: string; s: SignatureProspection; agir: Agir }) {
  const [v, setV] = useState({ nom: s.nom, lien: s.lien ?? '', alt: s.alt, largeur: s.largeur });
  const [confirmer, setConfirmer] = useState(false);
  const jetee = useRef(false);
  const garder = (saisie = v) => {
    const champs: Champs = {
      ...(saisie.nom.trim() === s.nom ? {} : { nom: saisie.nom }),
      ...(saisie.lien === (s.lien ?? '') ? {} : { lien: saisie.lien || null }),
      ...(saisie.alt.trim() === s.alt ? {} : { alt: saisie.alt }),
      ...(saisie.largeur === s.largeur ? {} : { largeur: saisie.largeur }),
    };
    if (Object.keys(champs).length > 0 && !jetee.current)
      void agir(() => modifierSignatureProspection(slug, s.id, champs));
  };
  const dernier = useRef(garder);
  dernier.current = garder;
  // Fermer la fenêtre ou passer à une autre signature garde ce qui vient d'être changé.
  useEffect(() => () => dernier.current(), []);
  useEffect(() => {
    if (v.largeur === s.largeur) return;
    const attente = window.setTimeout(() => dernier.current(), REPOS);
    return () => window.clearTimeout(attente);
  }, [v.largeur, s.largeur]);

  const texte = (cle: 'nom' | 'lien' | 'alt', nom: string, precision?: string) => (
    <label className="field">
      <span>
        {nom} {precision && <small>{precision}</small>}
      </span>
      <input
        className="input"
        value={v[cle]}
        maxLength={cle === 'nom' ? 60 : cle === 'alt' ? 200 : undefined}
        inputMode={cle === 'lien' ? 'url' : undefined}
        onChange={(e) => setV({ ...v, [cle]: e.target.value })}
        onBlur={() => {
          const saisie = { ...v, lien: adresse(v.lien) };
          setV(saisie);
          garder(saisie);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </label>
  );
  return (
    <div className="signatures-reglages">
      <div className="signatures-deux">
        {texte('nom', 'Nom')}
        {texte('lien', 'Lien au clic', 'facultatif')}
      </div>
      <label className="field">
        <span>Largeur dans le mail : {v.largeur} pixels</span>
        <input
          type="range"
          {...LARGEURS}
          step={10}
          value={v.largeur}
          onChange={(e) => setV({ ...v, largeur: Number(e.target.value) })}
        />
      </label>
      <div className="signatures-apercu">
        <p>Nous pouvons en parler jeudi si vous le souhaitez.</p>
        <p>Bien à vous,</p>
        <img
          src={urlImageSignature(slug, s.id)}
          alt={`Aperçu de la signature ${s.nom}`}
          width={v.largeur}
        />
      </div>
      {texte('alt', 'Texte si l’image ne s’affiche pas', 'votre nom et votre téléphone')}
      <div className="signatures-gestes">
        <button type="button" className="btn" onClick={parcourir}>
          Remplacer l’image
        </button>
        <Image
          nom="Nouvelle image"
          onChoix={(f) =>
            void agir(async () => remplacerImageSignature(slug, s.id, await preparerImage(f)))
          }
        />
        {confirmer ? (
          <>
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                jetee.current = true;
                void agir(() => supprimerSignatureProspection(slug, s.id)).then((fait) => {
                  jetee.current = fait;
                });
              }}
            >
              Supprimer « {s.nom} »
            </button>
            <button type="button" className="btn ghost" onClick={() => setConfirmer(false)}>
              Garder
            </button>
          </>
        ) : (
          <button type="button" className="btn ghost danger" onClick={() => setConfirmer(true)}>
            <Icon name="trash" />
            Supprimer
          </button>
        )}
      </div>
    </div>
  );
}

// Le registre des signatures de l'espace : les mails, les réponses et les campagnes y puisent.
export function Signatures({
  slug,
  onChange,
}: {
  slug: string;
  onChange?: (signatures: SignatureProspection[]) => void;
}) {
  const [liste, setListe] = useState<SignatureProspection[] | null>(null);
  const [choisie, setChoisie] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const prevenir = useRef(onChange);
  prevenir.current = onChange;

  const charger = useCallback(async () => {
    const signatures = await fetchSignatures(slug);
    setListe(signatures);
    prevenir.current?.(signatures);
  }, [slug]);
  const agir = useCallback<Agir>(
    async (faire) => {
      try {
        await faire();
        await charger();
        setErreur('');
        return true;
      } catch (e) {
        setErreur(e instanceof ApiError ? e.message : 'L’OS ne répond pas. Réessayez.');
        return false;
      }
    },
    [charger],
  );
  useEffect(() => {
    void agir(() => Promise.resolve());
  }, [agir]);

  if (!liste)
    return erreur ? (
      <p role="alert" className="signatures-erreur">
        {erreur}{' '}
        <button type="button" className="btn sm" onClick={() => void agir(() => Promise.resolve())}>
          Réessayer
        </button>
      </p>
    ) : (
      <p role="status" className="muted">
        Chargement des signatures…
      </p>
    );

  const montree =
    liste.find((s) => s.id === choisie) ?? liste.find((s) => s.defaut) ?? liste[0] ?? null;
  const ajouter = (f: File) =>
    void agir(async () => {
      const nom = nomLibre(
        f.name,
        liste.map((s) => s.nom),
      );
      const { id } = await ajouterSignatureProspection(slug, { nom, ...(await preparerImage(f)) });
      setChoisie(id);
      // La première sert tout de suite : c'est pour cela qu'on l'ajoute.
      if (liste.length === 0)
        await modifierSignatureProspection(slug, id, { defaut: true, defautReponse: true });
    });
  const choix = (nom: string, cle: 'defaut' | 'defautReponse') => {
    const actuelle = liste.find((s) => s[cle])?.id;
    return (
      <label className="field">
        <span>{nom}</span>
        <select
          className="input"
          value={actuelle ?? ''}
          onChange={(e) => {
            const id = e.target.value || actuelle;
            if (id)
              void agir(() =>
                modifierSignatureProspection(slug, id, { [cle]: e.target.value !== '' }),
              );
          }}
        >
          {liste.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nom}
            </option>
          ))}
          <option value="">Aucune signature</option>
        </select>
      </label>
    );
  };

  return (
    <div className="signatures">
      <div className="signatures-corps">
        <div className="signatures-liste">
          {liste.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={s.id === montree?.id}
              onClick={() => setChoisie(s.id)}
            >
              <img src={urlImageSignature(slug, s.id)} alt="" />
              <b>{s.nom}</b>
              <small>{usage(s)}</small>
            </button>
          ))}
          {liste.length === 0 && (
            <p>Vos mails partent sans signature. Ajoutez votre image, en PNG ou en JPEG.</p>
          )}
          <button type="button" className="btn" onClick={parcourir}>
            <Icon name="plus" />
            Ajouter une image
          </button>
          <Image nom="Image à ajouter" onChoix={ajouter} />
        </div>
        {montree && <Reglages key={montree.id} slug={slug} s={montree} agir={agir} />}
      </div>
      {erreur && (
        <p role="alert" className="signatures-erreur">
          {erreur}
        </p>
      )}
      {liste.length > 0 && (
        <div className="signatures-deux signatures-choix">
          {choix('Pour un nouveau mail', 'defaut')}
          {choix('Pour une réponse', 'defautReponse')}
        </div>
      )}
    </div>
  );
}
