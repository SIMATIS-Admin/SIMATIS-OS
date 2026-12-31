#!/bin/sh
# OS hébergé sur un serveur : pousse vers lui ce que ce poste produit pour l'OS, dans des fichiers
# que le conteneur lit (l'exécuteur et le relevé des limites IA tournent sur le poste).
# - supports finis (rien d'écrit depuis SYNCHRO_DELAI_MIN minutes) : copiés une fois, puis marqués.
#   La copie locale reste (Time Machine). Un support que l'OS supprime (« Terminer ») ne revient
#   donc pas, sauf s'il est régénéré ici.
# - secrets/ia-limites.json : recopié à chaque passage.
# - second cerveau : la dernière version enregistrée dans git, si SYNCHRO_CERVEAU donne le dossier
#   d'arrivée. Le serveur la met ensuite dans kDrive (scripts/copie-kdrive.sh).
# Lancé depuis le dossier du dépôt (launchd fr.simatis.synchro-serveur, toutes les 2 minutes).
set -eu

DESTINATION=${SYNCHRO_DESTINATION:-simatis-mini:simatis-os}
DELAI=${SYNCHRO_DELAI_MIN:-2}
SUPPORTS=${SUPPORTS_HOTE:-}
CERVEAU=${SECOND_CERVEAU_DIR:-}
CERVEAU_DESTINATION=${SYNCHRO_CERVEAU:-}
if [ -f .env ]; then
  [ -n "$SUPPORTS" ] || SUPPORTS=$(sed -n 's/^SUPPORTS_HOTE=//p' .env | tail -1)
  [ -n "$CERVEAU" ] || CERVEAU=$(sed -n 's/^SECOND_CERVEAU_DIR=//p' .env | tail -1)
  [ -n "$CERVEAU_DESTINATION" ] \
    || CERVEAU_DESTINATION=$(sed -n 's/^SYNCHRO_CERVEAU=//p' .env | tail -1)
fi
SUPPORTS=${SUPPORTS:-private/supports}
MARQUE=.envoye-serveur

if [ -d "$SUPPORTS" ]; then
  for dossier in "$SUPPORTS"/*/; do
    [ -d "$dossier" ] || continue
    dossier=${dossier%/}
    # Encore en cours d'écriture : au prochain passage.
    [ -n "$(find "$dossier" -type f ! -name "$MARQUE" -mmin "-$DELAI" -print | head -1)" ] && continue
    if [ -f "$dossier/$MARQUE" ] \
      && [ -z "$(find "$dossier" -type f ! -name "$MARQUE" -newer "$dossier/$MARQUE" -print | head -1)" ]; then
      continue
    fi
    rsync -a --exclude "$MARQUE" "$dossier/" "$DESTINATION/private/supports/$(basename "$dossier")/"
    touch "$dossier/$MARQUE"
    echo "support envoyé : $(basename "$dossier")"
  done
fi

if [ -f secrets/ia-limites.json ]; then
  rsync -a secrets/ia-limites.json "$DESTINATION/secrets/ia-limites.json"
fi

if [ -n "$CERVEAU_DESTINATION" ] && [ -d "$CERVEAU/.git" ]; then
  version="$(git -C "$CERVEAU" rev-parse HEAD) $CERVEAU_DESTINATION"
  # Dans .git : la marque ne peut pas être enregistrée avec les notes.
  marque_cerveau="$CERVEAU/.git/envoye-serveur"
  if [ "$(cat "$marque_cerveau" 2>/dev/null)" != "$version" ]; then
    extrait=$(mktemp -d)
    trap 'rm -rf "$extrait"' EXIT
    git -C "$CERVEAU" archive --output="$extrait/notes.tar" HEAD
    mkdir "$extrait/notes"
    tar -xf "$extrait/notes.tar" -C "$extrait/notes"
    # Comparaison par contenu, sans dates : seules les notes modifiées repartent vers kDrive.
    rsync -r --checksum --delete "$extrait/notes/" "$CERVEAU_DESTINATION/"
    echo "$version" >"$marque_cerveau"
    echo "second cerveau envoyé"
  fi
fi
