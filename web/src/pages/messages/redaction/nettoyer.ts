import DOMPurify from 'dompurify';

// Le texte et sa mise en forme simple : ni les polices, ni les couleurs, ni les images d'ailleurs.
export const nettoyer = (html: string): string =>
  DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      ...['b', 'strong', 'i', 'em', 'u', 's', 'a', 'p', 'div', 'br', 'ul', 'ol', 'li'],
      'blockquote',
    ],
    ALLOWED_ATTR: ['href'],
    ALLOWED_URI_REGEXP: /^(https?:|mailto:|tel:)/i,
  });

// Rien d'écrit : un éditeur vidé garde des balises.
export const estVide = (html: string) =>
  html.replace(/<[^>]+>/g, '').replace(/&nbsp;|\s/g, '') === '';
