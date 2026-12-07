#!/bin/sh
# OS hébergé sur un serveur : pousse vers lui ce que ce poste produit pour l'OS, dans des fichiers
# que le conteneur lit (l'exécuteur et le relevé des limites IA tournent sur le poste).
# - supports finis (rien d'écrit depuis SYNCHRO_DELAI_MIN minutes) : copiés une fois, puis marqués.
#   La copie locale reste (Time Machine). Un support que l'OS supprime (« Terminer ») ne revient
#   donc pas, sauf s'il est régénéré ici.
# - secrets/ia-limites.json : recopié à chaque passage.
# Lancé depuis le dossier du dépôt (launchd fr.simatis.synchro-serveur, toutes les 2 minutes).
set -eu

DESTINATION=${SYNCHRO_DESTINATION:-simatis-mini:simatis-os}
DELAI=${SYNCHRO_DELAI_MIN:-2}
SUPPORTS=${SUPPORTS_HOTE:-}
if [ -z "$SUPPORTS" ] && [ -f .env ]; then
  SUPPORTS=$(sed -n 's/^SUPPORTS_HOTE=//p' .env | tail -1)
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
