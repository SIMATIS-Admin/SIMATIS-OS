import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../icons.js';
import type { CommandeAutis } from '../../visio/volet.js';
import type { EnDirect } from './useDirect.js';
import { raison } from './useRelu.js';

// Autis tourne sur le Mac. Un iPad se dit Mac, mais il a un écran tactile.
export const surMac = () => /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
// Le temps qu'Autis s'ouvre et que l'OS reçoive de ses nouvelles ; un ancien Autis n'en donne
// qu'après trente secondes de son.
const DEMARRAGE = 45_000;
const EN_ATTENTE: Record<CommandeAutis, string> = {
  pause: 'Mise en pause…',
  reprendre: 'Reprise…',
  arreter: 'Arrêt…',
};
const duree = (secondes: number) => {
  const [h, m, s] = [Math.floor(secondes / 3600), Math.floor(secondes / 60) % 60, secondes % 60];
  const fin = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${fin}` : `${m}:${fin}`;
};

const depuis = (secondes: number) =>
  secondes < 90 ? `${secondes} s` : `${Math.round(secondes / 60)} min`;

// Un bouton qui disparaît emporterait le clavier avec lui : celui qui le remplace le reprend.
function GardeClavier({ etape, children }: { etape: string; children: ReactNode }) {
  const zone = useRef<HTMLDivElement>(null);
  const dedans = useRef(false);
  // Avant l'affichage : après, une touche pressée dans l'intervalle n'irait nulle part.
  useLayoutEffect(() => {
    if (dedans.current && document.activeElement === document.body)
      zone.current?.querySelector('button')?.focus();
  }, [etape]);
  return (
    <div
      ref={zone}
      onFocus={() => {
        dedans.current = true;
      }}
      onBlur={(e) => {
        // Sans destination, c'est peut-être le bouton lui-même qui vient de disparaître.
        if (e.relatedTarget) dedans.current = zone.current?.contains(e.relatedTarget) ?? false;
      }}
    >
      {children}
    </div>
  );
}

// L'enregistrement, vu de l'OS. Ce qui s'affiche vient toujours d'Autis, jamais du clic.
export function Autis({
  rdvId,
  accord,
  suivi,
  lancer,
}: {
  rdvId: string;
  accord: boolean;
  suivi: EnDirect;
  lancer: (adresse: string) => void;
}) {
  const { direct, tourne, sansOs, suivi: enregistre, secondes, commander } = suivi;
  const [demande, setDemande] = useState(false);
  const [lanceLe, setLanceLe] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [tardif, setTardif] = useState(false);
  useEffect(() => {
    if (enregistre) setLanceLe(null);
    if (lanceLe === null || enregistre) return;
    const minuteur = window.setTimeout(() => {
      setLanceLe(null);
      setTardif(true);
    }, DEMARRAGE);
    return () => window.clearTimeout(minuteur);
  }, [lanceLe, enregistre]);

  const demarrer = () => {
    setDemande(false);
    setTardif(false);
    setErreur(null);
    setLanceLe(Date.now());
    lancer(`visio-simatis://enregistrer?rdv=${encodeURIComponent(rdvId)}`);
  };
  const dire = (commande: CommandeAutis) => {
    if (direct?.commande) return;
    setErreur(null);
    commander(commande).catch((e: unknown) => setErreur(raison(e)));
  };

  const lancement = (
    <>
      <small role="status">{lanceLe !== null && 'Autis démarre…'}</small>
      {tardif && (
        <small role="alert">
          Autis n’a pas démarré. Vérifiez qu’il est ouvert et n’enregistre pas déjà autre chose.
        </small>
      )}
    </>
  );
  const poste = (etape: string, vue: ReactNode) => <GardeClavier etape={etape}>{vue}</GardeClavier>;

  if (sansOs && (tourne || lanceLe !== null))
    return poste(
      'sans-os',
      <p role="alert" className="visio-autis visio-alerte">
        L’OS ne répond plus.
        {tourne &&
          ` Vérifiez l’enregistrement dans Autis${surMac() ? ', dans la barre de menus' : ', sur votre Mac'}.`}
      </p>,
    );
  if (tourne && direct && direct.muetDepuis !== null)
    return poste(
      'muet',
      <div className="visio-autis" role="group" aria-label="Enregistrement par Autis">
        <span role="alert" className="visio-alerte">
          Autis ne répond plus depuis {depuis(direct.muetDepuis)}.
        </span>
        {surMac() ? (
          <button
            type="button"
            className="btn"
            aria-disabled={lanceLe !== null}
            onClick={() => lanceLe === null && demarrer()}
          >
            <Icon name="mic" />
            Relancer l’enregistrement
          </button>
        ) : (
          <small>Vérifiez-le sur votre Mac.</small>
        )}
        {lancement}
      </div>,
    );
  if (tourne && direct) {
    const attente = direct.commande;
    const bouton = (nom: string, icone: string, commande: CommandeAutis) => (
      <button
        type="button"
        className="mails-bouton"
        aria-label={nom}
        title={nom}
        aria-disabled={attente !== null}
        onClick={() => dire(commande)}
      >
        <Icon name={icone} />
      </button>
    );
    return poste(
      'enregistre',
      <div className="visio-autis" role="group" aria-label="Enregistrement par Autis">
        <span className={direct.enPause ? 'visio-temoin pause' : 'visio-temoin'}>
          <i aria-hidden="true" />
          {direct.enPause ? 'En pause' : 'Autis enregistre'} <time>{duree(secondes)}</time>
        </span>
        {direct.pilotable ? (
          <>
            {direct.enPause
              ? bouton('Reprendre l’enregistrement', 'play', 'reprendre')
              : bouton('Mettre en pause', 'pause', 'pause')}
            {bouton('Arrêter l’enregistrement', 'stop', 'arreter')}
          </>
        ) : (
          attente !== 'arreter' && <small>Pour l’arrêter : Autis, dans la barre de menus.</small>
        )}
        <small role="status">{attente && EN_ATTENTE[attente]}</small>
        {erreur && <small role="alert">{erreur}</small>}
      </div>,
    );
  }
  if (!surMac())
    return <p className="visio-autis muted">Pour enregistrer, ouvrez la visio sur votre Mac.</p>;
  if (demande)
    return poste(
      'demande',
      <div className="visio-autis accord" role="alert">
        <span>Votre invité n’a pas été prévenu. Demandez son accord à voix haute.</span>
        <button type="button" className="btn primary" onClick={demarrer}>
          Accord obtenu, enregistrer
        </button>
        <button type="button" className="btn" onClick={() => setDemande(false)}>
          Ne pas enregistrer
        </button>
      </div>,
    );
  return poste(
    'arrete',
    <div className="visio-autis">
      <button
        type="button"
        className="btn"
        aria-disabled={lanceLe !== null}
        onClick={() => {
          if (lanceLe !== null) return;
          if (accord) demarrer();
          else setDemande(true);
        }}
      >
        <Icon name="mic" />
        Enregistrer avec Autis
      </button>
      {lanceLe === null && !tardif && direct && (
        <small role="status">Enregistrement terminé ({duree(secondes)}).</small>
      )}
      {lancement}
    </div>,
  );
}
