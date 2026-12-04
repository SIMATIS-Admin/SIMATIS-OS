// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChampDictee, DicteeProvider } from './ChampDictee.js';
import { capturerMicro } from './microphone.js';
import { dicteeDisponible, transcrireDictee } from './api.js';
vi.mock('./microphone.js', () => ({ capturerMicro: vi.fn() }));
vi.mock('./api.js', () => ({ dicteeDisponible: vi.fn(), transcrireDictee: vi.fn() }));
const sauvegarde = vi.fn();
function differe<T>() {
  let resolve!: (valeur: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function Formulaire() {
  const [un, setUn] = useState('Avant après.');
  const [deux, setDeux] = useState('Autre commentaire.');
  return (
    <DicteeProvider slug="fictif">
      <ChampDictee
        label="Commentaire"
        titre="Préconisation A"
        valeur={un}
        onChange={setUn}
        onBlur={() => undefined}
        onDictee={(v) => {
          setUn(v);
          sauvegarde('A', v);
        }}
      />
      <ChampDictee
        label="Commentaire"
        titre="Préconisation B"
        valeur={deux}
        onChange={setDeux}
        onBlur={() => undefined}
        onDictee={(v) => {
          setDeux(v);
          sauvegarde('B', v);
        }}
      />
      <button onClick={() => setUn('Texte actualisé.')}>Actualiser le champ</button>
    </DicteeProvider>
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(dicteeDisponible).mockResolvedValue(true);
  vi.mocked(transcrireDictee).mockResolvedValue('le texte dicté');
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    cb();
    return 1;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function capture() {
  const fin = differe<Blob>();
  const arreter = vi.fn(() => fin.resolve(new Blob(['son-fictif'], { type: 'audio/webm' })));
  vi.mocked(capturerMicro).mockResolvedValue({ fin: fin.promise, arreter });
  return { fin, arreter };
}
describe('Micro de chaque champ', () => {
  it('insère au curseur du champ choisi et enregistre ce seul commentaire', async () => {
    capture();
    render(<Formulaire />);
    const champ = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Commentaire · Préconisation A',
    });
    champ.focus();
    champ.setSelectionRange(5, 5);
    fireEvent.click(screen.getByRole('button', { name: 'Dicter · Préconisation A' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Arrêter et transcrire · Préconisation A' }),
    );
    await waitFor(() => expect(champ.value).toBe('Avant le texte dicté après.'));
    expect(sauvegarde).toHaveBeenCalledWith('A', 'Avant le texte dicté après.');
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Commentaire · Préconisation B' })
        .value,
    ).toBe('Autre commentaire.');
  });
  it('remplace une sélection et verrouille les autres micros pendant une prise', async () => {
    capture();
    render(<Formulaire />);
    const champ = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Commentaire · Préconisation A',
    });
    champ.setSelectionRange(0, 5);
    fireEvent.click(screen.getByRole('button', { name: 'Dicter · Préconisation A' }));
    const stop = await screen.findByRole('button', {
      name: 'Arrêter et transcrire · Préconisation A',
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Dicter · Préconisation B' }).disabled,
    ).toBe(true);
    expect(champ.readOnly).toBe(true);
    fireEvent.click(stop);
    await waitFor(() => expect(champ.value).toBe('le texte dicté après.'));
  });
  it('annule une transcription et ignore sa réponse tardive', async () => {
    capture();
    const rendu = differe<string>();
    vi.mocked(transcrireDictee).mockReturnValue(rendu.promise);
    render(<Formulaire />);
    fireEvent.click(screen.getByRole('button', { name: 'Dicter · Préconisation A' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Arrêter et transcrire · Préconisation A' }),
    );
    await screen.findByText('Transcription en cours…');
    fireEvent.click(screen.getByRole('button', { name: 'Annuler la dictée · Préconisation A' }));
    await act(async () => {
      rendu.resolve('Résultat tardif.');
      await Promise.resolve();
    });
    expect(sauvegarde).not.toHaveBeenCalled();
  });
  it('préserve une actualisation du champ survenue pendant la transcription', async () => {
    capture();
    const rendu = differe<string>();
    vi.mocked(transcrireDictee).mockReturnValue(rendu.promise);
    render(<Formulaire />);
    fireEvent.click(screen.getByRole('button', { name: 'Dicter · Préconisation A' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Arrêter et transcrire · Préconisation A' }),
    );
    await screen.findByText('Transcription en cours…');
    fireEvent.click(screen.getByText('Actualiser le champ'));
    await act(async () => {
      rendu.resolve('Dictée conservée.');
      await Promise.resolve();
    });
    expect(sauvegarde).not.toHaveBeenCalled();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Commentaire · Préconisation A' })
        .value,
    ).toBe('Texte actualisé.');
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter au commentaire' }));
    expect(sauvegarde).toHaveBeenCalledWith('A', 'Texte actualisé. Dictée conservée.');
  });
  it('explique un refus de permission sans modifier le texte', async () => {
    vi.mocked(capturerMicro).mockRejectedValue(new DOMException('Refus', 'NotAllowedError'));
    render(<Formulaire />);
    fireEvent.click(screen.getByRole('button', { name: 'Dicter · Préconisation A' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Autorisez le microphone');
    expect(sauvegarde).not.toHaveBeenCalled();
  });
  it('libère la capture quand le formulaire disparaît', async () => {
    const c = capture();
    const { unmount } = render(<Formulaire />);
    fireEvent.click(screen.getByRole('button', { name: 'Dicter · Préconisation A' }));
    await screen.findByText('Dictée en cours…');
    const signal = vi.mocked(capturerMicro).mock.calls[0]![0];
    unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => {
      c.fin.resolve(new Blob(['son-fictif']));
      await Promise.resolve();
    });
    expect(transcrireDictee).not.toHaveBeenCalled();
  });
});
