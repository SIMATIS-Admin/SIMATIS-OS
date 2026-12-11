import { useEffect, useState } from 'react';
import {
  demanderDecisionsRevue,
  fetchRevuesPlan,
  modifierRevuePlan,
  preparerRevuePlan,
  supprimerRevuePlan,
  type NaturePlan,
  type PlanJalonLigne,
  type RevuePlan,
  type StatutPlan,
} from '../../api.js';
import { texteTendance, texteValeur } from './calcul-indicateurs.js';
import { avancement, jour, retard } from './formats.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Les revues du plan : on prépare (l'état du plan et ce qui a changé depuis la dernière), on écrit le
// compte rendu, on demande à Claude les changements qui en découlent (Marc relit et applique dans la
// conversation de modification), puis on marque la revue tenue.
export function Revues({
  slug,
  id,
  nature,
  statut,
  jalons,
  onChange,
  onErreur,
}: {
  slug: string;
  id: string;
  nature: NaturePlan;
  statut: StatutPlan;
  jalons: PlanJalonLigne[];
  // Le plan a changé (jalon coché, demande envoyée à Claude) : l'écran le relit.
  onChange: () => void;
  onErreur: (message: string) => void;
}) {
  const [revues, setRevues] = useState<RevuePlan[]>([]);
  const [jalonId, setJalonId] = useState('');
  const [brouillons, setBrouillons] = useState<Record<string, string>>({});

  const recharger = () =>
    fetchRevuesPlan(slug, id)
      .then(setRevues)
      .catch((e: unknown) => onErreur(messageErreur(e)));
  useEffect(() => {
    void recharger();
  }, [slug, id, statut]);

  const agir = async (appel: () => Promise<unknown>, relirePlan = false) => {
    try {
      await appel();
      await recharger();
      if (relirePlan) onChange();
    } catch (e) {
      onErreur(messageErreur(e));
    }
  };

  const peutPreparer = nature === 'formel' && (statut === 'valide' || statut === 'actif');
  const jalonsDeRevue = jalons
    .filter((j) => (j.type === 'revue' || j.type === 'bilan') && !j.atteintLe)
    .sort((a, b) => a.date.localeCompare(b.date));
  const texteDe = (r: RevuePlan) => brouillons[r.id] ?? r.compteRendu ?? '';
  const enregistrerSiChange = async (r: RevuePlan) => {
    const saisi = texteDe(r);
    if (saisi !== (r.compteRendu ?? ''))
      await modifierRevuePlan(slug, id, r.id, { compteRendu: saisi });
  };

  return (
    <div className="stack plan-revues">
      {nature === 'commercial' && (
        <section className="panel plan-bloc muted">Un plan commercial n’a pas de revue.</section>
      )}
      {nature === 'formel' && statut === 'brouillon' && (
        <section className="panel plan-bloc muted">
          Les revues se tiennent pendant le suivi : validez le plan d’abord.
        </section>
      )}
      {peutPreparer && (
        <section className="panel plan-bloc">
          <h3>Préparer une revue</h3>
          <p className="small muted">
            L’état du plan et ce qui a changé depuis la dernière revue sont relevés à cet instant.
          </p>
          <div className="plan-revue-prepare">
            <label htmlFor="rv-jalon">Jalon de la revue</label>
            <select id="rv-jalon" value={jalonId} onChange={(e) => setJalonId(e.target.value)}>
              <option value="">Sans jalon</option>
              {jalonsDeRevue.map((j) => (
                <option key={j.id} value={j.id}>
                  {jour(j.date)} — {j.libelle}
                </option>
              ))}
            </select>
            <button
              className="btn"
              type="button"
              onClick={() =>
                void agir(async () => {
                  await preparerRevuePlan(slug, id, jalonId ? { jalonId } : {});
                  setJalonId('');
                })
              }
            >
              Préparer la revue
            </button>
          </div>
        </section>
      )}

      {revues.map((r) => {
        const tenue = r.statut === 'tenue';
        const { suivi, changements, indicateurs = [] } = r.preparation;
        return (
          <section key={r.id} className="panel plan-bloc plan-revue">
            <header className="plan-bloc-t">
              <h3>Revue du {jour(r.date)}</h3>
              <span className="small muted">
                {tenue && r.tenueLe ? `Tenue le ${jour(r.tenueLe)}` : 'Préparée'}
              </span>
            </header>

            <h4>État du plan à la préparation</h4>
            <p>{avancement(suivi.avancement)}</p>
            {suivi.retards.length === 0 && suivi.jalonsManques.length === 0 ? (
              <p className="muted">Rien n’était en retard.</p>
            ) : (
              <ul className="plan-liste-suivi">
                {suivi.retards.map((x) => (
                  <li key={x.ref} className="plan-retard">
                    {`${x.ref} ${x.titre} — ${retard(x.jours)}`}
                  </li>
                ))}
                {suivi.jalonsManques.map((j) => (
                  <li key={`${j.date}${j.libelle}`} className="plan-retard">
                    {`${j.libelle} — ${retard(j.jours)}`}
                  </li>
                ))}
              </ul>
            )}
            {indicateurs.length > 0 && (
              <>
                <h4>Indicateurs</h4>
                <ul className="plan-liste-suivi">
                  {indicateurs.map((i) => {
                    const t = texteTendance(i.tendance, i.favorable);
                    return (
                      <li key={i.libelle}>
                        {`${i.libelle} : ${texteValeur(i.valeur, i.unite)}`}
                        {i.cible !== null && ` (cible ${texteValeur(i.cible, i.unite)})`}
                        {t && ` — ${t.texte.toLowerCase()}`}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <h4>Depuis la dernière revue</h4>
            {changements.length === 0 ? (
              <p className="muted">Aucun changement.</p>
            ) : (
              <ul className="plan-liste-suivi">
                {changements.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            )}

            <h4>Compte rendu</h4>
            {tenue ? (
              <p className="plan-compte-rendu">{r.compteRendu || 'Aucun compte rendu.'}</p>
            ) : (
              <textarea
                className="input"
                rows={5}
                aria-label="Compte rendu de la revue"
                placeholder="Décisions prises, points à changer dans le plan…"
                value={texteDe(r)}
                onChange={(e) => setBrouillons({ ...brouillons, [r.id]: e.target.value })}
                onBlur={() => void agir(() => enregistrerSiChange(r))}
              />
            )}

            {!tenue && (
              <div className="plan-revue-actions">
                <button
                  className="btn"
                  type="button"
                  disabled={!texteDe(r).trim()}
                  onClick={() =>
                    void agir(async () => {
                      await enregistrerSiChange(r);
                      await demanderDecisionsRevue(slug, id, r.id);
                    }, true)
                  }
                >
                  Demander les changements à Claude
                </button>
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Marquer cette revue comme tenue ? Le compte rendu ne pourra plus changer.',
                      )
                    )
                      void agir(async () => {
                        await enregistrerSiChange(r);
                        await modifierRevuePlan(slug, id, r.id, { statut: 'tenue' });
                      }, true);
                  }}
                >
                  Marquer la revue comme tenue
                </button>
                <button
                  className="btn danger"
                  type="button"
                  aria-label="Supprimer la revue"
                  onClick={() => {
                    if (window.confirm('Supprimer cette revue préparée ?'))
                      void agir(() => supprimerRevuePlan(slug, id, r.id));
                  }}
                >
                  Supprimer
                </button>
              </div>
            )}
          </section>
        );
      })}
      {revues.length === 0 && peutPreparer && <p className="muted">Aucune revue pour l’instant.</p>}
    </div>
  );
}
