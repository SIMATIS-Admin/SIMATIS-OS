import { useEffect, useRef, useState } from 'react';
import type {
  CampPlan,
  DateContratPlan,
  PlanActionDetail,
  PlanComplet,
  PlanJalonLigne,
} from '../../../api.js';
import {
  bornes,
  enRetard,
  glisser,
  graduations,
  jalonsDecision,
  jourDate,
  jourIndex,
  lignesGantt,
  prolonger,
  pxAjuste,
  PX_PAR_JOUR,
  segmentsAction,
  type LigneGantt,
  type Segment,
  type Zoom,
} from './calcul.js';
import { depassementsContrat, ecartReference } from './ecart.js';

export const LABEL_W = 300;
const H_PHASES = 42;
const H_MOIS = 40;
const H_SEMAINE = 18;
const H_CHANTIER = 38;
const H_LIGNE = 26;
const H_BARRE = 11;
const H_PASTILLE = 22;
const POIGNEE = 7;

type Patch = { debut?: string; fin?: string };
type Mode = 'deplacer' | 'debut' | 'fin';
type Geste = { id: string; mode: Mode; startX: number; delta: number };
type Bulle = { x: number; y: number; titre: string; sur: string; lignes: [string, string][] };

const coupe = (texte: string, max: number) =>
  texte.length > max ? `${texte.slice(0, max - 1)}…` : texte;
const signe = (n: number) => (n > 0 ? `+${n}` : String(n));
const jourFr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const MOIS_COURTS = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];
const CAMPS: Record<CampPlan | 'aucun', string> = {
  simatis: 'SIMATIS conçoit, lance ou mène',
  client: 'Tenu par l’équipe du client',
  tiers: 'Tiers',
  aucun: 'Sans responsable',
};
const titreFantome = (e: {
  ref: string;
  titre: string;
  finJours: number;
  reference: { debut: string; fin: string };
}) =>
  `Référence : ${e.ref} ${e.titre} — du ${jourFr(e.reference.debut)} au ${jourFr(e.reference.fin)} (fin ${signe(e.finJours)} j)`;

// « Semestre 1 : installer… » → titre « Semestre 1 », sous-titre « installer… ».
const decouperPhase = (libelle: string): [string, string] => {
  const i = libelle.indexOf(' : ');
  return i < 0 ? [libelle, ''] : [libelle.slice(0, i), libelle.slice(i + 3)];
};
// Les mois sur deux lignes : « M1 » puis « déc. », ou « janv. » puis « 2027 ».
const deuxLignesMois = (libelle: string, debut: number): [string, string] => {
  if (/^M\d+$/.test(libelle)) return [libelle, MOIS_COURTS[new Date(debut * 864e5).getUTCMonth()]!];
  const i = libelle.lastIndexOf(' ');
  return i < 0 ? [libelle, ''] : [libelle.slice(0, i), libelle.slice(i + 1)];
};
const losange = (cx: number, cy: number, r: number) =>
  `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;

// Le diagramme : un seul <svg> (libellés à gauche, temps à droite), au style des plannings remis aux
// clients. Sans `onModifier`, c'est une vue en lecture, utilisée aussi pour l'export PDF : ni poignée,
// ni zone de placement. En synthèse (par défaut), les sous-actions se dessinent sur la ligne de leur
// action.
export function GanttVue({
  complet,
  aujourdhui,
  zoom,
  relatif,
  replies,
  synthese = true,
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
  synthese?: boolean | undefined;
  // Le contenu de la version de référence : les actions décalées en gardent un fantôme.
  reference?: PlanComplet | null | undefined;
  contrat?: DateContratPlan[] | undefined;
  onBasculer?: ((chantierId: string) => void) | undefined;
  onModifier?: ((id: string, patch: Patch) => Promise<void>) | undefined;
}) {
  // En zoom mois, la largeur suit la place disponible : on la mesure quand le navigateur le permet.
  const defileRef = useRef<HTMLDivElement>(null);
  const [largeurDispo, setLargeurDispo] = useState<number | null>(null);
  useEffect(() => {
    const zone = defileRef.current;
    if (!zone || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(() => setLargeurDispo(zone.clientWidth));
    obs.observe(zone);
    return () => obs.disconnect();
  }, []);

  const ecart = ecartReference(complet, reference ?? null);
  const fantomes = new Map(ecart.decalees.map((e) => [e.actionId, e]));
  const depassements = new Map(
    depassementsContrat(complet, contrat ?? []).map((d) => [d.dateId, d]),
  );
  const b = bornes(complet, aujourdhui, [
    ...ecart.decalees.flatMap((e) => [e.reference.debut, e.reference.fin]),
    ...(contrat ?? []).map((d) => d.date),
  ]);
  const px = zoom === 'mois' ? pxAjuste(largeurDispo, b) : PX_PAR_JOUR.semaine;
  const grad = graduations(b, zoom, complet.plan.demarrage, relatif);
  const lignes = lignesGantt(complet, replies, contrat ?? [], synthese);
  const decisions = jalonsDecision(complet).filter((j) => {
    const i = jourIndex(j.date);
    return i >= b.debut && i <= b.fin;
  });
  const largeur = LABEL_W + (b.fin - b.debut + 1) * px;
  const hPhases = complet.phases.length > 0 ? H_PHASES : 0;
  const hEntete = hPhases + H_MOIS + (zoom === 'semaine' ? H_SEMAINE : 0);
  const x = (jour: number) => LABEL_W + (jour - b.debut) * px;
  const modifiable = !!onModifier;
  const actionsParId = new Map(complet.actions.map((a) => [a.id, a]));

  // Position verticale de chaque ligne : les chantiers sont plus hauts que les actions.
  const hauteurLigne = (l: LigneGantt) =>
    l.type === 'chantier' || l.type === 'titre-jalons' || l.type === 'titre-contrat'
      ? H_CHANTIER
      : H_LIGNE;
  const ys: number[] = [];
  let yCourant = hEntete;
  for (const l of lignes) {
    ys.push(yCourant);
    yCourant += hauteurLigne(l);
  }
  const yBasGrille = yCourant + 6;

  // Pastilles sous le diagramme (décisions, « aujourd'hui ») : rangées pour ne pas se chevaucher.
  const aujourdhuiIdx = jourIndex(aujourdhui);
  const aujourdhuiVisible = aujourdhuiIdx >= b.debut && aujourdhuiIdx <= b.fin;
  const pastilles = [
    ...decisions.map((j) => ({
      cle: `d-${j.id}`,
      cx: x(jourIndex(j.date)),
      texte: j.libelle,
      classe: 'gt-pastille-decision',
    })),
    ...(aujourdhuiVisible
      ? [
          {
            cle: 'aujourdhui',
            cx: x(aujourdhuiIdx) + px / 2,
            texte: 'aujourd’hui',
            classe: 'gt-pastille-aujourdhui',
          },
        ]
      : []),
  ]
    .map((p) => {
      const l = p.texte.length * 6.6 + 24;
      const gauche = Math.min(Math.max(p.cx - l / 2, LABEL_W), largeur - l - 2);
      return { ...p, l, gauche, rang: 0 };
    })
    .sort((p, q) => p.gauche - q.gauche);
  const finsDeRang: number[] = [];
  for (const p of pastilles) {
    let r = finsDeRang.findIndex((fin) => fin + 8 <= p.gauche);
    if (r < 0) r = finsDeRang.length;
    finsDeRang[r] = p.gauche + p.l;
    p.rang = r;
  }
  const hauteur = yBasGrille + (finsDeRang.length > 0 ? finsDeRang.length * 28 + 8 : 4);

  const [geste, setGeste] = useState<Geste | null>(null);
  const gesteRef = useRef<Geste | null>(null);
  gesteRef.current = geste;
  // Pendant l'envoi d'une modification, la barre garde sa nouvelle place jusqu'à la relecture du plan.
  const [enAttente, setEnAttente] = useState<{ id: string; debut: string; fin: string } | null>(
    null,
  );
  const [bulle, setBulle] = useState<Bulle | null>(null);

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
    if (!a.debut || !a.fin) return prolonger(a, b.fin);
    if (geste?.id === a.id) {
      const g = glisser(geste.mode, a.debut, a.fin, geste.delta);
      return { ...a, debut: g.debut, fin: g.fin };
    }
    if (enAttente?.id === a.id) return { ...a, debut: enAttente.debut, fin: enAttente.fin };
    return a;
  };
  const commencer = (id: string, mode: Mode) => (e: React.PointerEvent) => {
    e.preventDefault();
    setBulle(null);
    setGeste({ id, mode, startX: e.clientX, delta: 0 });
  };
  const svgRef = useRef<SVGSVGElement>(null);
  const placer = (id: string) => (e: React.MouseEvent) => {
    const gauche = svgRef.current?.getBoundingClientRect().left ?? 0;
    const jour = b.debut + Math.floor((e.clientX - gauche - LABEL_W) / px);
    void onModifier?.(id, { debut: jourDate(jour), fin: jourDate(jour + 6) })?.catch(() => {});
  };
  const montrer = (contenu: Omit<Bulle, 'x' | 'y'>) => (e: React.PointerEvent) => {
    if (geste) return;
    const cadre = defileRef.current?.parentElement?.getBoundingClientRect();
    setBulle({ ...contenu, x: e.clientX - (cadre?.left ?? 0), y: e.clientY - (cadre?.top ?? 0) });
  };
  const cacher = () => setBulle(null);

  const dessinerJalon = (j: PlanJalonLigne, cy: number) => {
    const cx = x(jourIndex(j.date)) + px / 2;
    return (
      <polygon
        key={j.id}
        data-jalon={j.id}
        className={j.atteintLe ? 'gt-jalon gt-jalon-atteint' : 'gt-jalon'}
        points={losange(cx, cy, 6.5)}
        onPointerMove={montrer({
          sur: j.atteintLe ? `Jalon atteint le ${jourFr(j.atteintLe)}` : 'Jalon',
          titre: j.libelle,
          lignes: [['Date', jourFr(j.date)]],
        })}
        onPointerLeave={cacher}
      />
    );
  };

  // Les repères d'une action : son fantôme (version de référence) et ses dépassements du contrat.
  const reperes = (brute: PlanActionDetail, cy: number) => {
    const fantome = fantomes.get(brute.id);
    const yB = cy - H_BARRE / 2;
    return (
      <>
        {fantome && (
          <rect
            data-fantome={brute.id}
            className="gt-fantome"
            x={x(jourIndex(fantome.reference.debut))}
            y={yB - 2}
            width={(jourIndex(fantome.reference.fin) - jourIndex(fantome.reference.debut) + 1) * px}
            height={H_BARRE + 4}
            rx={(H_BARRE + 4) / 2}
          >
            <title>{titreFantome(fantome)}</title>
          </rect>
        )}
        {[...depassements.values()]
          .filter((d) => d.actionId === brute.id)
          .map((d) => {
            const date = (contrat ?? []).find((c) => c.id === d.dateId)!;
            const dx = x(jourIndex(date.date)) + px;
            return (
              <line
                key={d.dateId}
                data-depassement={brute.id}
                className="gt-depassement"
                x1={dx}
                x2={dx}
                y1={cy - H_LIGNE / 2 + 2}
                y2={cy + H_LIGNE / 2 - 2}
              >
                <title>{`${brute.ref} dépasse de ${d.jours} j la date du contrat « ${date.libelle} » (${jourFr(date.date)})`}</title>
              </line>
            );
          })}
      </>
    );
  };

  // Les barres d'une action dessinée (elle-même, ou une sous-action en synthèse).
  const dessinerAction = (brute: PlanActionDetail, cy: number) => {
    const a = datesAffichees(brute);
    const parent = brute.parentId ? actionsParId.get(brute.parentId) : undefined;
    const segments = segmentsAction(a, complet.responsabilites, complet.acteurs, parent);
    if (segments.length === 0) return null;
    const retard = enRetard(a, aujourdhui);
    const yB = cy - H_BARRE / 2;
    const debutX = x(jourIndex(a.debut!));
    const finX = x(jourIndex(a.fin!) + 1);
    const qui = segments
      .map((s) => s.acteur)
      .filter((v, i, t): v is string => !!v && t.indexOf(v) === i)
      .join(', ');
    const contenuBulle = {
      sur: `${brute.ref}${brute.continue ? ' · action continue' : ''}`,
      titre: brute.titre,
      lignes: [
        ['Dates', `${jourFr(a.debut!)} → ${jourFr(a.fin!)}`],
        ['Responsable', qui || 'à désigner'],
        ...(brute.livrable ? [['Livrable', brute.livrable] as [string, string]] : []),
        [
          'Avancement',
          brute.statut === 'faite'
            ? 'faite'
            : retard
              ? 'en retard'
              : brute.avancement !== null
                ? `${brute.avancement} %`
                : '—',
        ],
      ] as [string, string][],
    };
    const classes = (s: Segment) =>
      [
        'gt-barre',
        `gt-camp-${s.camp ?? 'aucun'}`,
        brute.continue ? 'gt-continue' : '',
        retard ? 'gt-retard' : '',
        brute.statut === 'faite' ? 'gt-faite' : '',
        brute.statut === 'abandonnee' ? 'gt-abandonnee' : '',
      ]
        .filter(Boolean)
        .join(' ');
    // Une poignée n'a de sens que si l'action a vraiment une fin (un rituel sans fin n'en a pas).
    const etirable = modifiable && !!brute.debut && !!brute.fin;
    const avancement =
      brute.avancement && brute.statut !== 'faite' ? Math.min(100, brute.avancement) / 100 : 0;
    return (
      <g key={brute.id} className="gt-barres">
        {reperes(brute, cy)}
        {segments.map((s) => (
          <rect
            key={s.debut}
            data-action={brute.id}
            className={classes(s)}
            x={x(s.debut)}
            y={yB}
            width={(s.fin - s.debut + 1) * px}
            height={H_BARRE}
            rx={H_BARRE / 2}
            onPointerMove={montrer(contenuBulle)}
            onPointerLeave={cacher}
          />
        ))}
        {brute.continue && (
          <rect
            data-hachure={brute.id}
            className="gt-hachure"
            x={debutX}
            y={yB}
            width={finX - debutX}
            height={H_BARRE}
            rx={H_BARRE / 2}
            fill="url(#gt-hachure)"
          />
        )}
        {avancement > 0 && (
          <rect
            data-avancement={brute.id}
            className="gt-avancement"
            x={debutX}
            y={yB}
            width={(finX - debutX) * avancement}
            height={H_BARRE}
            rx={H_BARRE / 2}
            fill="url(#gt-fait)"
          />
        )}
        {etirable && (
          <g className="gt-edition">
            <rect
              data-corps={brute.id}
              className="gt-corps"
              x={debutX}
              y={yB - 3}
              width={finX - debutX}
              height={H_BARRE + 6}
              onPointerDown={commencer(brute.id, 'deplacer')}
              onPointerMove={montrer(contenuBulle)}
              onPointerLeave={cacher}
            />
            <rect
              data-poignee-debut={brute.id}
              className="gt-poignee"
              x={debutX}
              y={yB - 3}
              width={Math.min(POIGNEE, (finX - debutX) / 2)}
              height={H_BARRE + 6}
              onPointerDown={commencer(brute.id, 'debut')}
            />
            <rect
              data-poignee-fin={brute.id}
              className="gt-poignee"
              x={finX - Math.min(POIGNEE, (finX - debutX) / 2)}
              y={yB - 3}
              width={Math.min(POIGNEE, (finX - debutX) / 2)}
              height={H_BARRE + 6}
              onPointerDown={commencer(brute.id, 'fin')}
            />
          </g>
        )}
      </g>
    );
  };

  // La légende ne cite que ce qui est dessiné.
  const campsPresents = new Set<CampPlan | 'aucun'>();
  let avecJalon = false;
  let avecContinue = false;
  let avecRetard = false;
  for (const l of lignes) {
    if (l.type === 'jalons-libres') avecJalon = true;
    if (l.type !== 'action') continue;
    if (l.jalons.length > 0) avecJalon = true;
    for (const brute of l.dessin) {
      const a = prolonger(brute, b.fin);
      const parent = brute.parentId ? actionsParId.get(brute.parentId) : undefined;
      for (const s of segmentsAction(a, complet.responsabilites, complet.acteurs, parent))
        campsPresents.add(s.camp ?? 'aucun');
      if (brute.continue && a.debut) avecContinue = true;
      if (enRetard(a, aujourdhui)) avecRetard = true;
    }
  }
  const ordreCamps: (CampPlan | 'aucun')[] = ['simatis', 'client', 'tiers', 'aucun'];

  const libelle = (cy: number, texte: string) => (
    <text className="gt-texte-action" x={50} y={cy + 4}>
      {coupe(texte, 40)}
    </text>
  );

  return (
    <div className="gt-wrap">
      <div className="gt-defile" ref={defileRef}>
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
              width="7"
              height="7"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="7" className="gt-hachure-trait" />
            </pattern>
            <pattern
              id="gt-fait"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(-45)"
            >
              <rect width="2.5" height="6" className="gt-fait-trait" />
            </pattern>
          </defs>

          {/* Bandeaux des phases. */}
          {complet.phases.map((p, i) => {
            const debut = Math.max(jourIndex(p.debut), b.debut);
            const fin = Math.min(jourIndex(p.fin), b.fin);
            if (fin < debut) return null;
            const larg = (fin - debut + 1) * px - 4;
            const [titre, sous] = decouperPhase(p.libelle);
            const car = Math.max(4, Math.floor((larg - 20) / 6.2));
            return (
              <g key={p.id}>
                <rect
                  data-phase={p.id}
                  className={`gt-phase gt-phase-${i % 2}`}
                  x={x(debut) + 2}
                  y={2}
                  width={larg}
                  height={H_PHASES - 8}
                  rx={8}
                >
                  <title>{`${p.libelle} — du ${jourFr(p.debut)} au ${jourFr(p.fin)}`}</title>
                </rect>
                <text className="gt-texte-phase" x={x(debut) + 14} y={sous ? 17 : 24}>
                  {coupe(titre, car)}
                </text>
                {sous && (
                  <text className="gt-texte-phase-sous" x={x(debut) + 14} y={30}>
                    {coupe(sous, Math.floor(car * 1.15))}
                  </text>
                )}
              </g>
            );
          })}

          {/* Graduations : mois sur deux lignes, puis les semaines au zoom semaine. */}
          <rect
            className="gt-entete"
            x={0}
            y={hPhases}
            width={largeur}
            height={hEntete - hPhases}
          />
          <text className="gt-titre-colonne" x={18} y={hPhases + 25}>
            ACTION
          </text>
          {grad.mois.map((m) => {
            const larg = (m.fin - m.debut + 1) * px;
            const [haut, bas] = deuxLignesMois(m.libelle, m.debut);
            const cx = x(m.debut) + larg / 2;
            return (
              <g key={m.debut} data-mois={m.debut}>
                {larg >= 26 && (
                  <>
                    <text className="gt-texte-mois" x={cx} y={hPhases + 18} textAnchor="middle">
                      {haut}
                    </text>
                    <text className="gt-texte-mois-bas" x={cx} y={hPhases + 32} textAnchor="middle">
                      {bas}
                    </text>
                  </>
                )}
              </g>
            );
          })}
          {grad.semaines.map((s) => (
            <text
              key={s.debut}
              data-semaine={s.debut}
              className="gt-texte-semaine"
              x={x(s.debut) + 3}
              y={hPhases + H_MOIS + H_SEMAINE - 5}
            >
              {s.libelle}
            </text>
          ))}

          {/* Fonds des lignes, puis grille des mois : sous les barres. */}
          {lignes.map((l, i) =>
            l.type === 'chantier' ||
            l.type === 'titre-jalons' ||
            l.type === 'titre-contrat' ? null : (
              <rect
                key={`f-${i}`}
                className={i % 2 ? 'gt-fond gt-fond-b' : 'gt-fond'}
                x={0}
                y={ys[i]}
                width={largeur}
                height={H_LIGNE}
              />
            ),
          )}
          {grad.mois.map((m) => (
            <line
              key={`g-${m.debut}`}
              className="gt-grille"
              x1={x(m.debut)}
              x2={x(m.debut)}
              y1={hPhases}
              y2={yBasGrille}
            />
          ))}
          <line className="gt-grille-forte" x1={0} x2={largeur} y1={hEntete} y2={hEntete} />
          {/* Lignes. */}
          {lignes.map((l, i) => {
            const y = ys[i]!;
            if (l.type === 'chantier')
              return (
                <g
                  key={`c-${l.chantier.id}`}
                  className={onBasculer ? 'gt-chantier gt-clic' : 'gt-chantier'}
                  role={onBasculer ? 'button' : undefined}
                  aria-expanded={onBasculer ? !l.replie : undefined}
                  onClick={() => onBasculer?.(l.chantier.id)}
                >
                  <rect x={0} y={y} width={LABEL_W} height={H_CHANTIER} fill="transparent" />
                  <circle className="gt-pastille-chantier" cx={22} cy={y + 22} r={10} />
                  <text className="gt-numero-chantier" x={22} y={y + 26} textAnchor="middle">
                    {l.chantier.numero}
                  </text>
                  {/* Rien n'est dessiné sur la ligne d'un chantier : son titre peut déborder sur la frise. */}
                  <text className="gt-texte-chantier" x={40} y={y + 27}>
                    {coupe(l.chantier.titre, l.replie ? 34 : 90)}
                  </text>
                  {l.replie && (
                    <text className="gt-texte-compte" x={LABEL_W - 12} y={y + 27} textAnchor="end">
                      {l.nbActions} action{l.nbActions > 1 ? 's' : ''} ▸
                    </text>
                  )}
                </g>
              );
            if (l.type === 'titre-jalons' || l.type === 'titre-contrat')
              return (
                <g key={l.type}>
                  <polygon
                    className={
                      l.type === 'titre-jalons' ? 'gt-puce-titre' : 'gt-puce-titre gt-puce-contrat'
                    }
                    points={losange(22, y + 22, 7)}
                  />
                  <text className="gt-texte-chantier" x={40} y={y + 27}>
                    {l.type === 'titre-jalons' ? 'Jalons et revues' : 'Dates du contrat'}
                  </text>
                </g>
              );
            const cy = y + H_LIGNE / 2;
            if (l.type === 'jalons-libres')
              return (
                <g key={`jl-${l.libelle}`} className="gt-ligne">
                  {libelle(cy, l.libelle)}
                  {l.jalons.map((j) => dessinerJalon(j, cy))}
                </g>
              );
            if (l.type === 'contrat') {
              const cx = x(jourIndex(l.date.date)) + px / 2;
              const depasse = depassements.get(l.date.id);
              return (
                <g key={`k-${l.date.id}`} className="gt-ligne">
                  {libelle(cy, l.date.libelle)}
                  <polygon
                    data-contrat={l.date.id}
                    className={depasse ? 'gt-contrat gt-contrat-depasse' : 'gt-contrat'}
                    points={losange(cx, cy, 7)}
                  >
                    <title>{`${l.date.libelle} — ${jourFr(l.date.date)}${depasse ? ` — ${depasse.ref} dépasse de ${depasse.jours} j` : ''}`}</title>
                  </polygon>
                  <text className="gt-texte-date" x={cx + 12} y={cy + 4}>
                    {jourFr(l.date.date)}
                  </text>
                </g>
              );
            }
            // Action (ou sous-action en mode détail).
            const indent = l.niveau === 2 ? 16 : 0;
            const barres = l.dessin.map((a) => dessinerAction(a, cy));
            const vide = barres.every((v) => v === null) && l.jalons.length === 0;
            return (
              <g key={l.action.id} className="gt-ligne">
                <text className="gt-texte-ref" x={18 + indent} y={cy + 4}>
                  {l.action.ref}
                </text>
                <text
                  className={l.niveau === 2 ? 'gt-texte-action gt-sous' : 'gt-texte-action'}
                  x={50 + indent}
                  y={cy + 4}
                >
                  {coupe(l.action.titre, 38 - Math.floor(indent / 6))}
                </text>
                {!l.dessin.includes(l.action) && reperes(l.action, cy)}
                {barres}
                {l.jalons.map((j) => dessinerJalon(j, cy))}
                {vide && modifiable && (
                  <>
                    <text className="gt-texte-invite" x={LABEL_W + 10} y={cy + 4}>
                      Cliquer pour placer
                    </text>
                    <rect
                      data-placer={l.action.id}
                      className="gt-placer"
                      x={LABEL_W}
                      y={y}
                      width={largeur - LABEL_W}
                      height={H_LIGNE}
                      onClick={placer(l.action.id)}
                    />
                  </>
                )}
              </g>
            );
          })}

          {decisions.map((j) => {
            const dx = x(jourIndex(j.date));
            return (
              <line
                key={j.id}
                data-decision={j.id}
                className="gt-decision"
                x1={dx}
                x2={dx}
                y1={hPhases}
                y2={yBasGrille + 4}
              />
            );
          })}
          {aujourdhuiVisible && (
            <line
              data-aujourdhui
              className="gt-aujourdhui"
              x1={x(aujourdhuiIdx) + px / 2}
              x2={x(aujourdhuiIdx) + px / 2}
              y1={hEntete}
              y2={yBasGrille + 4}
            />
          )}
          {pastilles.map((p) => {
            const yP = yBasGrille + 6 + p.rang * 28;
            return (
              <g key={p.cle} className={p.classe}>
                <rect x={p.gauche} y={yP} width={p.l} height={H_PASTILLE} rx={H_PASTILLE / 2} />
                <text x={p.gauche + p.l / 2} y={yP + 15} textAnchor="middle">
                  {p.texte}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {bulle && (
        <div className="gt-bulle" role="tooltip" style={{ left: bulle.x + 14, top: bulle.y + 16 }}>
          <div className="gt-bulle-sur">{bulle.sur}</div>
          <div className="gt-bulle-titre">{bulle.titre}</div>
          {bulle.lignes.map(([k, v]) => (
            <div key={k} className="gt-bulle-ligne">
              <span>{k}</span>
              <span>{v}</span>
            </div>
          ))}
        </div>
      )}
      <ul className="gt-legende" aria-label="Légende">
        {ordreCamps
          .filter((c) => campsPresents.has(c))
          .map((c) => (
            <li key={c}>
              <i className={`gt-puce gt-camp-${c}`} /> {CAMPS[c]}
            </li>
          ))}
        {avecContinue && (
          <li>
            <i className="gt-puce gt-puce-continue" /> Action continue
          </li>
        )}
        {avecJalon && (
          <li>
            <i className="gt-puce-losange" /> Jalon, bilan ou revue
          </li>
        )}
        {decisions.length > 0 && (
          <li>
            <i className="gt-puce-decision" /> Décision
          </li>
        )}
        {avecRetard && (
          <li>
            <i className="gt-puce gt-puce-retard" /> En retard
          </li>
        )}
      </ul>
    </div>
  );
}
