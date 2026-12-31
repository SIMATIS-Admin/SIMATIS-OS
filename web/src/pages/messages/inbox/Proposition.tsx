import { useState, type ReactNode } from 'react';
import { decider as deciderProposition, type PropositionItem } from '../../../api.js';
import { htmlSur } from '../../../html.js';
import { enTete, quandLong } from '../textes.js';
import { Champ } from './CompteRendu.js';
import { CompteRenduRendu } from './CompteRenduRendu.js';
import { Pied, Principal, useDecision, useEnvoi } from './Pied.js';
import { pourQuand } from './regles.js';

const str = (v: unknown) => (typeof v === 'string' ? v : '');

// Bouton qui valide, bouton qui écarte, et ce qui se passe ensuite.
function decision(type: string): [valider: string, ecarter: string, suite: string] {
  if (type === 'email.brouillon')
    return [
      'Créer le brouillon',
      'Écarter',
      'Le brouillon est créé dans votre boîte mail, sans signature. C’est vous qui l’envoyez.',
    ];
  if (type === 'crm.tache')
    return ['Créer la tâche', 'Écarter', 'La tâche est créée dans l’outil du client.'];
  if (type === 'rdv.creer')
    return [
      'Créer le rendez-vous',
      'Écarter',
      'Il s’ajoute à votre agenda. Personne n’est prévenu.',
    ];
  if (type === 'reservation.confirmer')
    return [
      'Confirmer le rendez-vous',
      'Écarter',
      'Confirmé, il s’ajoute à votre agenda et l’invitation part avec le lien de la visio. Écarté, personne n’est prévenu.',
    ];
  if (type === 'devis.transmettre')
    return [
      'Transmettre le devis',
      'Écarter',
      'C’est un engagement auprès du client : il ne part qu’avec votre accord.',
    ];
  if (type === 'partenaire.mission_recue')
    return ['Accepter la mission', 'Refuser', 'Le partenaire est prévenu de votre réponse.'];
  if (type === 'partenaire.suppression')
    return [
      'Supprimer ici aussi',
      'Garder ici',
      'Gardée, la fiche reste ici et ne se synchronise plus avec ce partenaire.',
    ];
  if (type.startsWith('partenaire.'))
    return ['Envoyer au partenaire', 'Écarter', 'Le partenaire reçoit ce contenu tel quel.'];
  return [
    'Ajouter au second cerveau',
    'Écarter',
    'Elle y arrive en brouillon : vous la relirez là-bas avant qu’elle compte.',
  ];
}

// Une réservation du site validée trop tard, ou que l'agenda a refusée : le dire, plutôt que
// « validée ».
const SANS_RENDEZ_VOUS: Record<string, string> = {
  prise:
    'Cette heure n’est plus libre dans votre agenda. Un mail propose au contact d’en choisir une autre.',
  manquee: 'Cette heure est trop proche ou déjà passée. Une entrée vous invite à rappeler.',
  a_reessayer:
    'Le rendez-vous n’a pas pu être écrit. Il revient dans l’Inbox pour un nouvel essai.',
};

const Faits = ({ l }: { l: [string, ReactNode][] }) => {
  const connus = l.filter(([, v]) => v !== null && v !== false && v !== '');
  return connus.length === 0 ? null : (
    <dl className="inbox-faits">
      {connus.map(([nom, v]) => (
        <div key={nom}>
          <dt>{nom}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
};

export function Proposition({ p }: { p: PropositionItem }) {
  const { s, maintenant, occupe } = useDecision();
  const envoyer = useEnvoi();
  const { contenu: c } = p;
  const [edition, setEdition] = useState(false);
  const [objet, setObjet] = useState(str(c.objet));
  const [corps, setCorps] = useState(str(c.corps));
  const modifie = objet !== str(c.objet) || corps !== str(c.corps);
  const [valider, ecarter, suite] = decision(p.type);
  const qui = p.contact && [p.contact.nom, p.contact.entreprise].filter(Boolean).join(', ');

  const rendre = (choix: 'valider' | 'ecarter') =>
    envoyer(
      async () => {
        const r = await deciderProposition(
          s.instance.slug,
          p.id,
          choix,
          choix === 'valider' && modifie ? { ...c, objet, corps } : undefined,
        );
        const issue = r.resultat as { erreur?: string; suite?: string; raison?: string } | null;
        if (r.statut === 'echec')
          throw new Error(issue?.erreur ?? 'Validée, mais l’OS n’a pas pu l’appliquer.');
        const autrement = SANS_RENDEZ_VOUS[issue?.suite ?? ''];
        if (autrement) throw new Error(`${autrement}${issue?.raison ? ` ${issue.raison}` : ''}`);
        return {};
      },
      choix === 'valider' ? 'proposition validée.' : 'proposition écartée.',
    );

  return (
    <>
      {p.type === 'email.brouillon' && (
        <div className="inbox-lettre prete">
          <p className="inbox-lettre-t">
            <b>Écrit par Claude, à relire</b>
            <span>Pour {qui ? `${qui} (${str(c.to)})` : str(c.to)}</span>
          </p>
          {edition ? (
            <>
              <Champ nom="Objet">
                {(id) => (
                  <input
                    id={id}
                    className="input"
                    value={objet}
                    onChange={(e) => setObjet(e.target.value)}
                  />
                )}
              </Champ>
              <textarea
                aria-label="Texte du mail"
                className="inbox-texte"
                rows={10}
                value={corps}
                onChange={(e) => setCorps(e.target.value)}
              />
            </>
          ) : (
            <>
              <p className="inbox-objet">{objet}</p>
              <div className="inbox-texte" dangerouslySetInnerHTML={{ __html: htmlSur(corps) }} />
            </>
          )}
          <button type="button" className="mails-lien" onClick={() => setEdition(!edition)}>
            {edition ? 'Terminer la modification' : 'Modifier le texte'}
          </button>
        </div>
      )}
      {p.type === 'email.brouillon' && Array.isArray(c.controles) && c.controles.length > 0 && (
        <details className="inbox-cr">
          <summary>
            <b>Vérifié avant rédaction</b>
          </summary>
          <ul>
            {(c.controles as string[]).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      )}
      {p.type === 'crm.tache' && (
        <>
          <p>{str(c.detail)}</p>
          <Faits
            l={[
              ['Pour', qui],
              ['Échéance', str(c.echeance) && enTete(pourQuand(str(c.echeance), maintenant))],
            ]}
          />
        </>
      )}
      {p.type === 'rdv.creer' && (
        <Faits
          l={[
            ['Avec', qui],
            ['Début', str(c.debut) && enTete(quandLong(str(c.debut)))],
            ['Durée', typeof c.dureeMinutes === 'number' && `${c.dureeMinutes} min`],
            ['Lieu', str(c.lieu)],
          ]}
        />
      )}
      {p.type === 'reservation.confirmer' && (
        <Faits
          l={[
            ['Avec', [str(c.nom), str(c.entreprise)].filter(Boolean).join(', ')],
            ['Email', str(c.email)],
            ['Téléphone', str(c.telephone)],
            ['Heure choisie', str(c.debut) && enTete(quandLong(str(c.debut)))],
            ['Message', str(c.message)],
            ['À vérifier', Array.isArray(c.raisons) && enTete((c.raisons as string[]).join(', '))],
          ]}
        />
      )}
      {p.type === 'note.second_cerveau' && (
        <>
          <CompteRenduRendu texte={str(c.texte)} />
          <Faits l={[['Destination', str(c.destination)]]} />
        </>
      )}
      {p.type === 'devis.transmettre' && (
        <Faits
          l={[
            ['Devis', str(c.numero)],
            [
              'Montant',
              typeof c.montant === 'number' &&
                `${Math.round(c.montant).toLocaleString('fr-FR')} € HT`,
            ],
          ]}
        />
      )}
      {p.type.startsWith('partenaire.') && (
        <>
          <Faits
            l={[
              ['Partenaire', str(c.partenaire)],
              ['Objet', str(c.sujet)],
            ]}
          />
          <p className="inbox-entier">{str(c.consigne) || str(c.texte) || str(c.message)}</p>
        </>
      )}
      {suite && <p className="inbox-aide">{suite}</p>}
      <Pied>
        <Principal icone="check" onClick={() => rendre('valider')}>
          {valider}
        </Principal>
        <button type="button" className="btn" disabled={occupe} onClick={() => rendre('ecarter')}>
          {ecarter}
        </button>
      </Pied>
    </>
  );
}
