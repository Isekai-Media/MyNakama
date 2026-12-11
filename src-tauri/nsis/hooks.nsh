; Nakama's installer hooks (tauri.conf.json > bundle > windows > nsis > installerHooks).
;
; The uninstaller keeps the companion's memories. Tauri's uninstaller page has one checkbox,
; relabelled in English.nsh as "Also delete my companion's memories" (unticked by default). Only when
; it is ticked, and never during an update, the data folder goes too: the one the app itself uses,
; NAKAMA_DATA_DIR when set, else %USERPROFILE%\.nakama (memories, personas, the first meeting,
; settings). A silent uninstall (/S) never ticks it, so it always keeps the memories.

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ReadEnvStr $0 NAKAMA_DATA_DIR
    ${If} $0 == ""
      StrCpy $0 "$PROFILE\.nakama"
    ${EndIf}
    RmDir /r "$0"
  ${EndIf}
  ; Start with Windows (Settings): a real uninstall takes Nakama off the user's start list, ticked or not, so no
  ; dead entry is left; an update keeps it, since the user's choice still stands.
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Nakama"
  ${EndIf}
!macroend
