#!/bin/sh
# Copie de nuit entre kDrive et le serveur (minuterie systemd copie-kdrive, sur le serveur) :
# - les fichiers de kDrive sont copiés dans $COPIE_STOCKAGE/kdrive. Ce qui a été modifié ou supprimé
#   dans kDrive est gardé dans versions/<date> : une erreur dans kDrive ne détruit pas la copie.
# - le second cerveau déposé par le poste (scripts/synchro-serveur.sh) part dans kDrive, dans un
#   dossier à part. Sens unique : la référence reste le dépôt git.
# L'état est écrit à chaque passage : /health le montre et l'alerte du poste le lit.
set -u

STOCKAGE=${COPIE_STOCKAGE:-/srv/stockage}
DISTANT=${COPIE_DISTANT:-kdrive:}
DOSSIER_CERVEAU='Second cerveau (copie)'
ETAT="$STOCKAGE/etat-copie-kdrive.json"

ecrire_etat() { # ok, date de la dernière réussite, erreur (déjà au format JSON)
  printf '{"ok":%s,"derniereReussiteAt":%s,"erreur":%s}\n' "$1" "$2" "$3" >"$ETAT.tmp"
  mv "$ETAT.tmp" "$ETAT"
}

echec() {
  derniere=$(sed -n 's/.*"derniereReussiteAt":\("[^"]*"\).*/\1/p' "$ETAT" 2>/dev/null)
  ecrire_etat false "${derniere:-null}" "\"$1\""
  echo "$1" >&2
  exit 1
}

fichiers=$(rclone lsf "$DISTANT" --recursive --files-only --exclude "/$DOSSIER_CERVEAU/**") \
  || echec 'kDrive ne répond pas ou refuse l’accès.'
# Une liste vide vient plus sûrement d'une panne que d'un kDrive vidé exprès.
[ -n "$fichiers" ] || echec 'kDrive paraît vide : copie arrêtée par prudence.'

rclone sync "$DISTANT" "$STOCKAGE/kdrive" --exclude "/$DOSSIER_CERVEAU/**" \
  --backup-dir "$STOCKAGE/versions/$(date +%F-%H%M%S)" \
  || echec 'La copie des fichiers de kDrive a échoué.'
rclone check "$DISTANT" "$STOCKAGE/kdrive" --exclude "/$DOSSIER_CERVEAU/**" \
  || echec 'La copie des fichiers de kDrive ne correspond pas à l’original.'

# Dossier vide : le poste n'a encore rien déposé, il ne faut pas vider la copie de kDrive.
if [ -n "$(ls -A "$STOCKAGE/second-cerveau" 2>/dev/null)" ]; then
  rclone sync "$STOCKAGE/second-cerveau" "$DISTANT$DOSSIER_CERVEAU" \
    || echec 'L’envoi du second cerveau dans kDrive a échoué.'
fi

ecrire_etat true "\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"" null
