@echo off
cd /d "%~dp0"
if not exist node_modules\esbuild\package.json (
  call npm ci --no-audit --no-fund || goto error
)
node build.mjs || goto error
start "" "%~dp0ShrinkWrapper.html"
exit /b
:error
pause
exit /b 1
