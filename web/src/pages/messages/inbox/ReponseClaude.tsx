import { useState, type ReactNode } from 'react';
import type { ChangementAssistant, MessageAssistant, SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { adresseEntree } from '../onglets.js';
import type { Gestes, LigneProposee } from './gestes.js';
import { Quoi, Qui } from './Ligne.js';
import { Propositions } from './Rangement.js';
import { echeance } from './regles.js';
import type { Assistant } from './useAssistant.js';

type Autre = ChangementAssistant & { rang: number };

// Ce qui range une entrée se relit ligne à ligne ; le reste se prend ou se laisse d'un bloc.
function trier(m: MessageAssistant, entrees: SujetVue[], maintenant: Date) {
  const lignes = new Map<string, LigneProposee>();
  const autres: Autre[] = [];
  for (const [rang, c] of (m.changements ?? []).entries()) {
    const o = c.operation;
    if (o.op !== 'sans_suite' && o.op !== 'tache' && o.op !== 'attente') {
      if (o.ids.some((id) => entrees.some((s) => s.id === id))) autres.push({ ...c, rang });
      continue;
    }
    // Proposée hier, la date a pu passer.
    if (o.op === 'attente' && Date.parse(o.jusqua) <= maintenant.getTime()) continue;
    for (const id of o.ids) {
      const s = entrees.find((x) => x.id === id);
      if (!s || s.type === 'a_valider') continue;
      lignes.set(id, {
        s,
        genre: o.op === 'sans_suite' ? 'classer' : o.op,
        date:
          o.op === 'attente' ? o.jusqua : ((o.op === 'tache' ? o.echeance : null) ?? s.echeance),
        coche: true,
      });
    }
  }
  return { lignes: [...lignes.values()], autres };
}

// La réponse de Claude, au-dessus de la demande : des changements à valider, un ordre à suivre, ou
// quelques mots.
export function ReponseClaude({
  slug,
  m,
  entrees,
  maintenant,
  assistant,
  gestes,
  decider = (geste) => void geste(),
  onCommencer,
}: {
  slug: string;
  m: MessageAssistant;
  entrees: SujetVue[];
  maintenant: Date;
  assistant: Assistant;
  gestes: Gestes;
  // Sur l'entrée ouverte : la ranger ouvre la suivante.
  decider?: (geste: () => Promise<boolean>) => void;
  onCommencer?: (ids: string[]) => void;
}) {
  const [repris, setRepris] = useState<ReadonlyMap<string, Partial<LigneProposee>>>(new Map());
  const [laisses, setLaisses] = useState<ReadonlySet<number>>(new Set());
  const tri = trier(m, entrees, maintenant);
  const lignes = tri.lignes.map((l) => ({ ...l, ...repris.get(l.s.id) }));
  const { autres } = tri;
  const n = lignes.length + autres.length;
  const ordre = (m.ordre ?? []).flatMap((id) => entrees.find((s) => s.id === id) ?? []);
  // Tout ce qu'il proposait a été décidé autrement.
  if (m.changements && n === 0) return null;
  const titre = n
    ? `Claude propose ${n} changement${n > 1 ? 's' : ''}`
    : ordre.length
      ? `Claude commencerait par ${ordre.length > 1 ? `ces ${ordre.length}` : 'celle-ci'}`
      : m.incompris
        ? 'Claude n’a pas compris'
        : 'Réponse de Claude';
  const valider = (l: LigneProposee[]) => {
    const pris = autres.filter((a) => !laisses.has(a.rang));
    const geste = () => gestes.accepter(m.id, l, pris, assistant.recevoir);
    if (l.some((x) => x.coche)) decider(geste);
    else void geste();
  };
  return (
    <Propositions
      slug={slug}
      titre={titre}
      sous={m.texte}
      lignes={lignes}
      autres={autres.map((a) => ({
        ...a,
        coche: !laisses.has(a.rang),
        onCoche: () =>
          setLaisses((avant) => {
            const suite = new Set(avant);
            if (!suite.delete(a.rang)) suite.add(a.rang);
            return suite;
          }),
      }))}
      maintenant={maintenant}
      ouvert
      onChange={(ids, x) =>
        setRepris((avant) => {
          const suite = new Map(avant);
          for (const id of ids) suite.set(id, { ...suite.get(id), ...x });
          return suite;
        })
      }
      onValider={valider}
      onFermer={assistant.fermer}
      action={
        ordre.length > 0 &&
        onCommencer && (
          <button
            type="button"
            className="btn sm primary"
            onClick={() => {
              assistant.fermer();
              onCommencer(ordre.map((s) => s.id));
            }}
          >
            Commencer
          </button>
        )
      }
    >
      {ordre.length > 0 && (
        <ol className="inbox-propose-l">
          {ordre.map((s) => {
            const e = echeance(s, null, maintenant);
            return (
              <li key={s.id}>
                <a href={adresseEntree(slug, s.id)}>
                  <Qui s={s} slug={slug} /> <Quoi s={s} />
                </a>
                {e.texte && <span className={`inbox-quand ${e.ton}`}>{e.texte}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </Propositions>
  );
}

// Sur une entrée, quelques mots de Claude tiennent en une ligne.
export function Mot({
  texte,
  onFermer,
  children,
}: {
  texte: string;
  onFermer: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="inbox-mot">
      <p role="status">{texte}</p>
      {children}
      <button
        type="button"
        className="mails-bouton"
        aria-label="Fermer la réponse"
        title="Fermer la réponse"
        onClick={onFermer}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}
