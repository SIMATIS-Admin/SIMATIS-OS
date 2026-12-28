// Un mail déjà composé, à remettre tel quel. `cci` : les destinataires cachés, que le message ne porte
// pas et qui sont déjà dans `destinataires`.
export type MailBrut = {
  brut: string;
  de: string;
  destinataires: string[];
  cci: string[];
  threadId?: string;
};
// `copie: false` : parti, mais absent des mails envoyés de la boîte.
export type MailParti = { cle?: string; refusees?: string[]; copie?: boolean };

// Pourquoi un mail n'est pas parti, et ce qu'on peut en faire. `reessayer` : rien n'est parti, une
// nouvelle tentative est sans risque. `corriger` : le pilote doit agir. `verifier` : coupé pendant
// l'envoi, il est peut-être parti et ne doit jamais être rejoué tout seul.
export type SuiteEnvoi = 'reessayer' | 'corriger' | 'verifier';
export class EnvoiRefuse extends Error {
  constructor(
    message: string,
    readonly suite: SuiteEnvoi,
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}
