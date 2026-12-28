#!/bin/sh
# Restores the latest snapshot into a throwaway database and checks it holds data.
. /usr/local/bin/common.sh
. /usr/local/bin/autis.sh

backup_at=$(status_field lastBackupAt)
target=/tmp/simatis-restore
scratch="restore_test_$(date -u +%Y%m%d%H%M%S)"

fail() {
  dropdb --if-exists "$scratch" 2> /dev/null || true
  rm -rf "$target"
  write_status "$backup_at" "$(status_field lastRestoreTestAt)" false "Test de restauration échoué : $1"
  echo "restore test failed: $1" >&2
  exit 1
}

rm -rf "$target"
restic restore latest --host simatis-os --tag simatis --target "$target" --include "$DUMP_DIR" --include "$AUTIS_COPY" \
  || fail "restic restore"
if [ -f "$target$DUMP_DIR/autis-present" ]; then
  verifier_autis "$target$AUTIS_COPY" || fail "notes ou sons Autis incomplets"
fi
createdb "$scratch" || fail "createdb"
pg_restore --no-owner --no-privileges --dbname="$scratch" "$target$DUMP_DIR/simatis.dump" \
  || fail "pg_restore"
count=$(psql --dbname="$scratch" -tAc 'select count(*) from instances') || fail "lecture"
[ "$count" -gt 0 ] || fail "aucune instance dans la copie restaurée"
# Quelques originaux de mails pris au hasard : les restaurer tous prendrait des heures.
if [ -f "$target$DUMP_DIR/mails-present" ]; then
  originaux=$(psql --dbname="$scratch" -tAc "select '/mails/' || boite_id || '/' || left(id::text, 2) || '/' || id || '.eml.gz'
    from mail_messages where original_at is not null order by random() limit 20") || fail "lecture des mails"
  if [ -n "$originaux" ]; then
    echo "$originaux" > "$target/originaux"
    restic restore latest --host simatis-os --tag simatis --target "$target" --include-file "$target/originaux" \
      || fail "restic restore des mails"
    while read -r original; do
      gunzip -t "$target$original" || fail "original de mail absent ou abîmé"
    done < "$target/originaux"
  fi
fi
dropdb "$scratch"
rm -rf "$target"

write_status "$backup_at" "$(now_iso)" true ""
echo "restore test ok: $count instances"
