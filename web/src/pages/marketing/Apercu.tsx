import { useState } from 'react';
import {
  appliquerRetouche,
  demanderRetouche,
  ecarterRetouche,
  envoyerPhotoMarketing,
  modifierPublication,
  type PublicationMarketing,
} from '../../api.js';
import { dessin, type Agir } from './commun.js';
import { Image } from './Image.js';
import { Publier } from './Publier.js';
import { visuelAffiche, type Format, type Visuel } from './visuel.js';

const FORMATS: [Format, string][] = [
  ['phrase', 'Phrase forte'],
  ['chiffre', 'Chiffre'],
  ['carrousel', 'Carrousel'],
  ['photo', 'Ma photo'],
];
const PHOTO_MAX = 5 * 1024 * 1024;

const base64 = (fichier: File) =>
  new Promise<string>((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onload = () =>
      resolve(typeof lecteur.result === 'string' ? (lecteur.result.split(',')[1] ?? '') : '');
    lecteur.onerror = () => reject(new Error('Photo illisible'));
    lecteur.readAsDataURL(fichier);
  });

// Saisie qui repart de la valeur du serveur quand elle change, sauf si le pilote a continué à
// taper depuis.
function useSaisie(serveur: string) {
  const [s, setS] = useState({ origine: serveur, valeur: serveur });
  if (s.origine !== serveur) {
    const intacte = s.valeur === s.origine || s.valeur.trim() === serveur;
    setS({ origine: serveur, valeur: intacte ? serveur : s.valeur });
  }
  return [s.valeur, (valeur: string) => setS({ origine: s.origine, valeur })] as const;
}

const enPages = (t: string) =>
  t
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

export function Apercu({
  slug,
  marque,
  publication: p,
  agir,
}: {
  slug: string;
  marque: string;
  publication: PublicationMarketing;
  agir: Agir;
}) {
  const initial = visuelAffiche(p);
  const [texte, setTexte] = useSaisie(p.texte);
  const [titre, setTitre] = useSaisie(initial.titre);
  const [sousTitre, setSousTitre] = useSaisie(initial.sousTitre ?? '');
  const [pages, setPages] = useSaisie((initial.pages ?? []).join('\n\n'));
  const [format, setFormat] = useSaisie(initial.format);
  const [refus, setRefus] = useState('');
  const [vue, setVue] = useState(0);
  const publiee = p.etat === 'publiee';
  const retouche = p.retouche;

  const liste = enPages(pages);
  const visuel: Visuel = {
    format: format as Format,
    titre,
    ...(sousTitre ? { sousTitre } : {}),
    ...(liste.length ? { pages: liste } : {}),
  };
  const image = dessin(slug, marque, p, visuel);
  const rang = Math.min(vue, image.pages.length - 1);

  const enregistrerTexte = () => {
    if (!texte.trim() || texte === p.texte) return;
    agir(() => modifierPublication(slug, p.id, { texte }));
  };
  const enregistrerImage = (v: Visuel) => {
    if ((v.pages?.length ?? 0) > 10 || v.pages?.some((x) => x.length > 300))
      return setRefus('Carrousel : 10 pages au plus, de 300 caractères chacune.');
    setRefus('');
    // Champ à champ : la base ne garde pas l'ordre des clés.
    const empreinte = (x: Visuel) =>
      JSON.stringify([x.format, x.titre, x.sousTitre ?? '', x.pages ?? []]);
    if (empreinte(v) === empreinte(initial)) return;
    agir(() => modifierPublication(slug, p.id, { visuel: v }));
  };
  const envoyer = (fichier: File | undefined) => {
    if (!fichier) return;
    if (fichier.size > PHOTO_MAX) return setRefus('Photo trop lourde : 5 Mo au maximum.');
    setRefus('');
    agir(async () =>
      envoyerPhotoMarketing(slug, p.id, {
        typeMime: fichier.type,
        imageBase64: await base64(fichier),
      }),
    );
  };

  return (
    <div className="mkt-apercu">
      <div className="panel mkt-post">
        <div className="mkt-auteur">
          <span aria-hidden="true">{marque.slice(0, 2).toUpperCase()}</span>
          <b>{marque}</b>
        </div>
        <p className="mkt-texte">{texte}</p>
        <Image ops={image.pages[rang] ?? []} label="Image de la publication" />
        {image.pages.length > 1 && (
          <div className="mkt-actions mkt-pages">
            <button className="btn sm" disabled={rang === 0} onClick={() => setVue(rang - 1)}>
              Page précédente
            </button>
            <span>
              Page {rang + 1} / {image.pages.length}
            </span>
            <button
              className="btn sm"
              disabled={rang === image.pages.length - 1}
              onClick={() => setVue(rang + 1)}
            >
              Page suivante
            </button>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-b">
          <Publier
            slug={slug}
            marque={marque}
            publication={p}
            agir={agir}
            texte={texte}
            visuel={visuel}
          />
          {(p.etat === 'a_relire' || p.etat === 'validee') && (
            <div className="mkt-actions">
              <button
                className={`btn sm ${p.etat === 'a_relire' ? 'go' : ''}`}
                onClick={() =>
                  agir(() => modifierPublication(slug, p.id, { validee: p.etat === 'a_relire' }))
                }
              >
                {p.etat === 'a_relire' ? 'Valider' : 'Annuler la validation'}
              </button>
            </div>
          )}
          <label className="mkt-champ">
            Texte de la publication
            <textarea
              rows={12}
              maxLength={3000}
              value={texte}
              onChange={(e) => setTexte(e.target.value)}
              onBlur={enregistrerTexte}
            />
          </label>
          {!publiee && (
            <div className="mkt-actions">
              {(
                [
                  ['raccourcir', 'Raccourcir'],
                  ['direct', 'Plus direct'],
                  ['autre', 'Autre proposition'],
                ] as const
              ).map(([genre, libelle]) => (
                <button
                  key={genre}
                  className="btn sm"
                  disabled={retouche?.statut === 'demandee'}
                  onClick={() => agir(() => demanderRetouche(slug, p.id, genre))}
                >
                  {libelle}
                </button>
              ))}
            </div>
          )}
          {retouche?.statut === 'demandee' && (
            <p className="mkt-info">Claude retravaille le texte…</p>
          )}
          {retouche?.statut === 'echec' && <p className="mkt-erreur">{retouche.erreur}</p>}
          {retouche?.statut === 'prete' && !publiee && (
            <div className="mkt-propose">
              <h3>Proposition de Claude</h3>
              {retouche.base !== p.texte && (
                <p className="mkt-erreur">Votre texte a changé depuis la demande.</p>
              )}
              <p className="mkt-texte">{retouche.propose}</p>
              <div className="mkt-actions">
                <button
                  className="btn go"
                  onClick={() => agir(() => appliquerRetouche(slug, p.id))}
                >
                  Utiliser
                </button>
                <button className="btn sm" onClick={() => agir(() => ecarterRetouche(slug, p.id))}>
                  Garder le mien
                </button>
              </div>
            </div>
          )}

          <h3>Image</h3>
          <div className="mkt-actions">
            {FORMATS.map(([f, libelle]) => (
              <button
                key={f}
                className={`btn sm ${visuel.format === f ? 'go' : ''}`}
                aria-pressed={visuel.format === f}
                disabled={publiee}
                onClick={() => {
                  setFormat(f);
                  setVue(0);
                  enregistrerImage({ ...visuel, format: f });
                }}
              >
                {libelle}
              </button>
            ))}
          </div>
          <label className="mkt-champ">
            Titre de l’image
            <input
              maxLength={200}
              value={titre}
              disabled={publiee}
              onChange={(e) => setTitre(e.target.value)}
              onBlur={() => enregistrerImage(visuel)}
            />
          </label>
          <label className="mkt-champ">
            Sous-titre
            <input
              maxLength={200}
              value={sousTitre}
              disabled={publiee}
              onChange={(e) => setSousTitre(e.target.value)}
              onBlur={() => enregistrerImage(visuel)}
            />
          </label>
          {visuel.format === 'carrousel' && (
            <label className="mkt-champ">
              Pages du carrousel
              <textarea
                rows={6}
                placeholder="Une page par paragraphe, séparés par une ligne vide"
                value={pages}
                disabled={publiee}
                onChange={(e) => setPages(e.target.value)}
                onBlur={() => enregistrerImage(visuel)}
              />
            </label>
          )}
          {visuel.format === 'photo' && !publiee && (
            <label className="mkt-champ">
              Ma photo (PNG ou JPEG, 5 Mo au plus)
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={(e) => envoyer(e.target.files?.[0])}
              />
            </label>
          )}
          {refus && (
            <p className="mkt-erreur" role="alert">
              {refus}
            </p>
          )}
          {image.deborde && (
            <p className="mkt-erreur">Ce texte ne tient pas sur l’image : raccourcissez-le.</p>
          )}

          {p.aVerifier.length > 0 && (
            <div className="mkt-verifier">
              <h3>À vérifier avant de publier</h3>
              <ul>
                {p.aVerifier.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          )}
          {p.sources.length > 0 && <p className="mkt-info">Sources : {p.sources.join(' · ')}</p>}
        </div>
      </div>
    </div>
  );
}
