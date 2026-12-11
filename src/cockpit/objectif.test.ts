import { describe, expect, it } from 'vitest';
import {
  calculerRythme,
  mandatsActifs,
  objectifEffectif,
  OBJECTIF_DEFAUT,
  tauxEffectifs,
  type AffaireRecurrente,
  type ObjectifActivite,
  type TauxEffectif,
} from './objectif.js';

const objectif = (surcharge: Partial<ObjectifActivite> = {}): ObjectifActivite => ({
  ...OBJECTIF_DEFAUT,
  mensuel: 9000,
  panierDefaut: 3000,
  dateCible: '2027-05-10',
  taux: [
    { de: 'contact', valeur: 0.5, origine: 'estime' },
    { de: 'reponse', valeur: 0.5, origine: 'estime' },
    { de: 'rdv', valeur: 0.5, origine: 'saisi' },
    { de: 'proposition', valeur: 0.5, origine: 'saisi' },
  ],
  ...surcharge,
});

const tous = (valeur: number): TauxEffectif[] =>
  (['contact', 'reponse', 'rdv', 'proposition'] as const).map((de) => ({
    de,
    valeur,
    origine: 'saisi' as const,
  }));

describe('OBJECTIF_DEFAUT', () => {
  it('donne les valeurs par défaut', () => {
    expect(OBJECTIF_DEFAUT.dureeMoyenneMois).toBe(12);
    expect(OBJECTIF_DEFAUT.tempsUnitaire).toEqual({ mail: 6, demande: 3, publication: 10 });
    expect(OBJECTIF_DEFAUT.heures).toEqual({ debut: '08:30', fin: '18:00' });
    expect(OBJECTIF_DEFAUT.taux).toEqual([]);
    expect(OBJECTIF_DEFAUT.exceptionnels).toEqual([]);
  });
});

describe('mandatsActifs', () => {
  const affaires: AffaireRecurrente[] = [
    { montant: 3000, debutEngagement: '2026-12-01', dureeEngagementMois: 12 },
    { montant: 2000, debutEngagement: '2025-01-01', dureeEngagementMois: 12 },
  ];

  it('ne retient que les engagements en cours au jour donné', () => {
    expect(mandatsActifs(affaires, '2027-01-10')).toEqual({
      nombre: 1,
      recurrentMensuel: 3000,
      panier: 3000,
    });
  });

  it("l'engagement finit la veille de son anniversaire", () => {
    expect(mandatsActifs(affaires, '2027-11-30').nombre).toBe(1);
    expect(mandatsActifs(affaires, '2027-12-01').nombre).toBe(0);
    expect(mandatsActifs(affaires, '2026-11-30').nombre).toBe(0);
  });

  it('panier = moyenne des mandats actifs', () => {
    const deux = [
      { montant: 3000, debutEngagement: '2026-12-01', dureeEngagementMois: 12 },
      { montant: 2000, debutEngagement: '2026-06-01', dureeEngagementMois: 12 },
    ];
    expect(mandatsActifs(deux, '2027-01-10')).toEqual({
      nombre: 2,
      recurrentMensuel: 5000,
      panier: 2500,
    });
  });

  it('aucun actif : panier null', () => {
    expect(mandatsActifs([], '2027-01-10')).toEqual({
      nombre: 0,
      recurrentMensuel: 0,
      panier: null,
    });
  });

  it('ignore une affaire sans montant ou sans début', () => {
    const incompletes: AffaireRecurrente[] = [
      { montant: null, debutEngagement: '2026-12-01', dureeEngagementMois: 12 },
      { montant: 3000, debutEngagement: null, dureeEngagementMois: 12 },
    ];
    expect(mandatsActifs(incompletes, '2027-01-10').nombre).toBe(0);
  });

  it('un début au 31 reste borné au dernier jour du mois suivant', () => {
    const a = [{ montant: 1000, debutEngagement: '2026-08-31', dureeEngagementMois: 6 }];
    // 31 août + 6 mois = 28 février 2027 (fin exclusive).
    expect(mandatsActifs(a, '2027-02-27').nombre).toBe(1);
    expect(mandatsActifs(a, '2027-02-28').nombre).toBe(0);
  });
});

describe('tauxEffectifs', () => {
  const base = objectif({
    taux: [
      { de: 'contact', valeur: 0.5, origine: 'saisi' },
      { de: 'reponse', valeur: 0.4, origine: 'estime' },
    ],
  });

  it('garde la valeur saisie sous le seuil de 10', () => {
    const t = tauxEffectifs(base, { contact: { depart: 9, arrivee: 3 } });
    expect(t[0]).toEqual({ de: 'contact', valeur: 0.5, origine: 'saisi' });
  });

  it('mesure dès 10 éléments au départ', () => {
    const t = tauxEffectifs(base, { contact: { depart: 12, arrivee: 3 } });
    expect(t[0]).toEqual({ de: 'contact', valeur: 0.25, origine: 'mesure' });
    expect(t[1]).toEqual({ de: 'reponse', valeur: 0.4, origine: 'estime' });
  });

  it("garde la source d'un taux réglé, pas celle d'un taux mesuré", () => {
    const avecSource = objectif({
      taux: [
        { de: 'contact', valeur: 0.5, origine: 'estime', source: 'Étude fictive' },
        { de: 'reponse', valeur: 0.4, origine: 'estime', source: 'Autre étude fictive' },
      ],
    });
    const t = tauxEffectifs(avecSource, { reponse: { depart: 10, arrivee: 5 } });
    expect(t[0]).toEqual({
      de: 'contact',
      valeur: 0.5,
      origine: 'estime',
      source: 'Étude fictive',
    });
    expect(t[1]).toEqual({ de: 'reponse', valeur: 0.5, origine: 'mesure' });
  });

  it('mesure aussi une étape sans taux réglé', () => {
    const t = tauxEffectifs(base, { rdv: { depart: 10, arrivee: 5 } });
    expect(t).toContainEqual({ de: 'rdv', valeur: 0.5, origine: 'mesure' });
  });

  it('plafonne un taux mesuré à 1', () => {
    const t = tauxEffectifs(base, { contact: { depart: 10, arrivee: 14 } });
    expect(t[0]?.valeur).toBe(1);
  });
});

describe('calculerRythme', () => {
  const un = { nombre: 1, recurrentMensuel: 3000, panier: 3000 };

  it('calcule le rythme à rebours', () => {
    const r = calculerRythme(objectif(), un, tous(0.5), '2027-01-10');
    if (r.rythme === null) throw new Error(r.raison);
    expect(r.rythme.mandatsNecessaires).toBe(3);
    expect(r.rythme.manque).toBe(2);
    expect(r.rythme.entretien).toBe(false);
    expect(r.rythme.signaturesParMois).toBeCloseTo(2 / 4 + 1 / 12, 10);
    const signe = ((2 / 4 + 1 / 12) * 12) / 52;
    expect(r.rythme.parSemaine.signe).toBeCloseTo(signe, 10);
    expect(r.rythme.parSemaine.proposition).toBeCloseTo(signe / 0.5, 10);
    expect(r.rythme.parSemaine.contact).toBeCloseTo(signe / 0.5 ** 4, 10);
  });

  it('objectif atteint : niveau d’entretien', () => {
    const trois = { nombre: 3, recurrentMensuel: 9000, panier: 3000 };
    const r = calculerRythme(objectif(), trois, tous(0.5), '2027-01-10');
    if (r.rythme === null) throw new Error(r.raison);
    expect(r.rythme.entretien).toBe(true);
    expect(r.rythme.manque).toBe(0);
    expect(r.rythme.signaturesParMois).toBeCloseTo(3 / 12, 10);
  });

  it('objectif dépassé : pas de manque négatif', () => {
    const quatre = { nombre: 4, recurrentMensuel: 12000, panier: 3000 };
    const r = calculerRythme(objectif(), quatre, tous(0.5), '2027-01-10');
    if (r.rythme === null) throw new Error(r.raison);
    expect(r.rythme.manque).toBe(0);
    expect(r.rythme.entretien).toBe(true);
  });

  it('sans mandat actif, le panier par défaut sert', () => {
    const aucun = { nombre: 0, recurrentMensuel: 0, panier: null };
    const r = calculerRythme(objectif(), aucun, tous(0.5), '2027-01-10');
    if (r.rythme === null) throw new Error(r.raison);
    expect(r.rythme.mandatsNecessaires).toBe(3);
    expect(r.rythme.manque).toBe(3);
  });

  it('panier inconnu : pas de rythme', () => {
    const aucun = { nombre: 0, recurrentMensuel: 0, panier: null };
    const r = calculerRythme(objectif({ panierDefaut: 0 }), aucun, tous(0.5), '2027-01-10');
    expect(r).toEqual({
      rythme: null,
      raison: 'Panier moyen inconnu : saisissez-le dans les réglages.',
    });
  });

  it('taux à 0 : pas de rythme, ni Infinity ni NaN', () => {
    const taux = tous(0.5);
    taux[2] = { de: 'rdv', valeur: 0, origine: 'saisi' };
    const r = calculerRythme(objectif(), un, taux, '2027-01-10');
    expect(r.rythme).toBeNull();
    if (r.rythme === null) expect(r.raison).toMatch(/Taux .* à 0/);
  });

  it('taux manquant : pas de rythme', () => {
    const r = calculerRythme(objectif(), un, tous(0.5).slice(0, 3), '2027-01-10');
    expect(r.rythme).toBeNull();
    if (r.rythme === null) expect(r.raison).toMatch(/proposition/);
  });

  it('objectif mensuel non défini : pas de rythme', () => {
    const r = calculerRythme(objectif({ mensuel: 0 }), un, tous(0.5), '2027-01-10');
    expect(r.rythme).toBeNull();
  });

  it('durée moyenne à 0 : pas de rythme', () => {
    const r = calculerRythme(objectif({ dureeMoyenneMois: 0 }), un, tous(0.5), '2027-01-10');
    expect(r.rythme).toBeNull();
  });

  it('date cible passée : le manque est réparti sur 1 mois', () => {
    const r = calculerRythme(objectif({ dateCible: '2026-12-01' }), un, tous(0.5), '2027-01-10');
    if (r.rythme === null) throw new Error(r.raison);
    expect(r.rythme.signaturesParMois).toBeCloseTo(2 / 1 + 1 / 12, 10);
  });

  it('manque sans date cible valide : pas de rythme', () => {
    const r = calculerRythme(objectif({ dateCible: '' }), un, tous(0.5), '2027-01-10');
    expect(r.rythme).toBeNull();
  });

  it("compte les mois entiers jusqu'à la date cible", () => {
    // Du 10 janvier au 9 mai : 3 mois entiers (le 4e finit le 10 mai).
    const r = calculerRythme(objectif({ dateCible: '2027-05-09' }), un, tous(0.5), '2027-01-10');
    if (r.rythme === null) throw new Error(r.raison);
    expect(r.rythme.signaturesParMois).toBeCloseTo(2 / 3 + 1 / 12, 10);
  });
});

describe('objectifEffectif', () => {
  it('rend les valeurs par défaut sans réglage', () => {
    expect(objectifEffectif(undefined)).toEqual(OBJECTIF_DEFAUT);
    expect(objectifEffectif({})).toEqual(OBJECTIF_DEFAUT);
  });

  it('fusionne en profondeur : un champ imbriqué saisi garde ses voisins par défaut', () => {
    const o = objectifEffectif({
      mensuel: 9000,
      tempsUnitaire: { mail: 4 } as ObjectifActivite['tempsUnitaire'],
      heures: { fin: '17:00' } as ObjectifActivite['heures'],
      etapes: { rdv: 'qualification' } as ObjectifActivite['etapes'],
    });
    expect(o.mensuel).toBe(9000);
    expect(o.tempsUnitaire).toEqual({ mail: 4, demande: 3, publication: 10 });
    expect(o.heures).toEqual({ debut: '08:30', fin: '17:00' });
    expect(o.etapes).toEqual({ rdv: 'qualification', proposition: null });
    expect(o.dureeMoyenneMois).toBe(12);
  });

  it('prend les listes de la configuration telles quelles et ne modifie pas les défauts', () => {
    const taux = [{ de: 'contact' as const, valeur: 0.2, origine: 'saisi' as const }];
    const o = objectifEffectif({ taux });
    expect(o.taux).toEqual(taux);
    expect(OBJECTIF_DEFAUT.taux).toEqual([]);
    o.tempsUnitaire.mail = 99;
    expect(OBJECTIF_DEFAUT.tempsUnitaire.mail).toBe(6);
  });
});
