#!/usr/bin/env bash
# Jalanin Manajer PGV di VPS/Linux/Mac. Pakai tmux biar tetap jalan setelah SSH ditutup:
#   tmux new -s kantor ./mulai-kantor.sh
cd "$(dirname "$0")"
exec claude --channels plugin:telegram@claude-plugins-official
