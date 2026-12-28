import { useEffect, useRef, useState, type RefObject } from 'react';
import type { SujetVue } from '../../../api.js';
import { Consigne } from './Consigne.js';
import type { Gestes } from './gestes.js';
import type { Decision } from './Pied.js';
import { Mot, ReponseClaude } from './ReponseClaude.js';
import type { Assistant, Echange } from './useAssistant.js';

const LOT_MAX = 200;

// Au pied de la liste : la demande porte sur ce qui est affiché, ou sur la sélection.
export function DemandeListe({
  slug,
  affichees,
  choisies,
  entrees,
  maintenant,
  assistant,
  gestes,
  onCommencer,
}: {
  slug: string;
  affichees: SujetVue[];
  choisies: string[];
  entrees: SujetVue[];
  maintenant: Date;
  assistant: Assistant;
  gestes: Gestes;
  onCommencer: (ids: string[]) => void;
}) {
  const dernier = assistant.dernier();
  const m = aMontrer(dernier) ? dernier?.reponse : null;
  const n = choisies.length;
  const visees = n > 0 ? choisies : affichees.map((s) => s.id);
  const ids = visees.slice(0, LOT_MAX);
  if (ids.length === 0 && !m) return null;
  const une = ids.length === 1;
  return (
    <div className="inbox-demande">
      {m && (
        <ReponseClaude
          key={m.id}
          slug={slug}
          m={m}
          entrees={entrees}
          maintenant={maintenant}
          assistant={assistant}
          gestes={gestes}
          onCommencer={onCommencer}
        />
      )}
      {dernier?.erreur && <Echec texte={dernier.erreur} />}
      {ids.length > 0 && (
        <Consigne
          slug={slug}
          assistant={assistant}
          portee={{ ids }}
          aide={`Demander à Claude pour ${
            une
              ? 'cette entrée'
              : `ces ${ids.length}${visees.length > LOT_MAX ? ' premières' : ''} entrées`
          }`}
          attente={une ? 'Claude relit cette entrée' : `Claude relit ces ${ids.length} entrées`}
          idees={
            n === 0
              ? ['Par quoi commencer ?', 'Repousse à lundi ce qui peut attendre']
              : une
                ? ['Repousse-la à lundi']
                : ['Passe-les en tâches', 'Repousse-les à lundi']
          }
          garde={aReprendre(dernier)}
        />
      )}
    </div>
  );
}

const Echec = ({ texte }: { texte: string }) => (
  <p role="alert" className="inbox-alerte">
    {texte}
  </p>
);
const aMontrer = (e: Echange | null) =>
  e?.reponse && (!e.reponse.statut || e.reponse.statut === 'en_attente');
const aReprendre = (e: Echange | null) =>
  e && (e.erreur ?? e.reponse?.incompris) ? e.demande.texte : undefined;

// Le texte en cours sur l'entrée, que Claude peut réécrire sur place.
export type TexteOuvert = { lu: string; ecrire: (t: string) => void };

// Sur l'entrée ouverte, juste au-dessus de la décision.
export function DemandeEntree({
  d,
  texte,
  champ,
}: {
  d: Decision;
  texte?: TexteOuvert | undefined;
  champ: RefObject<HTMLInputElement | null>;
}) {
  const { s, slug, assistant, gestes, agir, decider, maintenant } = d;
  const dernier = assistant.dernier(s.id);
  const m = dernier?.reponse ?? null;
  const [seul, autre] = m?.changements ?? [];
  const reecrit = !autre && seul?.operation.op === 'reponse' ? seul.operation : null;
  const [copie, setCopie] = useState(false);

  // Rien ne part : la réponse demandée prend la place du texte, qui reste à un clic.
  const prise = useRef<string | null>(null);
  const aPrendre = texte && reecrit && m?.statut === 'en_attente' ? m.id : null;
  const lu = texte?.lu ?? '';
  useEffect(() => {
    if (!aPrendre || prise.current === aPrendre || assistant.avant.has(aPrendre)) return;
    prise.current = aPrendre;
    assistant.retenir(aPrendre, lu);
    void agir({ faire: () => gestes.reecrire(aPrendre, assistant.recevoir) });
  }, [aPrendre, lu, agir, assistant, gestes]);

  const avant = m ? assistant.avant.get(m.id) : undefined;
  const reprendre = () => {
    texte?.ecrire(avant!);
    assistant.fermer();
  };
  return (
    <div className="inbox-demande">
      {m && !m.changements && <Mot texte={m.texte} onFermer={assistant.fermer} />}
      {m && reecrit && texte && avant !== undefined && m.statut === 'appliquee' && (
        <Mot texte={m.texte} onFermer={assistant.fermer}>
          {avant.trim() && (
            <button type="button" className="mails-lien" onClick={reprendre}>
              Revenir au texte d’avant
            </button>
          )}
        </Mot>
      )}
      {m && reecrit && !texte && m.statut === 'en_attente' && (
        <>
          <Mot texte={m.texte} onFermer={assistant.fermer}>
            <button
              type="button"
              className="mails-lien"
              onClick={() =>
                void navigator.clipboard.writeText(reecrit.texte).then(
                  () => setCopie(true),
                  () => setCopie(false),
                )
              }
            >
              {copie ? 'Texte copié' : 'Copier ce texte'}
            </button>
          </Mot>
          <p className="inbox-ecrit">{reecrit.texte}</p>
        </>
      )}
      {m && m.changements && !reecrit && m.statut === 'en_attente' && (
        <ReponseClaude
          key={m.id}
          slug={slug}
          m={m}
          entrees={[s]}
          maintenant={maintenant}
          assistant={assistant}
          gestes={gestes}
          decider={decider}
        />
      )}
      {dernier?.erreur && <Echec texte={dernier.erreur} />}
      <Consigne
        slug={slug}
        assistant={assistant}
        portee={{ entree: s.id }}
        aide="Demander à Claude"
        attente="Claude relit cette entrée"
        idees={[
          ...(texte ? (lu.trim() ? ['Plus court', 'Plus direct'] : ['Rédige une réponse']) : []),
          ...(s.contenu ? ['Résume ce message'] : []),
        ]}
        garde={aReprendre(dernier)}
        champ={champ}
      />
    </div>
  );
}
