import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Icon } from '../icons.js';
import { dicteeDisponible, transcrireDictee } from './api.js';
import { capturerMicro, type CaptureMicro } from './microphone.js';
import { insererDictee } from './insertion.js';
import './dictee.css';

type Etat = { id: string; statut: 'autorisation' | 'ecoute' | 'transcription' } | null;
type Session = { id: string; controle: AbortController; capture?: CaptureMicro };
type Commandes = {
  etat: Etat;
  erreur: { id: string; texte: string } | null;
  lancer: (id: string, resultat: (texte: string) => void) => void;
  arreter: () => void;
  annuler: (id?: string) => void;
};
const Contexte = createContext<Commandes | null>(null);

export function DicteeProvider({ slug, children }: { slug: string; children: ReactNode }) {
  const [etat, setEtat] = useState<Etat>(null);
  const [erreur, setErreur] = useState<Commandes['erreur']>(null);
  const session = useRef<Session | null>(null);
  const annuler = useCallback((id?: string) => {
    if (id && session.current?.id !== id) return;
    const courant = session.current;
    session.current = null;
    courant?.controle.abort();
    setEtat(null);
  }, []);
  useEffect(
    () => () => {
      const s = session.current;
      session.current = null;
      s?.controle.abort();
    },
    [slug],
  );
  const lancer = async (id: string, resultat: (texte: string) => void) => {
    if (session.current) return;
    const s: Session = { id, controle: new AbortController() };
    session.current = s;
    setErreur(null);
    setEtat({ id, statut: 'autorisation' });
    let limite: ReturnType<typeof setTimeout> | undefined;
    const delai = setTimeout(() => s.controle.abort(), 15_000);
    try {
      if (!(await dicteeDisponible(slug, s.controle.signal)))
        throw new Error('La dictée sera disponible quand le transcripteur local sera démarré.');
      clearTimeout(delai);
      s.capture = await capturerMicro(s.controle.signal);
      if (session.current !== s) {
        await s.capture.fin.catch(() => undefined);
        return;
      }
      setEtat({ id, statut: 'ecoute' });
      limite = setTimeout(() => s.capture?.arreter(), 120_000);
      const son = await s.capture.fin;
      clearTimeout(limite);
      if (session.current !== s) return;
      setEtat({ id, statut: 'transcription' });
      limite = setTimeout(() => s.controle.abort(), 180_000);
      const texte = await transcrireDictee(slug, son, s.controle.signal);
      if (session.current === s) {
        if (!texte.trim()) throw new Error('Aucune parole reconnue. Réessayez.');
        resultat(texte);
      }
    } catch (e) {
      if (session.current === s)
        setErreur({
          id,
          texte:
            e instanceof DOMException && e.name === 'NotAllowedError'
              ? 'Autorisez le microphone dans votre navigateur pour dicter.'
              : s.controle.signal.aborted
                ? 'La dictée a pris trop de temps. Réessayez.'
                : e instanceof Error
                  ? e.message
                  : 'La dictée a échoué. Réessayez.',
        });
    } finally {
      clearTimeout(delai);
      clearTimeout(limite);
      if (session.current === s) {
        session.current = null;
        s.controle.abort();
        setEtat(null);
      }
    }
  };
  return (
    <Contexte.Provider
      value={{
        etat,
        erreur,
        lancer: (id, resultat) => {
          void lancer(id, resultat);
        },
        arreter: () => session.current?.capture?.arreter(),
        annuler,
      }}
    >
      {children}
    </Contexte.Provider>
  );
}

export function ChampDictee({
  label,
  titre,
  valeur,
  onChange,
  onBlur,
  onDictee,
}: {
  label: string;
  titre: string;
  valeur: string;
  onChange: (texte: string) => void;
  onBlur: () => void;
  onDictee: (texte: string) => void;
}) {
  const commandes = useContext(Contexte);
  if (!commandes) throw new Error('ChampDictee nécessite DicteeProvider');
  const id = useId();
  const champ = useRef<HTMLTextAreaElement>(null);
  const courant = useRef({ valeur, onDictee });
  courant.current = { valeur, onDictee };
  const annuler = commandes.annuler;
  useEffect(() => () => annuler(id), [annuler, id]);
  const [recupere, setRecupere] = useState('');
  const actif = commandes.etat?.id === id;
  const statut = actif ? commandes.etat?.statut : null;
  const erreur = commandes.erreur?.id === id ? commandes.erreur.texte : null;
  const commencer = () => {
    const original = courant.current.valeur;
    const debut = champ.current?.selectionStart ?? original.length;
    const fin = champ.current?.selectionEnd ?? original.length;
    commandes.lancer(id, (texte) => {
      if (courant.current.valeur !== original) {
        setRecupere(texte);
        return;
      }
      const suite = insererDictee(original, debut, fin, texte);
      courant.current.onDictee(suite.valeur);
      requestAnimationFrame(() => {
        champ.current?.focus();
        champ.current?.setSelectionRange(suite.curseur, suite.curseur);
      });
    });
  };
  return (
    <div className="field dictee-champ">
      <label htmlFor={id}>{label}</label>
      <div className={`dictee-zone${actif ? ' dictee-active' : ''}`}>
        <textarea
          id={id}
          ref={champ}
          aria-label={`${label} · ${titre}`}
          rows={3}
          value={valeur}
          readOnly={actif}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          aria-describedby={actif || erreur ? `${id}-etat` : undefined}
        />
        <div className="dictee-commandes">
          {actif && (
            <button
              type="button"
              className="dictee-micro"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commandes.annuler(id)}
              title="Annuler la dictée"
              aria-label={`Annuler la dictée · ${titre}`}
            >
              <Icon name="x" />
            </button>
          )}
          <button
            type="button"
            className={`dictee-micro${statut === 'ecoute' ? ' dictee-ecoute' : ''}`}
            disabled={!!commandes.etat && (!actif || statut !== 'ecoute')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={statut === 'ecoute' ? commandes.arreter : commencer}
            title={statut === 'ecoute' ? 'Arrêter et transcrire' : 'Dicter ce commentaire'}
            aria-label={`${statut === 'ecoute' ? 'Arrêter et transcrire' : 'Dicter'} · ${titre}`}
            aria-pressed={statut === 'ecoute'}
          >
            <Icon name={statut === 'ecoute' ? 'stop' : 'mic'} />
          </button>
        </div>
      </div>
      {actif && (
        <span id={`${id}-etat`} role="status" className="dictee-etat">
          {statut === 'autorisation'
            ? 'Préparation du microphone…'
            : statut === 'ecoute'
              ? 'Dictée en cours…'
              : 'Transcription en cours…'}
        </span>
      )}
      {erreur && (
        <span id={`${id}-etat`} role="alert" className="dictee-erreur">
          {erreur}
        </span>
      )}
      {recupere && (
        <div className="dictee-recuperation">
          <p>Le champ a changé pendant la dictée. Votre texte est conservé :</p>
          <p className="dictee-texte">{recupere}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const v = courant.current.valeur;
              courant.current.onDictee(insererDictee(v, v.length, v.length, recupere).valeur);
              setRecupere('');
            }}
          >
            Ajouter au commentaire
          </button>
        </div>
      )}
    </div>
  );
}
