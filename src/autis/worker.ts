import { ErreurRelecture, type Relire } from '../transcription/relecture.js';
import { readFile } from 'node:fs/promises';
import { NotesAutis, type NoteAutis } from './store.js';

type Transcrire = (audio: Buffer, mime: string) => Promise<string>;
type Exporter = (note: NoteAutis) => Promise<string>;
export class TravailleurAutis {
  private actif = false;
  constructor(
    private notes: NotesAutis,
    private transcrire: Transcrire | null,
    private exporter: Exporter | null,
    private relire: Relire | null = null,
  ) {}
  async reprendre() {
    for (const n of await this.notes.liste())
      await this.notes.modifier(n.id, (actuel) => ({
        ...actuel!,
        ...(actuel!.relecture?.etat === 'en_cours'
          ? { relecture: { ...actuel!.relecture, etat: 'attente' as const } }
          : {}),
        ...(actuel!.synthese?.etat === 'en_cours'
          ? { synthese: { ...actuel!.synthese, etat: 'attente' as const } }
          : {}),
        morceaux: actuel!.morceaux.map((m) =>
          m.etat === 'en_cours' ? { ...m, etat: 'attente' } : m,
        ),
        ...(actuel!.envoi?.etat === 'en_cours'
          ? { envoi: { ...actuel!.envoi, etat: 'attente' } }
          : {}),
      }));
  }
  async passer() {
    if (this.actif) return;
    this.actif = true;
    try {
      for (const n of await this.notes.liste()) {
        if (this.transcrire) {
          const morceau = n.morceaux.find((m) => m.etat === 'attente');
          if (morceau) {
            await this.notes.modifier(n.id, (a) => ({
              ...a!,
              morceaux: a!.morceaux.map((m) =>
                m.rang === morceau.rang ? { ...m, etat: 'en_cours' } : m,
              ),
            }));
            try {
              const texte = await this.transcrire(
                await readFile(this.notes.audio(n.id, morceau.rang)),
                morceau.mime,
              );
              await this.notes.modifier(n.id, (a) => {
                const morceaux = a!.morceaux.map((m) =>
                  m.rang === morceau.rang ? { ...m, etat: 'pret' as const, texte } : m,
                );
                return {
                  ...a!,
                  morceaux,
                  texte: [
                    a!.baseCapture?.texte,
                    ...morceaux
                      .filter((m) => m.rang >= (a!.baseCapture?.nombre ?? 0))
                      .map((m) => m.texte),
                  ]
                    .filter(Boolean)
                    .join('\n\n'),
                  revision: a!.revision + 1,
                  modifieLe: new Date().toISOString(),
                };
              });
            } catch {
              await this.notes.modifier(n.id, (a) => ({
                ...a!,
                morceaux: a!.morceaux.map((m) =>
                  m.rang === morceau.rang
                    ? {
                        ...m,
                        etat: 'echec',
                        erreur:
                          'La transcription a échoué. Le son est conservé ; vous pouvez réessayer.',
                      }
                    : m,
                ),
              }));
            }
          }
        }
        const pret = await this.notes.lire(n.id);
        if (
          this.relire &&
          pret.termine &&
          pret.morceaux.every((m) => m.etat === 'pret') &&
          pret.relecture?.etat === 'attente'
        ) {
          const entree = pret.texte;
          const brut = pret.relecture.brut || entree;
          await this.notes.modifier(n.id, (a) => ({
            ...a!,
            relecture: { etat: 'en_cours', brut },
          }));
          try {
            const texte = await this.relire(entree, { titre: pret.titre });
            await this.notes.modifier(n.id, (a) => {
              if (
                a!.revision !== pret.revision ||
                a!.texte !== entree ||
                a!.relecture?.etat !== 'en_cours'
              )
                return a!;
              return {
                ...a!,
                texte,
                relecture: { etat: 'corrige', brut },
                revision: a!.revision + 1,
                modifieLe: new Date().toISOString(),
              };
            });
          } catch (e) {
            await this.notes.modifier(n.id, (a) =>
              a!.relecture?.etat !== 'en_cours'
                ? a!
                : {
                    ...a!,
                    relecture: {
                      etat: 'echec',
                      brut,
                      erreur:
                        (e instanceof ErreurRelecture
                          ? e.message + ' '
                          : 'La relecture IA n’a pas abouti. ') +
                        'Le texte brut et le son sont conservés.',
                    },
                  },
            );
          }
        }
        const actuel = await this.notes.lire(n.id);
        if (this.relire && actuel.synthese?.etat === 'attente') {
          const revision = actuel.revision;
          await this.notes.modifier(n.id, (a) => ({
            ...a!,
            synthese: { ...a!.synthese!, etat: 'en_cours' },
          }));
          try {
            const texte = await this.relire(actuel.texte, {
              titre: actuel.titre,
              usage: 'synthese',
            });
            await this.notes.modifier(n.id, (a) => ({
              ...a!,
              synthese: { etat: 'prete', revision, texte },
            }));
          } catch {
            await this.notes.modifier(n.id, (a) => ({
              ...a!,
              synthese: {
                ...a!.synthese!,
                etat: 'echec',
                erreur:
                  'La synthèse n’a pas abouti. La transcription et l’audio sont conservés ; réessayez.',
              },
            }));
          }
        }
        if (this.exporter && actuel.envoi?.etat === 'attente') {
          await this.notes.modifier(n.id, (a) => ({
            ...a!,
            envoi: { ...a!.envoi!, etat: 'en_cours' },
          }));
          try {
            const chemin = await this.exporter(actuel);
            await this.notes.modifier(n.id, (a) => ({
              ...a!,
              envoi: { ...a!.envoi!, etat: 'envoye', chemin, erreur: undefined },
            }));
          } catch {
            await this.notes.modifier(n.id, (a) => ({
              ...a!,
              envoi: {
                ...a!.envoi!,
                etat: 'echec',
                erreur:
                  'L’envoi n’a pas abouti. La note est conservée ; réessayez lorsque le second cerveau est disponible.',
              },
            }));
          }
        }
      }
    } finally {
      this.actif = false;
    }
  }
}
