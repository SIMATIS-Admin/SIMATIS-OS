import { describe, expect, it } from 'vitest';
import { ActeurNonPartageable, contenuPourActeur, type OuverturePartage } from './partage-vue.js';
import type { PlanComplet } from './service.js';

// Plan fictif : deux chantiers, trois actions, un dirigeant et un membre du client.
// Seuls les champs lus par le filtre comptent ici : le reste d'une ligne de base n'a pas de rôle.
const ligne = (v: object): never => v as never;

const complet = (): PlanComplet => ({
  plan: ligne({
    id: 'p1',
    titre: 'Plan fictif',
    statut: 'actif',
    nature: 'formel',
    demarrage: '2027-01-11',
    notePrivee: 'SECRET-PLAN',
  }),
  phases: [],
  acteurs: [
    ligne({ id: 'a-dir', camp: 'client', libelle: 'Dirigeante', profil: 'dirigeant' }),
    ligne({ id: 'a-mem', camp: 'client', libelle: 'Responsable A', profil: 'membre' }),
    ligne({ id: 'a-sim', camp: 'simatis', libelle: 'Conseiller', profil: null }),
    ligne({ id: 'a-sans', camp: 'client', libelle: 'Sans profil', profil: null }),
  ],
  chantiers: [
    ligne({ id: 'c1', numero: 1, titre: 'Offre', ordre: 0 }),
    ligne({ id: 'c2', numero: 2, titre: 'Prospection', ordre: 1 }),
  ],
  actions: [
    ligne({
      id: 'x1',
      chantierId: 'c1',
      parentId: null,
      ref: '1.1',
      titre: 'Écrire l’offre',
      fin: '2027-02-01',
      statut: 'en_cours',
      avancement: 40,
      continue: false,
      notePrivee: 'SECRET-ACTION',
    }),
    ligne({
      id: 'x2',
      chantierId: 'c2',
      parentId: null,
      ref: '2.1',
      titre: 'Appeler 20 prospects',
      fin: '2027-03-01',
      statut: 'a_venir',
      continue: false,
      notePrivee: null,
    }),
    ligne({
      id: 'x3',
      chantierId: 'c2',
      parentId: 'x2',
      ref: '2.1.1',
      titre: 'Préparer la liste',
      fin: '2027-02-15',
      statut: 'a_venir',
      continue: false,
      notePrivee: null,
    }),
  ],
  responsabilites: [
    ligne({ id: 'r1', actionId: 'x1', acteurId: 'a-mem', role: 'R' }),
    ligne({ id: 'r2', actionId: 'x1', acteurId: 'a-sim', role: 'A' }),
    ligne({ id: 'r3', actionId: 'x2', acteurId: 'a-sim', role: 'R' }),
    ligne({ id: 'r4', actionId: 'x2', acteurId: 'a-mem', role: 'I' }),
  ],
  jalons: [
    ligne({
      id: 'j1',
      date: '2027-02-01',
      libelle: 'Offre validée',
      type: 'jalon',
      actionId: 'x1',
      atteintLe: null,
    }),
    ligne({
      id: 'j2',
      date: '2027-03-01',
      libelle: 'Premier bilan',
      type: 'bilan',
      actionId: null,
      atteintLe: null,
    }),
  ],
});

describe("Plan d'action : contenu partagé avec une personne du client", () => {
  it('ne contient jamais une note privée, quelle que soit la personne', () => {
    for (const acteur of ['a-dir', 'a-mem']) {
      const json = JSON.stringify(contenuPourActeur(complet(), acteur));
      expect(json).not.toContain('SECRET');
      expect(json).not.toContain('notePrivee');
    }
  });

  it('le dirigeant voit tout le plan', () => {
    const c = contenuPourActeur(complet(), 'a-dir');
    expect(c.personne).toEqual({ libelle: 'Dirigeante', profil: 'dirigeant' });
    expect(c.chantiers.map((x) => x.titre)).toEqual(['Offre', 'Prospection']);
    expect(c.actions.map((x) => x.ref)).toEqual(['1.1', '2.1', '2.1.1']);
    expect(c.jalons.map((x) => x.libelle)).toEqual(['Offre validée', 'Premier bilan']);
  });

  it('le membre ne voit que les actions où il a un rôle, leur chantier et leurs jalons', () => {
    const c = contenuPourActeur(complet(), 'a-mem');
    expect(c.actions.map((x) => x.ref)).toEqual(['1.1', '2.1']);
    expect(c.chantiers.map((x) => x.titre)).toEqual(['Offre', 'Prospection']);
    // « Premier bilan » n'est rattaché à aucune action du membre : il ne le voit pas.
    expect(c.jalons.map((x) => x.libelle)).toEqual(['Offre validée']);
  });

  it('une action ne se signale que par son responsable (R)', () => {
    const c = contenuPourActeur(complet(), 'a-mem');
    expect(c.actions.find((x) => x.ref === '1.1')).toMatchObject({
      roles: ['R'],
      signalable: true,
    });
    expect(c.actions.find((x) => x.ref === '2.1')).toMatchObject({
      roles: ['I'],
      signalable: false,
    });
  });

  it('un acteur du camp SIMATIS ou sans profil ne reçoit rien', () => {
    expect(() => contenuPourActeur(complet(), 'a-sim')).toThrow(ActeurNonPartageable);
    expect(() => contenuPourActeur(complet(), 'a-sans')).toThrow(ActeurNonPartageable);
    expect(() => contenuPourActeur(complet(), 'inconnu')).toThrow(ActeurNonPartageable);
  });

  it("n'envoie que les noms des acteurs liés aux actions visibles", () => {
    const c = contenuPourActeur(complet(), 'a-mem');
    expect(c.responsabilites.map((r) => [r.actionId, r.acteur, r.role])).toEqual([
      ['x1', 'Responsable A', 'R'],
      ['x1', 'Conseiller', 'A'],
      ['x2', 'Conseiller', 'R'],
      ['x2', 'Responsable A', 'I'],
    ]);
  });
});

// Les parties que Marc ouvre à un membre, en plus de la sienne : un chantier, une action, les
// indicateurs, l'avancement global ; en aperçu (titre, dates, statut) ou en détail.
describe("Plan d'action : parties ouvertes à un membre", () => {
  const avecChantierEnPlus = (): PlanComplet => {
    const c = complet();
    c.chantiers.push(ligne({ id: 'c3', numero: 3, titre: 'Gestion', ordre: 2 }));
    c.actions.push(
      ligne({
        id: 'x4',
        chantierId: 'c3',
        parentId: null,
        ref: '3.1',
        titre: 'Piloter le budget',
        livrable: 'Tableau budgétaire',
        debut: '2027-01-11',
        fin: '2027-04-01',
        statut: 'en_cours',
        avancement: 60,
        continue: false,
        notePrivee: null,
      }),
      ligne({
        id: 'x5',
        chantierId: 'c3',
        parentId: 'x4',
        ref: '3.1.1',
        titre: 'Relever les dépenses',
        livrable: null,
        fin: '2027-02-01',
        statut: 'faite',
        avancement: 100,
        continue: false,
        notePrivee: null,
      }),
    );
    c.responsabilites.push(ligne({ id: 'r5', actionId: 'x4', acteurId: 'a-sim', role: 'R' }));
    c.jalons.push(
      ligne({
        id: 'j3',
        date: '2027-04-01',
        libelle: 'Budget bouclé',
        type: 'jalon',
        actionId: 'x4',
        atteintLe: null,
      }),
    );
    return c;
  };
  const ouvrir = (...o: OuverturePartage[]) => ({ ouvertures: o });
  const chantier3 = (niveau: 'apercu' | 'detail'): OuverturePartage => ({
    cible: 'chantier',
    cibleId: 'c3',
    niveau,
  });

  it('par défaut, rien de plus que sa partie', () => {
    const c = contenuPourActeur(avecChantierEnPlus(), 'a-mem');
    expect(c.actions.map((x) => x.ref)).toEqual(['1.1', '2.1']);
    expect(c.indicateurs).toEqual([]);
    expect(c.avancementGlobal).toBeUndefined();
  });

  it('un chantier ouvert en aperçu montre titre, dates et statut, sans livrable ni responsables ni sous-actions', () => {
    const c = contenuPourActeur(avecChantierEnPlus(), 'a-mem', ouvrir(chantier3('apercu')));
    const x4 = c.actions.find((x) => x.ref === '3.1');
    expect(x4).toMatchObject({
      titre: 'Piloter le budget',
      fin: '2027-04-01',
      statut: 'en_cours',
      niveau: 'apercu',
      livrable: null,
      avancement: null,
      roles: [],
      signalable: false,
    });
    expect(c.actions.map((x) => x.ref)).not.toContain('3.1.1');
    expect(c.chantiers.map((x) => x.titre)).toContain('Gestion');
    expect(c.responsabilites.some((r) => r.actionId === 'x4')).toBe(false);
    // Le jalon d'une action visible l'est aussi.
    expect(c.jalons.map((j) => j.libelle)).toContain('Budget bouclé');
    expect(JSON.stringify(c)).not.toContain('Tableau budgétaire');
  });

  it('un chantier ouvert en détail montre livrable, avancement, sous-actions et responsables, en lecture seule', () => {
    const c = contenuPourActeur(avecChantierEnPlus(), 'a-mem', ouvrir(chantier3('detail')));
    expect(c.actions.map((x) => x.ref)).toEqual(['1.1', '2.1', '3.1', '3.1.1']);
    const x4 = c.actions.find((x) => x.ref === '3.1')!;
    expect(x4).toMatchObject({
      livrable: 'Tableau budgétaire',
      avancement: 60,
      roles: [],
      signalable: false,
    });
    expect(x4.niveau).toBeUndefined();
    expect(c.responsabilites.some((r) => r.actionId === 'x4')).toBe(true);
  });

  it('une action ouverte seule : elle et rien d’autre de son chantier ; ses sous-actions seulement en détail', () => {
    const apercu = contenuPourActeur(
      avecChantierEnPlus(),
      'a-mem',
      ouvrir({ cible: 'action', cibleId: 'x4', niveau: 'apercu' }),
    );
    expect(apercu.actions.map((x) => x.ref)).toEqual(['1.1', '2.1', '3.1']);
    const detail = contenuPourActeur(
      avecChantierEnPlus(),
      'a-mem',
      ouvrir({ cible: 'action', cibleId: 'x4', niveau: 'detail' }),
    );
    expect(detail.actions.map((x) => x.ref)).toEqual(['1.1', '2.1', '3.1', '3.1.1']);
  });

  it('sur une action où il a un rôle, sa propre partie reste toujours en détail et signalable', () => {
    const c = contenuPourActeur(
      avecChantierEnPlus(),
      'a-mem',
      ouvrir({ cible: 'action', cibleId: 'x1', niveau: 'apercu' }),
    );
    expect(c.actions.find((x) => x.ref === '1.1')).toMatchObject({
      roles: ['R'],
      signalable: true,
      avancement: 40,
    });
    expect(c.actions.find((x) => x.ref === '1.1')?.niveau).toBeUndefined();
  });

  it('plusieurs ouvertures sur la même action : le niveau le plus large l’emporte', () => {
    const c = contenuPourActeur(
      avecChantierEnPlus(),
      'a-mem',
      ouvrir(chantier3('apercu'), { cible: 'action', cibleId: 'x4', niveau: 'detail' }),
    );
    expect(c.actions.find((x) => x.ref === '3.1')?.livrable).toBe('Tableau budgétaire');
  });

  it('les indicateurs et l’avancement global ne viennent qu’avec leur ouverture', () => {
    const indicateurs = [
      { libelle: 'Rendez-vous', unite: 'rdv', derniere: { valeur: 4 }, cible: 10 },
    ] as never;
    const sans = contenuPourActeur(avecChantierEnPlus(), 'a-mem', { indicateurs });
    expect(sans.indicateurs).toEqual([]);
    expect(sans.avancementGlobal).toBeUndefined();
    const avec = contenuPourActeur(avecChantierEnPlus(), 'a-mem', {
      indicateurs,
      ...ouvrir(
        { cible: 'indicateurs', cibleId: null, niveau: 'detail' },
        { cible: 'avancement', cibleId: null, niveau: 'detail' },
      ),
    });
    expect(avec.indicateurs.map((i) => i.libelle)).toEqual(['Rendez-vous']);
    // 5 actions au plan dont 1 sous-action faite : on compte les actions principales (1.1, 2.1, 3.1).
    expect(avec.avancementGlobal).toEqual({ faites: 0, total: 3 });
  });

  it('une ouverture visant un élément absent du plan, ou un dirigeant, ne change rien', () => {
    const c = contenuPourActeur(
      avecChantierEnPlus(),
      'a-mem',
      ouvrir({ cible: 'chantier', cibleId: 'fantome', niveau: 'detail' }),
    );
    expect(c.actions.map((x) => x.ref)).toEqual(['1.1', '2.1']);
    const dir = contenuPourActeur(avecChantierEnPlus(), 'a-dir', ouvrir(chantier3('apercu')));
    expect(dir.actions.every((x) => x.niveau === undefined)).toBe(true);
    expect(dir.avancementGlobal).toEqual({ faites: 0, total: 3 });
  });
});
