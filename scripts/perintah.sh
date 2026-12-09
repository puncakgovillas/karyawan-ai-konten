#!/usr/bin/env bash
# Dipakai Claude di project chat buat merintah Worker konten tanpa Telegram.
#   scripts/perintah.sh <aksi> ['{"id":"ab12cd34"}']
# Nyalain workflow perintah.yml, nunggu selesai (~20-40 dtk), print JSON hasilnya.
set -euo pipefail
REPO=puncakgovillas/karyawan-ai-konten
AKSI=${1:-bantuan}
DATA=${2:-'{}'}
TAG=$(date +%s)$RANDOM
gh api -X POST repos/$REPO/actions/workflows/perintah.yml/dispatches -f ref=main \
  -f "inputs[aksi]=$AKSI" -f "inputs[data]=$DATA" -f "inputs[tag]=$TAG" >/dev/null
RUN=""
for i in $(seq 1 30); do
  sleep 4
  RUN=$(gh api "repos/$REPO/actions/workflows/perintah.yml/runs?per_page=10" \
    --jq ".workflow_runs[] | select(.display_title | endswith(\"$TAG\")) | .id" | head -1)
  [ -n "$RUN" ] && break
done
[ -z "$RUN" ] && { echo '{"ok":false,"error":"run nggak ketemu"}'; exit 1; }
for i in $(seq 1 75); do
  ST=$(gh api repos/$REPO/actions/runs/$RUN --jq .status)
  [ "$ST" = completed ] && break
  sleep 4
done
JOB=$(gh api repos/$REPO/actions/runs/$RUN/jobs --jq '.jobs[0].id')
gh api repos/$REPO/actions/jobs/$JOB/logs | grep -o 'HASIL>>{.*' | head -1 | sed 's/^HASIL>>//' | python3 -c 'import sys,json; s=sys.stdin.read().strip(); print(json.dumps(json.loads(s), ensure_ascii=False, indent=1) if s else "{\"ok\":false,\"error\":\"nggak ada hasil di log\"}")'
