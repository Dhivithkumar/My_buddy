; My Buddy AI NSIS Installer Hooks
; Explicitly preserve user data in %APPDATA%\my-buddy-ai across upgrades and uninstalls.
; Uninstaller only removes application binaries and shortcuts unless the user manually removes AppData.

!macro customUnInstall
  DetailPrint "Preserving local My Buddy AI user database, backups, and settings in AppData."
!macroend
