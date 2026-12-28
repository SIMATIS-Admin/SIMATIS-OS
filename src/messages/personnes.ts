import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { normaliser } from './copie.js';

export type Personne = { nom: string | null; adresse: string; entreprise: string | null };
const COMBIEN = 8;

const sansAccents = (texte: SQL) =>
  sql`translate(lower(${texte}), 'àâäáãéèêëîïíôöóõùûüúçñ', 'aaaaaeeeeiiioooouuuucn')`;

// À qui écrire : les contacts de la base d'abord, puis les gens avec qui le pilote échange déjà, ceux
// à qui il a répondu avant les autres.
export async function chercherPersonnes(tx: Tx, saisie: string): Promise<Personne[]> {
  const mots = normaliser(saisie.slice(0, 100)).split(' ').filter(Boolean);
  if (mots.length === 0) return [];
  // `normaliser` ne laisse que des lettres et des chiffres : aucun joker ne passe.
  const correspond = (texte: SQL) =>
    sql.join(
      mots.map((m) => sql`${sansAccents(texte)} like ${`%${m}%`}`),
      sql` and `,
    );
  const { rows } = await tx.execute<Personne>(sql`
    with connus as (
      select c.nom, x.email as adresse, e.nom as entreprise, 0 as rang, 0 as ecrit, 0 as n
      from contact_emails x
      join contacts c on c.id = x.contact_id
      left join entreprises e on e.id = c.entreprise_id
      where x.instance_id = ${currentInstance}
        and ${correspond(sql`c.nom || ' ' || x.email || ' ' || coalesce(e.nom, '')`)}
    ), echanges as (
      select max(i->>'nom') as nom, lower(i->>'adresse') as adresse, null as entreprise,
        1 as rang, max(v.moi::int) as ecrit, count(*)::int as n
      from mail_conversations v, jsonb_array_elements(v.interlocuteurs) i
      where v.instance_id = ${currentInstance} and not v.spam and not v.corbeille
        and ${correspond(sql`coalesce(i->>'nom', '') || ' ' || (i->>'adresse')`)}
      group by 2
    ), tous as (
      select distinct on (adresse) * from (select * from connus union all select * from echanges) u
      order by adresse, rang
    )
    select nom, adresse, entreprise from tous
    order by rang, ecrit desc, n desc, nom, adresse
    limit ${COMBIEN}`);
  return rows;
}
