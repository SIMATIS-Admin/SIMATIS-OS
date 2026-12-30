import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { oublierReleves } from '../../test/google-agenda.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { mailBoites, mailRedactionPieces, mailRedactions } from '../messages/schema.js';
import { agendaAJour } from './acces.js';
import { lireFiche } from './ecran.js';
import { empreinte } from './empreinte.js';
import { creerGestes, type Gestes } from './gestes.js';
import { ecrireIcs, lireIcs } from './ical.js';
import { agendaEvenements, agendas } from './schema.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type Invite,
  type Repetition,
  type SaisieEvenement,
} from './types.js';

const MOI = 'moi@exemple.example';
const LEA: Invite = { adresse: 'lea@acme.example', nom: 'Léa Dupont', reponse: 'oui' };
const PAUL: Invite = { adresse: 'paul@acme.example', nom: null, reponse: 'attente' };
const ORIGINE = 'abc123@google.com';
const COPIE = '/cal/copie/importe.ics';
const MEET = 'https://meet.google.com/abc-defg-hij';
const SALLE = 'https://kmeet.infomaniak.com/simatis-fictif';
const H = 3_600_000;
// Toujours à venir, et loin d'un changement d'heure.
const DEBUT = new Date(Math.ceil(Date.now() / H) * H + 7 * 24 * H);
const dans = (heures: number) => new Date(DEBUT.getTime() + heures * H);
const SEMAINE: Repetition = {
  rythme: 'semaine',
  jusquau: dans(24 * 22)
    .toISOString()
    .slice(0, 10),
};

describe('Convertir un ancien rendez-vous de Google', () => {
  let t: TestApp;
  let siege: Instance;
  let f: ReturnType<typeof fausseSource>;
  let g: Gestes;
  const tx = <T>(fn: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, siege.id, fn);
  const acces = () => ({ secretsDir: '/inexistant', ouvrir: () => Promise.resolve(f.source) });
  const lignes = (nom?: string) =>
    tx((x) =>
      x
        .select({ e: agendaEvenements, agenda: agendas.nom })
        .from(agendaEvenements)
        .innerJoin(agendas, eq(agendas.id, agendaEvenements.agendaId))
        .where(and(isNull(agendaEvenements.supprimeLe), isNull(agendas.supprimeLe)))
        .orderBy(agendaEvenements.debut),
    ).then((l) =>
      l.filter(({ agenda }) => !nom || agenda === nom).map(({ e, agenda }) => ({ ...e, agenda })),
    );
  const lire = async (id: string) => (await tx((x) => lireFiche(x, siege, id, 'Marc')))!.fiche;
  const convertir = async (id: string, saisie?: Partial<SaisieEvenement>) => {
    const [e] = await tx((x) =>
      x.select().from(agendaEvenements).where(eq(agendaEvenements.id, id)),
    );
    return g.convertir(siege, id, { version: empreinte(e!), ...(saisie ? { saisie } : {}) });
  };
  const piece = async () => {
    const [p] = await tx((x) => x.select().from(mailRedactionPieces));
    return p!.contenu!.toString().replace(/\r\n /g, '');
  };
  const fichier = () => [...f.fichiers].find(([cle]) => cle.startsWith('/cal/marc/'))?.[1];

  // Un événement importé : une nouvelle identité, et ses invités seulement dans la description.
  // L'ancien agenda, chez Google, n'existe plus que dans la copie de l'OS.
  async function importer({
    invites = [LEA, PAUL],
    organisateur = MOI,
    ...plus
  }: Partial<Omit<SaisieEvenement, 'invites'>> & {
    invites?: Invite[];
    organisateur?: string;
  } = {}) {
    const ics = ecrireIcs(
      'nouvelle-identite',
      {
        titre: 'P - ACME x SIMATIS - Point fictif',
        description: `Ordre du jour\n\nInvités (copie Google) : ${LEA.adresse}, ${PAUL.adresse}`,
        lieu: 'Valence',
        debut: DEBUT.toISOString(),
        fin: dans(1).toISOString(),
        journee: false,
        repetition: SEMAINE,
        rappelMin: 10,
        occupe: true,
        lienVisio: null,
        ...plus,
        invites: [],
      },
      { organisateur: null, idOs: null, maintenant: new Date() },
    );
    const o = { cle: COPIE, version: 'v0', ics };
    f.fichiers.set(COPIE, o);
    f.contenu.set('/cal/copie/', { objets: [o], presents: null, retires: [], repere: 'r2' });
    await agendaAJour(t.app.db, siege, acces(), { force: true });
    const copies = await lignes('Copie Google');
    await tx(async (x) => {
      await x
        .update(agendaEvenements)
        .set({ invites, organisateur: invites.length > 0 ? organisateur : null });
      const [ancien] = await x
        .insert(agendas)
        .values({
          instanceId: siege.id,
          sorte: 'moi',
          fournisseur: 'google',
          cle: 'primary',
          nom: 'Ancien',
          droits: 'modification',
          principal: true,
          supprimeLe: new Date(),
        })
        .returning();
      // La dernière date est née après l'import : Google ne la connaît pas.
      const connues = copies.length > 1 ? copies.slice(0, -1) : copies;
      await x.insert(agendaEvenements).values(
        connues.map((e) => ({
          ...evenementFictif(`g${e.occurrence}`, {
            uid: ORIGINE,
            occurrence: e.occurrence,
            titre: e.titre,
            debut: e.debut,
            organisateur,
            invites,
          }),
          instanceId: siege.id,
          agendaId: ancien!.id,
          eventId: e.eventId,
        })),
      );
    });
    return lignes('Copie Google');
  }

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    siege = { ...siege, config: { ...siege.config, ecrituresReelles: true } };
    await tx(async (x) => {
      await x.insert(contacts).values({
        instanceId: siege.id,
        nom: 'Léa Dupont',
        prenom: 'Léa',
        nomFamille: 'Dupont',
        email: LEA.adresse,
      });
      await x.insert(mailBoites).values({ instanceId: siege.id, adresse: MOI });
    });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const table of [agendas, rendezVous, mailRedactions, connexions])
      await t.owner.db.delete(table);
    await oublierReleves(t.owner.db);
    f = fausseSource('infomaniak');
    f.etat.agendas = [
      agendaFictif('/cal/marc/', { principal: true, nom: 'Marc' }),
      agendaFictif('/cal/copie/', { nom: 'Copie Google' }),
    ];
    const vide = { objets: [], presents: null, retires: [], repere: 'r1' };
    f.contenu.set('/cal/marc/', vide).set('/cal/copie/', vide);
    await tx((x) =>
      configureConnexion(x, { kind: 'agenda', fournisseur: 'infomaniak-agenda', reglages: {} }),
    );
    await agendaAJour(t.app.db, siege, acces());
    g = creerGestes({ db: t.app.db, realWrites: true, ...acces() });
  });

  it('la série passe dans l’agenda de Marc, sous l’identité de Google, avec ses fiches', async () => {
    const avant = await importer();
    expect(avant).toHaveLength(4);
    expect(await lire(avant[1]!.id)).toMatchObject({ aConvertir: true });
    const r = await convertir(avant[1]!.id);
    const apres = await lignes();
    expect(new Set(apres.map((e) => e.agenda))).toEqual(new Set(['Marc']));
    expect(apres.map((e) => e.eventId)).toEqual(avant.map((e) => e.eventId));
    expect(apres.map((e) => e.debut)).toEqual(avant.map((e) => e.debut));
    expect(apres[0]).toMatchObject({
      uid: ORIGINE,
      titre: 'P - ACME x SIMATIS - Point fictif',
      description: 'Ordre du jour',
      lieu: 'Valence',
      rappelMin: 10,
      organisateur: MOI,
      // Léa avait dit oui : sa réponse reste.
      invites: [
        { adresse: LEA.adresse, reponse: 'oui' },
        { adresse: PAUL.adresse, reponse: 'attente' },
      ],
    });
    expect([...f.fichiers.keys()]).toEqual([fichier()!.cle]);
    expect(r).toMatchObject({ id: apres[1]!.id, prevenir: ['Léa Dupont', PAUL.adresse] });
    expect(await lire(r.id!)).toMatchObject({ aConvertir: false });
  });

  it('l’invitation remplace la précédente et redemande une réponse à chacun', async () => {
    const [, deuxieme] = await importer();
    const { jeton } = await convertir(deuxieme!.id);
    await g.prevenir(siege, jeton);
    const ics = await piece();
    expect(ics).toMatch(/^METHOD:REQUEST\r$/m);
    expect(ics.match(/^UID:.*$/gm)!.map((l) => l.trim())).toEqual([`UID:${ORIGINE}`]);
    expect(Number(/^SEQUENCE:(\d+)/m.exec(ics)![1])).toBeGreaterThan(100);
    expect(ics).toMatch(/^RRULE:FREQ=WEEKLY/m);
    expect(ics).toMatch(/^ORGANIZER.*:mailto:moi@exemple\.example\r$/m);
    const gens = ics.match(/^ATTENDEE.*$/gm)!;
    expect(gens).toHaveLength(2);
    for (const l of gens) {
      expect(l).toContain('PARTSTAT=NEEDS-ACTION');
      expect(l).toContain('RSVP=TRUE');
    }
    expect(ics).not.toContain('copie Google');
    const [mail] = await tx((x) => x.select().from(mailRedactions));
    expect(mail!.corps).toContain('notre rendez-vous régulier du');
    expect(mail!.corps).toContain('puis chaque semaine jusqu’au');
    // Dans l'agenda de Marc, Léa vient toujours.
    expect((await lignes())[0]!.invites[0]!.reponse).toBe('oui');
  });

  it('annuler remet l’ancien, et on peut recommencer', async () => {
    const avant = await importer();
    const { jeton } = await convertir(avant[0]!.id);
    await g.annuler(siege, jeton);
    expect([...f.fichiers.keys()]).toEqual([COPIE]);
    const remis = await lignes();
    expect(remis.map((e) => [e.id, e.agenda, e.invites.length])).toEqual(
      avant.map((e) => [e.id, 'Copie Google', 2]),
    );
    const encore = await convertir(avant[0]!.id);
    expect(encore.jeton).not.toBe(jeton);
    expect(new Set((await lignes()).map((e) => e.agenda))).toEqual(new Set(['Marc']));
  });

  it('demandée deux fois, une réponse perdue : une seule conversion et une seule question', async () => {
    const [e] = await importer();
    const version = empreinte(e!);
    const [un, deux] = await Promise.all([
      g.convertir(siege, e!.id, { version }),
      g.convertir(siege, e!.id, { version }),
    ]);
    expect(deux).toEqual(un);
    expect(f.fichiers.size).toBe(1);
    expect(g.questions(siege)).toHaveLength(1);
  });

  it('le compte rendu et la fiche du rendez-vous suivent', async () => {
    const [e] = await importer({ repetition: null });
    await tx((x) =>
      x.insert(rendezVous).values({
        instanceId: siege.id,
        eventId: e!.eventId,
        titre: e!.titre,
        debut: e!.debut,
        fin: e!.fin,
        participants: [],
        compteRendu: 'Déjà écrit.',
        statut: 'rdv',
      }),
    );
    const { id } = await convertir(e!.id);
    expect(await lire(id!)).toMatchObject({ rdvId: e!.eventId, compteRendu: true });
    const fiches = await tx((x) => x.select().from(rendezVous));
    expect(fiches).toMatchObject([{ statut: 'rdv', compteRendu: 'Déjà écrit.' }]);
  });

  it.each([25, 7 * 24])(
    'une série décalée de %i heures garde l’identifiant de chaque date, et son compte rendu',
    async (heures) => {
      const avant = await importer();
      const e = avant[1]!;
      const plus = (d: Date) => new Date(d.getTime() + heures * H);
      await convertir(e.id, {
        debut: plus(e.debut).toISOString(),
        fin: plus(e.fin).toISOString(),
        journee: false,
      });
      const apres = await lignes('Marc');
      const connus = new Map(avant.map((x) => [plus(x.debut).getTime(), x.eventId]));
      expect(apres.length).toBeGreaterThan(1);
      for (const x of apres) expect(x.eventId).toBe(connus.get(x.debut.getTime()));
      // Le relevé suivant n'y change rien.
      await agendaAJour(t.app.db, siege, acces(), { force: true });
      expect((await lignes('Marc')).map((x) => x.eventId)).toEqual(apres.map((x) => x.eventId));
    },
  );

  it('décalée, annulée, puis convertie telle quelle : chaque date retrouve son identifiant', async () => {
    const avant = await importer();
    const e = avant[1]!;
    const plus = (d: Date) => new Date(d.getTime() + 7 * 24 * H).toISOString();
    const { jeton } = await convertir(e.id, {
      debut: plus(e.debut),
      fin: plus(e.fin),
      journee: false,
    });
    await g.annuler(siege, jeton);
    expect((await lignes()).map((x) => x.eventId)).toEqual(avant.map((x) => x.eventId));
    await convertir(e.id);
    expect((await lignes('Marc')).map((x) => x.eventId)).toEqual(avant.map((x) => x.eventId));
  });

  it('redemandée avec d’autres changements : refusée, plutôt que d’annoncer un faux horaire', async () => {
    const [e] = await importer();
    const version = empreinte(e!);
    await g.convertir(siege, e!.id, { version });
    await expect(
      g.convertir(siege, e!.id, { version, saisie: { titre: 'Autre' } }),
    ).rejects.toThrow('déjà converti');
  });

  it('sans invité : rien à annoncer', async () => {
    const [e] = await importer({ invites: [], repetition: null });
    expect(await convertir(e!.id)).toMatchObject({ prevenir: null });
    expect(g.questions(siege)).toEqual([]);
    expect(await lignes()).toMatchObject([{ agenda: 'Marc', invites: [] }]);
  });

  it('avec les retouches de Marc : horaire, invités et salle ; Google Meet s’en va', async () => {
    const bord = '-::~:~::~:~:~:~:~::~:~::-';
    const [, e] = await importer({
      lieu: MEET,
      lienVisio: MEET,
      description: `Ordre du jour\n\n${bord}\nJoin with Google Meet: ${MEET}\n${bord}`,
    });
    const lou = { adresse: 'lou@acme.example', nom: 'Lou' };
    await convertir(e!.id, {
      debut: new Date(e!.debut.getTime() + H).toISOString(),
      fin: new Date(e!.fin.getTime() + H).toISOString(),
      journee: false,
      invites: [{ adresse: LEA.adresse, nom: LEA.nom }, lou],
      lienVisio: SALLE,
    });
    const apres = await lignes();
    expect(apres).toHaveLength(4);
    expect(apres[1]).toMatchObject({
      debut: new Date(e!.debut.getTime() + H),
      lienVisio: SALLE,
      lieu: null,
      description: 'Ordre du jour',
      // L'heure a changé : chacun doit répondre à nouveau.
      invites: [
        { adresse: LEA.adresse, reponse: 'attente' },
        { adresse: lou.adresse, reponse: 'attente' },
      ],
    });
    expect(fichier()!.ics).not.toContain('meet.google.com');
  });

  it('tous les invités retirés : ceux de Google ne reviennent pas', async () => {
    const [e] = await importer({ repetition: null });
    expect(await convertir(e!.id, { invites: [] })).toMatchObject({ prevenir: null });
    expect(await lignes()).toMatchObject([{ invites: [] }]);
  });

  it('la description effacée ne revient pas', async () => {
    const [effacee] = await importer({ repetition: null });
    await convertir(effacee!.id, { description: null });
    expect((await lignes('Marc'))[0]).toMatchObject({ description: null });
    expect(fichier()!.ics).not.toContain('Ordre du jour');
  });

  it('le serveur refuse de retirer l’ancien : rien n’a bougé', async () => {
    const [e] = await importer();
    f.pannes.retrait = 'refus';
    await expect(convertir(e!.id)).rejects.toThrow('Panne fictive');
    expect([...f.fichiers.keys()]).toEqual([COPIE]);
    expect(new Set((await lignes()).map((l) => l.agenda))).toEqual(new Set(['Copie Google']));
    await convertir(e!.id);
    expect(f.fichiers.size).toBe(1);
  });

  it('retiré sans que la réponse arrive : la conversion est faite, rien n’est perdu', async () => {
    const [e] = await importer();
    f.pannes.retrait = 'reponse perdue';
    await convertir(e!.id);
    expect([...f.fichiers.keys()]).toEqual([fichier()!.cle]);
    expect(await lignes()).toHaveLength(4);
  });

  it('changé ailleurs entre-temps : refusé, l’ancien reste', async () => {
    const [e] = await importer();
    const o = f.fichiers.get(COPIE)!;
    f.fichiers.set(COPIE, { ...o, version: 'tel', ics: o.ics.replace('Point fictif', 'Autre') });
    await expect(convertir(e!.id)).rejects.toThrow(ModifieAilleurs);
    expect([...f.fichiers.keys()]).toEqual([COPIE]);
  });

  it('organisé par quelqu’un d’autre, ou passé : ne se convertit pas', async () => {
    const [autre] = await importer({ organisateur: 'zoe@ailleurs.example' });
    expect(await lire(autre!.id)).toMatchObject({ aConvertir: false });
    await expect(convertir(autre!.id)).rejects.toThrow(GesteImpossible);
    await t.owner.db.delete(agendas).where(eq(agendas.nom, 'Ancien'));
    await tx((x) => x.update(agendaEvenements).set({ organisateur: MOI }));
    // Sans trace chez Google, ce n'est pas un ancien rendez-vous.
    expect(await lire(autre!.id)).toMatchObject({ aConvertir: false });
  });

  it('écritures coupées : refusé, et rien ne bouge', async () => {
    const [e] = await importer();
    g = creerGestes({ db: t.app.db, realWrites: false, ...acces() });
    await expect(convertir(e!.id)).rejects.toThrow(/écritures réelles/i);
    expect([...f.fichiers.keys()]).toEqual([COPIE]);
  });

  it('déplacé ou supprimé sans être converti : l’invité voit bouger le sien, pas un second', async () => {
    const [e] = await importer({ repetition: null });
    const d = await g.modifier(siege, e!.id, {
      version: empreinte(e!),
      portee: 'une',
      saisie: { debut: dans(3).toISOString(), fin: dans(4).toISOString(), journee: false },
    });
    await g.prevenir(siege, d.jeton);
    const deplace = await piece();
    expect(deplace).toMatch(new RegExp(`^UID:${ORIGINE}\r$`, 'm'));
    expect(deplace).toMatch(/^SEQUENCE:1\d\d\r$/m);
    expect(fichier()).toBeUndefined();
    await tx((x) => x.delete(mailRedactions));
    const [apres] = await lignes();
    const s = await g.supprimer(siege, e!.id, { version: empreinte(apres!), portee: 'tout' });
    await g.prevenir(siege, s.jeton);
    const annule = await piece();
    expect(annule).toMatch(/^METHOD:CANCEL\r$/m);
    expect(annule).toMatch(new RegExp(`^UID:${ORIGINE}\r$`, 'm'));
  });

  describe('renvoyer l’invitation', () => {
    const renvoyer = async (id: string) => {
      const e = (await lignes()).find((l) => l.id === id)!;
      return g.renvoyer(siege, id, { version: empreinte(e) });
    };

    it('la même, avec toute sa série, sans rien changer dans l’agenda', async () => {
      const [e] = await importer();
      const { id, jeton: conversion } = await convertir(e!.id);
      await g.sansPrevenir(siege, conversion);
      const avant = fichier();
      const { jeton, prevenir } = await renvoyer(id!);
      expect(prevenir).toEqual(['Léa Dupont', PAUL.adresse]);
      await g.prevenir(siege, jeton, { objet: 'Rappel', texte: 'Bonjour,', signatureId: null });
      const ics = await piece();
      expect(ics).toMatch(new RegExp(`^UID:${ORIGINE}\r$`, 'm'));
      expect(ics).toMatch(/^RRULE:FREQ=WEEKLY/m);
      expect(ics.match(/PARTSTAT=NEEDS-ACTION/g)).toHaveLength(2);
      expect(fichier()).toEqual(avant);
      const [mail] = await tx((x) => x.select().from(mailRedactions));
      expect(mail!.corps).toContain('puis chaque semaine jusqu’au');
      await g.annuler(siege, jeton);
      expect(await tx((x) => x.$count(mailRedactions))).toBe(0);
      expect(fichier()).toEqual(avant);
    });

    it('personne à inviter, ou changé entre-temps : refusé', async () => {
      const [e] = await importer({ invites: [], repetition: null });
      const { id } = await convertir(e!.id);
      await expect(renvoyer(id!)).rejects.toThrow('personne à inviter');
      await expect(g.renvoyer(siege, id!, { version: 'ancienne' })).rejects.toThrow(
        ModifieAilleurs,
      );
    });
  });

  it('le fichier repris se relit comme l’ancien, dates retirées comprises', async () => {
    const [, deuxieme, troisieme] = await importer();
    await g.supprimer(siege, troisieme!.id, { version: empreinte(troisieme!), portee: 'une' });
    await convertir(deuxieme!.id);
    const lus = lireIcs(fichier()!.ics, {
      du: dans(-24),
      au: dans(24 * 60),
      moi: [MOI],
      cle: '',
      version: '',
    });
    expect(lus).toHaveLength(3);
    expect(lus.map((e) => e.occurrence)).not.toContain(troisieme!.occurrence);
  });
});
