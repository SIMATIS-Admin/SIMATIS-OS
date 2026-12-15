// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JourCockpit, TempsCockpit } from '../../api.js';

const api = vi.hoisted(() => ({ fetchObjectifCockpit: vi.fn(), fetchPipeline: vi.fn() }));
vi.mock('../../api.js', () => api);

import { OuJenSuis, TempsParEspace } from './OuJenSuis.js';

// Données fictives.
const VIDE: TempsCockpit = {
  semaine: { debut: '2027-01-18', fin: '2027-01-24', espaces: [] },
  mois: { debut: '2027-01-01', fin: '2027-01-31', espaces: [] },
};
const donnees: JourCockpit['ouJenSuis'] = {
  rythme: {
    mandatsNecessaires: 4,
    manque: 2,
    signaturesParMois: 1,
    parSemaine: { contact: 40, reponse: 8, rdv: 2, proposition: 1, signe: 0.25 },
    entretien: false,
  },
  reel: { mails: 12, demandes: 6, reponses: 3, rdv: 1, propositions: 0, signes: 0 },
  actifs: { nombre: 2, recurrentMensuel: 3000, panier: 1500 },
  objectifMensuel: 6000,
  exceptionnelsDuMois: 0,
  taux: [{ de: 'contact', valeur: 0.2, origine: 'estime' }],
  temps: VIDE,
};
const cap = (modif: Partial<JourCockpit['ouJenSuis']> = {}) => {
  api.fetchObjectifCockpit.mockReturnValue(new Promise(() => undefined));
  api.fetchPipeline.mockReturnValue(new Promise(() => undefined));
  render(
    <OuJenSuis
      donnees={{ ...donnees, ...modif }}
      slug="simatis"
      mandats={[]}
      onReglages={() => undefined}
    />,
  );
  return screen.getByRole('region', { name: 'Cap du mois' });
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('Cap du mois', () => {
  it("« Réglages » ouvre la fenêtre de l'objectif", () => {
    fireEvent.click(within(cap()).getByRole('button', { name: 'Réglages' }));
    expect(screen.getByRole('dialog', { name: "Réglages de l'objectif" })).toBeTruthy();
    expect(api.fetchObjectifCockpit).toHaveBeenCalledWith('simatis');
  });

  it('affiche la raison quand le rythme ne peut pas être calculé', () => {
    cap({ rythme: null, raison: 'Taux à saisir dans les réglages.' });
    expect(screen.getByText('Taux à saisir dans les réglages.')).toBeTruthy();
  });

  it('présente le réel sur les 7 derniers jours, avec l’origine des taux en texte brut', () => {
    const bloc = cap({
      taux: [
        { de: 'contact', valeur: 0.2, origine: 'estime', source: '<b>x</b>' },
        { de: 'reponse', valeur: 0.25, origine: 'saisi' },
        { de: 'rdv', valeur: 0.5, origine: 'mesure' },
      ],
    });
    expect(within(bloc).getByRole('heading', { name: 'Rythme, 7 derniers jours' })).toBeTruthy();
    for (const origine of ['estimé', 'saisi', 'mesuré', '<b>x</b>'])
      expect(within(bloc).getByText(origine)).toBeTruthy();
    expect(bloc.querySelector('b')).toBeNull();
    // Contacts réels = mails + demandes.
    expect(bloc.textContent).toContain('18 / 40');
  });

  it('dessine l’objectif et le rythme en barres lisibles par un lecteur d’écran', () => {
    cap();
    expect(screen.getByRole('img', { name: "50 % de l'objectif" })).toBeTruthy();
    // Les contacts sont en retard : ils figurent dans le résumé et dans le détail des cinq étapes.
    expect(screen.getAllByRole('img', { name: 'Contacts : 18 sur 40' })).toHaveLength(2);
    expect(screen.getByText('En retard sur le rythme')).toBeTruthy();
  });

  it("propose de fixer l'objectif quand il n'est pas défini, au lieu de barres vides", () => {
    const bloc = cap({ objectifMensuel: 0, rythme: null });
    expect(bloc.textContent).toContain('Fixez votre objectif du mois');
    expect(bloc.textContent).toMatch(/Déjà en cours : 3\s000\s€ par mois, 2 mandats/);
    expect(within(bloc).queryByRole('img', { name: /% de l'objectif/ })).toBeNull();
    fireEvent.click(within(bloc).getByRole('button', { name: "Définir l'objectif" }));
    expect(screen.getByRole('dialog', { name: "Réglages de l'objectif" })).toBeTruthy();
  });
});

describe('Temps par espace', () => {
  const temps: TempsCockpit = {
    semaine: {
      ...VIDE.semaine,
      espaces: [
        { slug: 'mandat-a', nom: 'Mandat Alpha', prevu: 210, realise: 120 },
        { slug: 'simatis', nom: 'Mon activité', prevu: 45, realise: 0 },
      ],
    },
    mois: {
      ...VIDE.mois,
      espaces: [{ slug: 'mandat-a', nom: 'Mandat Alpha', prevu: 900, realise: 300 }],
    },
  };

  it('montre le réalisé sur le prévu de chaque espace pour la semaine, puis le mois', () => {
    render(<TempsParEspace temps={temps} />);
    expect(screen.getByText('Du 18 janvier au 24 janvier')).toBeTruthy();
    expect(screen.getByText('0 min / 45 min')).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Mandat Alpha : 2 h faites sur 3 h 30 prévues' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mois' }));
    expect(screen.getByText('Du 1 janvier au 31 janvier')).toBeTruthy();
    expect(screen.getByText('5 h / 15 h')).toBeTruthy();
    expect(screen.queryByText('0 min / 45 min')).toBeNull();
  });

  it('dit quand rien n’est planifié', () => {
    render(<TempsParEspace temps={VIDE} />);
    expect(screen.getByText('Rien de planifié sur cette période.')).toBeTruthy();
  });
});
