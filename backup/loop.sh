#!/bin/sh
# Catch-up rather than fixed schedule: every hour, run what is overdue. A laptop that slept
# through the night backs up as soon as it wakes up.
. /usr/local/bin/common.sh

BACKUP_EVERY=${BACKUP_EVERY_SECONDS:-86400}
RESTORE_EVERY=${RESTORE_TEST_EVERY_SECONDS:-604800}
CHECK_EVERY=${CHECK_EVERY_SECONDS:-3600}
NAS_RETRY=${NAS_RETRY_SECONDS:-60}

while true; do
  # Leaves the NAS time to come up, and spaces out the restarts below while it is down.
  nas_absent && sleep "$NAS_RETRY"
  if [ "$(age_seconds "$(status_field lastBackupAt)")" -ge "$BACKUP_EVERY" ]; then
    backup.sh || true
  fi
  # Exiting is the fix: Docker restarts the container, which then sees the NAS if it is mounted.
  if nas_absent; then
    echo "NAS absent de $SAUVEGARDE_HOTE : redémarrage du conteneur pour refaire le montage" >&2
    exit 1
  fi
  if [ "$(age_seconds "$(status_field lastBackupAt)")" -lt "$BACKUP_EVERY" ] \
    && [ "$(age_seconds "$(status_field lastRestoreTestAt)")" -ge "$RESTORE_EVERY" ]; then
    restore-test.sh || true
  fi
  sleep "$CHECK_EVERY"
done
