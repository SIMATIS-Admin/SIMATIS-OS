import { zoned } from '../connecteurs/google/creneaux.js';
import {
  CALENDAR,
  CLE_RDV_OS,
  compteAgenda,
  COULEURS_EVENEMENT,
  googleApi,
  type GoogleOptions,
} from '../connecteurs/google/google.js';
import { CALENDAR_EVENTS_SCOPE, GoogleError, scopeAccorde } from '../connecteurs/google/oauth.js';
import type { SyncCtx } from '../connexions/types.js';
import { PARIS } from './fuseau.js';
import { dejaParti, inchange, pasDInvitation, verifierInchange } from './ecriture.js';
import {
  ecrireIcs,
  invitation,
  lireInvitation,
  modifierIcs,
  pourGoogle,
  visioDans,
  type InvitationRecue,
} from './ical.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type AgendaLu,
  type AgendaOuvert,
  type Droits,
  type EvenementLu,
  type Fait,
  type LectureAgenda,
  type Periode,
  type Reponse,
  type SaisieEvenement,
} from './types.js';

type Moment = { dateTime?: string; date?: string; timeZone?: string };
type EvenementGoogle = {
  id?: string;
  iCalUID?: string;
  etag?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  colorId?: string;
  recurringEventId?: string;
  recurrence?: string[];
  sequence?: number;
  originalStartTime?: Moment;
  transparency?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  extendedProperties?: { private?: Record<string, string> };
  organizer?: { email?: string };
  attendees?: {
    email?: string;
    displayName?: string;
    self?: boolean;
    resource?: boolean;
    responseStatus?: string;
  }[];
  reminders?: { useDefault?: boolean; overrides?: { method?: string; minutes?: number }[] };
  start?: Moment;
  end?: Moment;
};

const CHAMPS =
  'nextPageToken,items(id,iCalUID,etag,status,summary,description,location,htmlLink,colorId,recurringEventId,originalStartTime,transparency,hangoutLink,conferenceData(entryPoints(entryPointType,uri)),extendedProperties(private),organizer(email),attendees(email,displayName,self,resource,responseStatus),reminders(overrides),start,end)';

const REPONSES: Record<string, Reponse> = {
  accepted: 'oui',
  declined: 'non',
  tentative: 'peut_etre',
};
const STATUTS: Record<Reponse, string> = {
  oui: 'accepted',
  non: 'declined',
  peut_etre: 'tentative',
  attente: 'needsAction',
};
const DROITS: Record<string, Droits> = {
  owner: 'modification',
  writer: 'modification',
  freeBusyReader: 'occupe',
};

const instantDe = (m: Moment): Date | null =>
  m.dateTime ? new Date(m.dateTime) : m.date ? zoned(m.date, '00:00', PARIS) : null;
const occurrenceDe = (e: EvenementGoogle): string => {
  const prevue = e.recurringEventId ? (e.originalStartTime ?? e.start) : undefined;
  return prevue?.date ?? (prevue?.dateTime ? new Date(prevue.dateTime).toISOString() : '');
};

function lireEvenement(e: EvenementGoogle): EvenementLu[] {
  const [debut, fin] = [instantDe(e.start ?? {}), instantDe(e.end ?? {})];
  if (!e.id || !debut || !fin || e.status === 'cancelled') return [];
  const personnes = (e.attendees ?? []).filter((a) => a.email && !a.resource);
  const moi = personnes.find((a) => a.self);
  const reponse = (r: string | undefined): Reponse => REPONSES[r ?? ''] ?? 'attente';
  return [
    {
      cle: e.id,
      uid: e.iCalUID ?? `${e.recurringEventId ?? e.id}@google.com`,
      occurrence: occurrenceDe(e),
      titre: e.summary ?? '',
      description: e.description ?? null,
      lieu: e.location ?? null,
      debut,
      fin,
      journee: !e.start?.dateTime,
      occupe: e.transparency !== 'transparent',
      organisateur: e.organizer?.email?.toLowerCase() ?? null,
      invites: personnes
        .filter((a) => !a.self)
        .map((a) => ({
          adresse: a.email!.toLowerCase(),
          nom: a.displayName ?? null,
          reponse: reponse(a.responseStatus),
        })),
      maReponse: moi ? reponse(moi.responseStatus) : null,
      lienVisio:
        e.hangoutLink ??
        e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ??
        visioDans(e.location ?? null) ??
        visioDans(e.description ?? null),
      lien: e.htmlLink ?? null,
      couleur: COULEURS_EVENEMENT[e.colorId ?? ''] ?? null,
      // Google déplie la série : sa règle n'est que sur l'événement d'origine.
      regle: null,
      rappelMin: e.reminders?.overrides?.find((r) => r.method === 'popup')?.minutes ?? null,
      idOs: e.extendedProperties?.private?.[CLE_RDV_OS] ?? null,
      version: e.etag ?? '',
    },
  ];
}

const LIGNE_VISIO = /\n*^Visio : https?:\/\/\S+$/m;
const avecVisio = (description: string | null, lien: string | null): string | null => {
  const sans = (description ?? '').replace(LIGNE_VISIO, '');
  return (lien ? `${sans ? `${sans}\n` : ''}Visio : ${lien}` : sans) || null;
};
// Une date ou une heure : l'autre est à effacer.
const entier = (m: Moment) =>
  m.date ? { date: m.date, dateTime: null, timeZone: null } : { ...m, date: null };

// L'événement de Google, dans le format des invitations et des autres agendas.
function enIcs(e: EvenementGoogle, lu: EvenementLu, maintenant = new Date()): string {
  return ecrireIcs(
    lu.uid,
    {
      titre: lu.titre,
      description: lu.description,
      lieu: lu.lieu,
      debut: e.start?.date ?? lu.debut.toISOString(),
      fin: e.end?.date ?? lu.fin.toISOString(),
      journee: lu.journee,
      repetition: null,
      invites: lu.invites,
      rappelMin: lu.rappelMin,
      occupe: lu.occupe,
      lienVisio: lu.lienVisio,
    },
    {
      organisateur: null,
      idOs: lu.idOs,
      maintenant,
      depuis: {
        fuseau: e.start?.timeZone ?? null,
        regles: e.recurrence ?? [],
        occurrence: lu.occurrence,
        numero: e.sequence ?? 0,
      },
    },
  );
}

type Corps = Record<string, unknown>;
// Seulement ce qui change : le reste de l'événement n'est pas touché.
function changements(
  e: EvenementGoogle,
  lu: EvenementLu,
  s: Partial<SaisieEvenement>,
  depuis: string | undefined,
): Corps {
  const corps: Corps = {};
  if (s.titre !== undefined && s.titre !== lu.titre) corps.summary = s.titre;
  if (s.lieu !== undefined && s.lieu !== lu.lieu) corps.location = s.lieu;
  if (s.occupe !== undefined && s.occupe !== lu.occupe)
    corps.transparency = s.occupe ? 'opaque' : 'transparent';
  const visio = s.lienVisio !== undefined && s.lienVisio !== lu.lienVisio;
  const texte = s.description === undefined ? lu.description : s.description;
  const description = visio ? avecVisio(texte, s.lienVisio ?? null) : texte;
  if (description !== lu.description) corps.description = description;
  if (visio && (e.conferenceData ?? e.hangoutLink)) corps.conferenceData = null;
  if (s.rappelMin !== undefined && s.rappelMin !== lu.rappelMin)
    corps.reminders = {
      useDefault: false,
      overrides: [
        ...(e.reminders?.overrides ?? []).filter((r) => r.method !== 'popup'),
        ...(s.rappelMin === null ? [] : [{ method: 'popup', minutes: s.rappelMin }]),
      ],
    };
  if (s.invites) {
    const voulus = new Map(s.invites.map((i) => [i.adresse.trim().toLowerCase(), i.nom]));
    const avant = e.attendees ?? [];
    // Ceux qui restent gardent leur réponse ; les salles et Marc ne se retirent pas d'ici.
    const restent = avant.filter(
      (a) => a.self || a.resource || voulus.has(a.email?.toLowerCase() ?? ''),
    );
    const connus = new Set(restent.map((a) => a.email?.toLowerCase()));
    const neufs = [...voulus].filter(([adresse]) => !connus.has(adresse)).map(invite);
    if (neufs.length > 0 || restent.length < avant.length) corps.attendees = [...restent, ...neufs];
  }
  const { debut, fin, journee, repetition } = s;
  if ((debut !== undefined && fin !== undefined) || repetition !== undefined) {
    const ics = enIcs(e, lu);
    const [avant, apres] = [
      pourGoogle(ics),
      pourGoogle(modifierIcs(ics, 'tout', { debut, fin, journee, repetition }, new Date(), depuis)),
    ];
    const change = (cle: keyof typeof avant) =>
      JSON.stringify(avant[cle]) !== JSON.stringify(apres[cle]);
    if (change('start') || change('end'))
      Object.assign(corps, { start: entier(apres.start), end: entier(apres.end) });
    if (change('recurrence')) corps.recurrence = apres.recurrence;
  }
  return corps;
}
const invite = ([email, nom]: [string, string | null]) => ({
  email,
  ...(nom ? { displayName: nom } : {}),
});
// Une invitation reçue, pour un agenda qui ne la connaît pas.
function aImporter(
  ics: string,
  { uid, organisateur, evenement }: InvitationRecue,
  moi: string[],
  reponse: Reponse,
): Corps {
  const e = evenement!;
  const { start, end, recurrence } = pourGoogle(ics);
  const dite = e.lienVisio && (e.description ?? '').includes(e.lienVisio);
  return {
    iCalUID: uid,
    sequence: Number(/^SEQUENCE:(\d+)/m.exec(ics)?.[1] ?? 0),
    summary: e.titre,
    description: dite ? e.description : avecVisio(e.description, e.lienVisio),
    location: e.lieu,
    start,
    end,
    ...(recurrence.length > 0 ? { recurrence } : {}),
    ...(organisateur ? { organizer: { email: organisateur } } : {}),
    attendees: [
      ...e.invites.map((i) => ({
        ...invite([i.adresse, i.nom]),
        responseStatus: STATUTS[i.reponse],
      })),
      { email: moi[0], responseStatus: STATUTS[reponse] },
    ],
    transparency: e.occupe ? 'opaque' : 'transparent',
  };
}
// Les valeurs d'avant, pour les seuls champs écrits.
const inverse = (e: EvenementGoogle, corps: Corps): Corps =>
  Object.fromEntries(
    Object.keys(corps).map((cle) => {
      const valeur = e[cle as keyof EvenementGoogle];
      return [cle, cle === 'start' || cle === 'end' ? entier(valeur as Moment) : (valeur ?? null)];
    }),
  );

// Ces champs disent-ils encore la même chose ? La réponse d'un invité ne compte pas.
const memes = (a: EvenementGoogle, b: EvenementGoogle, champs: string[]): boolean => {
  const dit = (e: EvenementGoogle, cle: string) => {
    if (cle === 'attendees') return (e.attendees ?? []).map((p) => p.email?.toLowerCase()).sort();
    const valeur = e[cle as keyof EvenementGoogle];
    if (cle !== 'start' && cle !== 'end') return valeur ?? null;
    const m = valeur as Moment | undefined;
    return m?.dateTime ? new Date(m.dateTime).getTime() : (m?.date ?? null);
  };
  return champs.every((c) => JSON.stringify(dit(a, c)) === JSON.stringify(dit(b, c)));
};

const estSerie = (e: EvenementGoogle) => (e.recurrence?.length ?? 0) > 0;
const rendu = (e: EvenementGoogle): LectureAgenda | 'relire' =>
  estSerie(e) ? 'relire' : { evenements: lireEvenement(e), partiel: true };
const parti = (cle: string): LectureAgenda => ({ evenements: [], partiel: true, retires: [cle] });

type AgendaGoogle = {
  id?: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  accessRole?: string;
  backgroundColor?: string;
};
const lireAgenda = (c: AgendaGoogle): AgendaLu[] =>
  c.id
    ? [
        {
          cle: c.id,
          nom: c.summaryOverride ?? c.summary ?? c.id,
          couleur: c.backgroundColor ?? null,
          droits: DROITS[c.accessRole ?? ''] ?? 'lecture',
          principal: c.primary === true,
          aMoi: c.accessRole === 'owner',
          genre: c.id.includes('#holiday@') ? 'feries' : 'simple',
        },
      ]
    : [];

export function sourceGoogle(
  ctx: Pick<SyncCtx, 'secrets' | 'instance'>,
  // `enPlus` : agendas lus par leur identifiant, sans être dans la liste du compte.
  { enPlus = [], ...options }: GoogleOptions & { enPlus?: string[] } = {},
): AgendaOuvert & { regle(agenda: string, cle: string): Promise<string | null> } {
  const api = googleApi(ctx, options);
  async function toutes<T>(chemin: string, params: Record<string, string>): Promise<T[]> {
    const items: T[] = [];
    let suite: string | undefined;
    do {
      const q = new URLSearchParams({ ...params, ...(suite ? { pageToken: suite } : {}) });
      const page = await api.request<{ nextPageToken?: string; items?: T[] }>(
        'GET',
        `${CALENDAR}${chemin}?${q.toString()}`,
      );
      items.push(...(page.items ?? []));
      suite = page.nextPageToken;
    } while (suite);
    return items;
  }

  const verifierDroit = () => {
    if (!scopeAccorde(ctx.secrets.GOOGLE_SCOPE, CALENDAR_EVENTS_SCOPE))
      throw new GesteImpossible(
        'L’OS n’a pas le droit d’écrire dans Google Agenda : reconnectez le compte dans Paramètres > Connexions.',
      );
  };
  // Personne n'est jamais prévenu par Google : Marc décide, et l'OS écrit lui-même.
  const adresseDe = (agenda: string, cle = '', corps: Corps = {}) =>
    `${CALENDAR}/calendars/${encodeURIComponent(agenda)}/events${cle && `/${encodeURIComponent(cle)}`}?${new URLSearchParams(
      {
        sendUpdates: 'none',
        ...('conferenceData' in corps ? { conferenceDataVersion: '1' } : {}),
      },
    ).toString()}`;
  async function lireUn(agenda: string, cle: string): Promise<EvenementGoogle> {
    try {
      const e = await api.request<EvenementGoogle>(
        'GET',
        `${CALENDAR}/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(cle)}`,
      );
      if (e.status !== 'cancelled') return e;
    } catch (erreur) {
      if (!(erreur instanceof GoogleError && [404, 410].includes(erreur.status))) throw erreur;
    }
    throw new ModifieAilleurs();
  }
  async function ecrire(
    methode: 'POST' | 'PATCH' | 'DELETE',
    url: string,
    { corps, version }: { corps?: Corps; version?: string | undefined } = {},
  ): Promise<Response> {
    try {
      return await api.raw(
        methode,
        url,
        { 'content-type': 'application/json', ...(version ? { 'if-match': version } : {}) },
        corps && JSON.stringify(corps),
      );
    } catch (erreur) {
      if (!(erreur instanceof GoogleError)) throw erreur;
      if (version && [404, 410, 412].includes(erreur.status)) throw new ModifieAilleurs();
      if (erreur.status === 403 && !/limit|quota/i.test(erreur.message))
        throw new GesteImpossible(
          'Google n’autorise pas ce changement : seul l’organisateur peut le faire.',
        );
      throw erreur;
    }
  }
  const changer = async (agenda: string, e: EvenementGoogle, corps: Corps, version?: string) =>
    (await (
      await ecrire('PATCH', adresseDe(agenda, e.id, corps), { corps, version })
    ).json()) as EvenementGoogle;
  // Calculée à la demande : elle ne doit pas faire passer pour raté un changement déjà écrit.
  const inviter =
    (e: EvenementGoogle): Fait['invitation'] =>
    (methode, organisateur, invites, envoi) =>
      invitation(enIcs(e, lireEvenement(e)[0]!), {
        ...envoi,
        methode,
        organisateur,
        invites,
        maintenant: new Date(),
      });
  // Annule malgré une version plus récente, si l'événement est redevenu ce que le geste en avait
  // fait : un geste suivant a été annulé avant lui.
  async function revenir<T>(
    agenda: string,
    laisse: EvenementGoogle,
    champs: string[],
    ecriture: (version: string | undefined) => Promise<T>,
  ): Promise<T> {
    try {
      return await ecriture(laisse.etag);
    } catch (erreur) {
      if (!(erreur instanceof ModifieAilleurs)) throw erreur;
      const actuel = await lireUn(agenda, laisse.id!);
      if (!memes(actuel, laisse, champs)) throw erreur;
      return ecriture(actuel.etag);
    }
  }
  // L'événement que Marc regarde, s'il n'a pas bougé, et celui à écrire : lui, ou toute sa série.
  async function viser(
    agenda: string,
    vu: Parameters<AgendaOuvert['modifier']>[1],
    tout: boolean,
    saisie: Partial<SaisieEvenement>,
  ) {
    const e = await lireUn(agenda, vu.cle);
    verifierInchange(vu, lireEvenement(e)[0], saisie);
    return tout && e.recurringEventId ? lireUn(agenda, e.recurringEventId) : e;
  }

  return {
    fournisseur: 'google',
    async creer(agenda, saisie, { id, idOs }) {
      verifierDroit();
      // Google n'accepte pas les tirets.
      const cle = id.replaceAll('-', '');
      const { start, end, recurrence } = pourGoogle(
        ecrireIcs(id, saisie, { organisateur: null, idOs, maintenant: new Date() }),
      );
      const corps = {
        id: cle,
        summary: saisie.titre,
        description: avecVisio(saisie.description, saisie.lienVisio),
        location: saisie.lieu,
        start,
        end,
        ...(recurrence.length > 0 ? { recurrence } : {}),
        attendees: saisie.invites.map((i) => invite([i.adresse.trim().toLowerCase(), i.nom])),
        reminders: {
          useDefault: false,
          overrides:
            saisie.rappelMin === null ? [] : [{ method: 'popup', minutes: saisie.rappelMin }],
        },
        transparency: saisie.occupe ? 'opaque' : 'transparent',
        ...(idOs ? { extendedProperties: { private: { [CLE_RDV_OS]: idOs } } } : {}),
      };
      const e = await ecrire('POST', adresseDe(agenda), { corps }).then(
        (r) => r.json() as Promise<EvenementGoogle>,
        async (erreur: unknown) => {
          if (!(erreur instanceof GoogleError && erreur.status === 409)) throw erreur;
          // Envoyé deux fois : la seconde saisie corrige peut-être la première.
          const deja = await lireUn(agenda, cle);
          const corrige = changements(deja, lireEvenement(deja)[0]!, saisie, undefined);
          return Object.keys(corrige).length > 0 ? changer(agenda, deja, corrige, deja.etag) : deja;
        },
      );
      return {
        uid: lireEvenement(e)[0]!.uid,
        lecture: rendu(e),
        invitation: inviter(e),
        async defaire() {
          const champs = ['summary', 'description', 'location', 'start', 'end', 'attendees'];
          await revenir(agenda, { ...e, id: cle }, [...champs, 'recurrence'], (version) =>
            ecrire('DELETE', adresseDe(agenda, cle), { version }),
          );
          return estSerie(e) ? 'relire' : parti(cle);
        },
      };
    },
    async modifier(agenda, vu, portee, saisie) {
      verifierDroit();
      const e = await viser(agenda, vu, portee === 'tout', saisie);
      const corps = changements(
        e,
        lireEvenement(e)[0]!,
        saisie,
        estSerie(e) && vu.occurrence ? vu.occurrence : undefined,
      );
      const apres = Object.keys(corps).length > 0 ? await changer(agenda, e, corps, e.etag) : e;
      return {
        uid: vu.uid,
        // Une série devenue un seul rendez-vous est à relire aussi.
        lecture: estSerie(e) ? 'relire' : rendu(apres),
        invitation: inviter(apres),
        async defaire() {
          if (apres === e) return rendu(e);
          const remis = await revenir(agenda, apres, Object.keys(corps), (version) =>
            changer(agenda, e, inverse(e, corps), version),
          );
          return estSerie(apres) ? 'relire' : rendu(remis);
        },
      };
    },
    async supprimer(agenda, vu, portee) {
      verifierDroit();
      let e: EvenementGoogle;
      try {
        e = await lireUn(agenda, vu.cle);
      } catch (erreur) {
        if (erreur instanceof ModifieAilleurs) return dejaParti(vu.uid, parti(vu.cle));
        throw erreur;
      }
      verifierInchange(vu, lireEvenement(e)[0]);
      if (portee === 'tout' && e.recurringEventId) e = await lireUn(agenda, e.recurringEventId);
      await ecrire('DELETE', adresseDe(agenda, e.id), { version: e.etag });
      return {
        uid: vu.uid,
        lecture: estSerie(e) ? 'relire' : parti(vu.cle),
        invitation: inviter(e),
        defaire: async () => rendu(await changer(agenda, e, { status: 'confirmed' })),
      };
    },
    async relire(agenda, vu) {
      const e = await viser(agenda, vu, true, {});
      return {
        uid: vu.uid,
        lecture: inchange,
        invitation: inviter(e),
        defaire: () => Promise.resolve(inchange),
      };
    },
    async repondre(agenda, { ics, cle, moi, reponse }) {
      verifierDroit();
      const lue = lireInvitation(ics, moi);
      if (!lue?.evenement) throw new GesteImpossible('Cette invitation ne se lit pas.');
      const { uid, occurrence, evenement } = lue;
      if (!cle) {
        const url = `${CALENDAR}/calendars/${encodeURIComponent(agenda)}/events/import`;
        const corps = aImporter(ics, lue, moi, reponse);
        const e = (await (await ecrire('POST', url, { corps })).json()) as EvenementGoogle;
        return {
          uid,
          lecture: rendu(e),
          invitation: pasDInvitation,
          async defaire() {
            await revenir(agenda, e, ['summary', 'start', 'end'], (version) =>
              ecrire('DELETE', adresseDe(agenda, e.id), { version }),
            );
            return estSerie(e) ? 'relire' : parti(e.id!);
          },
        };
      }
      let e = await lireUn(agenda, cle);
      if (e.recurringEventId && !occurrence) e = await lireUn(agenda, e.recurringEventId);
      const change = (m: Moment | undefined, d: Date) =>
        instantDe(m ?? {})?.getTime() !== d.getTime();
      // L'agenda n'a plus cette date : répondre déplacerait la plus proche.
      const la = occurrenceDe(e) || (e.start?.date ?? instantDe(e.start ?? {})?.toISOString());
      if (occurrence && la !== occurrence && change(e.start, evenement.debut))
        throw new GesteImpossible('Cette date n’est plus dans votre agenda.');
      const avant = e.attendees ?? [];
      const moiLa = avant.find((a) => a.self) ?? { email: moi[0]! };
      const corps: Corps = {
        attendees: [
          ...avant.filter((a) => a !== moiLa),
          { ...moiLa, responseStatus: STATUTS[reponse] },
        ],
      };
      // Une série se décale chez l'organisateur : ses dates ne se récrivent pas d'ici.
      if (!estSerie(e) && (change(e.start, evenement.debut) || change(e.end, evenement.fin))) {
        const { start, end } = pourGoogle(ics);
        Object.assign(corps, { start: entier(start), end: entier(end) });
      }
      const apres = await changer(agenda, e, corps, e.etag);
      return {
        uid,
        lecture: rendu(apres),
        invitation: pasDInvitation,
        async defaire() {
          const remis = await revenir(agenda, apres, Object.keys(corps), (version) =>
            changer(agenda, e, inverse(e, corps), version),
          );
          return rendu(remis);
        },
      };
    },
    // La répétition n'est écrite que sur la série, pas sur ses dates.
    async regle(agenda, cle) {
      const e = await lireUn(agenda, cle);
      const serie = e.recurringEventId ? await lireUn(agenda, e.recurringEventId) : e;
      return serie.recurrence?.find((r) => r.startsWith('RRULE:'))?.slice(6) ?? null;
    },
    adresses: async () => [await compteAgenda(ctx, options)],
    async agendas() {
      const lus = (
        await toutes<AgendaGoogle>('/users/me/calendarList', { maxResults: '250' })
      ).flatMap(lireAgenda);
      for (const id of enPlus) {
        if (id === 'primary' || lus.some((a) => a.cle === id)) continue;
        try {
          const c = await api.request<AgendaGoogle>(
            'GET',
            `${CALENDAR}/calendars/${encodeURIComponent(id)}`,
          );
          lus.push(...lireAgenda({ ...c, id }));
        } catch (erreur) {
          if (!(erreur instanceof GoogleError && [403, 404].includes(erreur.status))) throw erreur;
          // Identifiant inconnu ou accès retiré : sa lecture échouera, et l'écran le dira.
          lus.push(...lireAgenda({ id }));
        }
      }
      return lus;
    },
    // Toute la période à chaque fois : Google ne sait pas donner les seuls changements d'une période.
    async lire(agenda: string, _depuis: unknown, { du, au }: Periode) {
      const items = await toutes<EvenementGoogle>(
        `/calendars/${encodeURIComponent(agenda)}/events`,
        {
          timeMin: du.toISOString(),
          timeMax: au.toISOString(),
          singleEvents: 'true',
          maxResults: '2500',
          fields: CHAMPS,
        },
      );
      return { evenements: items.flatMap(lireEvenement) };
    },
  };
}
