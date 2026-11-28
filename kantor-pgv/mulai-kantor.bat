@echo off
REM Jalanin Manajer PGV (Claude Code + Telegram). Biarkan jendela ini terbuka.
cd /d "%~dp0"
claude --channels plugin:telegram@claude-plugins-official
