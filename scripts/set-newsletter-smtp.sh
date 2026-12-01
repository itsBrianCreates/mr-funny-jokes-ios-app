#!/bin/bash
# Stores the newsletter's SMTP address as the Firebase secret NEWSLETTER_SMTP_URL.
# Asks for the Brevo SMTP key without showing it, so the key is never in a file,
# the shell history or the screen. Run again to replace the key.
#
#   scripts/set-newsletter-smtp.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# Brevo > Settings > SMTP & API. The @ in the login is written %40.
LOGIN="c5c961001%40smtp-brevo.com"
HOST="smtp-relay.brevo.com:465"

printf "Paste the Brevo SMTP key, then press Return (nothing will show): "
read -rs KEY
echo
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
if [ -z "$KEY" ]; then
  echo "No key entered. Nothing was changed."
  exit 1
fi

printf 'smtps://%s:%s@%s' "$LOGIN" "$KEY" "$HOST" |
  firebase functions:secrets:set NEWSLETTER_SMTP_URL --data-file=-
unset KEY
echo "Done. The key is stored in Firebase."
