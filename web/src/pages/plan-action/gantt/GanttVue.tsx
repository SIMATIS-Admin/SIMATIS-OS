import { useEffect, useRef, useState } from 'react';
import type { DateContratPlan, PlanActionDetail, PlanComplet } from '../../../api.js';
import {
  bornes,
  enRetard,
  glisser,
  graduations,
  jourDate,
  jourIndex,
  lignesGantt,
  PX_PAR_JOUR,
  segmentsAction,
  type Zoom,
} from './calcul.js';
import { depassementsContrat, ecartReference } from './ecart.js';

export const LABEL_W = 300;
const ROW_H = 28;
const HEAD_MOIS = 24;
const HEAD_SEMAINE = 20;
const HEAD_PHASES = 24;
const MARGE_BARRE = 6;
const POIGNEE = 7;

type Patch = { debut?: string; fin?: string };
type Mode = 'deplacer' | 'debut' | 'fin';
type Geste = { id: string; mode: Mode; startX: number; delta: number };

const coupe = (texte: string, max: number) =>
  texte.length > max ? `${texte.slice(0, max - 1)}…` : texte;
const signe = (n: number) => (n > 0 ? `+${n}` : String(n));
const titreFantome = (e: {
  ref: string;
  titre: string;
  finJours: number;
  debutJours: number;
  reference: { debut: string; fin: string };
}) =>
  `Référence : ${e.ref} ${e.titre} — du ${jourFr(e.reference.debut)} au ${jourFr(e.reference.fin)} (fin ${signe(e.finJours)} j)`;
const jourFr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// Le diagramme : un seul <svg> (libellés à gauche, temps à droite). Sans `onModifier`, c'est une vue
// en lecture, utilisée aussi pour l'export PDF : ni poignée, ni zone de placement.
export function GanttVue({
  complet,
  aujourdhui,
  zoom,
  relatif,
  replies,
  reference,
  contrat,
  onBasculer,
  onModifier,
}: {
  complet: PlanComplet;
  aujourdhui: string;
  zoom: Zoom;
  relatif: boolean;
  replies: ReadonlySet<string>;
  // Le contenu de la version de référence : les actions décalées en gardent un fantôme.
  reference?: PlanComplet | null | undefined;
  contrat?: DateContratPlan[] | undefined;
  onBasculer?: ((chantierId: string) => void) | undefined;
  onModifier?: ((id: string, patch: Patch) => Promise<void>) | undefined;
}) {
  const px = PX_PAR_JOUR[zoom];
  const ecart = ecartReference(complet, reference ?? null);
  const fantomes = new Map(ecart.decalees.map((e) => [e.actionId, e]));
  const depassements = new Map(
    depassementsContrat(complet, contrat ?? []).map((d) => [d.dateId, d]),
  );
  const b = bornes(complet, aujourdhui, [
    ...ecart.decalees.flatMap((e) => [e.reference.debut, e.reference.fin]),
    ...(contrat ?? []).map((d) => d.date),
  ]);
  const grad = graduations(b, zoom, complet.plan.demarrage, relatif);
  const lignes = lignesGantt(complet, replies, contrat ?? []);
  const largeur = LABEL_W + (b.fin - b.debut + 1) * px;
  const hautEntete = HEAD_MOIS + (zoom === 'semaine' ? HEAD_SEMAINE : 0) + HEAD_PHASES;
  const hauteur = hautEntete + lignes.length * ROW_H;
  const x = (jour: number) => LABEL_W + (jour - b.debut) * px;
  const modifiable = !!onModifier;

  const svgRef = useRef<SVGSVGElement>(null);
  const [geste, setGeste] = useState<Geste | null>(null);
  const gesteRef = useRef<Geste | null>(null);
  gesteRef.current = geste;
  // Pendant l'envoi d'une modification, la barre garde sa nouvelle place jusqu'à la relecture du plan.
  const [enAttente, setEnAttente] = useState<{ id: string; debut: string; fin: string } | null>(
    null,
  );

  const actionsParId = new Map(complet.actions.map((a) => [a.id, a]));
  const gestePorte = geste?.id;
  const modeGeste = geste?.mode;
  useEffect(() => {
    if (!gestePorte || !onModifier) return;
    const delta = (e: PointerEvent) =>
      Math.round((e.clientX - (gesteRef.current?.startX ?? 0)) / px);
    const bouge = (e: PointerEvent) => setGeste((g) => (g ? { ...g, delta: delta(e) } : g));
    const relache = (e: PointerEvent) => {
      const g = gesteRef.current;
      setGeste(null);
      const a = g && actionsParId.get(g.id);
      if (!g || !a?.debut || !a.fin) return;
      const nouveau = glisser(g.mode, a.debut, a.fin, delta(e));
      const patch: Patch = {};
      if (g.mode !== 'fin' && nouveau.debut !== a.debut) patch.debut = nouveau.debut;
      if (g.mode !== 'debut' && nouveau.fin !== a.fin) patch.fin = nouveau.fin;
      if (Object.keys(patch).length === 0) return;
      setEnAttente({ id: g.id, debut: nouveau.debut, fin: nouveau.fin });
      onModifier(g.id, patch)
        .catch(() => {})
        .finally(() => setEnAttente(null));
    };
    window.addEventListener('pointermove', bouge);
    window.addEventListener('pointerup', relache);
    return () => {
      window.removeEventListener('pointermove', bouge);
      window.removeEventListener('pointerup', relache);
    };
    // Les écouteurs ne dépendent que du geste commencé : ils ne sont pas reposés à chaque pixel.
  }, [gestePorte, modeGeste, px, onModifier]);

  const datesAffichees = (a: PlanActionDetail): PlanActionDetail => {
    if (!a.debut || !a.fin) return a;
    if (geste?.id === a.id) {
      const g = glisser(geste.mode, a.debut, a.fin, geste.delta);
      return { ...a, debut: g.debut, fin: g.fin };
    }
    if (enAttente?.id === a.id) return { ...a, debut: enAttente.debut, fin: enAttente.fin };
    return a;
  };
  const commencer = (id: string, mode: Mode) => (e: React.PointerEvent) => {
    e.preventDefault();
    setGeste({ id, mode, startX: e.clientX, delta: 0 });
  };
  const placer = (id: string) => (e: React.MouseEvent) => {
    const gauche = svgRef.current?.getBoundingClientRect().left ?? 0;
    const jour = b.debut + Math.floor((e.clientX - gauche - LABEL_W) / px);
    void onModifier?.(id, { debut: jourDate(jour), fin: jourDate(jour + 6) })?.catch(() => {});
  };

  const aujourdhuiIdx = jourIndex(aujourdhui);
  const aujourdhuiVisible = aujourdhuiIdx >= b.debut && aujourdhuiIdx <= b.fin;
  const yLigne = (i: number) => hautEntete + i * ROW_H;

  return (
    <div className="gt-wrap">
      <ul className="gt-legende" aria-label="Légende">
        <li>
          <i className="gt-puce gt-camp-simatis" /> SIMATIS
        </li>
        <li>
          <i className="gt-puce gt-camp-client" /> Client
        </li>
        <li>
          <i className="gt-puce gt-camp-tiers" /> Tiers
        </li>
        <li>
          <i className="gt-puce gt-camp-aucun" /> Sans responsable
        </li>
        <li>
          <i className="gt-puce gt-puce-continue" /> Action continue
        </li>
        <li>
          <i className="gt-puce gt-puce-retard" /> En retard
        </li>
      </ul>
      <div className="gt-defile">
        <svg
          ref={svgRef}
          className="gt"
          role="img"
          aria-label="Diagramme de Gantt du plan"
          width={largeur}
          height={hauteur}
          viewBox={`0 0 ${largeur} ${hauteur}`}
        >
          <defs>
            <pattern
              id="gt-hachure"
              width="8"
              height="8"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="8" className="gt-hachure-trait" />
            </pattern>
          </defs>

          {/* Graduations : mois (et semaines), puis bandeau des phases. */}
          {grad.mois.map((m, i) => (
            <g key={m.debut} data-mois={m.debut}>
              <rect
                className={i % 2 ? 'gt-mois gt-mois-b' : 'gt-mois'}
                x={x(m.debut)}
                y={0}
                width={(m.fin - m.debut + 1) * px}
                height={HEAD_MOIS}
              />
              <text className="gt-texte-mois" x={x(m.debut) + 6} y={HEAD_MOIS - 8}>
                {m.libelle}
              </text>
            </g>
          ))}
          {grad.semaines.map((s) => (
            <text
              key={s.debut}
              data-semaine={s.debut}
              className="gt-texte-semaine"
              x={x(s.debut) + 3}
              y={HEAD_MOIS + HEAD_SEMAINE - 6}
            >
              {s.libelle}
            </text>
          ))}
          <text className="gt-titre-ligne" x={8} y={hautEntete - 8}>
            Phases
          </text>
          {complet.phases.map((p) => {
            const largeurPhase = (jourIndex(p.fin) - jourIndex(p.debut) + 1) * px;
            return (
              <g key={p.id}>
                <rect
                  data-phase={p.id}
                  className="gt-phase"
                  x={x(jourIndex(p.debut))}
                  y={hautEntete - HEAD_PHASES + 3}
                  width={largeurPhase}
                  height={HEAD_PHASES - 6}
                  rx={3}
                >
                  <title>{`${p.libelle} — du ${jourFr(p.debut)} au ${jourFr(p.fin)}`}</title>
                </rect>
                <text className="gt-texte-phase" x={x(jourIndex(p.debut)) + 8} y={hautEntete - 8}>
                  {coupe(p.libelle, Math.max(4, Math.floor(largeurPhase / 7)))}
                </text>
              </g>
            );
          })}

          {/* Lignes. */}
          {lignes.map((l, i) => {
            const y = yLigne(i);
            const fond = (
              <rect
                className={
                  l.type === 'chantier'
                    ? 'gt-fond gt-fond-chantier'
                    : i % 2
                      ? 'gt-fond gt-fond-b'
                      : 'gt-fond'
                }
                x={0}
                y={y}
                width={largeur}
                height={ROW_H}
              />
            );
            if (l.type === 'chantier')
              return (
                <g key={`c-${l.chantier.id}`}>
                  {fond}
                  <g
                    className={onBasculer ? 'gt-chantier gt-clic' : 'gt-chantier'}
                    role={onBasculer ? 'button' : undefined}
                    aria-expanded={onBasculer ? !l.replie : undefined}
                    onClick={() => onBasculer?.(l.chantier.id)}
                  >
                    <rect x={0} y={y} width={LABEL_W} height={ROW_H} fill="transparent" />
                    <text className="gt-chevron" x={10} y={y + 18}>
                      {l.replie ? '▸' : '▾'}
                    </text>
                    <text className="gt-texte-chantier" x={26} y={y + 18}>
                      {l.chantier.titre}
                    </text>
                    {l.replie && (
                      <text
                        className="gt-texte-compte"
                        x={LABEL_W - 10}
                        y={y + 18}
                        textAnchor="end"
                      >
                        {l.nbActions} action{l.nbActions > 1 ? 's' : ''}
                      </text>
                    )}
                  </g>
                </g>
              );
            if (l.type === 'titre-jalons')
              return (
                <g key="titre-jalons">
                  {fond}
                  <text className="gt-texte-chantier" x={26} y={y + 18}>
                    Jalons et revues
                  </text>
                </g>
              );
            if (l.type === 'titre-contrat')
              return (
                <g key="titre-contrat">
                  {fond}
                  <text className="gt-texte-chantier" x={26} y={y + 18}>
                    Dates du contrat
                  </text>
                </g>
              );
            if (l.type === 'contrat') {
              const cx = x(jourIndex(l.date.date)) + px / 2;
              const cy = y + ROW_H / 2;
              const depasse = depassements.get(l.date.id);
              return (
                <g key={`k-${l.date.id}`}>
                  {fond}
                  <text className="gt-texte-action" x={26} y={y + 18}>
                    {coupe(l.date.libelle, 42)}
                  </text>
                  <polygon
                    data-contrat={l.date.id}
                    className={depasse ? 'gt-contrat gt-contrat-depasse' : 'gt-contrat'}
                    points={`${cx},${cy - 8} ${cx + 8},${cy} ${cx},${cy + 8} ${cx - 8},${cy}`}
                  >
                    <title>{`${l.date.libelle} — ${jourFr(l.date.date)}${depasse ? ` — ${depasse.ref} dépasse de ${depasse.jours} j` : ''}`}</title>
                  </polygon>
                  <text className="gt-texte-date" x={cx + 13} y={y + 18}>
                    {jourFr(l.date.date)}
                  </text>
                </g>
              );
            }
            if (l.type === 'jalon') {
              const cx = x(jourIndex(l.jalon.date)) + px / 2;
              const cy = y + ROW_H / 2;
              return (
                <g key={`j-${l.jalon.id}`}>
                  {fond}
                  <text className="gt-texte-action" x={26} y={y + 18}>
                    {coupe(l.jalon.libelle, 42)}
                  </text>
                  <polygon
                    data-jalon={l.jalon.id}
                    className="gt-jalon"
                    points={`${cx},${cy - 8} ${cx + 8},${cy} ${cx},${cy + 8} ${cx - 8},${cy}`}
                  >
                    <title>{`${l.jalon.libelle} — ${jourFr(l.jalon.date)}`}</title>
                  </polygon>
                  <text className="gt-texte-date" x={cx + 13} y={y + 18}>
                    {jourFr(l.jalon.date)}
                  </text>
                </g>
              );
            }
            // Action ou sous-action.
            const a = datesAffichees(l.action);
            const indent = l.niveau === 2 ? 16 : 0;
            const retard = enRetard(a, aujourdhui);
            const segments = segmentsAction(a, complet.responsabilites, complet.acteurs);
            const yBarre = y + MARGE_BARRE;
            const hBarre = ROW_H - 2 * MARGE_BARRE;
            const debutX = a.debut ? x(jourIndex(a.debut)) : 0;
            const finX = a.fin ? x(jourIndex(a.fin) + 1) : 0;
            return (
              <g key={l.action.id}>
                {fond}
                <text className="gt-texte-ref" x={10 + indent} y={y + 18}>
                  {l.action.ref}
                </text>
                <text
                  className={l.niveau === 2 ? 'gt-texte-action gt-sous' : 'gt-texte-action'}
                  x={46 + indent}
                  y={y + 18}
                >
                  {coupe(l.action.titre, 38 - Math.floor(indent / 6))}
                </text>
                {fantomes.has(l.action.id) && (
                  <rect
                    data-fantome={l.action.id}
                    className="gt-fantome"
                    x={x(jourIndex(fantomes.get(l.action.id)!.reference.debut))}
                    y={yBarre}
                    width={
                      (jourIndex(fantomes.get(l.action.id)!.reference.fin) -
                        jourIndex(fantomes.get(l.action.id)!.reference.debut) +
                        1) *
                      px
                    }
                    height={hBarre}
                    rx={3}
                  >
                    <title>{titreFantome(fantomes.get(l.action.id)!)}</title>
                  </rect>
                )}
                {segments.map((s) => (
                  <rect
                    key={s.debut}
                    data-action={l.action.id}
                    className={[
                      'gt-barre',
                      `gt-camp-${s.camp ?? 'aucun'}`,
                      l.action.continue ? 'gt-continue' : '',
                      retard ? 'gt-retard' : '',
                      l.action.statut === 'faite' ? 'gt-faite' : '',
                      l.action.statut === 'abandonnee' ? 'gt-abandonnee' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    x={x(s.debut)}
                    y={yBarre}
                    width={(s.fin - s.debut + 1) * px}
                    height={hBarre}
                    rx={3}
                  >
                    <title>
                      {`${l.action.ref} ${l.action.titre} — du ${jourFr(a.debut!)} au ${jourFr(a.fin!)}${s.acteur ? ` — ${s.acteur}` : ''}${retard ? ' — en retard' : ''}`}
                    </title>
                  </rect>
                ))}
                {segments.length > 0 && l.action.continue && (
                  <rect
                    data-hachure={l.action.id}
                    className="gt-hachure"
                    x={debutX}
                    y={yBarre}
                    width={finX - debutX}
                    height={hBarre}
                    rx={3}
                    fill="url(#gt-hachure)"
                  />
                )}
                {[...depassements.values()]
                  .filter((d) => d.actionId === l.action.id)
                  .map((d) => {
                    const date = (contrat ?? []).find((c) => c.id === d.dateId)!;
                    const dx = x(jourIndex(date.date)) + px;
                    return (
                      <line
                        key={d.dateId}
                        data-depassement={l.action.id}
                        className="gt-depassement"
                        x1={dx}
                        x2={dx}
                        y1={y + 2}
                        y2={y + ROW_H - 2}
                      >
                        <title>{`${l.action.ref} dépasse de ${d.jours} j la date du contrat « ${date.libelle} » (${jourFr(date.date)})`}</title>
                      </line>
                    );
                  })}
                {modifiable && segments.length > 0 && (
                  <>
                    <rect
                      data-corps={l.action.id}
                      className="gt-corps"
                      x={debutX}
                      y={yBarre}
                      width={finX - debutX}
                      height={hBarre}
                      onPointerDown={commencer(l.action.id, 'deplacer')}
                    />
                    <rect
                      data-poignee-debut={l.action.id}
                      className="gt-poignee"
                      x={debutX}
                      y={yBarre}
                      width={Math.min(POIGNEE, (finX - debutX) / 2)}
                      height={hBarre}
                      onPointerDown={commencer(l.action.id, 'debut')}
                    />
                    <rect
                      data-poignee-fin={l.action.id}
                      className="gt-poignee"
                      x={finX - Math.min(POIGNEE, (finX - debutX) / 2)}
                      y={yBarre}
                      width={Math.min(POIGNEE, (finX - debutX) / 2)}
                      height={hBarre}
                      onPointerDown={commencer(l.action.id, 'fin')}
                    />
                  </>
                )}
                {segments.length === 0 && (
                  <>
                    <text className="gt-texte-invite" x={LABEL_W + 10} y={y + 18}>
                      Cliquer pour placer
                    </text>
                    {modifiable && (
                      <rect
                        data-placer={l.action.id}
                        className="gt-placer"
                        x={LABEL_W}
                        y={y}
                        width={largeur - LABEL_W}
                        height={ROW_H}
                        onClick={placer(l.action.id)}
                      />
                    )}
                  </>
                )}
              </g>
            );
          })}

          {/* Séparations de mois et ligne « aujourd'hui », par-dessus les lignes. */}
          {grad.mois.slice(1).map((m) => (
            <line
              key={`g-${m.debut}`}
              className="gt-grille"
              x1={x(m.debut)}
              x2={x(m.debut)}
              y1={HEAD_MOIS}
              y2={hauteur}
            />
          ))}
          {aujourdhuiVisible && (
            <g>
              <line
                data-aujourdhui
                className="gt-aujourdhui"
                x1={x(aujourdhuiIdx) + px / 2}
                x2={x(aujourdhuiIdx) + px / 2}
                y1={HEAD_MOIS}
                y2={hauteur}
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
