#!/bin/sh
# One backup: database dump + instance secrets, encrypted by restic, then retention.
. /usr/local/bin/common.sh
. /usr/local/bin/autis.sh

restore_at=$(status_field lastRestoreTestAt)
started=$(now_iso)

fail() {
  write_status "$(status_field lastBackupAt)" "$restore_at" false "Sauvegarde échouée ($started) : $1"
  echo "backup failed: $1" >&2
  exit 1
}

ensure_repository || fail "dépôt restic inaccessible"
rm -rf "$DUMP_DIR" && mkdir -p "$DUMP_DIR"
pg_dump --format=custom --file="$DUMP_DIR/simatis.dump" || fail "pg_dump"

paths="$DUMP_DIR"
SECRETS_COPY=/tmp/simatis-secrets
# Temporary switch for a host that cannot read the secrets files (I/O errors on the bind mount):
# the database is still saved and /health keeps a warning until the switch is removed.
sans_secrets=""
if [ "${BACKUP_SANS_SECRETS:-}" = "oui" ]; then
  sans_secrets="Sauvegarde SANS les secrets (BACKUP_SANS_SECRETS=oui) : à rétablir"
elif [ -d /secrets ]; then
  # restic lit mal les fichiers du montage (erreur d'entrée/sortie) alors que cp les lit : copie d'abord.
  rm -rf "$SECRETS_COPY" && mkdir -p "$SECRETS_COPY/secrets" \
    && cp -R /secrets/. "$SECRETS_COPY/secrets/" && chmod -R go-rwx "$SECRETS_COPY" \
    || fail "copie des secrets"
  paths="$paths $SECRETS_COPY/secrets"
fi
# Notes et morceaux audio Autis : le même dépôt chiffré que la base de l’OS.
if [ -d /autis ]; then
  copier_autis /autis "$AUTIS_COPY" || fail "copie des notes Autis"
  verifier_autis "$AUTIS_COPY" || fail "contrôle des notes Autis"
  touch "$DUMP_DIR/autis-present"
  paths="$paths $AUTIS_COPY"
fi
# Originaux des mails : des milliers de fichiers qui ne changent jamais, lus sur place. Une copie d'abord,
# comme pour les secrets, doublerait leur place à chaque sauvegarde. Sous Docker Desktop (Mac), restic ne
# lit pas ce montage : la base est sauvegardée quand même, et /health signale l'échec.
if [ -d /mails ]; then
  touch "$DUMP_DIR/mails-present"
  paths="$paths /mails"
fi
# shellcheck disable=SC2086
restic backup --host simatis-os --tag simatis --exclude '*.tmp' $paths || fail "restic backup"
# Par défaut, restic compte à part chaque liste de dossiers : au premier dossier ajouté, les sauvegardes
# d'avant ne seraient plus jamais effacées.
restic forget --host simatis-os --tag simatis --group-by host,tags --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune \
  || fail "restic forget"
rm -rf "$DUMP_DIR" "$SECRETS_COPY" "$AUTIS_COPY"

write_status "$started" "$restore_at" true "$sans_secrets"
echo "backup ok: $started"
