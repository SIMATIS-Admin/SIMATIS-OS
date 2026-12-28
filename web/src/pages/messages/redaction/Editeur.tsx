import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Icon } from '../../../icons.js';
import { Menu } from '../Menu.js';
import { estVide, nettoyer } from './nettoyer.js';

export type PoigneeEditeur = { focus: () => void };

type Props = {
  // Lu à l'ouverture seulement : ensuite, l'éditeur tient le texte.
  depart: string;
  barre: boolean;
  poignee?: Ref<PoigneeEditeur>;
  onChange: (html: string) => void;
  onFichiers: (fichiers: File[]) => void;
};

const STYLES = [
  { commande: 'bold', nom: 'Gras', icone: 'gras', touche: '⌘B' },
  { commande: 'italic', nom: 'Italique', icone: 'italique', touche: '⌘I' },
  { commande: 'insertUnorderedList', nom: 'Liste', icone: 'list' },
] as const;

const versLien = (saisie: string) => {
  const texte = saisie.trim();
  if (/^(https?:|mailto:|tel:)/i.test(texte)) return texte;
  return /^[^\s/@]+@[^\s/@]+$/.test(texte) ? `mailto:${texte}` : `https://${texte}`;
};
const enTexte = (texte: string) =>
  texte.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function Editeur({ depart, barre, poignee, onChange, onFichiers }: Props) {
  const zone = useRef<HTMLDivElement>(null);
  const plage = useRef<Range | null>(null);
  const premier = useRef(depart);
  const [vide, setVide] = useState(() => estVide(depart));
  const [actifs, setActifs] = useState<string[]>([]);

  useLayoutEffect(() => {
    if (zone.current) zone.current.innerHTML = nettoyer(premier.current);
  }, []);
  useImperativeHandle(poignee, () => ({
    focus: () => {
      const z = zone.current;
      if (!z) return;
      z.focus({ preventScroll: true });
      // À la suite de ce qui est déjà écrit.
      getSelection()?.selectAllChildren(z);
      getSelection()?.collapseToEnd();
    },
  }));
  useEffect(() => {
    const suivre = () => {
      const s = getSelection();
      if (!s?.rangeCount || !zone.current?.contains(s.anchorNode)) return;
      plage.current = s.getRangeAt(0).cloneRange();
      setActifs(
        STYLES.map((x) => x.commande).filter((c) => document.queryCommandState?.(c) ?? false),
      );
    };
    document.addEventListener('selectionchange', suivre);
    return () => document.removeEventListener('selectionchange', suivre);
  }, []);

  const dire = () => {
    const html = zone.current?.innerHTML ?? '';
    setVide(estVide(html) && !/<li/i.test(html));
    onChange(html);
  };
  // Le menu du lien prend le clavier : on revient d'abord où le pilote écrivait.
  const commander = (commande: string, valeur?: string) => {
    zone.current?.focus();
    if (plage.current) {
      const s = getSelection();
      s?.removeAllRanges();
      s?.addRange(plage.current);
    }
    document.execCommand(commande, false, valeur);
    dire();
  };
  const lier = (saisie: string) => {
    const lien = versLien(saisie);
    if (plage.current && !plage.current.collapsed) commander('createLink', lien);
    else commander('insertHTML', `<a href="${enTexte(lien)}">${enTexte(saisie.trim())}</a>&nbsp;`);
  };

  return (
    <>
      <div
        ref={zone}
        className="mails-ecrit"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Texte du mail"
        data-invite={vide ? 'Écrivez votre mail' : undefined}
        onInput={dire}
        onPaste={(e) => {
          const { files } = e.clipboardData;
          const html = e.clipboardData.getData('text/html');
          const texte = e.clipboardData.getData('text/plain');
          e.preventDefault();
          if (html || texte)
            document.execCommand(
              html ? 'insertHTML' : 'insertText',
              false,
              html ? nettoyer(html) : texte,
            );
          else if (files.length > 0) onFichiers([...files]);
        }}
      />
      {barre && (
        <div className="mails-styles" role="toolbar" aria-label="Mise en forme">
          {STYLES.map((x) => (
            <button
              key={x.commande}
              type="button"
              className="mails-bouton"
              aria-label={x.nom}
              title={'touche' in x ? `${x.nom} (${x.touche})` : x.nom}
              aria-pressed={actifs.includes(x.commande)}
              // Garde la sélection dans le texte.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commander(x.commande)}
            >
              <Icon name={x.icone} />
            </button>
          ))}
          <Menu nom="Lien" icone="lien">
            {(fermer) => (
              <form
                className="mails-lien-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const saisie = new FormData(e.currentTarget).get('lien');
                  fermer();
                  if (typeof saisie === 'string' && saisie.trim()) lier(saisie);
                }}
              >
                <input
                  name="lien"
                  aria-label="Adresse du lien"
                  placeholder="https://"
                  inputMode="url"
                  autoComplete="off"
                />
                <button type="submit" className="btn sm">
                  Ajouter
                </button>
              </form>
            )}
          </Menu>
        </div>
      )}
    </>
  );
}
