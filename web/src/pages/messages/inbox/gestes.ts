import {
  appliquerAssistant,
  type ChangementAssistant,
  type ConversationAssistant,
  type ResultatLot,
  type SujetVue,
} from '../../../api.js';
import {
  attendreSujets,
  corrigerSujet,
  rangerSujets,
  remettreSujets,
  type LigneARanger,
} from '../../../inbox.js';
import type { Fait } from '../Annonce.js';
import { enTete, pluriel } from '../textes.js';
import {
  apresPromesse,
  enAttente,
  inchangee,
  jourDit,
  nommee,
  pourQuand,
  proposition,
  quandRevient,
  type DecisionRangeable,
} from './regles.js';
import type { Entrees } from './useEntrees.js';

// Une entrée que Claude propose de ranger, telle que le pilote l'a laissée.
export type LigneProposee = {
  s: SujetVue;
  genre: DecisionRangeable | 'attente';
  // Tâche : pour quand. Attente : quand elle revient.
  date: string | null;
  coche: boolean;
};
export type Gestes = ReturnType<typeof gestesInbox>;

const aRangerAinsi = ({ s: { id }, genre, date }: LigneProposee): LigneARanger =>
  genre === 'tache'
    ? { id, rangement: 'tache', echeance: date }
    : genre === 'attente'
      ? { id, rangement: 'attente', jusqua: date! }
      : { id, rangement: 'sans_suite' };

const s1 = (n: number) => (n > 1 ? 's' : '');
// Ce que le serveur n'a pas voulu, et de qui il parle : le pilote est déjà sur l'entrée d'après.
const refus = ({ refuses }: ResultatLot, visees: SujetVue[]): Pick<Fait, 'refus'> => {
  const [r] = refuses;
  if (!r) return {};
  const s = visees.find((x) => x.id === r.id);
  return {
    refus:
      refuses.length > 1
        ? `${refuses.length} entrées n’ont pas changé : ${r.raison}`
        : s
          ? inchangee(s, r.raison)
          : r.raison,
  };
};
const sans = (ids: string[]) => (l: SujetVue[]) => l.filter((s) => !ids.includes(s.id));
const avec = (ids: string[], x: Partial<SujetVue>) => (l: SujetVue[]) =>
  l.map((s) => (ids.includes(s.id) ? { ...s, ...x } : s));

export function bilan(lignes: LigneProposee[], fait: boolean, maintenant: Date): string {
  const k = (genre: LigneProposee['genre']) =>
    lignes.filter((l) => l.coche && l.genre === genre).length;
  const taches = k('tache');
  const classees = k('classer');
  const doublons = k('doublon');
  const attente = k('attente');
  const reste = lignes.filter((l) => !l.coche).length;
  const date = lignes.find((l) => l.coche && l.genre === 'attente')?.date;
  const quand = date ? quandRevient(date, maintenant).replace(/ à .*$/, '') : '';
  return enTete(
    [
      taches && `${taches} tâche${s1(taches)} ${fait ? `créée${s1(taches)}` : 'à créer'}`,
      classees && `${classees} ${fait ? `classée${s1(classees)}` : 'à classer'} sans suite`,
      doublons &&
        `${doublons} doublon${s1(doublons)} ${fait ? `retiré${s1(doublons)}` : 'à retirer'}`,
      attente &&
        `${attente} ${fait ? `revien${attente > 1 ? 'nent' : 't'}` : 'à faire revenir'} ${quand}`,
      reste && `${reste} reste${reste > 1 ? 'nt' : ''} dans la liste`,
    ]
      .filter(Boolean)
      .join(', '),
  );
}

// Les décisions du pilote : ce que la liste montre tout de suite, ce qui part, ce qui s'annonce, et
// comment revenir dessus.
export function gestesInbox(slug: string, { entrees, agir }: Entrees) {
  const trouver = (ids: string[]) => (entrees ?? []).filter((s) => ids.includes(s.id));
  const reste = (r: Awaited<ReturnType<typeof remettreSujets>>, visees: SujetVue[]) =>
    r.tachesGardees > 0
      ? {
          refus: `${pluriel(r.tachesGardees, 'tâche reste : elle a', 'tâches restent : elles ont')} été changée${s1(r.tachesGardees)} depuis, ou envoyée${s1(r.tachesGardees)} dans le CRM.`,
        }
      : refus(r, visees);
  const remettre = (lot: string) => async (): Promise<Fait> => {
    const r = await remettreSujets(slug, { lot });
    return { texte: r.faits.length ? 'C’est annulé.' : '', ...reste(r, entrees ?? []) };
  };
  const ranger = (
    lignes: LigneARanger[],
    texte: (faits: number) => string,
    garde: string[] = [],
  ) => {
    const parties = lignes.map((l) => l.id).filter((id) => !garde.includes(id));
    return agir({
      visees: trouver(lignes.map((l) => l.id)),
      montrer: (l) => avec(garde, { tri: null })(sans(parties)(l)),
      faire: async () => {
        const r = await rangerSujets(slug, lignes);
        return {
          texte: r.faits.length ? texte(r.faits.length) : '',
          ...refus(r, entrees ?? []),
          ...(r.faits.length ? { annuler: remettre(r.lot) } : {}),
        };
      },
    });
  };
  // Le nom d'une seule entrée, le nombre de plusieurs.
  const dit = (ids: string[], un: string, des: (n: number) => string) => {
    const [s] = trouver(ids);
    return (n: number) => (ids.length === 1 && s ? `${enTete(nommee(s))} : ${un}` : des(n));
  };

  return {
    sansSuite: (ids: string[]) =>
      ranger(
        ids.map((id) => ({ id, rangement: 'sans_suite' as const })),
        dit(ids, 'classée sans suite.', (n) => `${n} entrées classées sans suite.`),
      ),
    fait: (ids: string[]) =>
      ranger(
        ids.map((id) => ({ id, rangement: 'fait' as const })),
        dit(ids, 'notée comme faite.', (n) => `${n} entrées notées comme faites.`),
      ),
    enTache: (id: string, titre: string, echeance: string | null, maintenant: Date) =>
      ranger(
        [{ id, rangement: 'tache', titre, echeance }],
        dit(
          [id],
          `tâche créée${echeance ? `, ${pourQuand(echeance, maintenant)}` : ''}.`,
          () => '',
        ),
      ),
    enTaches: (ids: string[]) =>
      ranger(
        ids.map((id) => ({ id, rangement: 'tache' as const })),
        dit(ids, 'tâche créée.', (n) => `${n} tâches créées, reliées à leurs clients.`),
      ),
    laisser: (s: SujetVue) =>
      ranger(
        [{ id: s.id, rangement: 'garder' }],
        dit([s.id], 'reste dans la liste.', () => ''),
        [s.id],
      ),
    // Ce que Claude proposait, corrigé par le pilote. Ce qu'il a décoché rejoint la liste.
    appliquer: (lignes: LigneProposee[], maintenant: Date) =>
      ranger(
        lignes.map((l) => (l.coche ? aRangerAinsi(l) : { id: l.s.id, rangement: 'garder' })),
        () => `${bilan(lignes, true, maintenant)}.`,
        lignes.filter((l) => !l.coche).map((l) => l.s.id),
      ),
    // Ce que Claude propose à la demande du pilote. Les lignes ont pu être corrigées ; les autres
    // changements s'appliquent tels quels. Une ligne décochée ne change pas.
    accepter: (
      message: string,
      lignes: LigneProposee[],
      autres: (ChangementAssistant & { rang: number })[],
      recevoir: (c: ConversationAssistant) => void,
    ) => {
      const prises = lignes.filter((l) => l.coche);
      const attente = new Map(
        prises.flatMap((l) => (l.genre === 'attente' ? [[l.s.id, l.date]] : [])),
      );
      const parties = prises.map((l) => l.s.id).filter((id) => !attente.has(id));
      const datees = trouver(
        autres.flatMap((a) => (a.operation.op === 'echeance' ? a.operation.ids : [])),
      );
      return agir({
        visees: prises.map((l) => l.s),
        montrer: (l) =>
          sans(parties)(l).map((s) =>
            attente.has(s.id) ? { ...s, revientLe: attente.get(s.id)! } : s,
          ),
        faire: async () => {
          const r = await appliquerAssistant(
            slug,
            message,
            autres.map((a) => a.rang),
            prises.map(aRangerAinsi),
          );
          recevoir(r.conversation);
          return {
            texte: r.refuses ? '' : r.bilan,
            ...(r.refuses ? { refus: r.bilan } : {}),
            ...(r.lot || datees.length
              ? {
                  annuler: async () => {
                    const rendu = r.lot ? await remettre(r.lot)() : undefined;
                    await Promise.all(
                      datees.map((s) => corrigerSujet(s, { echeance: s.echeance })),
                    );
                    return rendu;
                  },
                }
              : {}),
          };
        },
      });
    },
    // Une réponse réécrite par Claude prend la place du texte de l'entrée.
    reecrire: async (
      message: string,
      recevoir: (c: ConversationAssistant) => void,
    ): Promise<Fait | void> => {
      const r = await appliquerAssistant(slug, message, [0]);
      recevoir(r.conversation);
      if (r.refuses) return { texte: '', refus: r.bilan };
    },
    attendre: (ids: string[], retour: Date, maintenant: Date) => {
      const iso = retour.toISOString();
      const visees = trouver(ids);
      const tard = visees.filter((s) => apresPromesse(iso, s.echeance));
      const quand = quandRevient(iso, maintenant);
      return agir({
        visees,
        montrer: avec(ids, { revientLe: iso }),
        faire: async () => {
          const r = await attendreSujets(slug, ids, iso);
          const n = r.faits.length;
          return {
            texte:
              n === 0
                ? ''
                : n > 1
                  ? `${n} entrées reviennent ${quand}${tard.length ? `, dont ${tard.length} après la date promise` : ''}.`
                  : `${enTete(nommee(visees[0]!))} : revient ${quand}${tard[0]?.echeance ? `, après la date promise (${jourDit(tard[0].echeance, maintenant)})` : ''}.`,
            ...refus(r, entrees ?? []),
            ...(n === 0
              ? {}
              : {
                  // Chacune retrouve la date qu'elle avait, si elle est encore à venir.
                  annuler: async () => {
                    const parDate = new Map<string | null, string[]>();
                    for (const s of visees.filter((x) => r.faits.includes(x.id))) {
                      const date = enAttente(s) ? s.revientLe : null;
                      parDate.set(date, [...(parDate.get(date) ?? []), s.id]);
                    }
                    for (const [date, siennes] of parDate)
                      await attendreSujets(slug, siennes, date);
                  },
                }),
          };
        },
      });
    },
    reprendre: (s: SujetVue) =>
      agir({
        visees: [s],
        montrer: avec([s.id], { revientLe: null }),
        faire: async () => {
          const r = await attendreSujets(slug, [s.id], null);
          return {
            texte: `${enTete(nommee(s))} : remise dans « À décider ».`,
            ...refus(r, entrees ?? []),
            ...(s.revientLe && enAttente(s)
              ? { annuler: async () => void (await attendreSujets(slug, [s.id], s.revientLe)) }
              : {}),
          };
        },
      }),
    // Ce qui était déjà décidé : une entrée, ou tout un rangement.
    rouvrir: (visees: SujetVue[], lot: string | null) =>
      agir({
        visees,
        faire: async () => {
          const r = await remettreSujets(slug, lot ? { lot } : { ids: visees.map((s) => s.id) });
          const n = r.faits.length;
          return {
            texte:
              n === 0
                ? ''
                : lot
                  ? `${pluriel(n, 'entrée remise', 'entrées remises')} dans « À décider ».`
                  : `${enTete(nommee(visees[0]!))} : remise dans « À décider ».`,
            ...reste(r, visees),
          };
        },
      }),
    suivre: (s: SujetVue) =>
      agir({
        montrer: avec([s.id], { suivi: !s.suivi }),
        faire: async () => void (await corrigerSujet(s, { suivi: !s.suivi })),
      }),
    dater: (ids: string[], echeance: string | null, maintenant: Date) => {
      const visees = trouver(ids);
      return agir({
        montrer: avec(ids, { echeance }),
        faire: async () => {
          await Promise.all(visees.map((s) => corrigerSujet(s, { echeance })));
          return {
            texte: echeance ? `Échéance : ${jourDit(echeance, maintenant)}.` : 'Échéance retirée.',
            annuler: async () =>
              void (await Promise.all(
                visees.map((s) => corrigerSujet(s, { echeance: s.echeance })),
              )),
          };
        },
      });
    },
  };
}

// Ce que Claude propose, prêt à relire. `repris` : ce que le pilote a déjà changé ici.
export const proposees = (
  l: SujetVue[],
  repris: ReadonlyMap<string, Partial<LigneProposee>>,
): LigneProposee[] =>
  l.map((s) => ({
    s,
    genre: proposition(s) ?? 'classer',
    date: s.tri?.echeance ?? s.echeance,
    coche: true,
    ...repris.get(s.id),
  }));
