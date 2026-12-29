; PC Temizlik — yükleyici eklentisi.
; Kurulumda seçilen dili (Windows dil kodu: 1055 Türkçe, 1033 İngilizce, 1031 Almanca) uygulamanın okuması için yazar
; ve dosya/klasör sağ tık menüsüne "Zorla sil" komutunu ekler. Menü metnini uygulama dil değişince günceller.
; (UTF-8 BOM'lu kaydedilmeli; yoksa Almanca metindeki ö bozulur.)

!macro sagTikEkle KOK METIN
  WriteRegStr HKCR "${KOK}\shell\PCTemizlikZorlaSil" "MUIVerb" "${METIN}"
  WriteRegStr HKCR "${KOK}\shell\PCTemizlikZorlaSil" "Icon" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCR "${KOK}\shell\PCTemizlikZorlaSil\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --zorla-sil "%1"'
!macroend

!macro customInstall
  WriteRegStr HKLM "Software\PC Temizlik" "Dil" "$LANGUAGE"
  StrCpy $0 "Force delete with PC Temizlik"
  StrCmp $LANGUAGE 1055 0 +2
    StrCpy $0 "PC Temizlik ile zorla sil"
  StrCmp $LANGUAGE 1031 0 +2
    StrCpy $0 "Mit PC Temizlik erzwungen löschen"
  !insertmacro sagTikEkle "*" "$0"
  !insertmacro sagTikEkle "Directory" "$0"
!macroend

!macro customUnInstall
  DeleteRegKey HKLM "Software\PC Temizlik"
  DeleteRegKey HKCR "*\shell\PCTemizlikZorlaSil"
  DeleteRegKey HKCR "Directory\shell\PCTemizlikZorlaSil"
!macroend
