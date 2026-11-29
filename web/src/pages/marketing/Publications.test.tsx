// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Publications } from './Publications.js';
import { telechargerPng } from './export.js';

vi.mock('./export.js', () => ({ telechargerPng: vi.fn(() => Promise.resolve()) }));

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let refus: string | null = null;
let sante: { actif: boolean; derniere: object | null; executeur: boolean };

const pub = (jour: string, etat: string, plus: object = {}) => ({
  id: `id-${jour}`,
  jour,
  theme: 'Terrain',
  texte: `Texte du ${jour}`,
  sources: ['brain/profil/offre.md'],
  aVerifier: ['Confirmer la scène'],
  origine: 'claude',
  retouche: null,
  visuel: null,
  photo: null,
  etat,
  ...plus,
});
const plan = { cible: 'x', objectif: 'y', debut: '2026-12-01', fin: '2027-02-28', themes: [] };
let vue: Record<string, unknown>;

beforeEach(() => {
  calls = [];
  localStorage.clear();
  localStorage.setItem('simatis-marketing-vue', 'apercu');
  vi.mocked(telechargerPng).mockClear();
  refus = null;
  sante = { actif: true, derniere: null, executeur: true };
  vue = {
    aujourdhui: '2026-12-02',
    semaine: '2026-11-30',
    plan,
    brouillon: null,
    planEchu: false,
    enPreparation: false,
    publications: [
      pub('2026-11-30', 'publiee'),
      pub('2026-12-01', 'passee'),
      pub('2026-12-02', 'a_relire'),
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : null });
      const refuse = method !== 'GET' && refus;
      const etat = {
        executeur: { actif: sante.executeur },
        routines: [{ cle: 'marketing', actif: sante.actif, derniere: sante.derniere }],
      };
      const lu = url.endsWith('/routines/sante') ? etat : vue;
      return Promise.resolve(
        new Response(JSON.stringify(refuse ? { error: refus } : method === 'GET' ? lu : {}), {
          status: refuse ? 409 : 200,
        }),
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const afficher = async () => {
  render(<Publications slug="moi" marque="Démo" />);
  await screen.findByRole('button', { name: /Mer\. 2/ });
};
const envois = () => calls.filter((c) => c.method !== 'GET');
const texte = () => screen.getByLabelText<HTMLTextAreaElement>('Texte de la publication');
const clic = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('Marketing : écran Publications', () => {
  it('ouvre le jour courant et montre les états de la semaine', async () => {
    await afficher();
    expect(texte().value).toBe('Texte du 2026-12-02');
    expect(screen.getByRole('button', { name: /Lun\. 30.*Publiée/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Mar\. 1.*Passée/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Mer\. 2.*À relire/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Jeu\. 3.*Vide/ })).toBeTruthy();
    expect(screen.getByText('Confirmer la scène')).toBeTruthy();
  });

  it('change de semaine', async () => {
    await afficher();
    clic('Semaine suivante');
    await waitFor(() => expect(calls.at(-1)?.url).toContain('semaine=2026-12-07'));
  });

  it('enregistre le texte quand on quitte le champ', async () => {
    await afficher();
    fireEvent.change(texte(), { target: { value: 'Neuf' } });
    fireEvent.blur(texte());
    await waitFor(() =>
      expect(envois()).toEqual([
        {
          url: '/api/i/moi/marketing/publications/id-2026-12-02',
          method: 'PATCH',
          body: { texte: 'Neuf' },
        },
      ]),
    );
  });

  it('garde ce qui est tapé pendant qu’un enregistrement revient', async () => {
    await afficher();
    fireEvent.change(texte(), { target: { value: 'Neuf' } });
    fireEvent.blur(texte());
    fireEvent.change(texte(), { target: { value: 'Neuf et la suite' } });
    const lus = calls.filter((c) => c.method === 'GET').length;
    vue = { ...vue, publications: [pub('2026-12-02', 'a_relire', { texte: 'Neuf' })] };
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET').length).toBeGreaterThan(lus),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(texte().value).toBe('Neuf et la suite');
  });

  it('enregistre le texte avant de demander une retouche', async () => {
    await afficher();
    fireEvent.change(texte(), { target: { value: 'Neuf' } });
    fireEvent.blur(texte());
    clic('Raccourcir');
    await waitFor(() => expect(envois()).toHaveLength(2));
    expect(envois().map((c) => c.method)).toEqual(['PATCH', 'POST']);
    expect(envois()[1]?.body).toEqual({ genre: 'raccourcir' });
  });

  const navigateur = () => {
    const writeText = vi.fn(() => Promise.resolve());
    const open = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('open', open);
    return { writeText, open };
  };

  it('publie : copie, télécharge l’image, ouvre LinkedIn puis propose de marquer', async () => {
    const { writeText, open } = navigateur();
    await afficher();
    clic('Publier sur LinkedIn');
    expect(writeText).toHaveBeenCalledWith('Texte du 2026-12-02');
    expect(open).toHaveBeenCalledWith('https://www.linkedin.com/feed/', '_blank', 'noopener');
    expect(telechargerPng).toHaveBeenCalledWith(expect.any(Array), 'publication-2026-12-02.png');
    expect(await screen.findByText(/joignez l’image/)).toBeTruthy();
    clic('Marquer publiée');
    await waitFor(() => expect(envois()[0]?.body).toEqual({ publiee: true }));
  });

  it('montre l’image et enregistre ses champs et son format', async () => {
    await afficher();
    expect(screen.getByRole('img', { name: 'Image de la publication' }).textContent).toContain(
      'Texte du 2026-12-02',
    );
    fireEvent.change(screen.getByLabelText('Titre de l’image'), { target: { value: 'Neuf' } });
    fireEvent.blur(screen.getByLabelText('Titre de l’image'));
    await waitFor(() =>
      expect(envois()[0]?.body).toEqual({ visuel: { format: 'phrase', titre: 'Neuf' } }),
    );
    clic('Carrousel');
    await waitFor(() =>
      expect(envois()[1]?.body).toEqual({ visuel: { format: 'carrousel', titre: 'Neuf' } }),
    );
  });

  it('quitter un champ d’image sans rien changer n’enregistre rien', async () => {
    await afficher();
    fireEvent.blur(screen.getByLabelText('Titre de l’image'));
    fireEvent.blur(screen.getByLabelText('Sous-titre'));
    await new Promise((r) => setTimeout(r, 20));
    expect(envois()).toEqual([]);
  });

  it('refuse plus de dix pages de carrousel sans rien couper', async () => {
    vue.publications = [
      pub('2026-12-02', 'a_relire', { visuel: { format: 'carrousel', titre: 'T', pages: [] } }),
    ];
    await afficher();
    const pages = screen.getByLabelText('Pages du carrousel');
    const trop = Array.from({ length: 11 }, (_, i) => `p${i}`).join('\n\n');
    fireEvent.change(pages, { target: { value: trop } });
    fireEvent.blur(pages);
    expect(screen.getByRole('alert').textContent).toContain('10 pages');
    expect(envois()).toEqual([]);
  });

  it('envoie la photo choisie', async () => {
    vue.publications = [pub('2026-12-02', 'a_relire', { visuel: { format: 'photo', titre: 'T' } })];
    await afficher();
    const fichier = new File(['abc'], 'moi.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Ma photo (PNG ou JPEG, 5 Mo au plus)'), {
      target: { files: [fichier] },
    });
    await waitFor(() =>
      expect(envois()[0]).toEqual({
        url: '/api/i/moi/marketing/publications/id-2026-12-02/photo',
        method: 'PUT',
        body: { typeMime: 'image/png', imageBase64: 'YWJj' },
      }),
    );
  });

  const enListe = async () => {
    localStorage.clear();
    render(<Publications slug="moi" marque="Démo" />);
    await screen.findByRole('article', { name: /Mer\. 2/ });
  };
  const carte = (jour: RegExp) => within(screen.getByRole('article', { name: jour }));

  it('liste la semaine par défaut, avec le compte des validées', async () => {
    vue.publications = [
      pub('2026-11-30', 'publiee'),
      pub('2026-12-02', 'a_relire'),
      pub('2026-12-03', 'validee'),
    ];
    await enListe();
    expect(screen.getByText('2 validées sur 3')).toBeTruthy();
    expect(screen.getAllByRole('article')).toHaveLength(5);
    expect(carte(/Mar\. 1/).getByText('Aucune publication.')).toBeTruthy();
    expect(carte(/Mer\. 2/).queryByRole('button', { name: 'Publier sur LinkedIn' })).toBeNull();
    expect(carte(/Jeu\. 3/).getByRole('button', { name: 'Publier sur LinkedIn' })).toBeTruthy();
    fireEvent.click(carte(/Mer\. 2/).getByRole('button', { name: 'Valider' }));
    await waitFor(() => expect(envois()[0]?.body).toEqual({ validee: true }));
  });

  it('« Modifier » ouvre ce jour dans l’aperçu, et le choix est retenu', async () => {
    vue.publications = [pub('2026-12-03', 'a_relire')];
    await enListe();
    fireEvent.click(carte(/Jeu\. 3/).getByRole('button', { name: 'Modifier' }));
    expect(texte().value).toBe('Texte du 2026-12-03');
    expect(localStorage.getItem('simatis-marketing-vue')).toBe('apercu');
  });

  it('propose d’utiliser ou non la retouche, et signale un texte changé', async () => {
    vue.publications = [
      pub('2026-12-02', 'a_relire', {
        retouche: { statut: 'prete', genre: 'direct', base: 'Ancien', propose: 'Proposé' },
      }),
    ];
    await afficher();
    expect(screen.getByText('Proposé')).toBeTruthy();
    expect(screen.getByText(/Votre texte a changé depuis la demande/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Garder le mien' })).toBeTruthy();
    clic('Utiliser');
    await waitFor(() => expect(envois()[0]?.url).toContain('/retouche/appliquer'));
  });

  it('ouvre une semaine vide en lançant seul la préparation, une fois', async () => {
    vue.plan = null;
    vue.publications = [];
    render(<Publications slug="moi" marque="Démo" />);
    await waitFor(() => expect(envois()[0]?.body).toEqual({ semaine: '2026-11-30', auto: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(envois()).toHaveLength(1);
  });

  it('ne lance rien tout seul pour une semaine passée ou déjà remplie', async () => {
    await afficher();
    await new Promise((r) => setTimeout(r, 20));
    expect(envois()).toEqual([]);
  });

  it('prépare la semaine et affiche le refus du serveur', async () => {
    refus = 'Routine en pause : activez-la pour la lancer.';
    await afficher();
    clic('Préparer la semaine');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', refus);
    expect(envois()[0]?.body).toEqual({ semaine: '2026-11-30' });
  });

  it('propose d’activer la routine en pause, puis prépare', async () => {
    sante.actif = false;
    await afficher();
    fireEvent.click(await screen.findByRole('button', { name: 'Activer la routine' }));
    await waitFor(() => expect(envois()).toHaveLength(2));
    expect(envois()[0]).toMatchObject({
      url: '/api/i/moi/routines/marketing',
      body: { actif: true },
    });
    expect(envois()[1]?.body).toEqual({ semaine: '2026-11-30' });
  });

  it('dit pourquoi la préparation a échoué et permet de réessayer', async () => {
    sante.derniere = { statut: 'echouee', rapport: { echec: ['Second cerveau absent'] } };
    await afficher();
    expect(await screen.findByText(/Second cerveau absent/)).toBeTruthy();
    clic('Réessayer');
    await waitFor(() => expect(envois()[0]?.body).toEqual({ semaine: '2026-11-30' }));
  });

  it('signale un poste d’exécution injoignable', async () => {
    sante.executeur = false;
    await afficher();
    expect(await screen.findByText(/poste d’exécution ne répond pas/)).toBeTruthy();
  });

  it('invite à relire le premier plan', async () => {
    vue.planARelire = true;
    await afficher();
    expect(screen.getByRole('link', { name: 'Relire le plan' })).toBeTruthy();
  });

  it('demande confirmation avant de remplacer un jour déjà pris', async () => {
    await afficher();
    clic('Importer ma publication');
    fireEvent.change(screen.getByLabelText('Ma publication'), { target: { value: 'La mienne' } });
    clic('Remplacer la publication du jour');
    await waitFor(() =>
      expect(envois()[0]).toMatchObject({
        url: '/api/i/moi/marketing/publications/2026-12-02/import',
        body: { texte: 'La mienne', remplacer: true },
      }),
    );
  });
});
