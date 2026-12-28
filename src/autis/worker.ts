import { ErreurRelecture, type Relire } from '../transcription/relecture.js';
import { readFile, rm } from 'node:fs/promises';
import type { Assembler } from './ecoute.js';
import { nomAutomatique, NotesAutis, type Morceau, type NoteAutis } from './store.js';

type Transcrire = (sons: { audio: Buffer; mime: string }[]) => Promise<string>;
type Exporter = (note: NoteAutis) => Promise<string>;
// Trois morceaux de 10 s remplissent la fenêtre de 30 s du moteur. Le carnet continue d'envoyer
// des morceaux courts : une coupure ne fait perdre que les dernières secondes.
const MORCEAUX_PAR_LOT = 3;
// Environ deux minutes de parole : en dessous, relire la note va plus vite que lire sa synthèse.
const TEXTE_LONG = 1500;
function prochainLot(morceaux: Morceau[]): Morceau[] {
  const debut = morceaux.findIndex((m) => m.etat === 'attente');
  if (debut < 0) return [];
  const lot = morceaux.slice(debut, debut + MORCEAUX_PAR_LOT);
  const fin = lot.findIndex((m) => m.etat !== 'attente');
  return fin < 0 ? lot : lot.slice(0, fin);
}

export class TravailleurAutis {
  private actif = false;
  private assemblage = false;
  constructor(
    private notes: NotesAutis,
    private transcrire: Transcrire | null,
    private exporter: Exporter | null,
    private relire: Relire | null = null,
    private reunir: Assembler | null = null,
    private automatique: () => Promise<boolean> = () => Promise.resolve(false),
    private signaler: (message: string) => void = () => {},
  ) {}
  /** Dit la cause d’un échec quand elle est présentable ; le détail peut citer la note. */
  private cause(etape: string, e: unknown) {
    const connue = e instanceof ErreurRelecture ? e.message : '';
    this.signaler(`${etape} : ${connue || (e instanceof Error ? e.name : 'erreur inconnue')}`);
    return connue ? `${connue} ` : '';
  }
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
  private async transcrireLot(id: string, rangs: number[]): Promise<boolean> {
    const changer = (suite: (m: Morceau) => Partial<Morceau>) => (m: Morceau) =>
      rangs.includes(m.rang) ? { ...m, ...suite(m) } : m;
    const { morceaux } = await this.notes.modifier(id, (a) => ({
      ...a!,
      morceaux: a!.morceaux.map(changer(() => ({ etat: 'en_cours', erreur: undefined }))),
    }));
    try {
      const texte = await this.transcrire!(
        await Promise.all(
          rangs.map(async (rang) => ({
            audio: await readFile(this.notes.audio(id, rang)),
            mime: morceaux.find((m) => m.rang === rang)!.mime,
          })),
        ),
      );
      await this.notes.modifier(id, (a) => {
        // Le texte du lot est porté par son premier morceau ; les suivants n'ajoutent rien.
        const suite = a!.morceaux.map(
          changer((m) => ({ etat: 'pret', texte: m.rang === rangs[0] ? texte : '' })),
        );
        return {
          ...a!,
          morceaux: suite,
          texte: [
            a!.baseCapture?.texte,
            ...suite.filter((m) => m.rang >= (a!.baseCapture?.nombre ?? 0)).map((m) => m.texte),
          ]
            .filter(Boolean)
            .join('\n\n'),
          revision: a!.revision + 1,
          modifieLe: new Date().toISOString(),
        };
      });
      return true;
    } catch {
      await this.notes.modifier(id, (a) => ({
        ...a!,
        morceaux: a!.morceaux.map(
          changer(() => ({
            etat: 'echec',
            erreur: 'La transcription a échoué. Le son est conservé ; vous pouvez réessayer.',
          })),
        ),
      }));
      return false;
    }
  }
  /** Une prise à la fois, à part de `passer` : une longue écoute ne retarde pas une transcription. */
  async assembler() {
    if (this.assemblage || !this.reunir) return;
    this.assemblage = true;
    try {
      const n = (await this.notes.liste()).find(
        ({ termine, morceaux, ecoute }) =>
          termine &&
          morceaux.length > 0 &&
          morceaux.every((m) => m.etat === 'pret' || m.etat === 'echec') &&
          ecoute?.nombre !== morceaux.length,
      );
      if (!n) return;
      const nombre = n.morceaux.length;
      const sortie = this.notes.ecoute(n.id);
      const secondes = await this.reunir(
        n.morceaux.map((m) => this.notes.audio(n.id, m.rang)),
        sortie,
      ).catch(() => null);
      try {
        await this.notes.modifier(n.id, (a) => {
          if (!a) throw new Error('note absente');
          return { ...a, ecoute: { nombre, secondes } };
        });
      } catch {
        // Supprimée pendant l’assemblage : son contenu ne doit pas lui survivre.
        await rm(sortie, { force: true });
      }
    } finally {
      this.assemblage = false;
    }
  }
  async passer() {
    if (this.actif) return;
    this.actif = true;
    try {
      for (const n of await this.notes.liste()) {
        if (this.transcrire) {
          const lot = prochainLot(n.morceaux).map((m) => m.rang);
          // Un son abîmé ne doit pas condamner ses voisins : le lot refusé est repris un par un.
          if (lot.length && !(await this.transcrireLot(n.id, lot)) && lot.length > 1)
            for (const rang of lot) await this.transcrireLot(n.id, [rang]);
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
            const enchainer = !!texte.trim() && (await this.automatique().catch(() => false));
            const titre =
              enchainer && nomAutomatique(pret)
                ? await this.relire(texte, { usage: 'titre' }).catch((e: unknown) => {
                    this.cause('titre', e);
                    return pret.titre;
                  })
                : pret.titre;
            await this.notes.modifier(n.id, (a) => {
              if (
                a!.revision !== pret.revision ||
                a!.texte !== entree ||
                a!.relecture?.etat !== 'en_cours'
              )
                return a!;
              const revision = a!.revision + 1;
              return {
                ...a!,
                // Écrit avec le texte : une version de plus mettrait en conflit une saisie commencée.
                titre,
                texte,
                relecture: { etat: 'corrige', brut },
                ...(enchainer && texte.length >= TEXTE_LONG
                  ? {
                      synthese: {
                        etat: 'attente' as const,
                        revision,
                        texte: a!.synthese?.texte ?? '',
                      },
                    }
                  : {}),
                revision,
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
                        (this.cause('relecture', e) || 'La relecture IA n’a pas abouti. ') +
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
          } catch (e) {
            const cause = this.cause('synthèse', e);
            await this.notes.modifier(n.id, (a) => ({
              ...a!,
              synthese: {
                ...a!.synthese!,
                etat: 'echec',
                erreur: `La synthèse n’a pas abouti. ${cause}La transcription et l’audio sont conservés ; réessayez.`,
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
