import { useState, type ReactNode } from 'react';
import { ApiError } from '../../api.js';
import { Icon } from '../../icons.js';
import type { BoiteCopiee } from '../../messages.js';
import { nombre, pluriel, quandLong } from './textes.js';
import type { Boite } from './useBoite.js';

type Props = {
  slug: string;
  // À qui est la boîte, quand ce n'est pas celle de l'espace affiché.
  nom?: string | undefined;
  etat: BoiteCopiee;
  basculer: Boite['basculer'];
  // Vers les filtres proposés.
  onFiltres: () => void;
};

const CLE_CLASSER = 'simatis.mails.classer-dans-gmail';
const CLE_PASSE = 'simatis.mails.passe-sur-infomaniak';

// Un message à lire une seule fois. `quoi` : une autre valeur se montre de nouveau.
function useUneFois(cle: string, quoi: string): { vu: boolean; voir: () => void } {
  const [vu, setVu] = useState(() => {
    try {
      return localStorage.getItem(cle) === quoi;
    } catch {
      return true;
    }
  });
  const voir = () => {
    try {
      localStorage.setItem(cle, quoi);
    } catch {
      // Fenêtre privée : le message reviendra à la prochaine visite.
    }
    setVu(true);
  };
  return { vu, voir };
}

const Compris = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="btn sm" onClick={onClick}>
    Compris
  </button>
);

export const Parametres = ({ slug }: { slug: string }) => (
  <a className="btn" href={`#/${slug}/parametres`}>
    Ouvrir les paramètres
  </a>
);

const Bandeau = ({
  genre = '',
  icone = 'info',
  titre,
  children,
  action,
  alerte = false,
}: {
  genre?: string;
  icone?: string;
  titre?: string;
  children: ReactNode;
  action?: ReactNode;
  // À annoncer dès qu'il paraît : il répond à un clic.
  alerte?: boolean;
}) => (
  <div className={`mails-bandeau ${genre}`} role={alerte ? 'alert' : undefined}>
    <Icon name={icone} />
    <div>
      {titre && <b>{titre}</b>}
      <p>{children}</p>
    </div>
    {action}
  </div>
);

// La copie vient de Gmail et la même adresse est maintenant branchée chez Infomaniak.
function Passer({
  basculer,
  aGarder,
}: {
  basculer: Boite['basculer'];
  // Ce que la copie de Gmail n'a pas encore : une fois passé, plus rien ne vient de là-bas.
  aGarder: string | null;
}) {
  const [enCours, setEnCours] = useState(false);
  const [refus, setRefus] = useState<{ texte: string; reception: boolean } | null>(null);
  const demander = async (quandMeme: boolean) => {
    setEnCours(true);
    try {
      await basculer(quandMeme);
    } catch (e) {
      setRefus({
        texte: e instanceof Error ? e.message : 'Le passage n’a pas pu commencer.',
        reception: e instanceof ApiError && e.corps.code === 'reception',
      });
      setEnCours(false);
    }
  };
  const bouton = (nom: string, quandMeme: boolean) => (
    <button
      type="button"
      className={quandMeme ? 'btn' : 'btn primary'}
      disabled={enCours}
      onClick={() => void demander(quandMeme)}
    >
      {enCours ? 'Un instant…' : nom}
    </button>
  );
  if (refus?.reception)
    return (
      <Bandeau
        genre="attention"
        icone="alerte"
        alerte
        titre={refus.texte.replace(/\.$/, '')}
        action={bouton('Passer quand même', true)}
      >
        Si vous passez maintenant, vous ne les verrez plus ici tant que leur réception n’aura pas
        changé. Mieux vaut attendre ce changement.
      </Bandeau>
    );
  return (
    <Bandeau
      titre="Votre messagerie est maintenant chez Infomaniak"
      action={bouton('Passer sur Infomaniak', false)}
    >
      Vos mails, libellés et liens restent ici. Ce passage ne se défait pas.
      {aGarder && (
        <>
          {' '}
          {aGarder} Ce qui manque viendra d’Infomaniak, s’il l’a. Pour finir d’abord, rebranchez
          Gmail dans les paramètres.
        </>
      )}
      {refus && (
        <span role="alert" className="mails-erreur">
          {' '}
          {refus.texte}
        </span>
      )}
    </Bandeau>
  );
}

function Passe({
  retrouves,
  gardes,
  le,
  onFiltres,
}: {
  retrouves: number;
  gardes: number;
  le: string;
  onFiltres: () => void;
}) {
  const { vu, voir } = useUneFois(CLE_PASSE, le);
  if (vu) return null;
  return (
    <Bandeau
      icone="check"
      titre="Votre messagerie est passée sur Infomaniak"
      action={
        <div className="mails-bandeau-gestes">
          <button type="button" className="btn sm" onClick={onFiltres}>
            Voir les filtres proposés
          </button>
          <Compris onClick={voir} />
        </div>
      }
    >
      {pluriel(retrouves, 'mail retrouvé', 'mails retrouvés')}
      {gardes > 0
        ? `, ${nombre(gardes)} gardé${gardes > 1 ? 's' : ''} seulement dans l’OS.`
        : '. Rien ne manque.'}{' '}
      Les filtres de Gmail ne suivent pas&nbsp;: l’OS en propose d’après vos libellés.
    </Bandeau>
  );
}

function aGarder({ etat, copies, total, sansOriginal }: BoiteCopiee): string | null {
  if (etat === 'copie' && copies < total)
    return `La copie de Gmail n’est pas finie\u00a0: ${pluriel(copies, 'mail', 'mails')} sur ${nombre(total)}.`;
  if (!sansOriginal) return null;
  return sansOriginal > 1
    ? `${nombre(sansOriginal)} mails ne sont pas encore gardés en entier.`
    : '1 mail n’est pas encore gardé en entier.';
}

export const AutresMuettes = () => (
  <Bandeau genre="attention" icone="alerte" titre="Les boîtes de vos clients ne se chargent pas">
    Vous voyez seulement vos mails. L’OS réessaie tout seul.
  </Bandeau>
);

// Au-dessus de la liste : ce que l'OS a à dire de la boîte, le plus important seulement.
export function Bandeaux({ slug, nom, etat, basculer, onFiltres }: Props) {
  // Chaque boîte a le sien : ce qui est vrai de l'une ne dit rien de l'autre.
  const rappel = useUneFois(nom ? `${CLE_CLASSER}.${slug}` : CLE_CLASSER, 'vu');
  const avecNom = (titre: string) => (nom ? `${nom} : ${titre}` : titre);
  const { bascule } = etat;
  const panne = etat.erreur !== null || etat.aReconnecter;
  const { possible, raison, enAttente } = etat.classement;
  if (bascule?.etat === 'possible' && !nom)
    return <Passer basculer={basculer} aGarder={aGarder(etat)} />;
  if (bascule?.etat === 'autre_adresse')
    return (
      <Bandeau
        genre="attention"
        icone="alerte"
        titre={avecNom('Une autre boîte est branchée')}
        action={<Parametres slug={slug} />}
      >
        L’OS garde les mails de {etat.adresse}, et la messagerie branchée est celle de{' '}
        {bascule.adresse}. Branchez la même adresse pour continuer.
      </Bandeau>
    );
  return (
    <>
      {bascule?.etat === 'en_cours' && !panne && (
        <Bandeau
          titre={avecNom('L’OS retrouve vos mails chez Infomaniak')}
          action={
            <progress
              value={Math.min(bascule.vus, etat.copies)}
              max={etat.copies}
              aria-label="Avancement de la recherche"
            />
          }
        >
          Vous pouvez continuer à lire. Les nouveaux mails arrivent juste après.
        </Bandeau>
      )}
      {bascule?.etat === 'finie' && !nom && <Passe {...bascule} onFiltres={onFiltres} />}
      {!possible && !rappel.vu && (
        <Bandeau action={<Compris onClick={rappel.voir} />}>
          {nom
            ? `${nom} : vous écrivez, répondez et mettez en attente d’ici. Archiver, supprimer et classer se font dans Gmail.`
            : 'Vous écrivez, répondez et mettez en attente d’ici. Archiver, supprimer et classer arrivent avec Infomaniak : en attendant, cela se fait dans Gmail.'}
        </Bandeau>
      )}
      {possible && raison && <Bandeau>{avecNom(raison)}</Bandeau>}
      {possible && !raison && enAttente > 0 && !panne && (
        <Bandeau>
          {nom && `${nom} : `}
          {pluriel(enAttente, 'mail classé', 'mails classés')} ici{' '}
          {enAttente > 1 ? 'ne le sont' : 'ne l’est'} pas encore dans votre boîte. L’OS réessaie
          tout seul.
        </Bandeau>
      )}
      {panne && (
        <Bandeau
          genre="attention"
          icone="alerte"
          titre={avecNom(
            (etat.erreur ?? 'Aucune boîte n’est branchée sur cet espace').replace(/\.$/, ''),
          )}
          action={etat.aReconnecter && <Parametres slug={slug} />}
        >
          {bascule?.etat === 'en_cours' &&
            'Vos mails sont en train de passer chez Infomaniak\u00a0: l’OS reprendra tout seul. '}
          {etat.copies === 0
            ? 'L’OS réessaie tout seul.'
            : `Vous lisez la copie de l’OS${etat.releveLe ? `, à jour ${quandLong(etat.releveLe).replace(/^(\d)/, 'le $1')}` : ''}.`}
        </Bandeau>
      )}
      {!panne && etat.etat === 'copie' && etat.copies < etat.total && (
        <Bandeau
          titre={`Première copie de ${nom ? `la boîte ${nom}` : 'votre boîte'} : ${nombre(etat.copies)} mail${etat.copies > 1 ? 's' : ''} sur ${nombre(etat.total)}`}
          action={
            <progress value={etat.copies} max={etat.total} aria-label="Avancement de la copie" />
          }
        >
          Les plus récents arrivent d’abord. Vous pouvez déjà lire.
        </Bandeau>
      )}
    </>
  );
}
