import { demanderRetouche, modifierPublication, type PublicationMarketing } from '../../api.js';
import { jourCourt } from '../../marketing.js';
import { dessin, ETATS, type Agir } from './commun.js';
import { Image } from './Image.js';
import { Publier } from './Publier.js';

export function Liste({
  slug,
  marque,
  jours,
  publications,
  agir,
  onModifier,
  onImporter,
}: {
  slug: string;
  marque: string;
  jours: string[];
  publications: PublicationMarketing[];
  agir: Agir;
  onModifier: (jour: string) => void;
  onImporter: (jour: string) => void;
}) {
  return (
    <div className="mkt-liste">
      {jours.map((jour) => {
        const p = publications.find((x) => x.jour === jour);
        const titre = [jourCourt(jour), p?.theme, p ? ETATS[p.etat] : 'Vide']
          .filter(Boolean)
          .join(' · ');
        return (
          <article key={jour} className={`panel mkt-carte ${p ? '' : 'vide'}`} aria-label={titre}>
            {p && (
              <div className="mkt-vignette">
                <Image ops={dessin(slug, marque, p).pages[0] ?? []} />
              </div>
            )}
            <div className="mkt-corps">
              <span className={`mkt-etat ${p?.etat ?? ''}`}>{titre}</span>
              {p ? (
                <>
                  <p className="mkt-extrait">{p.texte}</p>
                  {p.aVerifier.length > 0 && p.etat !== 'publiee' && (
                    <p className="mkt-info">À vérifier : {p.aVerifier.length} point(s)</p>
                  )}
                  {p.retouche?.statut === 'demandee' && (
                    <p className="mkt-info">Claude retravaille le texte…</p>
                  )}
                  {p.retouche?.statut === 'prete' && (
                    <p className="mkt-info">Une proposition vous attend : ouvrez « Modifier ».</p>
                  )}
                  {p.retouche?.statut === 'echec' && (
                    <p className="mkt-erreur">{p.retouche.erreur}</p>
                  )}
                  <div className="mkt-actions">
                    {(p.etat === 'a_relire' || p.etat === 'validee') && (
                      <button
                        className={`btn sm ${p.etat === 'a_relire' ? 'go' : ''}`}
                        onClick={() =>
                          agir(() =>
                            modifierPublication(slug, p.id, { validee: p.etat === 'a_relire' }),
                          )
                        }
                      >
                        {p.etat === 'a_relire' ? 'Valider' : 'Annuler la validation'}
                      </button>
                    )}
                    <button className="btn sm" onClick={() => onModifier(jour)}>
                      Modifier
                    </button>
                    {p.etat === 'a_relire' && (
                      <button
                        className="btn sm"
                        disabled={p.retouche?.statut === 'demandee'}
                        onClick={() => agir(() => demanderRetouche(slug, p.id, 'autre'))}
                      >
                        Autre proposition
                      </button>
                    )}
                  </div>
                  {p.etat === 'validee' && (
                    <Publier slug={slug} marque={marque} publication={p} agir={agir} />
                  )}
                </>
              ) : (
                <>
                  <p className="mkt-info">Aucune publication.</p>
                  <div className="mkt-actions">
                    <button className="btn sm" onClick={() => onImporter(jour)}>
                      Importer la mienne
                    </button>
                  </div>
                </>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
