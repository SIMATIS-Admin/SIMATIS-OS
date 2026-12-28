import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { domaineDe, estGenerique } from '../inbox/lecture.js';
import { mailBoites, mailFiltres, mailLibelles } from './schema.js';

export type FiltrePropose = {
  de: string;
  libelle: { id: string; nom: string };
  horsBoite: boolean;
  // Déjà reçus de cet expéditeur.
  mails: number;
};

const MINIMUM = 5;
const PRESQUE_TOUJOURS = 0.9;
const ADRESSES_D_UNE_SOCIETE = 3;
const MAXIMUM = 20;

type Compte = { mails: number; hors: number; nonLus: number; nonLusHors: number };
type Expediteur = Compte & { adresse: string; libelles: Map<string, number> };

const somme = (liste: Expediteur[]): Expediteur => {
  const total: Expediteur = {
    adresse: '',
    mails: 0,
    hors: 0,
    nonLus: 0,
    nonLusHors: 0,
    libelles: new Map(),
  };
  for (const e of liste) {
    for (const k of ['mails', 'hors', 'nonLus', 'nonLusHors'] as const) total[k] += e[k];
    for (const [id, n] of e.libelles) total.libelles.set(id, (total.libelles.get(id) ?? 0) + n);
  }
  return total;
};

// Archivé après lecture, un mail doit continuer d'arriver dans la boîte. Jamais ouvert et pourtant
// hors d'elle, seul un filtre l'y a mis.
const echappe = (c: Compte) =>
  c.nonLus >= 3 &&
  c.nonLusHors >= c.nonLus * PRESQUE_TOUJOURS &&
  c.hors >= c.mails * PRESQUE_TOUJOURS;

// Les filtres de Gmail ne se transportent pas. Ses libellés, eux, disent où vont les mails de chacun :
// de quoi proposer les filtres qui les y rangeront.
export async function proposerFiltres(tx: Tx, maintenant = new Date()): Promise<FiltrePropose[]> {
  const [boite] = await tx
    .select()
    .from(mailBoites)
    .where(eq(mailBoites.instanceId, currentInstance));
  if (!boite || boite.fournisseur === 'gmail') return [];
  const libelles = new Map(
    (
      await tx
        .select({ id: mailLibelles.id, nom: mailLibelles.nom })
        .from(mailLibelles)
        .where(eq(mailLibelles.boiteId, boite.id))
    ).map((l) => [l.id, l.nom]),
  );
  const { rows } = await tx.execute<Compte & { adresse: string; libelles: Record<string, number> }>(
    sql`
    with recus as (
      select id, de->>'adresse' adresse, lu, not ('boite' = any(emplacements)) hors, recu_le
      from mail_messages
      where boite_id = ${boite.id} and de->>'adresse' like '%@%'
        and not (emplacements && array['envoyes','brouillons','spam','corbeille'])
    ), portes as (
      select r.adresse, x.libelle_id, count(*)::int n
      from recus r join mail_message_libelles x on x.message_id = r.id
      group by 1, 2
    )
    select adresse, count(*)::int mails, (count(*) filter (where hors))::int hors,
      (count(*) filter (where not lu))::int "nonLus",
      (count(*) filter (where not lu and hors))::int "nonLusHors",
      coalesce((select jsonb_object_agg(p.libelle_id, p.n) from portes p
        where p.adresse = recus.adresse), '{}') libelles
    from recus
    group by adresse
    having max(recu_le) > ${new Date(maintenant.getTime() - 365 * 864e5)}`,
  );
  const expediteurs: Expediteur[] = rows.map((r) => ({
    ...r,
    libelles: new Map(Object.entries(r.libelles)),
  }));

  const dejaFiltres = new Set(
    (
      await tx
        .select({ de: mailFiltres.de })
        .from(mailFiltres)
        .where(and(eq(mailFiltres.instanceId, currentInstance), isNull(mailFiltres.objet)))
    ).map((f) => f.de),
  );
  const proposer = (de: string, e: Expediteur): FiltrePropose[] => {
    if (e.mails < MINIMUM) return [];
    const [choisi] = [...e.libelles]
      .filter(([, n]) => n >= e.mails * PRESQUE_TOUJOURS)
      .map(([id, n]) => ({ id, n, nom: libelles.get(id) ?? '' }))
      // Autant l'un que l'autre : le sous-libellé en dit plus que celui qui le contient.
      .sort((a, b) => b.n - a.n || b.nom.length - a.nom.length);
    if (!choisi) return [];
    const { id, nom } = choisi;
    return [{ de, libelle: { id, nom }, horsBoite: echappe(e), mails: e.mails }];
  };

  const proposes = [...Map.groupBy(expediteurs, (e) => domaineDe(e.adresse))].flatMap(
    ([domaine, liste]) => {
      const societe = `@${domaine}`;
      if (dejaFiltres.has(societe)) return [];
      const restants = liste.filter((e) => !dejaFiltres.has(e.adresse));
      if (restants.length >= ADRESSES_D_UNE_SOCIETE && !estGenerique(domaine)) {
        const entiere = proposer(societe, somme(restants));
        if (entiere.length > 0) return entiere;
      }
      return restants.flatMap((e) => proposer(e.adresse, e));
    },
  );
  return proposes.sort((a, b) => b.mails - a.mails || a.de.localeCompare(b.de)).slice(0, MAXIMUM);
}
