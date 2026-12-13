import { and, count, eq } from 'drizzle-orm';
import { creerClient, ErreurRelais, type Client } from 'os-agents-relay';
import type { Database } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { loadInstanceSecrets, removeInstanceSecret, writeInstanceSecret } from '../secrets.js';
import { tourPartenaires } from './releve.js';
import { partenaires, relaisSorties, type Partenaire } from './schema.js';
import {
  identite,
  listerPartenaires,
  PartenaireRefuse,
  SECRET_CLE,
  SECRET_NOEUD,
  verifierEcriture,
  type RelaisDeps,
} from './service.js';

// Changer le relais d'un partenaire déjà connecté (lot 2 bis) sans perdre l'historique.
//
// Le partenaire garde sa ligne (`partenaires.id`) : missions, messages et fiches partagées y sont
// rattachés. Seuls changent la connexion et le nœud du partenaire, côté base, et l'identité de
// cette instance sur le relais, côté secrets. Les références des fiches partagées (`<nœud>/<id>`)
// restent telles quelles : elles ne sont que des étiquettes que les deux OS gardent.
//
// Deux emplacements d'identité cohabitent dans les secrets de l'instance :
//   - le courant (RELAIS_NOEUD, RELAIS_SECRET), celui de RELAIS_URL ;
//   - l'autre (RELAIS_AUTRE_*), préparé sur le nouveau relais, puis, après la bascule, gardé sur
//     l'ancien relais tant que l'essai n'est pas concluant.
// Basculer échange les deux ; revenir en arrière, c'est les échanger encore. Couper l'ancienne
// liaison (finaliser) est le seul geste qui ne se défait pas.

export class BasculeRefusee extends PartenaireRefuse {}

const AUTRE = {
  url: 'RELAIS_AUTRE_URL',
  noeud: 'RELAIS_AUTRE_NOEUD',
  secret: 'RELAIS_AUTRE_SECRET',
  connexion: 'RELAIS_AUTRE_CONNEXION',
  noeudPartenaire: 'RELAIS_AUTRE_NOEUD_PARTENAIRE',
} as const;

type Autre = {
  url: string;
  noeud: string;
  secret: string;
  // Connexion avec le partenaire sur l'autre relais, connue quand il a rejoint.
  connexion?: string;
  noeudPartenaire?: string;
};

export type NouveauRelais = { url: string; cleInscription?: string; fetch?: typeof fetch };

const sansBarre = (url: string) => url.replace(/\/+$/, '');

async function lireAutre(instance: Instance, secretsDir: string): Promise<Autre | null> {
  const s = await loadInstanceSecrets(secretsDir, instance.slug);
  const url = s[AUTRE.url];
  const noeud = s[AUTRE.noeud];
  const secret = s[AUTRE.secret];
  if (!url || !noeud || !secret) return null;
  const connexion = s[AUTRE.connexion];
  const noeudPartenaire = s[AUTRE.noeudPartenaire];
  return {
    url,
    noeud,
    secret,
    ...(connexion ? { connexion } : {}),
    ...(noeudPartenaire ? { noeudPartenaire } : {}),
  };
}

const clientAutre = (autre: Autre, fetchInjecte?: typeof fetch): Client =>
  creerClient({
    url: autre.url,
    noeud: autre.noeud,
    secret: autre.secret,
    ...(fetchInjecte ? { fetch: fetchInjecte } : {}),
  });

async function effacerAutre(instance: Instance, secretsDir: string): Promise<void> {
  for (const cle of Object.values(AUTRE))
    await removeInstanceSecret(secretsDir, instance.slug, cle);
}

// Un refus du relais (mauvaise clé, nœud inconnu) est dit tel quel ; un relais injoignable ou en
// panne passagère remonte comme une erreur ordinaire, à relancer.
function refuser(error: unknown): never {
  if (error instanceof ErreurRelais && !error.passagere) throw new BasculeRefusee(error.message);
  throw error;
}

async function partenaireABasculer(
  db: Database,
  instance: Instance,
  partenaireId?: string,
): Promise<Partenaire> {
  const tous = await withInstance(db, instance.id, (tx) => listerPartenaires(tx));
  const candidats = tous.filter((p) => p.statut === 'active' && p.mode === 'partenaire');
  const [seul] = candidats;
  if (partenaireId) {
    const choisi = candidats.find((p) => p.id === partenaireId);
    if (!choisi) throw new BasculeRefusee('Partenaire introuvable ou déjà coupé.');
    return choisi;
  }
  if (!seul) throw new BasculeRefusee('Aucun partenaire connecté sur cette instance.');
  if (candidats.length > 1) {
    throw new BasculeRefusee(
      `Plusieurs partenaires connectés (${candidats.map((p) => p.nom).join(', ')}) : précisez lequel.`,
    );
  }
  return seul;
}

export type PreparationBascule = { lien: string; expireLe: Date; url: string };

// Étape 1. Inscrit cette instance sur le nouveau relais (avec sa clé d'inscription) et crée le lien
// d'invitation à remettre au partenaire. Rien ne change pour l'instant : l'OS reste sur son relais.
// Relancée, elle redonne un lien tout neuf (celui d'avant a pu expirer).
export async function preparerBascule(
  db: Database,
  instance: Instance,
  courant: RelaisDeps,
  nouveau: NouveauRelais,
  par: string,
  partenaireId?: string,
): Promise<PreparationBascule> {
  verifierEcriture(instance, courant);
  await partenaireABasculer(db, instance, partenaireId);
  if (sansBarre(nouveau.url) === sansBarre(courant.url)) {
    throw new BasculeRefusee('Le nouveau relais est déjà le relais actuel.');
  }
  const existant = await lireAutre(instance, courant.secretsDir);
  if (existant?.connexion) {
    throw new BasculeRefusee(
      'Une bascule est déjà faite : revenez en arrière ou finalisez-la avant d’en préparer une autre.',
    );
  }
  if (existant && sansBarre(existant.url) !== sansBarre(nouveau.url)) {
    throw new BasculeRefusee(
      `Une préparation est déjà en cours sur ${existant.url} : abandonnez-la d’abord.`,
    );
  }
  const client = creerClient({
    url: nouveau.url,
    ...(existant ? { noeud: existant.noeud, secret: existant.secret } : {}),
    ...(nouveau.fetch ? { fetch: nouveau.fetch } : {}),
  });
  let invitation;
  try {
    if (!client.inscrit) {
      if (!nouveau.cleInscription) {
        throw new BasculeRefusee('Clé d’inscription du nouveau relais absente.');
      }
      const inscription = await client.inscrire({
        ...identite(instance),
        cle_inscription: nouveau.cleInscription,
      });
      // Le secret du nœud ne s'affiche qu'une fois : on le garde avant toute autre démarche.
      await writeInstanceSecret(courant.secretsDir, instance.slug, AUTRE.url, nouveau.url);
      await writeInstanceSecret(courant.secretsDir, instance.slug, AUTRE.noeud, inscription.id);
      await writeInstanceSecret(
        courant.secretsDir,
        instance.slug,
        AUTRE.secret,
        inscription.secret,
      );
    }
    invitation = await client.inviter();
  } catch (error) {
    return refuser(error);
  }
  await withInstance(db, instance.id, (tx) =>
    logEvent(tx, {
      acteur: par,
      action: 'Bascule du relais préparée : invitation créée sur le nouveau relais',
      details: { relais: nouveau.url },
    }),
  );
  return { lien: invitation.lien, expireLe: new Date(invitation.expire_le), url: nouveau.url };
}

// Défait une préparation que le partenaire n'a pas utilisée : le nœud est retiré du nouveau relais
// (au mieux) et l'emplacement vidé.
export async function abandonnerPreparation(
  db: Database,
  instance: Instance,
  courant: RelaisDeps,
  par: string,
  fetchAutre?: typeof fetch,
): Promise<void> {
  const autre = await lireAutre(instance, courant.secretsDir);
  if (!autre) throw new BasculeRefusee('Aucune préparation en cours.');
  if (autre.connexion) {
    throw new BasculeRefusee(
      'La bascule est faite : revenez en arrière ou finalisez-la, une préparation ne s’abandonne plus.',
    );
  }
  await clientAutre(autre, fetchAutre ?? courant.fetch)
    .desinscrire()
    .catch(() => undefined);
  await effacerAutre(instance, courant.secretsDir);
  await withInstance(db, instance.id, (tx) =>
    logEvent(tx, { acteur: par, action: 'Bascule du relais abandonnée avant le changement' }),
  );
}

export type OptionsBascule = {
  // Le partenaire à faire basculer, s'il y en a plusieurs.
  partenaireId?: string;
  // Connexion à retenir sur le nouveau relais, si le nom du partenaire n'y suffit pas.
  connexionId?: string;
  // Client de l'autre relais (essais).
  fetchAutre?: typeof fetch;
};

export type ResultatBascule = {
  partenaire: string;
  // Adresse que RELAIS_URL doit porter désormais (réglage du serveur, à changer à la main).
  urlCourante: string;
  // Adresse du relais quitté, gardé tant que la liaison n'est pas finalisée.
  urlAutre: string;
};

// Étape 2 (et retour en arrière). Quand le partenaire a rejoint le nouveau relais : relève une
// dernière fois le relais actuel, puis échange les deux identités. Refuse, sans rien changer, si
// des envois attendent encore sur le relais actuel.
export async function basculerRelais(
  db: Database,
  instance: Instance,
  courant: RelaisDeps,
  par: string,
  options: OptionsBascule = {},
): Promise<ResultatBascule> {
  verifierEcriture(instance, courant);
  const autre = await lireAutre(instance, courant.secretsDir);
  if (!autre) throw new BasculeRefusee('Aucune bascule préparée : lancez d’abord la préparation.');
  if (sansBarre(autre.url) === sansBarre(courant.url)) {
    throw new BasculeRefusee(
      `RELAIS_URL est déjà ${courant.url} : l’adresse du serveur ne correspond plus à l’identité en service.`,
    );
  }
  const p = await partenaireABasculer(db, instance, options.partenaireId);

  let connexion = autre.connexion;
  let noeudPartenaire = autre.noeudPartenaire;
  if (!connexion) {
    let liste;
    try {
      liste = await clientAutre(autre, options.fetchAutre ?? courant.fetch).connexions();
    } catch (error) {
      return refuser(error);
    }
    const choisie = options.connexionId
      ? liste.find((c) => c.id === options.connexionId)
      : (liste.find((c) => c.partenaire.nom === p.nom) ??
        (liste.length === 1 ? liste[0] : undefined));
    if (!choisie) {
      throw new BasculeRefusee(
        liste.length
          ? `Plusieurs connexions sur le nouveau relais (${liste.map((c) => `${c.partenaire.nom} : ${c.id}`).join(' ; ')}) : précisez laquelle.`
          : 'Le partenaire n’a pas encore rejoint le nouveau relais avec le lien.',
      );
    }
    connexion = choisie.id;
    noeudPartenaire = choisie.partenaire.id;
  }
  if (!noeudPartenaire) throw new BasculeRefusee('Nœud du partenaire inconnu sur l’autre relais.');

  // Dernière passe sur le relais actuel : ce qui y attend est relevé, ce qui doit partir part.
  try {
    await tourPartenaires(db, instance, courant);
  } catch (error) {
    if (error instanceof ErreurRelais) {
      throw new BasculeRefusee(
        `Le relais actuel ne répond pas (${error.message}) : rien n’a changé, réessayez plus tard.`,
      );
    }
    throw error;
  }

  const secrets = await loadInstanceSecrets(courant.secretsDir, instance.slug);
  const noeudCourant = secrets[SECRET_NOEUD];
  const secretCourant = secrets[SECRET_CLE];
  if (!noeudCourant || !secretCourant) {
    throw new BasculeRefusee('Cette instance n’a pas d’identité sur le relais actuel.');
  }
  const nouvelle = connexion;
  const nouveauNoeud = noeudPartenaire;
  await withInstance(db, instance.id, async (tx) => {
    const [verrou] = await tx
      .select()
      .from(partenaires)
      .where(and(eq(partenaires.instanceId, currentInstance), eq(partenaires.id, p.id)))
      .for('update');
    if (!verrou || verrou.statut !== 'active' || verrou.connexionId !== p.connexionId) {
      throw new BasculeRefusee('Le partenaire a changé pendant la bascule : relancez.');
    }
    const [attente] = await tx
      .select({ n: count() })
      .from(relaisSorties)
      .where(
        and(
          eq(relaisSorties.instanceId, currentInstance),
          eq(relaisSorties.connexionId, p.connexionId),
        ),
      );
    if (attente && attente.n > 0) {
      throw new BasculeRefusee(
        `${attente.n} envoi(s) attendent encore sur le relais actuel : rien n’a changé, réessayez dans une minute.`,
      );
    }
    await tx
      .update(partenaires)
      .set({ connexionId: nouvelle, noeudId: nouveauNoeud, updatedAt: new Date() })
      .where(and(eq(partenaires.instanceId, currentInstance), eq(partenaires.id, p.id)));
    await logEvent(tx, {
      acteur: par,
      action: `Relais changé pour ${p.nom}`,
      details: { de: courant.url, vers: autre.url },
    });
  });

  const dir = courant.secretsDir;
  const slug = instance.slug;
  await writeInstanceSecret(dir, slug, SECRET_NOEUD, autre.noeud);
  await writeInstanceSecret(dir, slug, SECRET_CLE, autre.secret);
  await writeInstanceSecret(dir, slug, AUTRE.url, courant.url);
  await writeInstanceSecret(dir, slug, AUTRE.noeud, noeudCourant);
  await writeInstanceSecret(dir, slug, AUTRE.secret, secretCourant);
  await writeInstanceSecret(dir, slug, AUTRE.connexion, p.connexionId);
  await writeInstanceSecret(dir, slug, AUTRE.noeudPartenaire, p.noeudId);
  return { partenaire: p.nom, urlCourante: autre.url, urlAutre: courant.url };
}

// Étape 3, après un essai concluant : coupe l'ancienne liaison sur l'ancien relais et libère
// l'emplacement. Ne se défait pas.
export async function finaliserBascule(
  db: Database,
  instance: Instance,
  courant: RelaisDeps,
  par: string,
  fetchAutre?: typeof fetch,
): Promise<void> {
  verifierEcriture(instance, courant);
  const autre = await lireAutre(instance, courant.secretsDir);
  if (!autre?.connexion) {
    throw new BasculeRefusee('Rien à finaliser : la bascule n’a pas eu lieu.');
  }
  try {
    await clientAutre(autre, fetchAutre ?? courant.fetch).couper(autre.connexion);
  } catch (error) {
    // Déjà coupée de l'autre côté : le but est atteint.
    if (!(error instanceof ErreurRelais && error.status === 404)) refuser(error);
  }
  await effacerAutre(instance, courant.secretsDir);
  await withInstance(db, instance.id, (tx) =>
    logEvent(tx, {
      acteur: par,
      action: 'Ancienne liaison coupée : bascule du relais terminée',
      details: { relais: autre.url },
    }),
  );
}

export type EtatBascule = {
  etat: 'aucune' | 'attente' | 'essai';
  urlCourante: string;
  urlAutre: string | null;
  partenaire: { nom: string; connexionId: string } | null;
};

// aucune : rien de préparé. attente : le nouveau relais est prêt, le partenaire n'a pas encore
// rejoint. essai : la bascule est faite, l'autre liaison est gardée jusqu'à la finalisation.
export async function etatBascule(
  db: Database,
  instance: Instance,
  courant: Pick<RelaisDeps, 'url' | 'secretsDir'>,
): Promise<EtatBascule> {
  const autre = await lireAutre(instance, courant.secretsDir);
  const tous = await withInstance(db, instance.id, (tx) => listerPartenaires(tx));
  const p = tous.find((x) => x.statut === 'active' && x.mode === 'partenaire');
  return {
    etat: !autre ? 'aucune' : autre.connexion ? 'essai' : 'attente',
    urlCourante: courant.url,
    urlAutre: autre?.url ?? null,
    partenaire: p ? { nom: p.nom, connexionId: p.connexionId } : null,
  };
}
