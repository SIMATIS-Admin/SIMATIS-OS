import { GenericContainer, Wait } from 'testcontainers';

const MOT_DE_PASSE = 'secret-fictif';
export const comptes = {
  marc: { identifiant: 'marc', motDePasse: MOT_DE_PASSE, adresse: 'marc@pilote.example' },
  zoe: { identifiant: 'zoe', motDePasse: MOT_DE_PASSE, adresse: 'zoe@pilote.example' },
};
type Qui = keyof typeof comptes;

// Le même moteur que chez Infomaniak (sabre/dav), réglé sans passer par son écran d'installation.
const AMORCE = `<?php
$b = '/var/www/baikal';
file_put_contents("$b/config/baikal.yaml", <<<Y
system:
    configured_version: 0.10.1
    timezone: Europe/Paris
    card_enabled: false
    cal_enabled: true
    dav_auth_type: Basic
    admin_passwordhash: x
    failed_access_message: 'user %u authentication failure for Baikal'
    auth_realm: BaikalDAV
    base_uri: ''
    invite_from: ''
database:
    backend: sqlite
    sqlite_file: $b/Specific/db/db.sqlite
    mysql: false
    encryption_key: essai
Y);
$db = new PDO("sqlite:$b/Specific/db/db.sqlite");
$db->exec(file_get_contents("$b/Core/Resources/Db/SQLite/db.sql"));
foreach (${JSON.stringify(Object.values(comptes).map((c) => [c.identifiant, c.adresse]))} as [$u, $m]) {
  $db->prepare('insert into users (username, digesta1) values (?, ?)')->execute([$u, md5("$u:BaikalDAV:${MOT_DE_PASSE}")]);
  $db->prepare('insert into principals (uri, email, displayname) values (?, ?, ?)')->execute(["principals/$u", $m, ucfirst($u)]);
}
`;

const xml = (corps: string) =>
  `<?xml version="1.0"?>${corps.replace(/^<([\w:-]+)/, '<$1 xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"')}`;

export type TestCaldav = {
  url: string;
  dossier: (qui?: Qui) => string;
  creerAgenda: (
    nom: string,
    plus?: { couleur?: string; sortes?: string[]; qui?: Qui },
  ) => Promise<string>;
  // Ce que Marc fait depuis son téléphone.
  deposer: (chemin: string, ics: string, qui?: Qui) => Promise<void>;
  retirer: (chemin: string) => Promise<void>;
  lire: (chemin: string, qui?: Qui) => Promise<string>;
  partager: (chemin: string, qui: Qui, droit: 'read' | 'read-write') => Promise<void>;
  stop: () => Promise<void>;
};

export async function startCaldav(): Promise<TestCaldav> {
  const container = await new GenericContainer('ckulka/baikal:0.10.1-apache')
    .withExposedPorts(80)
    .withCopyContentToContainer([{ content: AMORCE, target: '/amorce.php', mode: 0o644 }])
    .withWaitStrategy(Wait.forHttp('/', 80).forStatusCodeMatching((s) => s < 500))
    .start();
  const pret = await container.exec(['php', '/amorce.php'], { user: 'www-data' });
  if (pret.exitCode !== 0 || pret.output.trim()) throw new Error(pret.output);
  const url = `http://${container.getHost()}:${container.getMappedPort(80)}/dav.php/`;
  const dossier = (qui: Qui = 'marc') => `/dav.php/calendars/${qui}/`;

  async function demander(
    methode: string,
    chemin: string,
    { qui = 'marc', type, corps }: { qui?: Qui; type?: string; corps?: string } = {},
  ): Promise<string> {
    const { identifiant, motDePasse } = comptes[qui];
    const r = await fetch(new URL(chemin, url), {
      method: methode,
      headers: {
        authorization: `Basic ${Buffer.from(`${identifiant}:${motDePasse}`).toString('base64')}`,
        ...(type ? { 'content-type': type } : {}),
      },
      ...(corps === undefined ? {} : { body: corps }),
    });
    const lu = await r.text();
    if (!r.ok) throw new Error(`${methode} ${chemin} : ${r.status} ${lu}`);
    return lu;
  }

  return {
    url,
    dossier,
    async creerAgenda(nom, { couleur, sortes, qui = 'marc' } = {}) {
      const chemin = `${dossier(qui)}${nom.toLowerCase().replace(/\W/g, '-')}/`;
      await demander('MKCALENDAR', chemin, {
        qui,
        type: 'application/xml',
        corps: xml(
          `<c:mkcalendar><d:set><d:prop><d:displayname>${nom}</d:displayname>${couleur ? `<a:calendar-color>${couleur}</a:calendar-color>` : ''}${sortes ? `<c:supported-calendar-component-set>${sortes.map((s) => `<c:comp name="${s}"/>`).join('')}</c:supported-calendar-component-set>` : ''}</d:prop></d:set></c:mkcalendar>`,
        ),
      });
      return chemin;
    },
    async deposer(chemin, ics, qui) {
      await demander('PUT', chemin, { ...(qui ? { qui } : {}), type: 'text/calendar', corps: ics });
    },
    async retirer(chemin) {
      await demander('DELETE', chemin);
    },
    lire: (chemin, qui) => demander('GET', chemin, qui ? { qui } : {}),
    async partager(chemin, qui, droit) {
      await demander('POST', chemin, {
        qui: 'zoe',
        type: 'application/davsharing+xml',
        corps: xml(
          `<d:share-resource><d:sharee><d:href>mailto:${comptes[qui].adresse}</d:href><d:share-access><d:${droit}/></d:share-access></d:sharee></d:share-resource>`,
        ),
      });
    },
    stop: async () => {
      await container.stop();
    },
  };
}
