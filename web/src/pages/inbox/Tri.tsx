import { useCallback, useEffect, useState } from 'react';
import {
  acquitterTri,
  annulerTri,
  ecarterTri,
  fetchTri,
  lancerTri,
  type DecisionTri,
  type LigneTri,
  type TriEnAttente,
} from '../../api.js';

// `acquitter` : ce que fait le bouton du paquet ; absent, le paquet ne change rien aux entrées et se
// masque seulement.
const PAQUETS: Record<DecisionTri, { titre: string; acquitter: boolean }> = {
  classer: { titre: 'À classer sans suite', acquitter: true },
  tache: { titre: 'À transformer en tâche', acquitter: true },
  repondre: { titre: 'À répondre vous-même', acquitter: false },
  doublon: { titre: 'Doublons', acquitter: true },
  a_voir: { titre: 'À voir vous-même', acquitter: false },
};

const jour = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
const s = (n: number) => (n > 1 ? 's' : '');

const bilan = (decision: DecisionTri, n: number) =>
  decision === 'tache'
    ? `${n} tâche${s(n)} créée${s(n)}.`
    : decision === 'doublon'
      ? `${n} doublon${s(n)} classé${s(n)} sans suite.`
      : `${n} entrée${s(n)} classée${s(n)} sans suite.`;

type Message = { texte: string; annulables: string[] | null };

// Packets the sorting routine proposes, at the top of the Inbox. Nothing changes before the pilot
// acknowledges a packet; an acknowledgement can be undone while its message is shown.
export function PaquetsTri({
  slug,
  recharge,
  onChange,
  onOuvrir,
}: {
  slug: string;
  // Changes each time the list of the Inbox is read again: the packets follow.
  recharge: unknown;
  onChange: () => void;
  onOuvrir: (id: string) => void;
}) {
  const [tri, setTri] = useState<TriEnAttente | null>(null);
  const [ouvert, setOuvert] = useState<DecisionTri | null>(null);
  const [decoches, setDecoches] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<Message | null>(null);
  const [occupe, setOccupe] = useState(false);

  const lire = useCallback(() => {
    // Une réponse qui n'a pas la forme attendue (serveur plus ancien) ne montre rien.
    fetchTri(slug).then(
      (r) => setTri(Array.isArray((r as Partial<TriEnAttente> | null)?.paquets) ? r : null),
      () => setTri(null),
    );
  }, [slug]);
  useEffect(lire, [lire, recharge]);
  const enCours = tri?.enCours === true;
  useEffect(() => {
    if (!enCours) return;
    const timer = setInterval(lire, 10_000);
    return () => clearInterval(timer);
  }, [enCours, lire]);
  // The run just ended: the list may have new priorities.
  const [suivi, setSuivi] = useState(false);
  useEffect(() => {
    if (enCours) setSuivi(true);
    else if (suivi) {
      setSuivi(false);
      onChange();
    }
  }, [enCours, suivi, onChange]);

  const agir = (action: () => Promise<Message>) => {
    setOccupe(true);
    action()
      .then(setMessage, (e: unknown) =>
        setMessage({ texte: e instanceof Error ? e.message : String(e), annulables: null }),
      )
      .finally(() => {
        setOccupe(false);
        lire();
        onChange();
      });
  };

  const acquitter = (decision: DecisionTri, lignes: LigneTri[]) =>
    agir(async () => {
      const gardees = lignes.filter((l) => !decoches.has(l.id)).map((l) => l.id);
      const sorties = lignes.filter((l) => decoches.has(l.id)).map((l) => l.id);
      const r = gardees.length ? await acquitterTri(slug, gardees) : { faits: [], refuses: [] };
      // A line the pilot unticked leaves the sort: it stays to handle, and is not proposed again.
      if (sorties.length) await ecarterTri(slug, sorties);
      const refus = r.refuses.length
        ? ` ${r.refuses.length} non traitée${s(r.refuses.length)} : ${r.refuses[0]?.raison ?? ''}`
        : '';
      const sortie = sorties.length
        ? ` ${sorties.length} sortie${s(sorties.length)} du tri, laissée${s(sorties.length)} à traiter.`
        : '';
      return {
        texte: `${bilan(decision, r.faits.length)}${refus}${sortie}`,
        annulables: r.faits.length ? r.faits : null,
      };
    });
  const masquer = (lignes: LigneTri[]) =>
    agir(async () => {
      const r = await ecarterTri(
        slug,
        lignes.map((l) => l.id),
      );
      const n = r.faits.length;
      return {
        texte: `${n} entrée${s(n)} laissée${s(n)} dans la liste, sans proposition.`,
        annulables: null,
      };
    });
  const annuler = (ids: string[]) =>
    agir(async () => {
      const r = await annulerTri(slug, ids);
      const n = r.faits.length;
      const g = r.tachesGardees;
      return {
        texte: `${n} entrée${s(n)} remise${s(n)} à traiter.${
          g
            ? ` ${g} tâche${s(g)} déjà modifiée${s(g)} ou créée${s(g)} dans le CRM : conservée${s(g)}.`
            : ''
        }`,
        annulables: null,
      };
    });
  const lancer = () =>
    agir(async () => {
      const r = await lancerTri(slug);
      return {
        texte: r.lances
          ? 'Tri lancé : les paquets apparaîtront ici dans quelques minutes, votre Mac doit rester allumé.'
          : (r.refus ?? 'Rien à trier.'),
        annulables: null,
      };
    });

  if (!tri || (tri.total === 0 && tri.aTrier === 0 && !tri.enCours && !message)) return null;

  const basculer = (id: string) => {
    const suite = new Set(decoches);
    if (!suite.delete(id)) suite.add(id);
    setDecoches(suite);
  };

  return (
    <section className="inbox-tri" aria-label="Tri de l'Inbox">
      <div className="inbox-tri-tete">
        <b>
          {tri.total > 0 && tri.proposeLe
            ? `Tri du ${jour(tri.proposeLe)} · ${tri.total} entrée${s(tri.total)}`
            : 'Tri'}
        </b>
        {tri.enCours ? (
          <span className="small muted">Tri en cours…</span>
        ) : (
          tri.aTrier > 0 && (
            <>
              <span className="small muted">
                {tri.aTrier} entrée{s(tri.aTrier)} pas encore triée{s(tri.aTrier)}
              </span>
              <button className="btn sm" disabled={occupe} onClick={lancer}>
                Trier maintenant
              </button>
            </>
          )
        )}
      </div>
      {message && (
        <p className="small muted inbox-message" role="status">
          {message.texte}
          {message.annulables && (
            <button
              className="btn sm"
              disabled={occupe}
              onClick={() => annuler(message.annulables ?? [])}
            >
              Annuler
            </button>
          )}
        </p>
      )}
      {tri.paquets.map(({ decision, lignes }) => {
        const { titre, acquitter: acquittable } = PAQUETS[decision];
        const deplie = ouvert === decision;
        const gardees = lignes.filter((l) => !decoches.has(l.id)).length;
        return (
          <div key={decision} className="inbox-tri-paquet">
            <div className="inbox-tri-ligne">
              <button
                type="button"
                className="inbox-tri-titre"
                aria-expanded={deplie}
                onClick={() => setOuvert(deplie ? null : decision)}
              >
                <span aria-hidden="true">{deplie ? '▾' : '▸'}</span> {titre}{' '}
                <span className="muted">({lignes.length})</span>
              </button>
              {acquittable ? (
                <button
                  className="btn sm go"
                  disabled={occupe}
                  aria-label={`Acquitter : ${titre}`}
                  onClick={() => acquitter(decision, lignes)}
                >
                  Acquitter{gardees < lignes.length ? ` (${gardees})` : ''}
                </button>
              ) : (
                <button
                  className="btn sm"
                  disabled={occupe}
                  aria-label={`Masquer : ${titre}`}
                  title="Retire ce paquet ; les entrées restent dans la liste"
                  onClick={() => masquer(lignes)}
                >
                  Masquer
                </button>
              )}
            </div>
            {deplie && (
              <ul className="inbox-tri-lignes">
                {lignes.map((l) => (
                  <li key={l.id}>
                    {acquittable && (
                      <input
                        type="checkbox"
                        aria-label={`Garder dans le paquet : ${l.titre}`}
                        checked={!decoches.has(l.id)}
                        onChange={() => basculer(l.id)}
                      />
                    )}
                    <div>
                      <button
                        type="button"
                        className="inbox-tri-entree"
                        title="Ouvrir l'entrée"
                        onClick={() => onOuvrir(l.id)}
                      >
                        {l.titre}
                      </button>
                      {l.instance.slug !== slug && (
                        <span
                          className="badge badge-instance"
                          style={{ borderColor: l.instance.couleur ?? undefined }}
                        >
                          {l.instance.nom}
                        </span>
                      )}
                      {l.reponsePrete && (
                        <span className="badge green">Réponse prête à relire</span>
                      )}
                      <small className="muted">
                        {l.qui ? `${l.qui} · ` : ''}
                        {l.raison}
                        {l.echeance ? ` · échéance proposée le ${jour(l.echeance)}` : ''}
                        {l.doublonDe ? ` · double « ${l.doublonDe.titre} »` : ''}
                      </small>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
