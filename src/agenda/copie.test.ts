import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import { rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { identifiant, passageAgenda, ranger } from './copie.js';
import { pendantEcriture } from './ecritures.js';
import { lireEvenements } from './lecture.js';
import { agendaEvenements, agendaObjets, agendas } from './schema.js';
import type { LectureAgenda } from './types.js';

const MAINTENANT = new Date('2027-01-10T08:00:00Z');
const plusTard = (minutes: number) => new Date(MAINTENANT.getTime() + minutes * 60_000);
const jour = (n: number, heure = 9) => new Date(Date.UTC(2027, 0, n, heure));

const ics = (...lignes: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Essai//FR',
    'BEGIN:VEVENT',
    'DTSTAMP:20270101T000000Z',
    ...lignes,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

describe('Copie des agendas', () => {
  let t: TestApp;
  let siege: Instance;
  let autre: Instance;
  let f: ReturnType<typeof fausseSource>;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2], i = siege) =>
    withInstance(t.app.db, i.id, fn);
  const passer = (quand = MAINTENANT, source = f.source, suivis = ['primary'], i = siege) =>
    passageAgenda(t.app.db, i, source, { maintenant: quand, suivis });
  const lire = (plus: Partial<Parameters<typeof lireEvenements>[1]> = {}, i = siege) =>
    dans(
      (tx) => lireEvenements(tx, { du: jour(1, 0), au: jour(31, 0), agendas: 'suivis', ...plus }),
      i,
    );
  const titres = async (plus: Partial<Parameters<typeof lireEvenements>[1]> = {}, i = siege) =>
    (await lire(plus, i)).map((e) => e.titre);
  const mesAgendas = (i = siege) =>
    dans((tx) => tx.select().from(agendas).where(eq(agendas.instanceId, i.id)), i);

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const i of [siege, autre])
      await dans((tx) => tx.delete(agendas).where(eq(agendas.instanceId, i.id)), i);
    f = fausseSource();
    f.etat.agendas = [agendaFictif('moi@exemple.example', { principal: true, nom: 'Marc' })];
  });
  const rdv = (eventId: string, debut: Date) => ({
    instanceId: siege.id,
    source: 'os',
    sourceId: eventId,
    eventId,
    titre: 'Point créé',
    debut,
    fin: new Date(debut.getTime() + 3_600_000),
    statut: 'rdv' as const,
  });
  const poser = (...evenements: ReturnType<typeof evenementFictif>[]) =>
    f.contenu.set('moi@exemple.example', { evenements });

  it('première copie, puis changement d’heure et retrait', async () => {
    poser(evenementFictif('a'), evenementFictif('b', { debut: jour(13) }));
    await passer();
    expect(await lire()).toMatchObject([
      {
        id: 'a',
        titre: 'Point a',
        debut: jour(12),
        fin: jour(12, 10),
        participants: [],
        journee: false,
        agenda: 'primary',
        couleur: null,
        lien: null,
        recurrent: false,
        visio: false,
      },
      { id: 'b' },
    ]);
    poser(evenementFictif('a', { debut: jour(14), version: '2' }));
    await passer(plusTard(5));
    expect(await lire()).toMatchObject([{ id: 'a', debut: jour(14) }]);
    // De retour chez le fournisseur : c'est le même.
    poser(evenementFictif('a', { debut: jour(14) }), evenementFictif('b'));
    await passer(plusTard(10));
    expect((await lire()).map((e) => e.id)).toEqual(['b', 'a']);
  });

  it('un événement inchangé n’est pas réécrit', async () => {
    poser(
      evenementFictif('a', {
        invites: [{ adresse: 'lea@acme.example', nom: 'Léa', reponse: 'oui' }],
      }),
    );
    await passer();
    const ecrit = () =>
      dans(
        async (tx) =>
          (await tx.select({ le: agendaEvenements.updatedAt }).from(agendaEvenements))[0]!.le,
      );
    const avant = await ecrit();
    await passer(plusTard(5));
    expect(await ecrit()).toEqual(avant);
  });

  it('une lecture en panne ne retire rien, et le dit pour cet agenda seulement', async () => {
    f.etat.agendas.push(agendaFictif('equipe', { nom: 'Équipe' }));
    poser(evenementFictif('a'));
    f.contenu.set('equipe', { evenements: [evenementFictif('c')] });
    await passer();
    f.contenu.set('moi@exemple.example', new GoogleError('Google Agenda ne répond pas', 503));
    f.contenu.set('equipe', { evenements: [evenementFictif('d')] });
    await passer(plusTard(5));
    expect(await titres({ agendas: 'affiches' })).toEqual(['Point a', 'Point d']);
    const par = Object.fromEntries((await mesAgendas()).map((a) => [a.nom, a]));
    expect(par.Marc).toMatchObject({
      erreur: 'Google Agenda ne répond pas',
      releveLe: MAINTENANT,
    });
    expect(par['Équipe']).toMatchObject({ erreur: null, releveLe: plusTard(5) });
    // Tout est en panne : le passage échoue.
    f.contenu.set('equipe', new GoogleError('Google Agenda ne répond pas', 503));
    await expect(passer(plusTard(10))).rejects.toThrow('Google Agenda ne répond pas');
  });

  it('un agenda revenu vide attend un second avis', async () => {
    poser(
      ...Array.from({ length: 21 }, (_, n) => evenementFictif(`r${n}`, { debut: jour(11, n) })),
    );
    await passer();
    poser();
    await passer(plusTard(5));
    expect(await lire()).toHaveLength(21);
    expect((await mesAgendas())[0]!.erreur).toBe(
      'L’agenda « Marc » est revenu vide : l’OS garde sa copie et vérifie au prochain relevé.',
    );
    await passer(plusTard(10));
    expect(await lire()).toHaveLength(0);
    expect((await mesAgendas())[0]!.erreur).toBeNull();
  });

  it('un agenda revenu vide puis rempli garde tout', async () => {
    const tous = Array.from({ length: 21 }, (_, n) =>
      evenementFictif(`r${n}`, { debut: jour(11, n) }),
    );
    poser(...tous);
    await passer();
    poser();
    await passer(plusTard(5));
    poser(...tous);
    await passer(plusTard(10));
    poser();
    await passer(plusTard(15));
    expect(await lire()).toHaveLength(21);
  });

  const ecrit = (lecture: LectureAgenda, quand: Date) =>
    dans(async (tx) =>
      ranger(tx, (await tx.select().from(agendas))[0]!, lecture, {
        moi: [],
        maintenant: quand,
        reprise: () => undefined,
      }),
    );

  it('un geste de Marc ne touche que son rendez-vous, et pas la date du relevé', async () => {
    poser(evenementFictif('a'), evenementFictif('b'), evenementFictif('c'));
    await passer();
    const deplace = evenementFictif('a', { debut: jour(14) });
    await ecrit({ evenements: [deplace], partiel: true, retires: ['b'] }, plusTard(3));
    expect((await lire()).map((e) => e.id)).toEqual(['c', 'a']);
    expect((await mesAgendas())[0]!.releveLe).toEqual(MAINTENANT);
  });

  it('un relevé commencé avant un geste ne le défait pas', async () => {
    poser(evenementFictif('a'));
    await passer();
    const { id } = (await mesAgendas())[0]!;
    const lente = {
      ...f.source,
      async lire(...demande: Parameters<typeof f.source.lire>) {
        const lue = await f.source.lire(...demande);
        await pendantEcriture(id, () =>
          ecrit(
            { evenements: [evenementFictif('a', { debut: jour(14) })], partiel: true },
            plusTard(5),
          ),
        );
        return lue;
      },
    };
    await passer(plusTard(5), lente);
    expect((await lire())[0]!.debut).toEqual(jour(14));
    // Le suivant, commencé après, fait foi.
    await passer(plusTard(10));
    expect((await lire())[0]!.debut).toEqual(jour(12));
  });

  it('agendas : ajouté, renommé, disparu, revenu', async () => {
    poser(evenementFictif('a'));
    await passer();
    f.etat.agendas = [
      agendaFictif('moi@exemple.example', { principal: true, nom: 'Marc Fictif' }),
      agendaFictif('equipe', { aMoi: false, droits: 'lecture' }),
      agendaFictif('fr.feries', { aMoi: false, droits: 'lecture', genre: 'feries' }),
    ];
    f.contenu.set('equipe', { evenements: [evenementFictif('c')] });
    await dans((tx) => tx.update(agendas).set({ nomChoisi: 'Le mien', affiche: false }));
    await passer(plusTard(5));
    expect(await mesAgendas()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nom: 'Marc Fictif',
          nomChoisi: 'Le mien',
          affiche: false,
          sorte: 'moi',
          suivi: true,
        }),
        expect.objectContaining({ cle: 'equipe', sorte: 'relie', droits: 'lecture', suivi: false }),
        expect.objectContaining({ cle: 'fr.feries', genre: 'feries', suivi: false }),
      ]),
    );
    expect(await titres({ agendas: 'affiches' })).toEqual(['Point c']);
    expect(await titres()).toEqual(['Point a']);
    f.etat.agendas = f.etat.agendas.slice(0, 1);
    await passer(plusTard(10));
    expect(await titres({ agendas: 'affiches' })).toEqual([]);
    f.etat.agendas.push(agendaFictif('equipe', { aMoi: false, droits: 'lecture' }));
    await passer(plusTard(15));
    expect(await titres({ agendas: 'affiches' })).toEqual(['Point c']);
  });

  it('plus aucun agenda annoncé : la copie reste, et c’est une panne', async () => {
    poser(evenementFictif('a'));
    await passer();
    f.etat.agendas = [];
    await expect(passer(plusTard(5))).rejects.toThrow('Aucun agenda');
    expect(await titres()).toEqual(['Point a']);
  });

  it('les agendas choisis dans les réglages sont suivis', async () => {
    f.etat.agendas.push(agendaFictif('equipe'), agendaFictif('perso'));
    await passer(MAINTENANT, f.source, ['primary', 'equipe']);
    const suivis = (await mesAgendas()).filter((a) => a.suivi).map((a) => a.cle);
    expect(suivis.sort()).toEqual(['equipe', 'moi@exemple.example']);
  });

  it('identifiant : celui de Google, celui de l’OS, sinon un identifiant stable', async () => {
    poser(evenementFictif('a'), evenementFictif('b', { debut: jour(13), idOs: 'os:123' }));
    await passer();
    expect((await lire({ pilote: true })).map((e) => e.id)).toEqual(['a', 'os:123']);
    // Le rendez-vous créé dans l'OS y est déjà : sa copie ne s'ajoute pas.
    expect((await lire()).map((e) => e.id)).toEqual(['a']);
    const stable = identifiant('x@acme.example', '2027-01-12T09:00:00.000Z');
    expect(stable).toMatch(/^ev:[\w-]{22}$/);
    expect(identifiant('x@acme.example', '')).not.toBe(stable);
  });

  it('un rendez-vous de l’OS changé puis supprimé sur le téléphone : sa fiche suit', async () => {
    const os = (quand: Date, plus = {}) =>
      evenementFictif('b', { debut: quand, idOs: 'os:tel', titre: 'Point créé', ...plus });
    await dans((tx) =>
      tx
        .insert(rendezVous)
        .values([
          { ...rdv('os:tel', jour(13)), lieu: 'Atelier fictif' },
          { ...rdv('os:tenu', jour(14)), compteRendu: 'Compte rendu fictif' },
          rdv('os:ailleurs', jour(15)),
        ]),
    );
    const fiche = async (id: string) =>
      (await dans((tx) => tx.select().from(rendezVous).where(eq(rendezVous.eventId, id))))[0];
    const tenu = evenementFictif('c', { debut: jour(14), idOs: 'os:tenu', titre: 'Point créé' });
    const autreAgenda = evenementFictif('a');
    poser(autreAgenda, os(jour(13)), tenu);
    await passer();
    poser(autreAgenda, os(jour(20), { titre: 'Point déplacé' }), tenu);
    await passer();
    expect(await fiche('os:tel')).toMatchObject({
      titre: 'Point déplacé',
      debut: jour(20),
      fin: new Date(jour(20).getTime() + 3_600_000),
      // L'agenda n'en dit rien : ce que l'OS savait reste.
      lieu: 'Atelier fictif',
      statut: 'rdv',
    });
    // Occupé sans titre ne remplace pas un titre.
    poser(autreAgenda, os(jour(20), { titre: '' }), tenu);
    await passer();
    expect((await fiche('os:tel'))?.titre).toBe('Point déplacé');

    poser(autreAgenda);
    await passer();
    // Son choix : le classement automatique n'y revient pas.
    expect(await fiche('os:tel')).toMatchObject({ statut: 'ignore', tri: 'manuel' });
    // Il a eu lieu : on en a le compte rendu.
    expect((await fiche('os:tenu'))?.statut).toBe('rdv');
    expect((await fiche('os:ailleurs'))?.statut).toBe('rdv');
    // Marc le reprend : un passage suivant ne revient pas dessus.
    await dans((tx) => tx.update(rendezVous).set({ statut: 'rdv' }));
    await passer(jour(12, 11));
    expect((await fiche('os:tel'))?.statut).toBe('rdv');
  });

  it('un même événement dans deux agendas suivis ne compte qu’une fois, le principal gagne', async () => {
    f.etat.agendas = [
      agendaFictif('equipe'),
      agendaFictif('moi@exemple.example', { principal: true }),
    ];
    const meme = { uid: 'commun@acme.example' };
    f.contenu.set('equipe', {
      evenements: [evenementFictif('e1', { ...meme, titre: 'Vu par l’équipe' })],
    });
    poser(evenementFictif('m1', { ...meme, titre: 'Vu par moi' }));
    await passer(MAINTENANT, f.source, ['primary', 'equipe']);
    const lus = await lire();
    expect(lus).toMatchObject([{ titre: 'Vu par moi', agenda: 'primary' }]);
    // Un seul identifiant pour tout l'OS.
    const ids = await dans((tx) =>
      tx.select({ id: agendaEvenements.eventId }).from(agendaEvenements),
    );
    expect(new Set(ids.map((x) => x.id)).size).toBe(1);
  });

  it('une invitation déclinée ne prend pas le temps du pilote', async () => {
    poser(
      evenementFictif('a', { maReponse: 'non' }),
      evenementFictif('b', { maReponse: 'attente' }),
    );
    await passer();
    expect((await lire({ pilote: true })).map((e) => e.id)).toEqual(['b']);
    expect((await lire()).map((e) => e.id).sort()).toEqual(['a', 'b']);
  });

  it('journée entière, invités et sans titre, comme avant la copie', async () => {
    poser(
      evenementFictif('a', {
        titre: '',
        journee: true,
        debut: new Date('2027-01-11T23:00:00Z'),
        fin: new Date('2027-01-13T23:00:00Z'),
        invites: [{ adresse: 'lea@acme.example', nom: 'Léa', reponse: 'attente' }],
        occurrence: '2027-01-12',
        lienVisio: 'https://visio.example/x',
      }),
    );
    await passer();
    expect(await lire()).toMatchObject([
      {
        titre: '(sans titre)',
        debut: new Date('2027-01-12T00:00:00Z'),
        fin: new Date('2027-01-14T00:00:00Z'),
        participants: ['lea@acme.example'],
        recurrent: true,
        visio: true,
      },
    ]);
  });

  it('chaque espace a sa copie', async () => {
    poser(evenementFictif('a'));
    await passer();
    const g = fausseSource();
    g.etat.agendas = f.etat.agendas;
    g.contenu.set('moi@exemple.example', {
      evenements: [evenementFictif('a', { titre: 'Ailleurs' })],
    });
    await passer(MAINTENANT, g.source, ['primary'], autre);
    expect(await titres()).toEqual(['Point a']);
    expect(await titres({}, autre)).toEqual(['Ailleurs']);
  });

  it('un passé sorti de la période reste dans la copie', async () => {
    const vieux = evenementFictif('v', { debut: new Date('2025-12-07T09:00:00Z') });
    poser(vieux);
    await passer();
    poser();
    // 400 jours avant le 13 janvier 2027 : le 9 décembre 2025.
    await passer(new Date('2027-01-13T08:00:00Z'));
    const lus = await lire({ du: new Date('2025-12-01T00:00:00Z') });
    expect(lus.map((e) => e.id)).toEqual(['v']);
  });

  describe('fichiers dépliés par l’OS', () => {
    beforeEach(() => {
      f = fausseSource('infomaniak');
      f.etat.agendas = [agendaFictif('/cal/marc/', { principal: true })];
    });
    const objets = (
      o: { cle: string; version?: string; ics: string }[],
      plus: { presents?: string[] | null; retires?: string[]; repere?: string } = {},
    ) =>
      f.contenu.set('/cal/marc/', {
        objets: o.map((x) => ({ version: '1', ...x })),
        presents: plus.presents === undefined ? o.map((x) => x.cle) : plus.presents,
        retires: plus.retires ?? [],
        repere: plus.repere ?? 'r1',
      });
    const serie = ics(
      'UID:serie@acme.example',
      'SUMMARY:Point du lundi',
      'DTSTART;TZID=Europe/Paris:20270104T100000',
      'DTEND;TZID=Europe/Paris:20270104T110000',
      'RRULE:FREQ=WEEKLY;COUNT=3',
    );
    const seul = (heure: string) =>
      ics(
        'UID:seul@acme.example',
        'SUMMARY:Visite',
        `DTSTART:20270112T${heure}0000Z`,
        `DTEND:20270112T${heure}3000Z`,
      );

    it('série, repère gardé, puis seuls les changements', async () => {
      objets([
        { cle: 's', ics: serie },
        { cle: 'v', ics: seul('09') },
      ]);
      await passer();
      const lus = await lire();
      expect(lus.map((e) => e.debut.toISOString())).toEqual([
        '2027-01-04T09:00:00.000Z',
        '2027-01-11T09:00:00.000Z',
        '2027-01-12T09:00:00.000Z',
        '2027-01-18T09:00:00.000Z',
      ]);
      const ids = lus.map((e) => e.id);
      expect(ids.every((x) => x.startsWith('ev:'))).toBe(true);
      objets([{ cle: 'v', version: '2', ics: seul('15') }], { presents: null, repere: 'r2' });
      await passer(plusTard(5));
      expect(f.demandes).toMatchObject([
        { repere: null, connus: [] },
        { repere: 'r1', connus: ['s', 'v'] },
      ]);
      const apres = await lire();
      expect(apres.map((e) => e.id)).toEqual(ids);
      expect(apres[2]!.debut.toISOString()).toBe('2027-01-12T15:00:00.000Z');
      // La série raccourcie, l'autre événement supprimé.
      objets([{ cle: 's', version: '2', ics: serie.replace('COUNT=3', 'COUNT=1') }], {
        presents: null,
        retires: ['v'],
        repere: 'r3',
      });
      await passer(plusTard(10));
      expect((await lire()).map((e) => e.id)).toEqual([ids[0]]);
      const reste = await dans((tx) => tx.select({ cle: agendaObjets.cle }).from(agendaObjets));
      expect(reste).toEqual([{ cle: 's' }]);
    });

    it('liste entière : ce qui n’y est plus est retiré, ce qui n’a pas changé reste', async () => {
      objets([
        { cle: 's', ics: serie },
        { cle: 'v', ics: seul('09') },
      ]);
      await passer();
      objets([], { presents: ['s'], repere: 'r9' });
      await passer(plusTard(5));
      expect(await titres()).toEqual(['Point du lundi', 'Point du lundi', 'Point du lundi']);
      expect((await mesAgendas())[0]!.repere).toBe('r9');
    });

    it('un geste de Marc ne touche que son fichier, et pas le repère', async () => {
      objets([
        { cle: 's', ics: serie },
        { cle: 'v', ics: seul('09') },
      ]);
      await passer();
      const vide = { presents: null, repere: null, partiel: true };
      await ecrit(
        { objets: [{ cle: 'v', version: '2', ics: seul('15') }], retires: ['s'], ...vide },
        plusTard(3),
      );
      expect((await lire()).map((e) => e.debut.getUTCHours())).toEqual([15]);
      expect((await mesAgendas())[0]).toMatchObject({ repere: 'r1', releveLe: MAINTENANT });
    });

    it('un fichier illisible garde ce que l’OS en savait', async () => {
      objets([{ cle: 'v', ics: seul('09') }]);
      await passer();
      objets([{ cle: 'v', version: '2', ics: 'abîmé' }], { presents: null });
      await passer(plusTard(5));
      expect(await titres()).toEqual(['Visite']);
    });

    it('le lendemain, une série sans fin s’étend d’un jour sans être relue', async () => {
      const sansFin = serie.replace('RRULE:FREQ=WEEKLY;COUNT=3', 'RRULE:FREQ=DAILY');
      objets([{ cle: 's', ics: sansFin }]);
      await passer();
      const loin = { du: new Date('2028-07-01T00:00:00Z'), au: new Date('2028-08-01T00:00:00Z') };
      const avant = (await lire(loin)).length;
      objets([], { presents: null, repere: 'r2' });
      await passer(new Date('2027-01-12T08:00:00Z'));
      expect((await lire(loin)).length).toBe(avant + 2);
      expect((await lire({ du: jour(4, 0), au: jour(5, 0) })).length).toBe(1);
    });

    it('le même événement, venu de Google, garde son identifiant', async () => {
      const g = fausseSource();
      g.etat.agendas = [agendaFictif('moi@exemple.example', { principal: true })];
      g.contenu.set('moi@exemple.example', {
        evenements: [
          evenementFictif('g1', { uid: 'seul@acme.example' }),
          evenementFictif('g2', {
            uid: 'serie@acme.example',
            occurrence: '2027-01-11T09:00:00.000Z',
          }),
        ],
      });
      await passer(MAINTENANT, g.source);
      objets([
        { cle: 's', ics: serie },
        { cle: 'v', ics: seul('09') },
      ]);
      await passer(plusTard(5));
      const lignes = await dans((tx) =>
        tx
          .select({ id: agendaEvenements.eventId, debut: agendaEvenements.debut })
          .from(agendaEvenements)
          .innerJoin(agendas, eq(agendas.id, agendaEvenements.agendaId))
          .where(and(eq(agendas.fournisseur, 'infomaniak')))
          .orderBy(agendaEvenements.debut),
      );
      expect(lignes.map((l) => l.id)).toEqual([
        expect.stringMatching(/^ev:/),
        'g2',
        'g1',
        expect.stringMatching(/^ev:/),
      ]);
    });
  });
});
