@echo off
chcp 65001 >nul
title XU 精读助手 - 本地服务
cd /d "%~dp0"
node src\index.mjs
if errorlevel 1 pause
