import { APPLE, CALDAV, clientDav, DAV, DavError, enfants, hrefDe, texte } from './dav.js';
import type { ClientDav, CompteDav, FetchDav, ReponseDav } from './dav.js';
import { ecrivainIcs, type Depot } from './ecriture.js';
import { sansCourrier } from './ical.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type AgendaLu,
  type AgendaOuvert,
  type Droits,
  type ObjetLu,
} from './types.js';

export const SERVEUR_INFOMANIAK = 'https://sync.infomaniak.com';
const PAR_LECTURE = 50;
const TOURS_MAX = 200;

const NS = `xmlns:d="${DAV}" xmlns:c="${CALDAV}" xmlns:a="${APPLE}"`;
const propfind = (...props: string[]) =>
  `<d:propfind ${NS}><d:prop>${props.map((p) => `<${p}/>`).join('')}</d:prop></d:propfind>`;
const echapper = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// Où sont les agendas de ce compte. Rien n'est supposé des adresses : le serveur les donne.
async function decouvrir(dav: ClientDav) {
  const demande = propfind('d:current-user-principal');
  const lire = async (chemin: string) => {
    const { reponses } = await dav.lister('PROPFIND', chemin, demande, '0');
    return reponses.map((r) => hrefDe(r.prop(DAV, 'current-user-principal'))).find(Boolean) ?? null;
  };
  let compte: string | null = null;
  let panne: DavError | null = null;
  for (const chemin of ['', '/.well-known/caldav']) {
    try {
      compte = await lire(chemin);
      if (compte) break;
    } catch (erreur) {
      if (!(erreur instanceof DavError) || [0, 401].includes(erreur.statut)) throw erreur;
      panne ??= erreur;
    }
  }
  if (!compte) throw panne ?? new DavError('Infomaniak ne donne pas l’agenda de ce compte.', 0);
  const { reponses } = await dav.lister(
    'PROPFIND',
    compte,
    propfind(
      'c:calendar-home-set',
      'c:calendar-user-address-set',
      'c:schedule-default-calendar-URL',
    ),
    '0',
  );
  const r = reponses[0];
  const dossier = hrefDe(r?.prop(CALDAV, 'calendar-home-set') ?? null);
  if (!r || !dossier) throw new DavError('Infomaniak ne donne pas l’agenda de ce compte.', 0);
  return {
    compte: dav.adresse(compte),
    dossier: dav.adresse(dossier),
    parDefaut: hrefDe(r.prop(CALDAV, 'schedule-default-calendar-URL')),
    adresses: enfants(r.prop(CALDAV, 'calendar-user-address-set'))
      .map((h) =>
        /^mailto:(.+)$/i
          .exec(texte(h) ?? '')?.[1]
          ?.trim()
          .toLowerCase(),
      )
      .filter((a) => a !== undefined),
  };
}

const noms = (e: ReturnType<ReponseDav['prop']>) => enfants(e).map((x) => x.localName ?? '');
const ECRIRE = ['all', 'write', 'write-content'];

function droitsDe(r: ReponseDav): Droits | null {
  const accordes = r.prop(DAV, 'current-user-privilege-set');
  if (!accordes) return null;
  const droits = enfants(accordes).flatMap(noms);
  if (droits.some((d) => ECRIRE.includes(d))) return 'modification';
  return droits.includes('read') ? 'lecture' : 'occupe';
}
function estAMoi(r: ReponseDav, compte: string, adresse: ClientDav['adresse']): boolean {
  const partage = noms(r.prop(DAV, 'share-access'));
  if (partage.some((p) => p === 'read' || p === 'read-write')) return false;
  const proprietaire = hrefDe(r.prop(DAV, 'owner'));
  return !proprietaire || adresse(proprietaire) === compte;
}
// « #RRGGBBAA » chez Apple.
const couleurDe = (r: ReponseDav) =>
  /^#[0-9a-f]{6}/i.exec(texte(r.prop(APPLE, 'calendar-color')) ?? '')?.[0].toLowerCase() ?? null;
const accepteEvenements = (r: ReponseDav) => {
  const sortes = r.prop(CALDAV, 'supported-calendar-component-set');
  return !sortes || enfants(sortes).some((c) => c.getAttribute('name') === 'VEVENT');
};

export function sourceCaldav(compte: CompteDav, appeler?: FetchDav): AgendaOuvert {
  const dav = clientDav(compte, appeler);
  let trouve: ReturnType<typeof decouvrir> | undefined;
  const ici = () => (trouve ??= decouvrir(dav));

  async function changements(agenda: string, repere: string | null) {
    const vus = new Map<string, string | null>();
    let suite = repere;
    for (let tour = 0; tour < TOURS_MAX; tour += 1) {
      const { reponses, repere: nouveau } = await dav.lister(
        'REPORT',
        agenda,
        `<d:sync-collection ${NS}><d:sync-token>${echapper(suite ?? '')}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`,
        '0',
      );
      let tronque = false;
      for (const r of reponses) {
        if (r.statut === 507) tronque = true;
        else if (!r.href.endsWith('/'))
          vus.set(r.href, r.statut === 404 ? null : (texte(r.prop(DAV, 'getetag')) ?? ''));
      }
      if (!nouveau) throw new DavError('Infomaniak a donné une réponse illisible.', 0);
      if (!tronque) return { vus, repere: nouveau };
      if (nouveau === suite) break;
      suite = nouveau;
    }
    throw new DavError('Infomaniak ne finit pas la liste de cet agenda.', 0);
  }

  async function toutLister(agenda: string) {
    const { reponses } = await dav.lister(
      'PROPFIND',
      agenda,
      propfind('d:getetag', 'd:resourcetype'),
      '1',
    );
    return {
      vus: new Map(
        reponses
          .filter((r) => !r.href.endsWith('/'))
          .map((r) => [r.href, texte(r.prop(DAV, 'getetag')) ?? ''] as const),
      ),
      repere: null,
    };
  }
  const refuse = (erreur: unknown) =>
    erreur instanceof DavError && [400, 403, 405, 409, 410, 412, 415, 501].includes(erreur.statut);

  async function lireObjets(agenda: string, cles: string[]) {
    const objets: ObjetLu[] = [];
    const absents: string[] = [];
    for (let n = 0; n < cles.length; n += PAR_LECTURE) {
      const lot = cles.slice(n, n + PAR_LECTURE);
      const { reponses } = await dav.lister(
        'REPORT',
        agenda,
        `<c:calendar-multiget ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${lot.map((c) => `<d:href>${echapper(c)}</d:href>`).join('')}</c:calendar-multiget>`,
        '1',
      );
      for (const r of reponses) {
        const ics = r.prop(CALDAV, 'calendar-data')?.textContent;
        if (ics) objets.push({ cle: r.href, version: texte(r.prop(DAV, 'getetag')) ?? '', ics });
        // Supprimé entre la liste et la lecture.
        else if (r.statut === 404) absents.push(r.href);
      }
    }
    return { objets, absents };
  }

  const perdu = (erreur: unknown) =>
    erreur instanceof DavError && [404, 410].includes(erreur.statut);
  async function ecrire(...demande: Parameters<typeof dav.demander>) {
    try {
      return await dav.demander(...demande);
    } catch (erreur) {
      if (!(erreur instanceof DavError)) throw erreur;
      if (erreur.statut === 412) throw new ModifieAilleurs();
      if (erreur.statut === 403 && [null, 'need-privileges'].includes(erreur.condition))
        throw new GesteImpossible('Cet agenda ne se modifie pas : il est en lecture seule.');
      throw erreur;
    }
  }
  const siInchange = (version: string): Record<string, string> =>
    version ? { 'if-match': version } : {};
  const depot: Depot = {
    async lire(cle) {
      try {
        // Par la même demande que la copie : la version a la même forme.
        const { objets } = await lireObjets(cle.slice(0, cle.lastIndexOf('/') + 1), [cle]);
        return objets[0] ?? null;
      } catch (erreur) {
        if (perdu(erreur)) return null;
        throw erreur;
      }
    },
    async poser(cle, voulu, version) {
      const ics = sansCourrier(voulu);
      const { entetes } = await ecrire('PUT', cle, {
        corps: ics,
        entetes: {
          'content-type': 'text/calendar; charset=utf-8',
          'schedule-reply': 'F',
          ...(version === null ? { 'if-none-match': '*' } : siInchange(version)),
        },
      });
      const etag = entetes.get('etag');
      if (etag) return { cle, version: etag, ics };
      // Sans version rendue, le serveur a pu retoucher le fichier.
      const relu = await depot.lire(cle);
      if (!relu) throw new ModifieAilleurs();
      return relu;
    },
    async retirer(cle, version) {
      // Supprimer un rendez-vous pris au téléphone enverrait une annulation à ses invités.
      const o = await depot.lire(cle);
      const muet = o && o.version === version && sansCourrier(o.ics) !== o.ics;
      const v = muet ? (await depot.poser(cle, o.ics, version)).version : version;
      await ecrire('DELETE', cle, {
        entetes: { ...siInchange(v), 'schedule-reply': 'F' },
      }).catch((erreur: unknown) => {
        if (!perdu(erreur)) throw erreur;
      });
    },
  };

  return {
    ...ecrivainIcs(depot),
    fournisseur: 'infomaniak',
    async adresses() {
      const { adresses } = await ici();
      const id = compte.identifiant.trim().toLowerCase();
      return [...new Set([...adresses, ...(id.includes('@') ? [id] : [])])];
    },
    async agendas() {
      const { dossier, compte: moi, parDefaut: annonce } = await ici();
      const { reponses } = await dav.lister(
        'PROPFIND',
        dossier,
        propfind(
          'd:resourcetype',
          'd:displayname',
          'd:owner',
          'd:share-access',
          'd:current-user-privilege-set',
          'c:supported-calendar-component-set',
          'c:schedule-default-calendar-URL',
          'a:calendar-color',
        ),
        '1',
      );
      // Selon les serveurs, sur le compte ou sur le dossier des invitations reçues.
      const parDefaut =
        annonce ??
        reponses.map((r) => hrefDe(r.prop(CALDAV, 'schedule-default-calendar-URL'))).find(Boolean);
      const lus = reponses
        .filter((r) => noms(r.prop(DAV, 'resourcetype')).includes('calendar'))
        .filter(accepteEvenements)
        .map((r): AgendaLu => {
          const aMoi = estAMoi(r, moi, dav.adresse);
          const droits = droitsDe(r) ?? (aMoi ? 'modification' : 'lecture');
          const nom =
            texte(r.prop(DAV, 'displayname')) ?? (aMoi ? 'Agenda sans nom' : 'Agenda partagé');
          return {
            cle: r.href,
            nom,
            couleur: couleurDe(r),
            droits,
            principal: false,
            aMoi,
            genre: droits !== 'modification' && /férié|holiday/i.test(nom) ? 'feries' : 'simple',
          };
        });
      const ecrits = lus.filter((a) => a.aMoi && a.droits === 'modification');
      const principal =
        ecrits.find((a) => parDefaut && a.cle === dav.adresse(parDefaut)) ?? ecrits[0] ?? lus[0];
      return lus.map((a) => ({ ...a, principal: a === principal }));
    },
    async lire(agenda, { repere, connus }) {
      let entiere = !repere;
      let liste: { vus: Map<string, string | null>; repere: string | null } | undefined;
      try {
        liste = await changements(agenda, repere);
      } catch (erreur) {
        if (!refuse(erreur)) throw erreur;
      }
      // Repère oublié par le serveur : toute la liste. S'il ne sait pas suivre, la liste simple.
      if (!liste && repere) {
        entiere = true;
        liste = await changements(agenda, null).catch((erreur: unknown) => {
          if (!refuse(erreur)) throw erreur;
          return undefined;
        });
      }
      liste ??= await toutLister(agenda);
      const presents = [...liste.vus].flatMap(([cle, version]) => (version === null ? [] : [cle]));
      const demandes = presents.filter(
        (c) => !liste.vus.get(c) || connus.get(c) !== liste.vus.get(c),
      );
      const { objets, absents } = await lireObjets(agenda, demandes);
      const rendus = new Set([...objets.map((o) => o.cle), ...absents]);
      const partis = new Set([
        ...absents,
        ...[...liste.vus].flatMap(([cle, version]) => (version === null ? [cle] : [])),
      ]);
      return {
        objets,
        presents: entiere ? presents.filter((c) => !partis.has(c)) : null,
        retires: [...partis],
        // Le serveur n'a pas tout rendu : les mêmes changements seront redemandés.
        repere: demandes.every((c) => rendus.has(c)) ? liste.repere : repere,
      };
    },
  };
}

// Le compte répond, et il a au moins un agenda.
export async function verifierAgenda(compte: CompteDav, appeler?: FetchDav): Promise<void> {
  const agendas = await sourceCaldav(compte, appeler).agendas();
  if (agendas.length === 0) throw new DavError('Aucun agenda dans ce compte.', 0);
}
