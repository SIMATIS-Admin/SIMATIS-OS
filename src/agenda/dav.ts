import { DOMParser, type Document, type Element } from '@xmldom/xmldom';

export const DAV = 'DAV:';
export const CALDAV = 'urn:ietf:params:xml:ns:caldav';
export const APPLE = 'http://apple.com/ns/ical/';

const DELAI = 60_000;
const REDIRECTIONS = 5;

// `statut` : 0 quand le serveur n'a pas répondu.
export class DavError extends Error {
  constructor(
    message: string,
    readonly statut: number,
    // La condition que le serveur dit non remplie, comme « valid-sync-token ».
    readonly condition: string | null = null,
  ) {
    super(message);
  }
}

export type FetchDav = (url: string, init: RequestInit) => Promise<Response>;
export type CompteDav = { url: string; identifiant: string; motDePasse: string };
export type ReponseDav = {
  href: string;
  // Le statut de la ressource elle-même, quand le serveur ne donne pas ses propriétés.
  statut: number | null;
  prop: (ns: string, nom: string) => Element | null;
};

export const enfants = (e: Element | Document | null): Element[] =>
  e ? ([...e.childNodes].filter((n) => n.nodeType === 1) as Element[]) : [];
export const enfant = (e: Element | null, ns: string, nom: string): Element | null =>
  enfants(e).find((x) => x.namespaceURI === ns && x.localName === nom) ?? null;
export const texte = (e: Element | null): string | null => e?.textContent?.trim() || null;
export const hrefDe = (e: Element | null): string | null => texte(enfant(e, DAV, 'href'));

function lireXml(brut: string): Document {
  try {
    // Un document abîmé doit échouer, pas rendre la moitié d'une liste.
    return new DOMParser({
      onError: (niveau, message) => {
        if (niveau !== 'warning') throw new Error(message);
      },
    }).parseFromString(brut, 'text/xml');
  } catch {
    throw new DavError('Infomaniak a donné une réponse illisible.', 0);
  }
}

const statutDe = (e: Element | null): number | null => {
  const n = Number(/^HTTP\/\S+\s+(\d{3})/.exec(texte(e) ?? '')?.[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
};

function conditionDe(brut: string): string | null {
  try {
    const racine = lireXml(brut).documentElement;
    return racine?.localName === 'error'
      ? (enfants(racine).find((e) => [DAV, CALDAV].includes(e.namespaceURI ?? ''))?.localName ??
          null)
      : null;
  } catch {
    return null;
  }
}

const estLocal = (hote: string) => hote === 'localhost' || hote === '127.0.0.1';

export function clientDav(
  { url, identifiant, motDePasse }: CompteDav,
  appeler: FetchDav = (u, init) => fetch(u, init),
) {
  const base = new URL(url);
  const autorisation = `Basic ${Buffer.from(`${identifiant}:${motDePasse}`).toString('base64')}`;

  // Le mot de passe part avec chaque demande : jamais vers un autre serveur, ni en clair.
  function adresse(chemin: string, depuis: URL = base): URL {
    const cible = new URL(chemin, depuis);
    if (cible.origin !== base.origin || (cible.protocol !== 'https:' && !estLocal(cible.hostname)))
      throw new DavError('Infomaniak renvoie vers un autre serveur : l’OS s’arrête là.', 0);
    return cible;
  }

  async function demander(
    methode: string,
    chemin: string,
    { corps, entetes = {} }: { corps?: string; entetes?: Record<string, string> } = {},
  ): Promise<{ statut: number; texte: string; entetes: Headers; url: URL }> {
    let cible = adresse(chemin);
    for (let n = 0; n <= REDIRECTIONS; n += 1) {
      let r: Response;
      try {
        r = await appeler(cible.toString(), {
          method: methode,
          redirect: 'manual',
          headers: { authorization: autorisation, ...entetes },
          ...(corps === undefined ? {} : { body: corps }),
          signal: AbortSignal.timeout(DELAI),
        });
      } catch {
        throw new DavError('L’agenda d’Infomaniak ne répond pas.', 0);
      }
      const suite = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
      if (suite) {
        await r.body?.cancel();
        cible = adresse(suite, cible);
        continue;
      }
      const lu = await r.text().catch(() => {
        throw new DavError('L’agenda d’Infomaniak ne répond pas.', 0);
      });
      if (r.status === 401)
        throw new DavError(
          'Infomaniak refuse cet identifiant ou ce mot de passe d’application.',
          401,
        );
      if (!r.ok)
        throw new DavError(
          `L’agenda d’Infomaniak a refusé la demande (${r.status}).`,
          r.status,
          conditionDe(lu),
        );
      return { statut: r.status, texte: lu, entetes: r.headers, url: cible };
    }
    throw new DavError('Infomaniak renvoie sans fin d’une adresse à l’autre.', 0);
  }

  async function lister(
    methode: 'PROPFIND' | 'REPORT',
    chemin: string,
    corps: string,
    profondeur: '0' | '1',
  ): Promise<{ reponses: ReponseDav[]; repere: string | null; chemin: string }> {
    const r = await demander(methode, chemin, {
      corps: `<?xml version="1.0" encoding="utf-8"?>${corps}`,
      entetes: { depth: profondeur, 'content-type': 'application/xml; charset=utf-8' },
    });
    const racine = lireXml(r.texte).documentElement;
    if (r.statut !== 207 || racine?.localName !== 'multistatus')
      throw new DavError('Infomaniak a donné une réponse illisible.', 0);
    const reponses = enfants(racine).flatMap((e): ReponseDav[] => {
      const href = e.localName === 'response' ? hrefDe(e) : null;
      if (!href) return [];
      const donnees = enfants(e)
        .filter((p) => p.localName === 'propstat')
        .filter((p) => (statutDe(enfant(p, DAV, 'status')) ?? 200) < 300)
        .map((p) => enfant(p, DAV, 'prop'));
      return [
        {
          href: adresse(href, r.url).pathname,
          statut: statutDe(enfant(e, DAV, 'status')),
          prop: (ns, nom) =>
            donnees.reduce<Element | null>((v, d) => v ?? enfant(d, ns, nom), null),
        },
      ];
    });
    return {
      reponses,
      repere: texte(enfant(racine, DAV, 'sync-token')),
      chemin: r.url.pathname,
    };
  }

  return { demander, lister, adresse: (chemin: string) => adresse(chemin).pathname };
}
export type ClientDav = ReturnType<typeof clientDav>;
