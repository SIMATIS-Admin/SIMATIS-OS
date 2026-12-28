import { Icon } from '../../../icons.js';
import { CompteRendu, SuiteVisio } from './CompteRendu.js';
import { MenuTache } from './MenusInbox.js';
import { DejaFait, Dehors, lienWeb, Pied, Principal, useDecision } from './Pied.js';
import { Proposition } from './Proposition.js';
import { pourQuand, RANGEMENTS, type DecisionRangeable } from './regles.js';
import { LivreBlanc, ReponseLinkedIn, ReponseMail, ReponsePartenaire } from './Reponse.js';
import { Reunion } from './Reunion.js';

// Ce qu'il y a à faire d'une entrée, selon sa nature, et le bouton qui la décide.
export function Contenu() {
  const { s, offre } = useDecision();
  const { slug } = s.instance;
  const lien = lienWeb(s.lien);
  if (s.proposition) return <Proposition p={s.proposition} />;
  if (offre) return <PropositionDeRangement p={offre} />;
  if (s.type === 'compte_rendu') {
    const dossier = s.compteRenduPrepare?.dossier;
    if (dossier) return <SuiteVisio dossier={dossier} />;
    return (
      <>
        {s.reunion && <Reunion key={s.contact?.id ?? s.entreprise?.id} />}
        <CompteRendu />
      </>
    );
  }
  if (s.reunion) return <Reunion key={s.contact?.id ?? s.entreprise?.id} seule />;
  if (s.livreBlanc) return <LivreBlanc email={s.livreBlanc.email} />;
  if (s.partage) return <ReponsePartenaire />;
  if (s.origine === 'linkedin') return <ReponseLinkedIn />;
  if (s.type === 'mail_a_repondre' || s.type === 'brouillon_non_envoye') return <ReponseMail />;
  if (s.type === 'devis' || s.type === 'diagnostic')
    return (
      <Pied>
        <a
          className="btn primary"
          href={`#/${slug}/${s.type === 'devis' ? 'devis' : 'diagnostics'}`}
        >
          {s.type === 'devis' ? 'Écrire le devis' : 'Ouvrir les diagnostics'}
        </a>
        <DejaFait />
      </Pied>
    );
  return (
    <Pied>
      <EnTache principal />
      {lien && <Dehors href={lien}>Ouvrir la source</Dehors>}
      <DejaFait />
    </Pied>
  );
}

function EnTache({ principal = false }: { principal?: boolean }) {
  const { s, gestes, decider, maintenant } = useDecision();
  return (
    <MenuTache
      s={s}
      classe={`btn${principal ? ' primary' : ''}`}
      contenu="En faire une tâche"
      onCreer={(titre, date) => decider(() => gestes.enTache(s.id, titre, date, maintenant))}
    />
  );
}

// Claude pense qu'elle n'attend plus de réponse : le pilote l'accepte, ou la garde.
function PropositionDeRangement({ p }: { p: DecisionRangeable }) {
  const { s, gestes, decider, occupe, maintenant } = useDecision();
  const { icone, nom } = RANGEMENTS[p];
  const date = s.tri?.echeance ?? s.echeance;
  return (
    <>
      <div className="inbox-avis">
        <b>
          Claude propose : {nom.charAt(0).toLowerCase() + nom.slice(1)}
          {p === 'tache' && date ? `, ${pourQuand(date, maintenant)}` : ''}
        </b>
        <p>{s.tri?.raison}</p>
        {s.tri?.doublonDe && <p>Déjà dans la liste : « {s.tri.doublonDe.titre} »</p>}
      </div>
      <Pied>
        <Principal
          icone={icone}
          onClick={() =>
            decider(() =>
              gestes.appliquer(
                [{ s, genre: p, date: s.tri?.echeance ?? s.echeance, coche: true }],
                maintenant,
              ),
            )
          }
        >
          {nom}
        </Principal>
        <button
          type="button"
          className="btn"
          disabled={occupe}
          onClick={() => void gestes.laisser(s)}
        >
          La laisser dans la liste
        </button>
      </Pied>
    </>
  );
}

// Le message d'origine, en entier : on ne décide pas sur un extrait.
export function Origine() {
  const { s } = useDecision();
  if (!s.contenu) return null;
  const nom = s.contact?.nom ?? s.entreprise?.nom;
  return (
    <figure className="inbox-recu">
      <figcaption>
        <Icon name={s.origine === 'linkedin' ? 'users' : 'repondre'} />
        <b>{nom ?? 'Message d’origine'}</b>
      </figcaption>
      <blockquote>{s.contenu}</blockquote>
    </figure>
  );
}
