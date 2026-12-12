import { describe, expect, it } from 'vitest';
import { ActeurNonPartageable, contenuPourActeur } from './partage-vue.js';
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
