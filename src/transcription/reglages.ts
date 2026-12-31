import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ecrireAtomique, ErreurAutis } from '../autis/store.js';
import { creerRelecture, ErreurRelecture, type Relire } from './relecture.js';

export const fournisseurSchema = z.enum(['openai', 'anthropic']);
const fichierSchema = z.object({
  revision: z.number().int().min(0),
  fournisseur: fournisseurSchema,
  cles: z.object({ openai: z.string().optional(), anthropic: z.string().optional() }),
  automatique: z.boolean().optional(),
});
type Fichier = z.infer<typeof fichierSchema>;
export class ReglagesRelecture {
  private suite: Promise<unknown> = Promise.resolve();
  readonly fichier: string;
  constructor(
    private env: NodeJS.ProcessEnv,
    private fetchFn: typeof fetch = fetch,
  ) {
    this.fichier = path.join(env.AUTIS_DATA_DIR!, 'reglages-relecture.json');
  }
  private async lire(): Promise<Fichier> {
    try {
      return fichierSchema.parse(JSON.parse(await readFile(this.fichier, 'utf8')));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        return {
          revision: 0,
          fournisseur: fournisseurSchema.parse(this.env.AUTIS_RELECTURE_FOURNISSEUR || 'openai'),
          cles: {},
        };
      throw new ErreurAutis('Les réglages de relecture sont indisponibles.', 503);
    }
  }
  private cle(c: Fichier, fournisseur = c.fournisseur) {
    return (
      c.cles[fournisseur] ||
      (fournisseur === 'openai' ? this.env.OPENAI_API_KEY : this.env.ANTHROPIC_API_KEY)
    );
  }
  private public(c: Fichier) {
    return {
      revision: c.revision,
      fournisseur: c.fournisseur,
      actif: this.env.AUTIS_RELECTURE === 'on',
      automatique: !!c.automatique,
      disponibles: { openai: !!this.cle(c, 'openai'), anthropic: !!this.cle(c, 'anthropic') },
    };
  }
  async etat() {
    return this.public(await this.lire());
  }
  /** Clé Claude du serveur, quel que soit le fournisseur choisi pour la relecture. */
  async cleAnthropic() {
    return this.cle(await this.lire(), 'anthropic');
  }
  /** Titre et synthèse demandés dès qu’une prise est relue ; éteint tant que rien n’est choisi. */
  async automatique() {
    return !!(await this.lire()).automatique;
  }
  async sauver(
    revision: number,
    fournisseur: Fichier['fournisseur'],
    cle?: string,
    automatique?: boolean,
  ) {
    const action = this.suite
      .catch(() => undefined)
      .then(async () => {
        const c = await this.lire();
        if (c.revision !== revision)
          throw new ErreurAutis(
            'Les réglages ont changé sur un autre appareil. Rouvrez les réglages.',
            409,
          );
        const suivant = {
          ...c,
          revision: c.revision + 1,
          fournisseur,
          cles: { ...c.cles, ...(cle ? { [fournisseur]: cle } : {}) },
          ...(automatique === undefined ? {} : { automatique }),
        };
        if (!this.cle(suivant))
          throw new ErreurAutis('Ajoutez la clé API de ce fournisseur avant de l’utiliser.');
        await ecrireAtomique(this.fichier, JSON.stringify(suivant));
        return this.public(suivant);
      });
    this.suite = action;
    return action;
  }
  readonly relire: Relire = async (texte, contexte) => {
    const c = await this.lire();
    const cle = this.cle(c);
    if (!cle)
      throw new ErreurRelecture('Configurez la clé du fournisseur choisi dans les réglages Autis.');
    // Le choix est figé au début de cette relecture, sans bascule vers un autre fournisseur.
    return creerRelecture(
      {
        cle,
        fournisseur: c.fournisseur,
        modele:
          c.fournisseur === 'openai'
            ? this.env.AUTIS_RELECTURE_MODEL || 'gpt-6-luna'
            : this.env.AUTIS_RELECTURE_ANTHROPIC_MODEL || 'claude-haiku-5-5',
        cerveau: this.env.AUTIS_CERVEAU_DIR,
        instance: this.env.AUTIS_VISIOS_INSTANCE,
      },
      this.fetchFn,
    )(texte, contexte);
  };
}
