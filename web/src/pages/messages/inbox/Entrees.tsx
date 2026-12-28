import { useRef, useState } from 'react';
import { Annonce } from '../Annonce.js';
import { ColonneInbox } from './ColonneInbox.js';
import { gestesInbox } from './gestes.js';
import { ListeInbox } from './ListeInbox.js';
import { clients, groupes, NATURES, VUES, type OrdreInbox, type VueInbox } from './regles.js';
import { useEntrees } from './useEntrees.js';
import './inbox.css';

type Props = {
  slug: string;
  vue: VueInbox;
  // Entrée ouverte, ou « nouvelle » pour en ajouter une.
  entree?: string;
  // Prévient le menu, dont la pastille compte les entrées.
  onChange?: () => void;
};

const CLE_ORDRE = 'simatis.inbox.ordre';
const ordreGarde = (): OrdreInbox => {
  try {
    return localStorage.getItem(CLE_ORDRE) === 'arrivee' ? 'arrivee' : 'echeance';
  } catch {
    return 'echeance';
  }
};

export function Entrees({ slug, vue: demandee, entree, onChange }: Props) {
  const source = useEntrees(slug, onChange);
  const { entrees, annonce } = source;
  const gestes = gestesInbox(slug, source);
  // Une entrée ouverte garde derrière elle la vue d'où elle vient.
  const [vue, setVue] = useState(demandee);
  if (!entree && vue !== demandee) setVue(demandee);
  const [ordre, setOrdre] = useState(ordreGarde);
  const [colonneOuverte, setColonneOuverte] = useState(false);
  const boutonColonne = useRef<HTMLButtonElement>(null);
  const maintenant = new Date();

  const l = entrees ?? [];
  const titre =
    VUES.find((v) => v.vue === vue)?.nom ??
    NATURES.find((n) => `n:${n.nature}` === vue)?.nom ??
    clients(l, slug, maintenant).find((c) => c.cle === vue)?.nom ??
    'Client';
  const fermer = () => {
    if (!colonneOuverte) return;
    setColonneOuverte(false);
    boutonColonne.current?.focus();
  };

  return (
    <div className="mails inbox">
      <ColonneInbox
        slug={slug}
        vue={vue}
        entrees={l}
        maintenant={maintenant}
        ouverte={colonneOuverte}
        onFermer={fermer}
      />
      {colonneOuverte && (
        <button
          type="button"
          className="mails-voile"
          aria-label="Fermer les vues"
          onClick={fermer}
        />
      )}
      <ListeInbox
        slug={slug}
        vue={vue}
        titre={titre}
        entrees={entrees}
        echec={source.echec}
        relire={source.relire}
        groupes={groupes(l, vue, ordre, maintenant)}
        ordre={ordre}
        onOrdre={(o) => {
          setOrdre(o);
          try {
            localStorage.setItem(CLE_ORDRE, o);
          } catch {
            // Fenêtre privée : l'ordre vaut pour cette visite.
          }
        }}
        maintenant={maintenant}
        gestes={gestes}
        annuler={source.annuler}
        ouverte={entree}
        boutonColonne={boutonColonne}
        colonneOuverte={colonneOuverte}
        onColonne={() => setColonneOuverte(true)}
        onRevue={() => undefined}
      />
      <Annonce fait={annonce} onAnnuler={source.annuler} onFini={source.oublier} />
    </div>
  );
}
