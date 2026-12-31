#!/bin/sh
# Copier les métadonnées avant les sons immuables : tout morceau référencé dans la copie existe.
AUTIS_COPY=/tmp/simatis-autis
copier_autis() {
  source_autis=$1
  copie_autis=$2
  rm -rf "$copie_autis"
  mkdir -p "$copie_autis/autis/notes"
  if [ -d "$source_autis/notes" ]; then cp -R "$source_autis/notes/." "$copie_autis/autis/notes/" || return 1; fi
  if [ -d "$source_autis/audio" ]; then cp -R "$source_autis/audio" "$copie_autis/autis/" || return 1; fi
  if [ -d "$source_autis/suppressions" ]; then
    cp -R "$source_autis/suppressions" "$copie_autis/autis/" || return 1
    # Une suppression pendant la copie ne doit pas laisser une note dont le son manque.
    for suppression in "$copie_autis/autis/suppressions/"*.json; do
      [ -f "$suppression" ] || continue
      identifiant=$(basename "$suppression" .json)
      case "$identifiant" in *[!0-9a-fA-F-]*|'') return 1 ;; esac
      rm -f "$copie_autis/autis/notes/$identifiant.json"
      rm -rf "$copie_autis/autis/audio/$identifiant"
    done
  fi
  if [ -f "$source_autis/dossiers.json" ]; then cp -p "$source_autis/dossiers.json" "$copie_autis/autis/" || return 1; fi
  if [ -f "$source_autis/reglages-relecture.json" ]; then cp -p "$source_autis/reglages-relecture.json" "$copie_autis/autis/" || return 1; fi
  if [ -f "$source_autis/reglages-scribe.json" ]; then cp -p "$source_autis/reglages-scribe.json" "$copie_autis/autis/" || return 1; fi
  (cd "$copie_autis" && find autis -type f -exec sha256sum {} + > autis.sha256)
}
verifier_autis() {
  copie_autis=$1
  [ -f "$copie_autis/autis.sha256" ] || return 1
  if [ -s "$copie_autis/autis.sha256" ]; then (cd "$copie_autis" && sha256sum -c autis.sha256 > /dev/null); fi
}
