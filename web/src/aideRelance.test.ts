import { describe, expect, it } from 'vitest';
import type { Evenement, PipelineOpp, PropositionItem, TacheVue } from './api.js';
import {
  actionsParPersonne,
  angleDe,
  brouillonPour,
  chronologie,
  decoderEntites,
  htmlEnTexte,
  construireFile,
  dansMandats,
  ficheAppel,
  POUR_TOUJOURS,
  prenomDe,
  redigerMail,
  suitesProposees,
  tachesReglees,
  ventiler,
} from './aideRelance.js';

const maintenant = new Date('2026-11-20T09:00:00Z');
const etapes = [
  { id: 'detection', label: 'Détection' },
  { id: 'prospection', label: 'Prospection' },
  { id: 'qualification', label: 'Qualification' },
  { id: 'proposition', label: 'Proposition' },
];

const opp = (o: Partial<PipelineOpp>): PipelineOpp =>
  ({
    id: 'o',
    titre: 'Affaire fictive',
    etape: 'qualification',
    clos: null,
    montant: null,
    entreprise: null,
    contact: null,
    derniereActivite: null,
    joursInactif: null,
    radar: null,
    tentatives: 0,
    radarEtapeManuelle: null,
    ...o,
  }) as PipelineOpp;

const tache = (t: Partial<TacheVue>): TacheVue =>
  ({
    id: 't',
    titre: 'Relancer',
    canal: 'email',
    type: 'email',
    fait: false,
    echeance: '2026-11-14T08:00:00Z',
    contact: null,
    entreprise: null,
    opportunite: null,
    ...t,
  }) as TacheVue;

const pipeline = (opportunites: PipelineOpp[]) => ({ etapes, opportunites, inactiviteJours: 14 });

describe('construireFile', () => {
  it('classe : retard, puis affaire dormante la plus avancée, puis signaux du Radar', () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([
        opp({ id: 'r1', entreprise: 'Radar Un', etape: 'detection', radar: 'repondu' }),
        opp({ id: 'd1', entreprise: 'Dormante Qualif', etape: 'qualification', joursInactif: 30 }),
        opp({
          id: 'd2',
          entreprise: 'Dormante Proposition',
          etape: 'proposition',
          joursInactif: 20,
        }),
      ]),
      enRetard: [
        tache({
          id: 't1',
          entreprise: { id: 'e1', nom: 'Retard Récent' },
          echeance: '2026-11-19T08:00:00Z',
        }),
        tache({
          id: 't2',
          entreprise: { id: 'e2', nom: 'Retard Ancien' },
          echeance: '2026-11-10T08:00:00Z',
        }),
      ],
    });
    expect(file.map((a) => a.entreprise)).toEqual([
      'Retard Ancien',
      'Retard Récent',
      'Dormante Proposition',
      'Dormante Qualif',
      'Radar Un',
    ]);
  });

  it("fusionne les raisons d'une même entreprise en une seule ligne", () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([
        opp({
          id: 'd1',
          entreprise: 'Exemple Industrie',
          etape: 'proposition',
          joursInactif: 16,
          montant: 5100,
        }),
      ]),
      enRetard: [tache({ id: 't1', entreprise: { id: 'e1', nom: 'EXEMPLE industrie' } })],
    });
    expect(file).toHaveLength(1);
    expect(file[0]?.raisons.map((r) => r.source)).toEqual(['retard', 'dormante']);
    expect(file[0]?.tacheIds).toEqual(['t1']);
    expect(file[0]?.montant).toBe(5100);
    expect(file[0]?.etape).toBe('Proposition');
  });

  it("n'inclut que les affaires sans activité au-delà du seuil et ignore les affaires closes", () => {
    const file = construireFile({
      maintenant,
      enRetard: [],
      pipeline: pipeline([
        opp({ id: 'a', entreprise: 'Récente', joursInactif: 5 }),
        opp({ id: 'b', entreprise: 'Pile au seuil', joursInactif: 14 }),
        opp({ id: 'c', entreprise: 'Perdue', joursInactif: 90, clos: 'perdu' }),
      ]),
    });
    expect(file).toEqual([]);
  });

  it('traite le Radar : a répondu avant à relancer avant à contacter, approchée ignorée', () => {
    const file = construireFile({
      maintenant,
      enRetard: [],
      pipeline: pipeline([
        opp({ id: 'a', entreprise: 'A contacter', etape: 'detection' }),
        opp({ id: 'b', entreprise: 'Approchée', etape: 'detection', tentatives: 1 }),
        opp({
          id: 'c',
          entreprise: 'A relancer',
          etape: 'prospection',
          tentatives: 3,
          radar: 'sans_reponse',
        }),
        opp({ id: 'd', entreprise: 'A répondu', etape: 'prospection', radar: 'repondu' }),
      ]),
    });
    expect(file.map((a) => a.entreprise)).toEqual(['A répondu', 'A relancer', 'A contacter']);
    expect(file.find((a) => a.entreprise === 'A relancer')?.canal).toBe('appel');
    expect(file.find((a) => a.entreprise === 'A contacter')?.canal).toBe('mail');
  });

  it('propose un appel quand la tâche en retard est un appel, garde les tâches génériques et ignore les terminées', () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([]),
      enRetard: [
        tache({
          id: 't1',
          canal: 'appel',
          type: 'appel',
          entreprise: { id: 'e', nom: 'Appel Fictif' },
        }),
        tache({
          id: 't2',
          canal: 'tache',
          type: 'tache',
          entreprise: { id: 'f', nom: 'Générique' },
        }),
        tache({ id: 't3', fait: true, entreprise: { id: 'g', nom: 'Terminée' } }),
      ],
    });
    expect(file.map((a) => [a.entreprise, a.canal])).toEqual([
      ['Appel Fictif', 'appel'],
      ['Générique', 'mail'],
    ]);
  });

  it('fait entrer toutes les tâches du jour, après les retards, sans les marquer en retard', () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([]),
      enRetard: [tache({ id: 'r', entreprise: { id: 'a', nom: 'Retard Fictif' } })],
      duJour: [
        tache({ id: 'j1', entreprise: { id: 'b', nom: 'Jour Fictif' } }),
        tache({ id: 'j2', canal: 'tache', type: 'tache', entreprise: { id: 'c', nom: 'Simple' } }),
        tache({ id: 'j3', fait: true, entreprise: { id: 'd', nom: 'Terminée' } }),
      ],
    });
    expect(file.map((a) => a.entreprise)).toEqual(['Retard Fictif', 'Jour Fictif', 'Simple']);
    expect(file[1]?.raisons[0]).toMatchObject({ source: 'aujourdhui', jours: 0 });
  });

  it("garde les tâches de l'Agenda malgré un report et n'écarte que celles écartées", () => {
    const base = {
      maintenant,
      pipeline: pipeline([]),
      enRetard: [
        tache({ id: 't1', entreprise: { id: 'e', nom: 'Reportée' } }),
        tache({ id: 't2', entreprise: { id: 'f', nom: 'Écartée' } }),
        tache({ id: 't3', entreprise: { id: 'g', nom: 'Visible' } }),
      ],
    };
    const file = construireFile({
      ...base,
      masquees: {
        'ent:reportee': maintenant.getTime() + 86_400_000,
        'ent:ecartee': POUR_TOUJOURS,
      },
    });
    expect(file.map((a) => a.entreprise)).toEqual(['Reportée', 'Visible']);
    const demain = new Date(maintenant.getTime() + 2 * 86_400_000);
    expect(
      construireFile({
        ...base,
        maintenant: demain,
        masquees: { 'ent:reportee': maintenant.getTime() + 86_400_000 },
      }).map((a) => a.entreprise),
    ).toContain('Reportée');
  });
});

describe('textes préparés', () => {
  it('prend le prénom seul, sans civilité ni nom en majuscules', () => {
    expect(prenomDe('Camille Exemple')).toBe('Camille');
    expect(prenomDe('Mme Camille EXEMPLE')).toBe('Camille');
    expect(prenomDe('EXEMPLE Camille')).toBe('Camille');
    expect(prenomDe(null)).toBe('');
  });

  const action = (raison: string, source: 'retard' | 'dormante' | 'radar') =>
    construireFile({
      maintenant,
      pipeline: pipeline(
        source === 'dormante'
          ? [opp({ entreprise: 'Fictive', contact: 'Camille Exemple', joursInactif: 30 })]
          : [],
      ),
      enRetard:
        source === 'retard'
          ? [
              tache({
                entreprise: { id: 'e', nom: 'Fictive' },
                contact: { id: 'c', nom: 'Camille Exemple' },
              }),
            ]
          : [],
    })[0]!;

  it("rédige un mail au prénom seul, sans signature, selon l'angle", () => {
    const a = action('', 'dormante');
    expect(angleDe(a)).toBe('relance');
    const mail = redigerMail(a);
    expect(mail.corps.startsWith('Bonjour Camille,\n\n')).toBe(true);
    expect(mail.corps).not.toContain('Exemple');
    expect(mail.corps).not.toMatch(/Bien à vous|Cordialement/);
    expect(angleDe(action('', 'retard'))).toBe('suivi');
  });

  it('salue sans nom quand le contact est inconnu', () => {
    const a = { ...action('', 'dormante'), contact: null };
    expect(redigerMail(a).corps.startsWith('Bonjour,\n\n')).toBe(true);
    expect(ficheAppel(a).ouverture.startsWith("Bonjour, c'est Marc")).toBe(true);
  });

  it("propose des suites selon le canal et le résultat de l'appel", () => {
    expect(suitesProposees('mail')[0]?.canal).toBe('appel');
    expect(suitesProposees('appel', 'joint')[0]?.canal).toBe('email');
    expect(suitesProposees('appel', 'absent')[0]?.libelle).toBe('Rappeler dans 2 jours');
    expect(suitesProposees('mail').at(-1)?.canal).toBeNull();
  });

  it('un mail resté sans réponse se relance par mail 14 jours après', () => {
    const suite = suitesProposees('mail').find((s) => s.canal === 'email');
    expect(suite).toEqual({
      libelle: 'Relancer par mail dans 14 jours',
      canal: 'email',
      jours: 14,
    });
  });
});

describe('tri des tâches anciennes', () => {
  it('place une tâche en retard depuis plus de 30 jours après les affaires sans activité et le Radar', () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([
        opp({ id: 'd', entreprise: 'Dormante', etape: 'proposition', joursInactif: 20 }),
        opp({ id: 'r', entreprise: 'Radar', etape: 'detection', radar: 'repondu' }),
      ]),
      enRetard: [
        tache({
          id: 't1',
          entreprise: { id: 'e1', nom: 'Périmée' },
          echeance: '2026-08-01T08:00:00Z',
        }),
        tache({
          id: 't2',
          entreprise: { id: 'e2', nom: 'Récente' },
          echeance: '2026-11-15T08:00:00Z',
        }),
      ],
    });
    expect(file.map((a) => a.entreprise)).toEqual(['Récente', 'Dormante', 'Radar', 'Périmée']);
  });
});

describe('brouillons préparés par la routine', () => {
  const proposition = (contenu: Record<string, unknown>, statut = 'proposee'): PropositionItem =>
    ({ id: 'p', type: 'email.brouillon', statut, contenu }) as unknown as PropositionItem;
  const action = construireFile({
    maintenant,
    pipeline: pipeline([]),
    enRetard: [
      tache({
        id: 't1',
        contact: { id: 'c1', nom: 'Camille Exemple' },
        entreprise: { id: 'e', nom: 'Fictive' },
      }),
    ],
  })[0]!;

  const camille = {
    id: 'c1',
    nom: 'Camille Exemple',
    email: 'camille@exemple.test' as string | null,
  };
  const louis = { id: 'c2', nom: 'Louis Exemple', email: 'louis@exemple.test' };
  const de = (id: string, contact: typeof camille, plus: Partial<TacheVue> = {}) =>
    tache({ id, contact, entreprise: { id: 'e', nom: 'Fictive' }, ...plus });

  it('retrouve le brouillon par tâche liée, sinon par contact, et ignore les traités', () => {
    expect(brouillonPour(action, [proposition({ tacheId: 't1' })])).not.toBeNull();
    expect(brouillonPour(action, [proposition({ contactId: 'c1' })])).not.toBeNull();
    expect(brouillonPour(action, [proposition({ contactId: 'autre', tacheId: 'x' })])).toBeNull();
    expect(brouillonPour(action, [proposition({ tacheId: 't1' }, 'appliquee')])).toBeNull();
    expect(
      brouillonPour(action, [{ ...proposition({ tacheId: 't1' }), type: 'crm.tache' }]),
    ).toBeNull();
  });

  it('le mail écrit pour un collègue ne s’ouvre jamais chez un autre', () => {
    // La file réunit une entreprise : Camille y porte aussi la tâche de Louis.
    const deux = construireFile({
      maintenant,
      pipeline: pipeline([]),
      enRetard: [de('t1', camille), de('t2', louis)],
    })[0]!;
    const pourLouis = proposition({
      contactId: 'c2',
      to: 'louis@exemple.test',
      tacheIds: ['t2'],
    });
    const conseilLouis = { ...pourLouis, type: 'relance.ecartee' };
    const pourCamille = proposition({
      contactId: 'c1',
      to: 'camille@exemple.test',
      tacheIds: ['t1'],
    });
    expect(brouillonPour(deux, [pourLouis])).toBeNull();
    expect(brouillonPour(deux, [conseilLouis])).toBeNull();
    expect(brouillonPour(deux, [pourLouis, pourCamille])).toBe(pourCamille);
    // La tâche de Louis reste ouverte quand le mail de Camille part.
    expect(tachesReglees(deux, pourCamille)).toEqual(['t1']);
    expect(tachesReglees(deux, null)).toEqual(['t1', 't2']);
    // Une autre fiche de la même personne partage son adresse.
    const autreFiche = { ...deux, contactId: 'c9', email: 'Camille@exemple.test ' };
    expect(brouillonPour(autreFiche, [pourCamille])).toBe(pourCamille);
  });

  const auCockpit = (...taches: TacheVue[]) =>
    actionsParPersonne([taches.map((t) => t.id)], { enRetard: taches, taches: [] }, 'simatis')[0]!;

  it('au cockpit, une réponse règle les deux fiches d’une personne, pas une tâche reportée', () => {
    const une = auCockpit(de('t1', camille), de('t3', { ...camille, id: 'c9' }));
    const p = proposition({ contactId: 'c1', to: camille.email, tacheIds: ['t1', 'reportee'] });
    expect(brouillonPour(une, [p])).toBe(p);
    // Marc a reporté l'autre lui-même : elle garde sa date.
    expect(tachesReglees(une, p)).toEqual(['t1', 't3']);
  });

  it('le contact de la tâche corrigé, le mail écrit pour l’ancien ne s’ouvre plus', () => {
    const p = proposition({ contactId: 'c1', to: camille.email, tacheIds: ['t1'] });
    expect(brouillonPour(auCockpit(de('t1', louis)), [p])).toBeNull();
    // Son adresse seule a changé : c'est bien la même personne.
    const corrigee = { ...camille, email: 'nouvelle@exemple.test' };
    expect(brouillonPour(auCockpit(de('t1', corrigee)), [p])).toBe(p);
  });

  it('une relance préparée ne s’ouvre pas sur une autre tâche de la même personne', () => {
    const p = proposition({ contactId: 'c1', to: camille.email, tacheIds: ['t1'] });
    const devis = auCockpit(de('t9', camille, { titre: 'Envoyer le devis' }));
    expect(brouillonPour(devis, [p])).toBeNull();
  });

  it('un mail règle ce qui la concerne ; un conseil, ses seules relances', () => {
    const action = construireFile({
      maintenant,
      pipeline: pipeline([]),
      enRetard: [
        de('t1', camille),
        de('t3', camille, { titre: 'Relance n°2' }),
        de('t4', camille, { titre: 'Appeler Camille', canal: 'appel' }),
        de('t5', louis),
      ],
    })[0]!;
    const p = proposition({ contactId: 'c1', to: camille.email, tacheIds: ['t1'] });
    expect(tachesReglees(action, p)).toEqual(['t1', 't3', 't4']);
    expect(tachesReglees(action, { ...p, type: 'relance.ecartee' })).toEqual(['t1', 't3']);
  });

  it('une action garde le nom et l’adresse d’une seule personne', () => {
    const action = construireFile({
      maintenant,
      pipeline: pipeline([]),
      enRetard: [de('t1', { ...camille, email: null }), de('t2', louis)],
    })[0]!;
    expect(action).toMatchObject({ contact: 'Camille Exemple', contactId: 'c1', email: null });
  });

  it('transforme le HTML en texte lisible sans jamais en garder de balise', () => {
    const texte = htmlEnTexte(
      '<style>p{color:red}</style><p>Bonjour&nbsp;Dana,</p><p>A &amp; B<br>Ligne <b>deux</b></p><script>alert(1)</script>',
    );
    expect(texte).toBe('Bonjour Dana,\n\nA & B\nLigne deux');
    expect(texte).not.toMatch(/[<>]/);
  });

  it('garde les puces d’une liste, une par ligne', () => {
    expect(
      htmlEnTexte(
        '<p>Par exemple :</p><ul><li>Lundi 11 janvier à 09:30</li><li>Mardi 12 janvier à 14:00</li></ul><p>Bien à vous,</p>',
      ),
    ).toBe(
      'Par exemple :\n\n- Lundi 11 janvier à 09:30\n- Mardi 12 janvier à 14:00\n\nBien à vous,',
    );
  });
});

describe('mandats', () => {
  const dansAutre = tache({
    id: 'tm',
    entreprise: { id: 'e', nom: 'Même Nom' },
    instance: { slug: 'mandat-b', nom: 'Mandat B', couleur: null },
  });
  const dansCourant = tache({
    id: 'tc',
    entreprise: { id: 'f', nom: 'Même Nom' },
    instance: { slug: 'simatis', nom: 'SIMATIS', couleur: null },
  });

  it('ne mélange pas deux mandats qui ont une entreprise du même nom', () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([]),
      enRetard: [dansAutre, dansCourant],
      slugCourant: 'simatis',
    });
    expect(file).toHaveLength(2);
    expect(file.map((a) => a.mandat).sort()).toEqual(['mandat-b', 'simatis']);
    // L'espace courant garde la clé simple (les reports déjà faits restent valables).
    expect(file.find((a) => a.mandat === 'simatis')?.id).toBe('ent:meme nom');
    expect(file.find((a) => a.mandat === 'mandat-b')?.id).toBe('mandat-b|ent:meme nom');
    expect(file.find((a) => a.mandat === 'mandat-b')?.instance?.slug).toBe('mandat-b');
    expect(file.find((a) => a.mandat === 'simatis')?.instance).toBeNull();
  });

  it('retire les actions des mandats décochés', () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([opp({ id: 'x', entreprise: 'Dormante', joursInactif: 30 })]),
      enRetard: [dansAutre],
      slugCourant: 'simatis',
    });
    expect(file.filter((a) => dansMandats(a, ['mandat-b'])).map((a) => a.entreprise)).toEqual([
      'Dormante',
    ]);
    expect(file.filter((a) => dansMandats(a, [])).length).toBe(2);
  });
});

describe('tâches anciennes', () => {
  it('ne marque « ancienne » que la tâche seule en retard depuis plus de 30 jours', () => {
    const file = construireFile({
      maintenant,
      pipeline: pipeline([
        opp({ id: 'd', entreprise: 'Avec Autre Raison', etape: 'proposition', joursInactif: 40 }),
      ]),
      enRetard: [
        tache({
          id: 'a',
          entreprise: { id: 'e1', nom: 'Seule Périmée' },
          echeance: '2026-08-01T08:00:00Z',
        }),
        tache({
          id: 'b',
          entreprise: { id: 'e2', nom: 'Avec Autre Raison' },
          echeance: '2026-08-01T08:00:00Z',
        }),
        tache({
          id: 'c',
          entreprise: { id: 'e3', nom: 'Récente' },
          echeance: '2026-11-15T08:00:00Z',
        }),
      ],
    });
    expect(file.filter((a) => a.ancienne).map((a) => a.entreprise)).toEqual(['Seule Périmée']);
  });

  it("ne propose aucune suite par téléphone quand il n'y a pas de numéro", () => {
    const suites = suitesProposees('mail', undefined, false);
    expect(suites.some((s) => s.canal === 'appel')).toBe(false);
    expect(suites.map((s) => s.canal)).toEqual(['email', null]);
  });

  it('remet en caractères les entités des mails', () => {
    expect(decoderEntites('une option plus légère : qu&#39;un diagnostic &amp; plus')).toBe(
      "une option plus légère : qu'un diagnostic & plus",
    );
    expect(decoderEntites('caf&#233;')).toBe('café');
  });

  describe('chronologie', () => {
    const ev = (id: string, type: Evenement['type'], at: string): Evenement => ({
      id,
      type,
      titre: null,
      texte: null,
      at,
      origine: 'os',
    });
    it('réunit mails et événements de la fiche du plus récent au plus ancien', () => {
      const l = chronologie(
        [ev('m1', 'email', '2026-11-10T00:00:00Z')],
        [ev('n1', 'note', '2026-11-12T00:00:00Z'), ev('a1', 'appel', '2026-11-01T00:00:00Z')],
      );
      expect(l.map((e) => e.id)).toEqual(['n1', 'm1', 'a1']);
    });
    it('écarte les emails de la fiche quand la messagerie a répondu, les garde sinon', () => {
      const fiche = [
        ev('e1', 'email', '2026-11-02T00:00:00Z'),
        ev('n1', 'note', '2026-11-03T00:00:00Z'),
      ];
      expect(chronologie([], fiche).map((e) => e.id)).toEqual(['n1']);
      expect(chronologie(null, fiche).map((e) => e.id)).toEqual(['n1', 'e1']);
    });
  });
});

describe('ventiler', () => {
  // Mercredi 18 novembre 2026, 15 h : fictif, sans lien avec un jour réel de travail.
  const mercredi = new Date(2026, 10, 18, 15, 0);
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`);
  const parJour = (n: number, depuis = mercredi) => {
    const groupes = new Map<number, number>();
    for (const x of ventiler(ids(n), depuis))
      groupes.set(x.jusqua, (groupes.get(x.jusqua) ?? 0) + 1);
    return [...groupes.values()];
  };

  it("n'en laisse aucune pour aujourd'hui et n'en perd aucune", () => {
    const r = ventiler(ids(12), mercredi);
    expect(r.map((x) => x.id)).toEqual(ids(12));
    expect(r.every((x) => x.jusqua > mercredi.getTime())).toBe(true);
    expect(new Date(r[0]?.jusqua ?? 0).getDate()).toBe(19);
  });

  it('met 5 actions par jour et le reste sur le dernier jour', () => {
    expect(parJour(5)).toEqual([5]);
    expect(parJour(10)).toEqual([5, 5]);
    expect(parJour(13)).toEqual([5, 5, 3]);
    expect(
      parJour(347)
        .slice(0, -1)
        .every((n) => n === 5),
    ).toBe(true);
  });

  it('ne laisse jamais une seule action seule sur le dernier jour', () => {
    expect(parJour(11)).toEqual([5, 4, 2]);
    expect(parJour(16)).toEqual([5, 5, 4, 2]);
    expect(parJour(6)).toEqual([4, 2]);
  });

  it('saute le week-end et fixe 9 h', () => {
    const jeudi = new Date(2026, 10, 19, 10, 0);
    const jours = [...new Set(ventiler(ids(15), jeudi).map((x) => x.jusqua))].map(
      (t) => new Date(t),
    );
    expect(jours.map((d) => d.getDay())).toEqual([5, 1, 2]);
    expect(jours.every((d) => d.getHours() === 9 && d.getMinutes() === 0)).toBe(true);
  });

  it("n'étale rien quand il n'y a rien, et met une action seule demain", () => {
    expect(ventiler([], mercredi)).toEqual([]);
    expect(parJour(1)).toEqual([1]);
  });
});
