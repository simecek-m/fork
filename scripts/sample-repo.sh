#!/usr/bin/env bash
# Creates the sample repository from the design (main, dev, feature/login, fix/null-token, tags).
# Usage: scripts/sample-repo.sh <target-folder>
set -euo pipefail
dir="${1:?target folder}"
mkdir -p "$dir" && cd "$dir"
export GIT_CONFIG_NOSYSTEM=1
c() { # c <file> <message> <date> [author]
  local who="${4:-Jana Nováková}"
  mkdir -p "$(dirname "$1")"; echo "$2" >> "$1"; git add -A
  GIT_AUTHOR_NAME="$who" GIT_AUTHOR_EMAIL="dev@example.com" GIT_COMMITTER_NAME="$who" GIT_COMMITTER_EMAIL="dev@example.com" \
  GIT_AUTHOR_DATE="$3" GIT_COMMITTER_DATE="$3" git commit -q -m "$2"
}
m() { # m <branch> <message> <date>
  GIT_AUTHOR_NAME="Petr Dvořák" GIT_AUTHOR_EMAIL="petr@example.com" GIT_COMMITTER_NAME="Petr Dvořák" GIT_COMMITTER_EMAIL="petr@example.com" \
  GIT_AUTHOR_DATE="$3" GIT_COMMITTER_DATE="$3" git merge -q --no-ff "$1" -m "$2"
}
git init -q -b main
c README.md "Initial commit" 2026-11-20T08:30:00
c package.json "Release 1.2.0" 2026-11-28T17:45:00 "Petr Dvořák"; git tag v1.2.0
git checkout -q -b dev
c src/calendar/DateTile.tsx "Pick black or white text on the date tile" 2026-12-01T14:03:00 "Klára Horáková"
git checkout -q main
c src/billing/vat.ts "Hotfix: correct VAT rounding on invoices" 2026-12-02T12:20:00 "Petr Dvořák"; git tag v1.2.1
git checkout -q dev
c src/theme/base.css "Style scrollbars to match the UI" 2026-12-03T09:36:00 "Klára Horáková"
git checkout -q main; m dev "Release 1.3.0" 2026-12-04T18:12:00; git tag v1.3.0
git checkout -q dev
c src/vehicles/DetailIcon.tsx "Show the vehicle detail icon in dark mode" 2026-12-05T15:50:00 "Klára Horáková"
git checkout -q -b feature/login
c src/login/LoginScreen.tsx "Scaffold the login screen and route" 2026-12-08T10:09:00
git checkout -q dev
c src/services/ServiceList.tsx "Virtualise the service list and simplify its cards" 2026-12-08T13:27:00 "Klára Horáková"
git checkout -q -b fix/null-token
c tests/auth/refresh.test.ts "Reproduce null token crash in a unit test" 2026-12-09T15:02:00 "Petr Dvořák"
git checkout -q dev
c src/services/filter.ts "Sort services as part of the filter" 2026-12-09T17:44:00 "Klára Horáková"
git checkout -q feature/login
c src/login/validate.ts "Validate e-mail and password before submitting" 2026-12-10T11:18:00
git checkout -q fix/null-token
c src/auth/refresh.ts "Guard against null token when refreshing the session" 2026-12-10T14:31:00 "Petr Dvořák"
git checkout -q dev; m fix/null-token "Merge branch 'fix/null-token' into dev" 2026-12-10T16:05:00
git checkout -q feature/login
c src/login/RememberMe.tsx "Add remember-me checkbox to the login form" 2026-12-11T09:42:00
git checkout -q dev
echo "change" >> README.md; echo "new" > notes.txt
echo "Done: $dir"
