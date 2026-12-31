// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';
const { demarrer, arreter } = vi.hoisted(() => ({
  demarrer: vi.fn().mockResolvedValue(undefined),
  arreter: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./microphone.js', () => ({
  MicrophoneAutis: class {
    demarrer = demarrer;
    arreter = arreter;
    niveau = () => 0.5;
  },
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});
function carnet() {
  const stockage: Stockage = {
    notes: vi.fn().mockResolvedValue([]),
    sauver: vi.fn().mockResolvedValue(undefined),
    audio: vi.fn().mockResolvedValue([]),
    piece: vi.fn().mockResolvedValue(undefined),
    retirer: vi.fn().mockResolvedValue(undefined),
    supprimer: vi.fn().mockResolvedValue(undefined),
  };
  const b = new BibliothequeAutis(stockage, () => {});
  vi.spyOn(b, 'charger').mockResolvedValue();
  vi.spyOn(b, 'synchroniser').mockResolvedValue();
  b.connecte = true;
  b.serveur = { transcription: true, cerveau: true, relecture: true };
  return b;
}
/** Une note qui a un son : elle figure dans la rubrique d’arrivée, « Enregistrements ». */
async function prise(b: BibliothequeAutis, titre: string, texte: string) {
  const id = await b.nouvelle('session');
  b.notes.set(id, { ...b.notes.get(id)!, titre, texte });
  return id;
}
const bouton = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
async function enregistrer() {
  await waitFor(() => expect(bouton('Enregistrer').disabled).toBe(false));
  fireEvent.click(bouton('Enregistrer'));
  await screen.findByRole('button', { name: 'Pause' });
}
// Le chrono démarre dans un effet, joué après l’affichage : le laisser partir avant d’avancer.
async function attendre(ms: number) {
  await act(async () => {});
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}
it('propose un seul bouton pour enregistrer, sans rien choisir avant de parler', async () => {
  const b = carnet();
  const envoyer = vi.spyOn(b, 'envoyer').mockResolvedValue();
  render(<Autis bibliotheque={b} />);
  expect(screen.queryByRole('button', { name: /session|idée/i })).toBeNull();
  await enregistrer();
  expect(demarrer).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  expect([...b.notes.values()][0]).toMatchObject({ nature: 'session' });
  expect([...b.notes.values()][0]?.titre).toMatch(/^Note du /);
  expect(bouton('Envoyer au second cerveau').disabled).toBe(true);
  fireEvent.click(bouton('Terminer'));
  await waitFor(() => expect(arreter).toHaveBeenCalled());
  expect(envoyer).not.toHaveBeenCalled();
});
it('laisse la place à la lecture : le bouton revient avec la liste', async () => {
  const b = carnet();
  await prise(b, 'Note fictive', 'Texte à lire');
  render(<Autis bibliotheque={b} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Note fictive/ }));
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  fireEvent.click(bouton('Enregistrements'));
  expect(bouton('Enregistrer')).toBeTruthy();
});
it('continue en arrière-plan et pendant la navigation, puis termine l’enregistrement actif', async () => {
  const b = carnet();
  const autre = await prise(b, 'Autre idée fictive', 'Autre texte');
  const fin = vi.spyOn(b, 'fin');
  render(<Autis bibliotheque={b} />);
  await enregistrer();
  const actif = [...b.notes.keys()].find((id) => id !== autre)!;
  expect(screen.queryByRole('button', { name: 'Ouvrir' })).toBeNull();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  fireEvent(document, new Event('visibilitychange'));
  expect(arreter).not.toHaveBeenCalled();
  fireEvent.click(bouton('Enregistrements'));
  fireEvent.click(screen.getByRole('button', { name: /^Autre idée fictive/ }));
  expect(screen.getByRole('textbox', { name: 'Titre de la note' }).getAttribute('value')).toBe(
    'Autre idée fictive',
  );
  expect(bouton('Ouvrir')).toBeTruthy();
  expect(arreter).not.toHaveBeenCalled();
  fireEvent.click(bouton('Terminer'));
  await waitFor(() => expect(fin).toHaveBeenCalledWith(actif));
  expect(fin).not.toHaveBeenCalledWith(autre);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
it('met en pause et reprend le même enregistrement sans clôturer ni créer de note', async () => {
  const b = carnet();
  const fin = vi.spyOn(b, 'fin');
  render(<Autis bibliotheque={b} />);
  await enregistrer();
  fireEvent.click(bouton('Pause'));
  await screen.findByRole('button', { name: 'Reprendre' });
  expect(fin).not.toHaveBeenCalled();
  fireEvent.click(bouton('Reprendre'));
  await screen.findByRole('button', { name: 'Pause' });
  expect(b.notes.size).toBe(1);
  expect(demarrer).toHaveBeenCalledTimes(2);
  fireEvent.click(bouton('Terminer'));
  await waitFor(() => expect(fin).toHaveBeenCalledOnce());
});
it('garde le temps déjà enregistré après une pause, et repart de la durée d’une ancienne prise', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const b = carnet();
  const id = await b.nouvelle('session');
  b.notes.set(id, {
    ...b.notes.get(id)!,
    titre: 'Prise fictive',
    local: false,
    morceaux: [{ rang: 0, etat: 'pret', texte: '' }],
    ecoute: { nombre: 1, secondes: 600 },
  });
  vi.spyOn(b, 'debut').mockResolvedValue();
  vi.spyOn(b, 'fin').mockResolvedValue();
  render(<Autis bibliotheque={b} />);
  await enregistrer();
  const temps = () => screen.getByRole('timer').textContent;
  await attendre(65_000);
  expect(temps()).toMatch(/^01:0[5-7]$/);
  fireEvent.click(bouton('Pause'));
  await screen.findByRole('button', { name: 'Reprendre' });
  expect(screen.getByText(/En pause/)).toBeTruthy();
  await attendre(30_000);
  expect(temps()).toMatch(/^01:0[5-7]$/);
  fireEvent.click(bouton('Reprendre'));
  await screen.findByRole('button', { name: 'Pause' });
  await attendre(10_000);
  expect(temps()).toMatch(/^01:1[5-8]$/);
  fireEvent.click(bouton('Terminer'));
  await waitFor(() => expect(screen.queryByRole('timer')).toBeNull());
  fireEvent.click(bouton('Enregistrements'));
  fireEvent.click(screen.getByRole('button', { name: /^Prise fictive/ }));
  fireEvent.click(screen.getByText('Reprendre, relire, exporter'));
  await waitFor(() => expect(bouton('Reprendre l’enregistrement').disabled).toBe(false));
  fireEvent.click(bouton('Reprendre l’enregistrement'));
  await screen.findByRole('button', { name: 'Pause' });
  await attendre(5_000);
  expect(temps()).toMatch(/^10:0[5-7]$/);
});
it('transmet à l’appli Mac le temps de la prise, pauses comprises', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  window.history.replaceState(null, '', '/?cadre=mac');
  const duree = vi.fn();
  const capture = vi.fn();
  vi.stubGlobal('webkit', {
    messageHandlers: {
      autisCapture: { postMessage: capture },
      autisDuree: { postMessage: duree },
    },
  });
  render(<Autis bibliotheque={carnet()} />);
  await enregistrer();
  await attendre(5000);
  expect(capture).toHaveBeenLastCalledWith(true);
  expect(duree.mock.lastCall![0]).toBeGreaterThanOrEqual(5);
  vi.unstubAllGlobals();
});
it('laisse les réglages à l’appli Mac quand elle les propose, et les ouvre à sa demande', async () => {
  window.history.replaceState(null, '', '/?cadre=mac');
  const { unmount } = render(<Autis bibliotheque={carnet()} />);
  expect(bouton('Réglages')).toBeTruthy();
  unmount();
  window.history.replaceState(null, '', '/?cadre=mac&reglages=appli');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('hors ligne')));
  render(<Autis bibliotheque={carnet()} />);
  expect(screen.queryByRole('button', { name: 'Réglages' })).toBeNull();
  fireEvent(window, new Event('autis-reglages'));
  expect(await screen.findByText('Réglages')).toBeTruthy();
  // Le retour de l’en-tête, et non la rubrique du même nom.
  fireEvent.click(document.querySelector('.autis-retour')!);
  expect(screen.queryByText('Réglages')).toBeNull();
  vi.unstubAllGlobals();
});
it('reste en pause si le micro refuse de repartir, sans clore l’enregistrement', async () => {
  const b = carnet();
  const fin = vi.spyOn(b, 'fin');
  render(<Autis bibliotheque={b} />);
  await enregistrer();
  fireEvent.click(bouton('Pause'));
  await screen.findByRole('button', { name: 'Reprendre' });
  demarrer.mockRejectedValueOnce(new Error('Micro occupé.'));
  fireEvent.click(bouton('Reprendre'));
  expect(await screen.findByText('Micro occupé.')).toBeTruthy();
  expect(fin).not.toHaveBeenCalled();
  await waitFor(() => expect(bouton('Reprendre').disabled).toBe(false));
  fireEvent.click(bouton('Reprendre'));
  await screen.findByRole('button', { name: 'Pause' });
  expect(b.notes.size).toBe(1);
});
