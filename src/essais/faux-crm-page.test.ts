import { describe, expect, it } from 'vitest';
import type { CopiePlan, FauxCrm } from './faux-crm-plan.js';
import { pageFauxCrm } from './faux-crm-page.js';

const copie = (titre: string): CopiePlan => ({
  planId: '00000000-0000-4000-8000-000000000500',
  personne: 'u-1',
  publieLe: '2027-03-10T12:00:00.000Z',
  empreinte: 'e'.repeat(64),
  contenu: {
    plan: { titre, statut: 'valide', demarrage: '2027-03-01' },
    personne: { libelle: 'Responsable', profil: 'membre' },
    chantiers: [{ id: 'c1', numero: 1, titre: 'Offre' }],
    actions: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        chantierId: 'c1',
        parentId: null,
        ref: '1.1',
        titre: 'Écrire l’offre',
        livrable: null,
        debut: '2027-03-01',
        fin: '2027-04-01',
        continue: false,
        statut: 'en_cours',
        avancement: 30,
        roles: ['R'],
        signalable: true,
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        chantierId: 'c1',
        parentId: null,
        ref: '1.2',
        titre: 'Relire',
        livrable: null,
        debut: null,
        fin: null,
        continue: false,
        statut: 'a_venir',
        avancement: null,
        roles: ['I'],
        signalable: false,
      },
    ],
    responsabilites: [],
    jalons: [],
    indicateurs: [],
    propositions: [
      {
        actionId: '00000000-0000-4000-8000-000000000001',
        nouvelleFin: '2027-05-20',
        motif: 'Fournisseur en retard',
        etat: 'acceptee',
      },
    ],
  },
});
const crm = (copies: CopiePlan[]) =>
  ({ copiesList: () => copies, journal: ['10:00:00 · Plan reçu'] }) as unknown as FauxCrm;

describe('Page du faux CRM client (essai)', () => {
  it('dit qu’il n’y a rien tant que l’OS n’a rien envoyé', () => {
    expect(pageFauxCrm(crm([]))).toMatch(/aucun plan reçu/i);
  });

  it('montre le plan, le formulaire d’avancement seulement pour une action signalable, et la décision', () => {
    const html = pageFauxCrm(crm([copie('Plan fictif')]));
    expect(html).toContain('Plan fictif');
    expect(html).toContain('Écrire l’offre');
    expect(html.match(/action="\/avancement"/g)).toHaveLength(1);
    expect(html.match(/action="\/proposition"/g)).toHaveLength(1);
    expect(html).toMatch(/acceptée/);
    expect(html).toContain('Plan reçu');
  });

  it('échappe le texte venu de l’OS', () => {
    const html = pageFauxCrm(crm([copie('<script>alert(1)</script>')]));
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
