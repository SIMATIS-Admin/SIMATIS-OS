import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ecrireAtomique, ErreurAutis } from '../store.js';

const fichierSchema = z.object({
  revision: z.number().int().min(0),
  cles: z.object({ mistral: z.string().optional(), anthropic: z.string().optional() }),
});
type Fichier = z.infer<typeof fichierSchema>;
export type ClesScribe = Fichier['cles'];

/** Clés du scribe : Mistral pour l’écoute et la voix, Claude pour la réflexion. */
export class ReglagesScribe {
  private suite: Promise<unknown> = Promise.resolve();
  readonly fichier: string;
  constructor(
    private env: NodeJS.ProcessEnv,
    /** La clé Claude de la relecture sert aussi au scribe, tant qu’il n’a pas la sienne. */
    private relecture: { cleAnthropic(): Promise<string | undefined> } | null,
  ) {
    this.fichier = path.join(env.AUTIS_DATA_DIR!, 'reglages-scribe.json');
  }
  private async lire(): Promise<Fichier> {
    try {
      return fichierSchema.parse(JSON.parse(await readFile(this.fichier, 'utf8')));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { revision: 0, cles: {} };
      throw new ErreurAutis('Les réglages du scribe sont indisponibles.', 503);
    }
  }
  private async resoudre(f: Fichier): Promise<ClesScribe> {
    return {
      mistral: f.cles.mistral || this.env.MISTRAL_API_KEY || undefined,
      anthropic:
        f.cles.anthropic ||
        (await this.relecture?.cleAnthropic()) ||
        this.env.ANTHROPIC_API_KEY ||
        undefined,
    };
  }
  private async public(f: Fichier) {
    const cles = await this.resoudre(f);
    return {
      revision: f.revision,
      disponibles: { mistral: !!cles.mistral, anthropic: !!cles.anthropic },
    };
  }
  async cles() {
    return this.resoudre(await this.lire());
  }
  async etat() {
    return this.public(await this.lire());
  }
  async sauver(revision: number, cles: ClesScribe) {
    const action = this.suite
      .catch(() => undefined)
      .then(async () => {
        const f = await this.lire();
        if (f.revision !== revision)
          throw new ErreurAutis(
            'Les réglages ont changé sur un autre appareil. Rouvrez les réglages.',
            409,
          );
        const suivant = {
          revision: f.revision + 1,
          cles: {
            ...f.cles,
            ...(cles.mistral ? { mistral: cles.mistral } : {}),
            ...(cles.anthropic ? { anthropic: cles.anthropic } : {}),
          },
        };
        await ecrireAtomique(this.fichier, JSON.stringify(suivant));
        return this.public(suivant);
      });
    this.suite = action;
    return action;
  }
}
