#!/bin/sh
# Construit « Autis.app » ; avec --installer, la copie dans ~/Applications.
set -e
cd "$(dirname "$0")"
swift build -c release
APP=".build/Autis.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/VisioMac "$APP/Contents/MacOS/VisioMac"
cp Resources/Autis/*.png "$APP/Contents/Resources/"
# Icône : dessinée par icone.swift, convertie en .icns.
rm -rf .build/Icone.iconset
swift icone.swift .build/Icone.iconset Resources/Autis/autis-icone-macos.png >/dev/null
iconutil -c icns .build/Icone.iconset -o "$APP/Contents/Resources/Icone.icns"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>os.simatis.visio</string>
  <key>CFBundleName</key><string>Autis</string>
  <key>CFBundleDisplayName</key><string>Autis</string>
  <key>CFBundleExecutable</key><string>VisioMac</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>3</string>
  <key>CFBundleShortVersionString</key><string>0.2.0</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>CFBundleIconFile</key><string>Icone</string>
  <key>CFBundleURLTypes</key>
  <array><dict>
    <key>CFBundleURLName</key><string>os.simatis.visio</string>
    <key>CFBundleURLSchemes</key><array><string>visio-simatis</string></array>
  </dict></array>
  <key>NSMicrophoneUsageDescription</key>
  <string>Autis écoute votre voix quand vous enregistrez ou quand vous parlez au scribe.</string>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>Autis reconnaît la phrase « arrête l'enregistrement » pour arrêter l'enregistrement à la voix.</string>
  <key>NSAudioCaptureUsageDescription</key>
  <string>Autis enregistre le son de la visio pour la transcrire dans l'OS.</string>
</dict>
</plist>
PLIST
# Signature locale stable (certificat créé une fois) : macOS garde les autorisations entre reconstructions.
./signer.sh "$APP"
codesign --verify --deep --strict "$APP"
if [ "${1:-}" = "--installer" ]; then
  verifierFermee() {
    if pgrep -x VisioMac >/dev/null; then
      echo "Quittez Autis ou Visio SIMATIS après avoir terminé la capture, puis relancez l’installation." >&2
      exit 1
    fi
  }
  verifierFermee
  DESTINATION="$HOME/Applications/Autis.app"
  ANCIENNE="$HOME/Applications/Visio SIMATIS.app"
  EN_ATTENTE="$HOME/Applications/.Autis-installation-$$.app"
  SAUVEGARDE=".build/installations/$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$HOME/Applications"
  trap 'rm -rf "$EN_ATTENTE"' 0
  trap 'exit 1' 1 2 15
  cp -R "$APP" "$EN_ATTENTE"
  codesign --verify --deep --strict "$EN_ATTENTE"
  [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$EN_ATTENTE/Contents/Info.plist")" = "os.simatis.visio" ]
  # Sauvegarder les seuls bundles de cette application, avant de remplacer quoi que ce soit.
  for EXISTANTE in "$DESTINATION" "$ANCIENNE"; do
    if [ -d "$EXISTANTE" ]; then
      [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$EXISTANTE/Contents/Info.plist")" = "os.simatis.visio" ]
      mkdir -p "$SAUVEGARDE"
      ditto -c -k --sequesterRsrc --keepParent "$EXISTANTE" "$SAUVEGARDE/$(basename "$EXISTANTE").zip"
    fi
  done
  # Une application lancée pendant la copie doit aussi empêcher le remplacement.
  verifierFermee
  if [ -d "$DESTINATION" ]; then rm -rf "$DESTINATION"; fi
  mv "$EN_ATTENTE" "$DESTINATION"
  REGISTRE=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
  if [ -d "$ANCIENNE" ]; then
    "$REGISTRE" -u "$ANCIENNE" >/dev/null 2>&1 || true
    rm -rf "$ANCIENNE"
  fi
  "$REGISTRE" -f "$DESTINATION"
  echo "Installée : $DESTINATION"
  [ ! -d "$SAUVEGARDE" ] || echo "Ancienne version sauvegardée : $SAUVEGARDE"
else
  echo "Construite : $APP"
fi
