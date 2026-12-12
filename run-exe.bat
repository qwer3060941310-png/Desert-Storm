@echo off
rem Delegate to run\run-exe.ps1, same pattern as build.bat / run.bat / package.bat.
rem It must not compute the exe path as a relative '..\dist\win' here: that resolves to
rem <sourceRoot>\dist\win, while package-exe.ps1 writes to <deployRoot>\dist\win. With the
rem junction layout in use (D:\desertstormfront\源代码 -> D:\源代码) those differ, and the
rem relative path silently launched a stale app image.
powershell -ExecutionPolicy Bypass -File "%~dp0run\run-exe.ps1" %*
pause
