import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { importerProjets, importSchema } from '../diagnostic/import.js';
import { connectGoogle } from '../connecteurs/google/oauth.js';
import type { Frequence, Kind } from '../connexions/schema.js';
import { configureConnexion, FREQUENCES, syncNow } from '../connexions/service.js';
import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import { connexions } from '../connexions/schema.js';
import { brancherGoogle } from '../connexions/brancher.js';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { detacherHubspot } from '../crm/detachement.js';
import { enrichirActivites } from '../crm/archive-hubspot.js';
import { ecrireArchive, lireTout } from '../connecteurs/hubspot/archive.js';
import { hubspotClient, personalKeyAuth } from '../connecteurs/hubspot/client.js';
import { entreprises } from '../crm/schema.js';
import { diagnosticProjets } from '../diagnostic/schema.js';
import { proposerRapprochements } from '../diagnostic/rapprochement.js';
import { reprendreRapports } from '../diagnostic/reprise-rapports.js';
import { currentInstance } from '../db/columns.js';
import { loadInstanceSecrets, writeGoogleToken } from '../secrets.js';
import {
  abandonnerPreparation,
  basculerRelais,
  etatBascule,
  finaliserBascule,
  preparerBascule,
} from '../partenaires/bascule.js';
import type { RelaisDeps } from '../partenaires/service.js';
import { separerContacts } from '../crm/separer-contacts.js';
import { seedDemoIfEmpty } from '../demo/seed.js';
import type { InstanceType } from '../instances/schema.js';
import { effacerOriginaux } from '../messages/originaux.js';
import { mailBoites, mailMessages } from '../messages/schema.js';
import { createToken, listTokens, revokeToken } from '../mcp/tokens.js';
import {
  archiveInstance,
  createInstance,
  listInstances,
  PHASES,
  purgeInstance,
  setEcrituresReelles,
  setModule,
  setPhase,
  type Phase,
} from '../instances/service.js';

export const USAGE = `Commandes :
  instance:list
  instance:create --slug <slug> --nom "<nom>" --type propre|mandat|prospect [--phase closing|en_cours]
  instance:phase --slug <slug> --phase closing|en_cours   (mandat en Closing ou en cours)
  instance:archive --slug <slug>
  instance:purge --slug <slug> --confirmer
  instance:ecritures --slug <slug> --on|--off   (second verrou des écritures réelles)
  instance:module --slug <slug> --module <devis|site-web|…> --on|--off
  contacts:separer --slug <slug> [--appliquer]   (sépare prénom et nom des contacts dont l'ordre est sûr, liste les autres ; simulation sans --appliquer)
  demo:seed
  diagnostic:import --slug <slug> --fichier <chemin.json|->   (projets de diagnostic, espace SIMATIS)
  diagnostic:rattacher --slug <slug> [--appliquer]   (rattache les projets à leur entreprise ; simulation sans --appliquer)
  diagnostic:reprendre-rapports --slug <slug> --dossier <chemin> [--appliquer]   (range dans l'OS les Word exportés des rapports restés sur Google Docs ; simulation sans --appliquer)
  crm:detacher --slug <slug> [--appliquer]   (détache l'instance de HubSpot : fiches et étapes passent dans l'OS ; simulation sans --appliquer)
  crm:archiver-hubspot --slug <slug> [--appliquer]   (copie intégrale de HubSpot sur disque, lecture seule ; avec --appliquer, complète l'historique de l'OS)
  token:create --nom <nom> (--instance <slug> | --portefeuille | --runner)
  token:list
  token:revoke --id <id>
  connexion:set --slug <slug> --kind crm|messagerie|agenda --fournisseur <f> [--frequence 5min|15min|1h|3h|1j|manuel]
  connexion:list --slug <slug>
  connexion:sync --slug <slug> --kind crm|messagerie|agenda
  google:connect --slug <slug>   (sur l'ordinateur de l'OS, avec un navigateur)
  relais:etat --slug <slug>   (bascule du relais d'un partenaire : où elle en est)
  relais:preparer --slug <slug> --url <nouveau relais>   (clé d'inscription dans RELAIS_NOUVEAU_CLE_INSCRIPTION ; donne le lien à remettre au partenaire)
  relais:abandonner --slug <slug>   (défait une préparation que le partenaire n'a pas utilisée)
  relais:basculer --slug <slug> [--connexion <id>] [--partenaire <id>]   (après que le partenaire a rejoint : relève le relais actuel puis change d'identité ; refaite, elle revient en arrière)
  relais:finaliser --slug <slug>   (coupe l'ancienne liaison après un essai concluant ; ne se défait pas)`;

type GoogleConnect = (options: {
  clientId: string;
  clientSecret: string;
  open: (url: string) => void;
}) => Promise<{ refresh_token: string; scope: string }>;

type Deps = {
  db: Database;
  out: (line: string) => void;
  secretsDir?: string;
  // Où `crm:detacher` garde les identifiants HubSpot (hors du dépôt).
  dossierSauvegarde?: string;
  // Où `crm:archiver-hubspot` écrit la copie complète (hors du dépôt).
  dossierArchives?: string;
  // Où l'OS garde les mails entiers (MAILS_DIR).
  dossierMails?: string;
  realWrites?: boolean;
  openUrl?: (url: string) => void;
  connectGoogle?: GoogleConnect;
  // Relais en service (RELAIS_URL) et clé d'inscription du relais vers lequel on bascule ; les
  // `fetch` servent aux essais.
  relais?: {
    url: string;
    nouvelleCleInscription?: string;
    fetch?: typeof fetch;
    fetchNouveau?: typeof fetch;
  };
};

// Les mails gardés en entier sont des fichiers : supprimer les lignes de la base ne les retire pas.
async function purger({ db, dossierMails }: Deps, slug: string): Promise<string> {
  const instance = (await listInstances(db, { includeArchived: true })).find(
    (i) => i.slug === slug,
  );
  if (!instance) throw new Error(`Instance inconnue : ${slug}`);
  const boites = await db
    .select({ id: mailBoites.id })
    .from(mailBoites)
    .where(eq(mailBoites.instanceId, instance.id));
  const gardes = await db.$count(
    mailMessages,
    and(eq(mailMessages.instanceId, instance.id), isNotNull(mailMessages.originalAt)),
  );
  if (gardes > 0 && !dossierMails)
    throw new Error(
      'MAILS_DIR absente : les mails gardés de cette instance resteraient sur le disque.',
    );
  await purgeInstance(db, slug);
  if (dossierMails)
    for (const { id } of boites) await effacerOriginaux({ dossier: dossierMails }, id);
  return slug;
}

function relaisEnService(deps: Deps): RelaisDeps {
  if (!deps.relais?.url) throw new Error('RELAIS_URL absente : aucun relais en service.');
  return {
    url: deps.relais.url,
    secretsDir: deps.secretsDir ?? './secrets/instances',
    realWrites: deps.realWrites ?? false,
    ...(deps.relais.fetch ? { fetch: deps.relais.fetch } : {}),
  };
}

async function requireActive(db: Database, slug: string) {
  const instance = (await listInstances(db)).find((i) => i.slug === slug);
  if (!instance) throw new Error(`Instance inconnue ou archivée : ${slug}`);
  return instance;
}

// Returns the process exit code. Runs on the owner connection.
export async function runCommand(argv: string[], deps: Deps): Promise<number> {
  const { db, out } = deps;
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      slug: { type: 'string' },
      nom: { type: 'string' },
      type: { type: 'string' },
      phase: { type: 'string' },
      confirmer: { type: 'boolean', default: false },
      instance: { type: 'string' },
      portefeuille: { type: 'boolean', default: false },
      runner: { type: 'boolean', default: false },
      on: { type: 'boolean', default: false },
      off: { type: 'boolean', default: false },
      id: { type: 'string' },
      kind: { type: 'string' },
      fournisseur: { type: 'string' },
      frequence: { type: 'string' },
      module: { type: 'string' },
      fichier: { type: 'string' },
      dossier: { type: 'string' },
      appliquer: { type: 'boolean', default: false },
      url: { type: 'string' },
      connexion: { type: 'string' },
      partenaire: { type: 'string' },
    },
  });
  const need = (
    name:
      | 'slug'
      | 'nom'
      | 'type'
      | 'phase'
      | 'id'
      | 'kind'
      | 'fournisseur'
      | 'module'
      | 'fichier'
      | 'dossier'
      | 'url',
  ): string => {
    const value = values[name];
    if (!value) throw new Error(`Option manquante : --${name}`);
    return value;
  };

  try {
    switch (positionals[0]) {
      case 'instance:list':
        for (const i of await listInstances(db, { includeArchived: true })) {
          out(`${i.slug.padEnd(20)} ${i.type.padEnd(9)} ${i.statut.padEnd(8)} ${i.nom}`);
        }
        return 0;
      case 'instance:create': {
        const type = need('type') as InstanceType;
        if (
          values.phase !== undefined &&
          (type !== 'mandat' || !PHASES.includes(values.phase as Phase))
        ) {
          throw new Error('--phase closing|en_cours, pour un mandat seulement');
        }
        const created = await createInstance(db, {
          slug: need('slug'),
          nom: need('nom'),
          type,
          ...(values.phase ? { config: { phase: values.phase as Phase } } : {}),
        });
        out(`Instance créée : ${created.slug} (${created.type})`);
        return 0;
      }
      case 'instance:ecritures': {
        if (values.on === values.off) throw new Error('Préciser --on ou --off');
        const i = await setEcrituresReelles(db, need('slug'), values.on);
        out(
          `Écritures réelles ${i.config.ecrituresReelles ? 'autorisées' : 'désactivées'} pour ${i.slug}` +
            (i.config.ecrituresReelles ? ' (effectives seulement avec REAL_WRITES=on).' : '.'),
        );
        return 0;
      }
      case 'instance:module': {
        if (values.on === values.off) throw new Error('Préciser --on ou --off');
        const i = await setModule(db, need('slug'), need('module'), values.on);
        out(`${i.slug} : modules ${(i.config.modules ?? []).join(', ') || 'aucun'}`);
        return 0;
      }
      case 'instance:phase': {
        const i = await setPhase(db, need('slug'), need('phase') as Phase);
        out(`${i.slug} : mandat ${i.config.phase === 'closing' ? 'en Closing' : 'en cours'}`);
        return 0;
      }
      case 'instance:archive':
        out(`Instance archivée : ${(await archiveInstance(db, need('slug'))).slug}`);
        return 0;
      case 'instance:purge':
        if (!values.confirmer) {
          out('Purge irréversible des données métier : relancer avec --confirmer.');
          return 1;
        }
        out(`Instance purgée et archivée : ${await purger(deps, need('slug'))}`);
        return 0;
      case 'diagnostic:import': {
        const instance = await requireActive(db, need('slug'));
        const source = need('fichier');
        const texte = source === '-' ? await lireEntree() : await readFile(source, 'utf8');
        const parsed = importSchema.safeParse(JSON.parse(texte));
        if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Fichier invalide');
        const { crees, deja, completes } = await importerProjets(db, instance, parsed.data.projets);
        out(`Créés : ${crees.join(', ') || 'aucun'}`);
        out(`Support ajouté : ${completes.join(', ') || 'aucun'}`);
        out(`Déjà présents (inchangés) : ${deja.join(', ') || 'aucun'}`);
        return 0;
      }
      case 'diagnostic:rattacher': {
        // Simulation par défaut : on affiche les rapprochements, rien n'est écrit sans --appliquer.
        const instance = await requireActive(db, need('slug'));
        const { projets, annuaire } = await withInstance(db, instance.id, async (tx) => ({
          projets: await tx
            .select({ id: diagnosticProjets.id, nom: diagnosticProjets.nom })
            .from(diagnosticProjets)
            .where(isNull(diagnosticProjets.entrepriseId)),
          annuaire: await tx.select({ id: entreprises.id, nom: entreprises.nom }).from(entreprises),
        }));
        const propositions = proposerRapprochements(projets, annuaire);
        for (const p of propositions) {
          const nom = projets.find((x) => x.id === p.projetId)?.nom ?? p.projetId;
          if (p.statut === 'exact') out(`exact : ${nom} → ${p.entrepriseNom}`);
          else if (p.statut === 'ambigu')
            out(`ambigu : ${nom} → ${p.candidates.map((c) => c.entrepriseNom).join(' ou ')}`);
          else out(`aucun : ${nom}`);
        }
        if (values.appliquer) {
          for (const p of propositions) {
            if (p.statut !== 'exact') continue;
            await withInstance(db, instance.id, (tx) =>
              tx
                .update(diagnosticProjets)
                .set({ entrepriseId: p.entrepriseId })
                .where(eq(diagnosticProjets.id, p.projetId)),
            );
          }
          out(`Rattachés : ${propositions.filter((p) => p.statut === 'exact').length}`);
        } else {
          out('Simulation : rien n’a été écrit. Ajoutez --appliquer pour rattacher les « exact ».');
        }
        return 0;
      }
      case 'diagnostic:reprendre-rapports': {
        const instance = await requireActive(db, need('slug'));
        const lignes = await reprendreRapports(db, instance, need('dossier'), values.appliquer);
        const problemes = lignes.filter((l) => 'probleme' in l);
        for (const l of lignes) {
          const date = l.le ? ` du ${new Date(l.le).toLocaleDateString('fr-FR')}` : '';
          const titre = `${l.projet}, version ${l.version ?? 'sans numéro'}${date}`;
          if ('probleme' in l) out(`À VOIR   ${titre} : ${l.probleme}, reste sur Google Docs`);
          else out(`reprise  ${titre} ← ${l.fichier}${l.affiche ? ' (rapport affiché)' : ''}`);
        }
        if (lignes.length === 0) out('Aucun rapport à reprendre : tous les Word sont dans l’OS.');
        else if (values.appliquer) out(`Repris : ${lignes.length - problemes.length} version(s).`);
        else out('Simulation : rien n’a été écrit. Ajoutez --appliquer pour reprendre ces Word.');
        return problemes.length > 0 ? 1 : 0;
      }
      case 'crm:detacher': {
        const rapport = await detacherHubspot(db, need('slug'), {
          appliquer: values.appliquer,
          dossierSauvegarde: deps.dossierSauvegarde ?? './secrets/detachements',
        });
        for (const [table, n] of Object.entries(rapport.lignes)) out(`${table.padEnd(24)} ${n}`);
        out(`étapes du pipeline reprises : ${rapport.etapes}`);
        if (rapport.appliquer) {
          out(`Détaché. Identifiants HubSpot gardés dans : ${rapport.sauvegarde}`);
          out(
            'Reste à faire à la main : effacer le jeton HubSpot de l’instance puis le révoquer dans HubSpot.',
          );
        } else {
          out('Simulation : rien n’a été écrit. Ajoutez --appliquer pour détacher.');
        }
        return 0;
      }
      case 'crm:archiver-hubspot': {
        const slug = need('slug');
        const secrets = await loadInstanceSecrets(deps.secretsDir ?? './secrets/instances', slug);
        const auth = secrets.HUBSPOT_TOKEN
          ? secrets.HUBSPOT_TOKEN
          : secrets.HUBSPOT_PERSONAL_KEY
            ? personalKeyAuth(secrets.HUBSPOT_PERSONAL_KEY)
            : null;
        if (!auth) throw new Error(`Jeton HubSpot absent pour l'instance ${slug}.`);
        const archive = await lireTout(hubspotClient(auth), slug);
        const fichier = await ecrireArchive(
          archive,
          deps.dossierArchives ?? './secrets/archives-hubspot',
        );
        for (const [type, lignes] of Object.entries(archive.objets))
          out(`${type.padEnd(12)} ${lignes.length}`);
        for (const [type, raison] of Object.entries(archive.ignores))
          out(`${type.padEnd(12)} NON LU : ${raison}`);
        out(`Copie complète : ${fichier}`);
        const rapport = await enrichirActivites(
          db,
          slug,
          archive,
          deps.dossierSauvegarde ?? './secrets/detachements',
          values.appliquer,
        );
        out(
          `Activités (notes, appels, réunions) : ${rapport.activitesArchivees} dans HubSpot, ${rapport.retrouvees} retrouvées dans l'OS, ${rapport.absentesDeLOs} absentes, ${rapport.enrichies} à compléter`,
        );
        out(
          values.appliquer
            ? 'Historique complété.'
            : 'Simulation : ajoutez --appliquer pour compléter l’historique.',
        );
        return 0;
      }
      case 'contacts:separer': {
        const instance = await requireActive(db, need('slug'));
        const { separes, douteux } = await separerContacts(db, instance, values.appliquer);
        out(`${separes} contact(s) séparé(s) en prénom et nom de famille.`);
        if (douteux.length) {
          out(`${douteux.length} cas douteux, laissés tels quels (à saisir à la main) :`);
          for (const nom of douteux) out(`  ${nom}`);
        }
        out(values.appliquer ? 'Appliqué.' : 'Simulation : ajoutez --appliquer pour écrire.');
        return 0;
      }
      case 'demo:seed':
        out(
          (await seedDemoIfEmpty(db))
            ? 'Instances fictives chargées.'
            : 'Base non vide : rien chargé.',
        );
        return 0;
      case 'token:create': {
        const { token } = await createToken(db, {
          nom: need('nom'),
          portee: values.runner ? 'runner' : values.portefeuille ? 'portefeuille' : 'instance',
          instanceSlug: values.instance,
        });
        out('Jeton MCP (affiché une seule fois, à copier maintenant) :');
        out(token);
        return 0;
      }
      case 'token:list':
        for (const j of await listTokens(db)) {
          out(
            `${j.id}  ${j.nom.padEnd(20)} ${j.portee.padEnd(12)} ${(j.instance ?? '-').padEnd(16)} ${j.revokedAt ? 'révoqué' : 'actif'}`,
          );
        }
        return 0;
      case 'token:revoke':
        out(
          (await revokeToken(db, need('id')))
            ? 'Jeton révoqué.'
            : 'Jeton introuvable ou déjà révoqué.',
        );
        return 0;
      case 'connexion:set': {
        const instance = await requireActive(db, need('slug'));
        const frequence = (values.frequence ?? '3h') as Frequence;
        if (!(frequence in FREQUENCES)) throw new Error(`Fréquence invalide : ${frequence}`);
        await withInstance(db, instance.id, (tx) =>
          configureConnexion(tx, {
            kind: need('kind') as Kind,
            fournisseur: need('fournisseur'),
            reglages: { frequence },
          }),
        );
        out(`Connexion ${need('kind')} réglée pour ${instance.slug} : ${need('fournisseur')}`);
        return 0;
      }
      case 'connexion:list': {
        const instance = await requireActive(db, need('slug'));
        const rows = await withInstance(db, instance.id, (tx) =>
          tx.select().from(connexions).where(eq(connexions.instanceId, currentInstance)),
        );
        for (const c of rows) {
          out(
            `${c.kind.padEnd(11)} ${c.fournisseur.padEnd(14)} ${c.etat.padEnd(15)} ${c.derniereSynchro?.toISOString() ?? 'jamais'}${c.derniereErreur ? `  ${c.derniereErreur}` : ''}`,
          );
        }
        return 0;
      }
      case 'google:connect': {
        const instance = await requireActive(db, need('slug'));
        const dir = deps.secretsDir ?? './secrets/instances';
        const secrets = await loadInstanceSecrets(dir, instance.slug);
        if (!secrets.GOOGLE_CLIENT_ID || !secrets.GOOGLE_CLIENT_SECRET) {
          throw new Error(
            `GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET manquent dans ${dir}/${instance.slug}.env (identifiant OAuth « application de bureau » du Google de l'instance).`,
          );
        }
        const connect: GoogleConnect =
          deps.connectGoogle ?? ((o) => connectGoogle({ ...o, fetch: (u, i) => fetch(u, i) }));
        out(`Autorisez l'accès avec le compte Google de ${instance.nom}, à cette adresse :`);
        const token = await connect({
          clientId: secrets.GOOGLE_CLIENT_ID,
          clientSecret: secrets.GOOGLE_CLIENT_SECRET,
          open: (url) => {
            out(url);
            deps.openUrl?.(url);
          },
        });
        await writeGoogleToken(dir, instance.slug, token);
        await withInstance(db, instance.id, brancherGoogle);
        out(`Google connecté pour ${instance.slug} : messagerie et agenda branchés.`);
        return 0;
      }
      case 'relais:etat':
      case 'relais:preparer':
      case 'relais:abandonner':
      case 'relais:basculer':
      case 'relais:finaliser': {
        const instance = await requireActive(db, need('slug'));
        const relais = relaisEnService(deps);
        const par = 'admin';
        switch (positionals[0]) {
          case 'relais:etat': {
            const e = await etatBascule(db, instance, relais);
            out(`Relais en service : ${e.urlCourante}`);
            out(
              e.etat === 'aucune'
                ? 'Aucune bascule en cours.'
                : e.etat === 'attente'
                  ? `Bascule préparée vers ${e.urlAutre} : le partenaire n'a pas encore rejoint.`
                  : `Bascule faite : l'autre liaison (${e.urlAutre}) est gardée jusqu'à la finalisation.`,
            );
            if (e.partenaire) {
              out(`Partenaire : ${e.partenaire.nom} (connexion ${e.partenaire.connexionId}).`);
            }
            return 0;
          }
          case 'relais:preparer': {
            const prepare = await preparerBascule(
              db,
              instance,
              relais,
              {
                url: need('url'),
                ...(deps.relais?.nouvelleCleInscription
                  ? { cleInscription: deps.relais.nouvelleCleInscription }
                  : {}),
                ...(deps.relais?.fetchNouveau ? { fetch: deps.relais.fetchNouveau } : {}),
              },
              par,
              values.partenaire,
            );
            out(
              `Lien à remettre au partenaire (valable jusqu'au ${prepare.expireLe.toISOString()}) :`,
            );
            out(prepare.lien);
            out(`Son OS doit rejoindre ce lien en pointant sur ${prepare.url}.`);
            return 0;
          }
          case 'relais:abandonner':
            await abandonnerPreparation(db, instance, relais, par, deps.relais?.fetchNouveau);
            out('Préparation abandonnée : rien n’a changé.');
            return 0;
          case 'relais:basculer': {
            const r = await basculerRelais(db, instance, relais, par, {
              ...(values.partenaire ? { partenaireId: values.partenaire } : {}),
              ...(values.connexion ? { connexionId: values.connexion } : {}),
              ...(deps.relais?.fetchNouveau ? { fetchAutre: deps.relais.fetchNouveau } : {}),
            });
            out(`Relais changé pour ${r.partenaire}.`);
            out(
              `À faire maintenant : RELAIS_URL=${r.urlCourante} dans le .env du serveur, puis relancer l'OS. L'ancien relais (${r.urlAutre}) est gardé jusqu'à « relais:finaliser ».`,
            );
            return 0;
          }
          default:
            await finaliserBascule(db, instance, relais, par, deps.relais?.fetchNouveau);
            out('Ancienne liaison coupée : la bascule est terminée.');
            return 0;
        }
      }
      case 'connexion:sync': {
        const report = await syncNow(db, need('slug'), need('kind') as Kind, {
          secretsDir: deps.secretsDir ?? './secrets/instances',
          realWrites: deps.realWrites ?? false,
        });
        out(`Synchronisé : ${report.lus} lus, ${report.crees} créés, ${report.maj} mis à jour.`);
        return 0;
      }
      default:
        out(USAGE);
        return 1;
    }
  } catch (error) {
    out(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

// Lit le fichier d'import sur l'entrée standard (--fichier -), pour ne jamais l'écrire sur disque.
async function lireEntree(): Promise<string> {
  process.stdin.setEncoding('utf8');
  let texte = '';
  for await (const morceau of process.stdin) texte += morceau;
  return texte;
}
