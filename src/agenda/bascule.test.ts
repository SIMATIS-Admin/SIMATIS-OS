import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import { manquants, passageVers } from './bascule.js';
import { passageAgenda } from './copie.js';
import { DavError } from './dav.js';
import { lireEvenements, listerAgendas } from './lecture.js';
import { agendas } from './schema.js';
import type { EvenementLu } from './types.js';

const MAINTENANT = new Date('2027-01-10T08:00:00Z');
const plusTard = (minutes: number) => new Date(MAINTENANT.getTime() + minutes * 60_000);
const jour = (n: number, heure = 9) => new Date(Date.UTC(2027, 0, n, heure));
const [PRINCIPAL, COPIE, PERSO] = ['/c/AB1/un/', '/c/AB1/copie/', '/c/AB1/perso/'];

describe('Passer de Google à Infomaniak', () => {
  let t: TestApp;
  let siege: Instance;
  let mandat: Instance;
  let g: ReturnType<typeof fausseSource>;
  let k: ReturnType<typeof fausseSource>;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2], i = siege) =>
    withInstance(t.app.db, i.id, fn);
  const passer = (
    f: typeof g,
    quand = MAINTENANT,
    i = siege,
    plus: { suivis?: string[]; confirme?: boolean } = {},
  ) =>
    passageAgenda(t.app.db, i, f.source, {
      maintenant: quand,
      suivis: ['moi@exemple.example'],
      ...plus,
    });
  const attente = (i = siege, vers: 'google' | 'infomaniak' = 'infomaniak') =>
    dans((tx) => passageVers(tx, vers, MAINTENANT), i);
  const cocher = (cle: string, suivi: boolean) =>
    t.owner.db.update(agendas).set({ suivi }).where(eq(agendas.cle, cle));
  const lire = (i = siege) =>
    dans(
      (tx) =>
        lireEvenements(tx, { du: jour(1, 0), au: jour(31, 0), agendas: 'suivis', pilote: true }),
      i,
    );
  const vus = (i = siege) => dans(listerAgendas, i);
  const chezGoogle = (...e: EvenementLu[]) =>
    g.contenu.set('moi@exemple.example', { evenements: e });
  // L'import n'emporte ni les invités, ni la réponse, ni la marque de l'OS.
  const importe = (e: EvenementLu, plus: Partial<EvenementLu> = {}): EvenementLu => ({
    ...e,
    cle: `${COPIE}${e.cle}.ics`,
    organisateur: null,
    invites: [],
    maReponse: null,
    idOs: null,
    lien: null,
    ...plus,
  });

  const reunion = evenementFictif('g1', {
    organisateur: 'zoe@acme.example',
    invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé', reponse: 'oui' }],
    maReponse: 'oui',
  });
  const refusee = evenementFictif('g2', { debut: jour(13), maReponse: 'non' });
  const occurrence = evenementFictif('g3', {
    debut: jour(14),
    uid: 'serie@acme.example',
    occurrence: '2027-01-14T09:00:00.000Z',
  });
  const deLOs = evenementFictif('g4', { debut: jour(15), idOs: 'os:1' });

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.db.delete(agendas);
    await t.owner.db.delete(rendezVous);
    g = fausseSource();
    g.etat.agendas = [
      agendaFictif('moi@exemple.example', { nom: 'Marc', principal: true }),
      agendaFictif('equipe', { nom: 'Équipe' }),
      agendaFictif('perso', { nom: 'Perso' }),
    ];
    chezGoogle(reunion, refusee, occurrence, deLOs);
    k = fausseSource('infomaniak');
    k.etat.agendas = [
      agendaFictif(PRINCIPAL, { nom: 'Mon agenda', principal: true }),
      agendaFictif(COPIE, { nom: 'Copie Google' }),
      agendaFictif(PERSO, { nom: 'Perso' }),
    ];
    k.contenu.set(COPIE, {
      evenements: [reunion, refusee, occurrence, deLOs].map((e) => importe(e)),
    });
  });

  it('chaque rendez-vous garde son identifiant, ses invités et la réponse de Marc', async () => {
    await passer(g);
    const avant = await lire();
    expect(avant.map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    await passer(k, plusTard(5));
    // Et les relevés suivants n'y reviennent pas.
    for (const minutes of [5, 10]) {
      await passer(k, plusTard(minutes));
      const apres = await lire();
      expect(apres.map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
      expect(apres[0]?.participants).toEqual(['zoe@acme.example']);
    }
  });

  it('identifiant changé par l’import : même titre et mêmes heures suffisent', async () => {
    const double = [
      evenementFictif('d1', { debut: jour(16), titre: 'Deux fois' }),
      evenementFictif('d2', { debut: jour(16), titre: 'Deux fois' }),
    ];
    chezGoogle(reunion, deLOs, ...double);
    await passer(g);
    k.contenu.set(COPIE, {
      evenements: [
        importe(reunion, { uid: 'neuf-1' }),
        importe(deLOs, { uid: 'neuf-2' }),
        importe(double[0]!, { uid: 'neuf-3' }),
        importe(double[1]!, { uid: 'neuf-4' }),
      ],
    });
    await passer(k, plusTard(5));
    const apres = await lire();
    expect(apres.slice(0, 2).map((e) => e.id)).toEqual(['g1', 'os:1']);
    expect(apres[0]?.participants).toEqual(['zoe@acme.example']);
    // Deux événements jumeaux ne prennent pas le même identifiant.
    expect(new Set(apres.map((e) => e.id)).size).toBe(4);
    // Déplacé ensuite sur le téléphone, il garde l'identifiant repris.
    k.contenu.set(COPIE, { evenements: [importe(reunion, { uid: 'neuf-1', debut: jour(20) })] });
    await passer(k, plusTard(10));
    expect((await lire()).map((e) => [e.id, e.debut])).toEqual([['g1', jour(20)]]);
  });

  it('les agendas : le principal compte, celui qui porte les rendez-vous aussi, les choix suivent', async () => {
    await passer(g);
    await dans((tx) =>
      tx
        .update(agendas)
        .set({ affiche: false, couleurChoisie: '#c0392b', nomChoisi: 'À moi' })
        .where(and(eq(agendas.instanceId, siege.id), eq(agendas.cle, 'perso'))),
    );
    await passer(k, plusTard(5));
    expect((await vus()).map((a) => [a.nom, a.suivi, a.affiche, a.couleur])).toEqual([
      // Le principal garde la couleur de l'OS, pas celle du fournisseur.
      ['Mon agenda', true, true, null],
      ['À moi', false, false, '#c0392b'],
      ['Copie Google', true, true, '#1f3a68'],
    ]);
    // Marc décoche la copie : le relevé suivant ne la recoche pas.
    await dans((tx) => tx.update(agendas).set({ suivi: false }).where(eq(agendas.cle, COPIE)));
    await passer(k, plusTard(10));
    expect((await vus()).filter((a) => a.suivi).map((a) => a.nom)).toEqual(['Mon agenda']);
  });

  it('coupure au milieu : Google sert encore, le passage suivant finit', async () => {
    await passer(g);
    k.contenu.set(PRINCIPAL, new DavError('Infomaniak 503', 503));
    await passer(k, plusTard(5));
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    expect(await attente()).toEqual({
      vers: 'infomaniak',
      restants: ['Mon agenda'],
      total: 3,
      repris: 3,
    });
    const restants = async () =>
      (
        await dans((tx) =>
          tx
            .select({ fournisseur: agendas.fournisseur })
            .from(agendas)
            .where(and(eq(agendas.instanceId, siege.id), isNull(agendas.supprimeLe))),
        )
      ).map((a) => a.fournisseur);
    expect(await restants()).toContain('google');
    k.contenu.set(PRINCIPAL, { evenements: [] });
    await passer(k, plusTard(10));
    expect(new Set(await restants())).toEqual(new Set(['infomaniak']));
    expect(await attente()).toBeNull();
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
  });

  it('ce qui n’a pas été recopié est annoncé, et sa fiche reste', async () => {
    const oublie = evenementFictif('g5', { debut: jour(21), titre: 'Ajouté depuis' });
    const passe = evenementFictif('g6', { debut: jour(5), titre: 'Déjà passé' });
    chezGoogle(reunion, oublie, passe);
    await passer(g);
    expect(await dans((tx) => manquants(tx, MAINTENANT))).toMatchObject({ n: 0, premiers: [] });
    await dans((tx) =>
      tx.insert(rendezVous).values({
        instanceId: siege.id,
        eventId: 'g5',
        titre: 'Ajouté depuis',
        debut: jour(21),
        fin: jour(21, 10),
        statut: 'rdv',
      }),
    );
    k.contenu.set(COPIE, { evenements: [importe(reunion)] });
    await passer(k, plusTard(5));
    expect(await dans((tx) => manquants(tx, MAINTENANT))).toEqual({
      de: 'google',
      n: 1,
      premiers: [{ titre: 'Ajouté depuis', debut: jour(21) }],
    });
    expect(await t.owner.db.$count(rendezVous)).toBe(1);
    // Recopié, puis supprimé exprès chez Infomaniak : il ne manque plus.
    k.contenu.set(COPIE, { evenements: [importe(reunion), importe(oublie)] });
    await passer(k, plusTard(10));
    k.contenu.set(COPIE, { evenements: [importe(reunion)] });
    await passer(k, plusTard(15));
    expect((await dans((tx) => manquants(tx, MAINTENANT))).n).toBe(0);
  });

  it('un rendez-vous de l’OS supprimé ensuite sur le téléphone est bien retiré', async () => {
    await dans((tx) =>
      tx.insert(rendezVous).values({
        instanceId: siege.id,
        eventId: 'os:1',
        titre: 'Point g4',
        debut: jour(15),
        fin: jour(15, 10),
        statut: 'rdv',
      }),
    );
    await passer(g);
    await passer(k, plusTard(5));
    k.contenu.set(COPIE, { evenements: [importe(reunion)] });
    await passer(k, plusTard(10));
    expect((await t.owner.db.select().from(rendezVous))[0]?.statut).toBe('ignore');
  });

  it('retour à Google : ses agendas, ses choix et ses identifiants', async () => {
    await passer(g);
    await passer(k, plusTard(5));
    chezGoogle(reunion, occurrence);
    await passer(g, plusTard(10));
    expect((await vus()).map((a) => [a.nom, a.suivi])).toEqual([
      ['Marc', true],
      ['Équipe', false],
      ['Perso', false],
    ]);
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3']);
  });

  it('retour à Google : dit ce qui n’a été noté que chez Infomaniak', async () => {
    await passer(g);
    await passer(k, plusTard(5));
    const neuf = importe(evenementFictif('neuf', { debut: jour(22), titre: 'Noté depuis' }));
    k.contenu.set(COPIE, { evenements: [reunion, occurrence, deLOs].map((e) => importe(e)) });
    k.contenu.set(PRINCIPAL, { evenements: [neuf] });
    await passer(k, plusTard(10));
    await passer(g, plusTard(15));
    expect(await dans((tx) => manquants(tx, MAINTENANT))).toEqual({
      de: 'infomaniak',
      n: 1,
      premiers: [{ titre: 'Noté depuis', debut: jour(22) }],
    });
  });

  it('un agenda qui ne se lit jamais ne retient pas le passage', async () => {
    await passer(g);
    k.etat.agendas.push(agendaFictif('/c/partage/', { nom: 'Partagé', aMoi: false }));
    k.contenu.set('/c/partage/', new DavError('Infomaniak 403', 403));
    await passer(k, plusTard(5));
    // Ce qui change ensuite sur le téléphone se voit.
    k.contenu.set(COPIE, { evenements: [importe(reunion, { debut: jour(18) })] });
    await passer(k, plusTard(10));
    expect((await lire()).map((e) => [e.id, e.debut])).toEqual([['g1', jour(18)]]);
    expect((await vus()).map((a) => a.nom)).not.toContain('Marc');
  });

  it('un agenda coché jamais lu retient le passage, jusqu’à ce que Marc le décoche', async () => {
    await cocherPerso();
    k.contenu.set(PERSO, new DavError('Infomaniak 404', 404));
    await passer(k, plusTard(5));
    expect(await attente()).toMatchObject({ restants: ['Perso'] });
    await cocher(PERSO, false);
    await passer(k, plusTard(10));
    expect(await attente()).toBeNull();
  });
  const cocherPerso = async () => {
    await passer(g);
    await cocher('perso', true);
  };

  it('Infomaniak presque vide : Google reste, jusqu’à ce que Marc confirme', async () => {
    await passer(g);
    k.contenu.set(COPIE, { evenements: [importe(reunion)] });
    for (const minutes of [5, 10]) await passer(k, plusTard(minutes));
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    expect(await attente()).toEqual({ vers: 'infomaniak', restants: [], total: 3, repris: 1 });
    expect((await dans((tx) => manquants(tx, MAINTENANT))).n).toBe(0);
    await passer(k, plusTard(15), siege, { confirme: true });
    expect(await attente()).toBeNull();
    expect((await lire()).map((e) => e.id)).toEqual(['g1']);
    expect((await dans((tx) => manquants(tx, MAINTENANT))).n).toBe(2);
  });

  it('copie refaite sous une autre adresse : elle prend la suite', async () => {
    await passer(g);
    await passer(k, plusTard(5));
    const [refaite, equipe] = ['/c/AB1/copie-2/', '/c/zoe/'];
    const memes = { evenements: [reunion, occurrence, deLOs].map((e) => importe(e)) };
    k.etat.agendas = [
      ...k.etat.agendas.filter((a) => a.cle !== COPIE),
      agendaFictif(refaite, { nom: 'Copie Google' }),
      // Zoé est invitée aux mêmes rendez-vous : son agenda ne devient pas celui de Marc.
      agendaFictif(equipe, { nom: 'Zoé', aMoi: false }),
    ];
    k.contenu.set(equipe, memes);
    k.contenu.set(refaite, new DavError('Infomaniak 503', 503));
    await passer(k, plusTard(10));
    // En attendant, l'OS ne dit pas que tout va bien.
    expect((await dans((tx) => manquants(tx, MAINTENANT))).n).toBe(3);
    k.contenu.set(refaite, memes);
    await passer(k, plusTard(15));
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    expect((await vus()).filter((a) => a.suivi).map((a) => a.nom)).toEqual([
      'Mon agenda',
      'Copie Google',
    ]);
    expect((await dans((tx) => manquants(tx, MAINTENANT))).n).toBe(0);
  });

  it('ancien agenda supprimé après la nouvelle copie : elle prend la suite aussi', async () => {
    await passer(g);
    await passer(k, plusTard(5));
    const refaite = '/c/AB1/copie-2/';
    k.contenu.set(refaite, { evenements: [reunion, occurrence, deLOs].map((e) => importe(e)) });
    k.etat.agendas.push(agendaFictif(refaite, { nom: 'Copie Google 2' }));
    await passer(k, plusTard(10));
    // Les mêmes rendez-vous comptent déjà par l'autre : rien de plus à cocher.
    expect((await vus()).filter((a) => a.suivi).map((a) => a.nom)).not.toContain('Copie Google 2');
    k.etat.agendas = k.etat.agendas.filter((a) => a.cle !== COPIE);
    await passer(k, plusTard(15));
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
  });

  it('retour à Google : un agenda déjà lu autrefois est à relire avant de finir', async () => {
    await passer(g);
    await passer(k, plusTard(5));
    g.contenu.set('moi@exemple.example', new GoogleError('Google 503', 503));
    await passer(g, plusTard(10));
    expect(await attente(siege, 'google')).toMatchObject({ vers: 'google', restants: ['Marc'] });
  });

  it('mandat : l’agenda qui porte les rendez-vous est à cocher, Google sert en attendant', async () => {
    await passer(g, MAINTENANT, mandat);
    await passer(k, plusTard(5), mandat);
    expect(k.demandes.map((d) => d.agenda)).toEqual([PRINCIPAL]);
    expect((await lire(mandat)).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    expect(await attente(mandat)).toMatchObject({ total: 3, repris: 0 });
    await cocher(COPIE, true);
    await passer(k, plusTard(10), mandat);
    expect(await attente(mandat)).toBeNull();
    expect((await lire(mandat)).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    expect((await vus(mandat)).filter((a) => a.suivi).map((a) => a.nom)).toEqual([
      'Mon agenda',
      'Copie Google',
    ]);
  });
});
