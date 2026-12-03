#!/bin/sh
# Lance les tests du noyau. Avec les seuls « Command Line Tools » (sans Xcode), la bibliothèque
# Swift Testing n'est pas dans les chemins par défaut : on les donne explicitement. Depuis Swift 6.4,
# ses macros sont rangées à part (plugins/testing) et le compilateur ne les y cherche pas seul.
set -e
cd "$(dirname "$0")"
OUTILS=/Library/Developer/CommandLineTools/Library/Developer
MACROS=/Library/Developer/CommandLineTools/usr/lib/swift/host/plugins/testing
PLUGINS=""
[ -d "$MACROS" ] && PLUGINS="-Xswiftc -plugin-path -Xswiftc $MACROS"
# shellcheck disable=SC2086
exec swift test $PLUGINS \
  -Xswiftc -F"$OUTILS/Frameworks" -Xlinker -F"$OUTILS/Frameworks" \
  -Xlinker -rpath -Xlinker "$OUTILS/Frameworks" -Xlinker -rpath -Xlinker "$OUTILS/usr/lib" "$@"
