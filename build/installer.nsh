; PC Cleaner — yükleyici eklentisi.
; Kurulumda seçilen dili (Windows dil kodu: 1055 Türkçe, 1033 İngilizce, 1031 Almanca) uygulamanın okuması için yazar
; ve dosya/klasör sağ tık menüsüne "Zorla sil" komutunu ekler. Menü metnini uygulama dil değişince günceller.
; (UTF-8 BOM'lu kaydedilmeli; yoksa Almanca metindeki ö bozulur.)

!macro sagTikEkle KOK METIN
  WriteRegStr HKCR "${KOK}\shell\PCCleanerForceDelete" "MUIVerb" "${METIN}"
  WriteRegStr HKCR "${KOK}\shell\PCCleanerForceDelete" "Icon" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCR "${KOK}\shell\PCCleanerForceDelete\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --zorla-sil "%1"'
!macroend

!macro customInstall
  WriteRegStr HKLM "Software\PC Cleaner" "Dil" "$LANGUAGE"
  StrCpy $0 "Force delete with PC Cleaner"
  StrCmp $LANGUAGE 1055 0 +2
    StrCpy $0 "PC Cleaner ile zorla sil"
  StrCmp $LANGUAGE 1031 0 +2
    StrCpy $0 "Mit PC Cleaner erzwungen löschen"
  !insertmacro sagTikEkle "*" "$0"
  !insertmacro sagTikEkle "Directory" "$0"
!macroend

!macro customUnInstall
  DeleteRegKey HKLM "Software\PC Cleaner"
  DeleteRegKey HKCR "*\shell\PCCleanerForceDelete"
  DeleteRegKey HKCR "Directory\shell\PCCleanerForceDelete"
!macroend
