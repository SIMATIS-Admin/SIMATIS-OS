import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ApiError, type SignatureProspection } from '../../../api.js';
import { Icon } from '../../../icons.js';
import {
  creerRedaction,
  deplacerRedaction,
  envoyerRedaction,
  fetchRedaction,
  type RedactionMail,
} from '../../../messages.js';
import type { Marque } from '../boites.js';
import { CorpsHtml } from '../Corps.js';
import { DeBoite, teinte } from '../DeBoite.js';
import { Claude } from '../inbox/Rangement.js';
import { Choix, Menu } from '../Menu.js';
import { nomDe, quandLong } from '../textes.js';
import { Destinataires } from './Destinataires.js';
import { Editeur, type PoigneeEditeur } from './Editeur.js';
import { estAilleurs } from './gardien.js';
import { Pieces, usePieces } from './Pieces.js';
import { estVide } from './nettoyer.js';
import { moments } from './plusTard.js';
import { Signature } from './Signature.js';
import { useRedaction } from './useRedaction.js';

export type Passage = {
  ici: string;
  boites: { slug: string; nom: string }[];
  // Le mail vient de changer de boîte : le clavier reste sur le choix.
  venu?: boolean;
  onPassee: (r: RedactionMail) => void;
};
type Props = {
  slug: string;
  depart: RedactionMail;
  // `reponse` : sous le mail lu ; `fenetre` : par-dessus la liste.
  forme: 'reponse' | 'fenetre';
  // Adresse d'envoi.
  moi: string;
  // À qui est cette adresse, quand plusieurs boîtes se lisent au même endroit.
  pour?: Marque | undefined;
  // Les boîtes d'où un nouveau mail peut partir, vues depuis l'espace `ici`.
  passage?: Passage | undefined;
  signatures: SignatureProspection[];
  // Faux quand les écritures réelles de cet espace sont coupées.
  envoisReels?: boolean;
  // D'autres personnes ont reçu le mail : on peut leur répondre aussi.
  plusieurs?: boolean;
  // Mise au point du clavier à l'ouverture.
  auto?: boolean;
  // Claude réécrit ce texte : y toucher en même temps perdrait l'un des deux.
  occupe?: boolean;
  // Le texte devient vide, ou cesse de l'être.
  onVide?: (vide: boolean) => void;
  // Barre de la fenêtre, avec de quoi la fermer.
  entete?: (fermer: () => void) => ReactNode;
  onPartie: (r: RedactionMail) => void;
  onJeter: (r: RedactionMail) => void;
  // Avec le texte tel qu'il est écrit.
  onFermer: (r: RedactionMail) => void;
};
const SANS_IMAGE: Record<string, string> = {};
const PAS_GARDE =
  'Le serveur de l’OS ne répond pas. Votre texte est là : réessayez dans un instant.';

// Une nouvelle version, écrite sur un autre écran, repart d'un éditeur neuf.
export function Redaction(p: Props) {
  const [version, setVersion] = useState(p.depart);
  return <Ecriture key={version.modifieLe} {...p} depart={version} onVersion={setVersion} />;
}

function Ecriture({
  slug,
  depart,
  forme,
  moi,
  pour,
  passage,
  signatures,
  envoisReels = true,
  plusieurs = false,
  auto = true,
  occupe = false,
  onVide,
  entete,
  onPartie,
  onJeter,
  onFermer,
  onVersion,
}: Props & { onVersion: (r: RedactionMail) => void }) {
  const { r, etat, changer, poser, gardien } = useRedaction(slug, depart);
  const pieces = usePieces(slug, r, poser, gardien);
  const reponse = r.mode === 'repondre' || r.mode === 'tous';
  const [champs, setChamps] = useState(!reponse);
  const [copies, setCopies] = useState({ cc: depart.cc.length > 0, cci: depart.cci.length > 0 });
  const [barre, setBarre] = useState(false);
  const [citee, setCitee] = useState(r.mode === 'transferer');
  const [envoi, setEnvoi] = useState(false);
  const [refus, setRefus] = useState('');
  const [doutes, setDoutes] = useState<string[]>([]);
  const [survol, setSurvol] = useState(false);
  const cadre = useRef<HTMLDivElement>(null);
  const editeur = useRef<PoigneeEditeur>(null);
  const fichiers = useRef<HTMLInputElement>(null);
  const choix = useRef<HTMLSelectElement>(null);
  const [passe, setPasse] = useState(false);
  const [idObjet, idPour] = [useId(), useId()];
  const venu = passage?.venu === true;
  const versTexte = auto && !venu && (reponse || r.a.length > 0);
  useEffect(() => {
    if (venu) choix.current?.focus();
    else if (versTexte) editeur.current?.focus();
    // jsdom ne sait pas défiler.
    if (auto && forme === 'reponse') cadre.current?.scrollIntoView?.({ block: 'nearest' });
    // À l'ouverture seulement.
  }, []);

  const vide = estVide(r.corps);
  useEffect(() => onVide?.(vide), [vide, onVide]);

  const retoucher: typeof changer = (retouche) => {
    setRefus('');
    setDoutes([]);
    changer(retouche);
  };
  const envoyer = async (le?: Date) => {
    if (envoi) return;
    if (pieces.ajouts.length > 0) return setRefus('Une pièce jointe s’ajoute encore, un instant.');
    setEnvoi(true);
    setRefus('');
    try {
      if (!(await gardien.garder())) {
        if (!gardien.arrete) setRefus(PAS_GARDE);
        return;
      }
      const options = {
        ...(le ? { le: le.toISOString() } : {}),
        ...(doutes.length > 0 ? { malgre: true } : {}),
      };
      const partie = await envoyerRedaction(slug, r.id, options, gardien.vu);
      gardien.oublier();
      onPartie(partie);
    } catch (e) {
      const oublis = e instanceof ApiError ? e.corps.aConfirmer : undefined;
      if (estAilleurs(e)) gardien.dire('ailleurs');
      else if (Array.isArray(oublis)) setDoutes(oublis.map(String));
      else setRefus(e instanceof ApiError ? e.message : PAS_GARDE);
    } finally {
      setEnvoi(false);
    }
  };
  // Figée le temps du passage, la fenêtre a perdu le clavier : un refus le rend au choix.
  const refuse = useRef(false);
  useEffect(() => {
    if (passe || !refuse.current) return;
    refuse.current = false;
    choix.current?.focus();
  }, [passe]);
  const passer = async (vers: string) => {
    if (!passage || passe || envoi) return;
    setRefus('');
    setDoutes([]);
    if (pieces.ajouts.length > 0) return setRefus('Une pièce jointe s’ajoute encore, un instant.');
    refuse.current = true;
    setPasse(true);
    try {
      if (!(await gardien.garder())) {
        if (!gardien.arrete) setRefus(PAS_GARDE);
        return;
      }
      const passee = await deplacerRedaction(passage.ici, r.id, { de: slug, vers }, gardien.vu);
      gardien.oublier();
      refuse.current = false;
      passage.onPassee(passee);
    } catch (e) {
      const perdue = !(e instanceof ApiError) || e.status === 404;
      if (estAilleurs(e)) gardien.dire('ailleurs');
      else if (perdue) {
        const nom = passage.boites.find((b) => b.slug === vers)?.nom ?? '';
        setRefus(
          `L’OS n’a pas confirmé. Votre mail est peut-être déjà dans les brouillons de la boîte ${nom} : regardez-y avant de le réécrire.`,
        );
      } else setRefus(e.message);
    } finally {
      setPasse(false);
    }
  };
  const aTous = async () => {
    try {
      if (!r.source || !(await gardien.garder())) return setRefus(PAS_GARDE);
      const { mode, a, cc } = await creerRedaction(slug, 'tous', r.source);
      poser({ mode, a, cc });
      setCopies((c) => ({ ...c, cc: cc.length > 0 }));
    } catch {
      setRefus(PAS_GARDE);
    }
  };

  const relire = async () => {
    setRefus('');
    try {
      const actuelle = await fetchRedaction(slug, r.id);
      if (actuelle.etat !== 'brouillon' && actuelle.etat !== 'echec') return gardien.dire('ferme');
      // Le texte refusé s'oublie ici : l'écran neuf ne doit pas le reprendre.
      gardien.oublier();
      onVersion(actuelle);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) gardien.dire('ferme');
      else setRefus(PAS_GARDE);
    }
  };

  const arrete = etat === 'ferme' || etat === 'ailleurs';
  const lien = (nom: string, faire: () => void): ReactNode => (
    <button type="button" className="mails-lien" onClick={faire}>
      {nom}
    </button>
  );
  const programmer = (fermer: () => void, le: Date) => {
    fermer();
    void envoyer(le);
  };

  return (
    <div
      ref={cadre}
      className={`mails-redaction ${forme}${survol ? ' survol' : ''}${pour ? ' de-boite' : ''}`}
      style={teinte(pour)}
      role="group"
      aria-label={reponse ? 'Votre réponse' : 'Votre mail'}
      inert={occupe || passe}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void envoyer();
        } else if (e.key === 'Escape' && !e.defaultPrevented) {
          e.stopPropagation();
          onFermer(r);
        }
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setSurvol(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSurvol(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        setSurvol(false);
        pieces.joindre([...e.dataTransfer.files]);
      }}
    >
      {entete?.(() => onFermer(r))}
      {pour && (
        <p className="mails-pour">
          {passage && r.mode === 'nouveau' ? (
            <>
              <label htmlFor={idPour}>Vous écrivez pour</label>
              <select
                ref={choix}
                id={idPour}
                value={slug}
                onChange={(e) => void passer(e.target.value)}
              >
                {passage.boites.map((b) => (
                  <option key={b.slug} value={b.slug}>
                    {b.nom}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              Vous écrivez pour <DeBoite marque={pour} />
            </>
          )}{' '}
          {moi}
        </p>
      )}
      <div className="mails-redaction-corps">
        {champs ? (
          <div className="mails-champs">
            {!pour && (
              <p className="mails-de">
                <span>De</span> {moi}
              </p>
            )}
            <Destinataires
              slug={slug}
              nom="À"
              gens={r.a}
              auto={auto && !venu && !versTexte}
              onChange={(a) => retoucher({ a })}
              suite={
                (!copies.cc || !copies.cci) && (
                  <span className="mails-copies">
                    {!copies.cc && lien('Copie', () => setCopies({ ...copies, cc: true }))}
                    {!copies.cci && lien('Copie cachée', () => setCopies({ ...copies, cci: true }))}
                  </span>
                )
              }
            />
            {copies.cc && (
              <Destinataires
                slug={slug}
                nom="Copie"
                gens={r.cc}
                auto={depart.cc.length === 0}
                onChange={(cc) => retoucher({ cc })}
              />
            )}
            {copies.cci && (
              <Destinataires
                slug={slug}
                nom="Copie cachée"
                gens={r.cci}
                auto={depart.cci.length === 0}
                onChange={(cci) => retoucher({ cci })}
              />
            )}
            <div className="mails-dest">
              <label htmlFor={idObjet}>Objet</label>
              <input
                id={idObjet}
                className="mails-objet"
                value={r.objet}
                onChange={(e) => retoucher({ objet: e.target.value })}
              />
            </div>
          </div>
        ) : (
          <p className="mails-a-qui">
            <Icon name="repondre" />
            <button type="button" onClick={() => setChamps(true)} title="Changer les destinataires">
              Réponse à{' '}
              <b>{[...r.a, ...r.cc].map(nomDe).join(', ') || 'personne, choisissez à qui'}</b>
            </button>
            {plusieurs && r.mode === 'repondre' && lien('Répondre à tous', () => void aTous())}
          </p>
        )}

        {r.claude && (
          <p className="mails-prete">
            <Claude />
            Écrit par Claude, à relire
          </p>
        )}
        <Editeur
          depart={r.corps}
          barre={barre}
          poignee={editeur}
          onChange={(corps) => retoucher({ corps })}
          onFichiers={pieces.joindre}
        />

        <Pieces pieces={r.pieces} {...pieces} />

        <Signature
          slug={slug}
          signatures={signatures}
          choisie={r.signature}
          onChoisir={(id) => retoucher({ signature: id })}
        />

        {r.citation && (
          <div className="mails-citation">
            <button
              type="button"
              className="mails-points"
              aria-expanded={citee}
              aria-label={r.mode === 'transferer' ? 'Voir le mail transféré' : 'Voir le mail cité'}
              title={r.mode === 'transferer' ? 'Mail transféré' : 'Mail cité'}
              onClick={() => setCitee(!citee)}
            >
              <Icon name="points" />
            </button>
            {citee && (
              <>
                {reponse && lien('Retirer la citation', () => retoucher({ citation: '' }))}
                <CorpsHtml html={r.citation} integrees={SANS_IMAGE} distantes={false} />
              </>
            )}
          </div>
        )}
      </div>

      <div className="mails-bas">
        {!envoisReels && (
          <p className="mails-coupes">
            <Icon name="info" />
            Les envois réels sont coupés pour cet espace&nbsp;: ce mail ne partira pas, il restera
            en brouillon.
          </p>
        )}
        {(refus || doutes.length > 0 || r.erreur || arrete) && (
          <div role="alert" className="mails-refus">
            <Icon name="alerte" />
            <div>
              {etat === 'ferme'
                ? 'Ce mail est déjà parti, ou a été supprimé ailleurs. Copiez votre texte si vous en avez besoin.'
                : refus ||
                  (etat === 'ailleurs' ? (
                    <>
                      Ce mail a été modifié sur un autre écran. Copiez votre texte si vous en avez
                      besoin. {lien('Voir la dernière version', () => void relire())}
                    </>
                  ) : (
                    r.erreur
                  ))}
              {!refus && doutes.map((d) => <p key={d}>{d}</p>)}
            </div>
          </div>
        )}
        <div className="mails-pied">
          <div className="mails-envoyer">
            <button
              type="button"
              className="btn primary"
              disabled={envoi || arrete}
              title="Envoyer (⌘ Entrée)"
              onClick={() => void envoyer()}
            >
              <Icon name="send" />
              <span>
                {envoi
                  ? 'Envoi…'
                  : doutes.length > 0
                    ? 'Envoyer quand même'
                    : pour
                      ? `Envoyer pour ${pour.nom}`
                      : 'Envoyer'}
              </span>
            </button>
            <Menu nom="Envoyer plus tard" icone="down" classe="btn primary">
              {(fermer) => (
                <>
                  {moments(new Date()).map((m) => (
                    <Choix
                      key={m.nom}
                      icone="clock"
                      aide={quandLong(m.le.toISOString())}
                      onClick={() => programmer(fermer, m.le)}
                    >
                      {m.nom}
                    </Choix>
                  ))}
                  <AutreMoment onChoix={(le) => programmer(fermer, le)} />
                </>
              )}
            </Menu>
          </div>
          <button
            type="button"
            className="mails-bouton"
            aria-label="Mise en forme"
            title="Mise en forme"
            aria-pressed={barre}
            onClick={() => setBarre(!barre)}
          >
            <Icon name="forme" />
          </button>
          <button
            type="button"
            className="mails-bouton"
            aria-label="Joindre un fichier"
            title="Joindre un fichier"
            onClick={() => fichiers.current?.click()}
          >
            <Icon name="trombone" />
          </button>
          <input
            ref={fichiers}
            type="file"
            multiple
            hidden
            aria-label="Fichiers à joindre"
            onChange={(e) => {
              pieces.joindre([...(e.target.files ?? [])]);
              // Le même fichier peut être choisi de nouveau.
              e.target.value = '';
            }}
          />
          <span className="mails-garde" role={etat === 'echec' ? 'status' : undefined}>
            {etat === 'echec' ? 'Pas encore gardé, nouvel essai…' : etat === 'garde' ? 'Gardé' : ''}
          </span>
          <button
            type="button"
            className="mails-bouton"
            aria-label="Supprimer le brouillon"
            title="Supprimer le brouillon"
            onClick={() => {
              gardien.oublier();
              onJeter(r);
            }}
          >
            <Icon name="trash" />
          </button>
        </div>
      </div>
    </div>
  );
}

function AutreMoment({ onChoix }: { onChoix: (le: Date) => void }) {
  const [valeur, setValeur] = useState('');
  const le = valeur ? new Date(valeur) : null;
  const possible = le !== null && le.getTime() > Date.now();
  return (
    <form
      className="mails-lien-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (possible) onChoix(le);
      }}
    >
      <input
        type="datetime-local"
        aria-label="Autre moment"
        value={valeur}
        onChange={(e) => setValeur(e.target.value)}
      />
      <button type="submit" className="btn sm" disabled={!possible}>
        Programmer
      </button>
    </form>
  );
}
