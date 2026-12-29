# PC Cleaner

**English** | [Türkçe](#türkçe)

> **Free distribution. Not for sale.** If you paid for this program, you were charged for something that is free.

![Cleanup page](docs/cleanup.png)

A free cleaner for 64-bit Windows, with its source code available. The interface is available in English, Turkish and German.

- **Cleanup:** temporary files, Windows Update cache, previous Windows installations, thumbnails, Recycle Bin, old drivers, error dumps, and Chrome, Edge and Opera history. You choose what gets deleted.
- **Uninstall:** runs a program's own uninstaller, then finds leftover files, registry entries, services and scheduled tasks. Registry entries are backed up before they are deleted.
- **Force Delete:** finds the programs locking a file or folder, closes them and deletes it. It is also in the right-click menu.

| Uninstall | Force Delete |
|---|---|
| ![Uninstall page](docs/uninstall.png) | ![Force Delete page](docs/force-delete.png) |

The programs and files in the Uninstall and Force Delete screenshots are sample data.

### Install

Download the `.exe` from the Releases page and run it. The installer is not code-signed, so Windows SmartScreen may show a warning.

To change the language, use the menu at the top of the window.

### Before you use it

- The app runs as administrator, because it cleans Windows folders.
- Cleanup and Force Delete are permanent. "Previous Windows installation" and "Recycle Bin" are selected by default; turn them off if you need them.
- Leftovers are matched by name. Check the list before deleting.
- Files that are still locked are deleted at the next restart. Restart soon after the app tells you to.
- The app has no telemetry and makes no network requests of its own.

### What was tested

Version 1.1.0 (released as 1.2.0 under the new name PC Cleaner) was tested on one Windows 11 Pro PC, **without administrator rights**:

- Scanning in all cleanup categories, listing installed programs and scanning for leftovers.
- Force-deleting a locked file (including closing the program that used it) and a folder with blocked permissions.
- Protected folders: `C:\`, Program Files, Windows and AppData are refused, including through short names and links.
- Redirect attack: folders were swapped with links while files were being deleted. None of the 101 files outside the target were deleted.
- The English interface, and `npm audit` with 0 known vulnerabilities on 29 December 2026.

Not tested automatically: a full cleanup as administrator, real uninstalls, restore points, removal of old drivers and Windows.old, Windows 10, and other PCs.

### Disclaimer

This program deletes files, registry entries, services and drivers. **Problems, including data loss, can happen.** Back up important data first. The program is provided "as is", without any warranty. You use it at your own risk and are responsible for the results; the developer is not liable for damages, to the extent the law allows.

### Build from source

Requires Node.js.

```
npm ci
npm start
npm run dist
```

The installer is written to `dist/`.

### Security

Please report vulnerabilities privately, through "Report a vulnerability" on the Security tab. Report other problems on the Issues page.

---

## Türkçe

> **Ücretsiz dağıtımdır, satılamaz.** Bu program için para ödediysen, ücretsiz bir şey sana satılmış demektir.

64 bit Windows için ücretsiz, kaynak kodu açık temizleyici. Arayüz Türkçe, İngilizce ve Almanca kullanılabilir.

- **Temizlik:** geçici dosyalar, Windows Update önbelleği, önceki Windows kurulumları, küçük resimler, Geri Dönüşüm Kutusu, eski sürücüler, hata dökümleri ve Chrome, Edge, Opera geçmişi. Neyin silineceğini sen seçersin.
- **Program Kaldır:** programın kendi kaldırıcısını çalıştırır, ardından kalan dosyaları, kayıt defteri girdilerini, servisleri ve zamanlanmış görevleri bulur. Kayıt defteri girdileri silinmeden önce yedeklenir.
- **Zorla Sil:** bir dosyayı ya da klasörü kilitleyen programları bulur, kapatır ve öğeyi siler. Sağ tık menüsünde de bulunur.

### Kurulum

Releases sayfasındaki `.exe` dosyasını indirip çalıştır. Yükleyici kod imzalı olmadığı için Windows SmartScreen uyarı gösterebilir.

Dili pencerenin üstündeki menüden değiştirebilirsin.

### Kullanmadan önce

- Windows klasörlerini temizlediği için uygulama yönetici olarak çalışır.
- Temizlik ve Zorla Sil kalıcıdır. "Önceki Windows kurulumu" ve "Geri Dönüşüm Kutusu" varsayılan olarak seçilidir; gerekiyorsa kapat.
- Kalıntılar ada göre eşleştirilir. Silmeden önce listeyi kontrol et.
- Hâlâ kilitli olan dosyalar bir sonraki açılışta silinir. Uygulama söylediğinde bilgisayarı kısa sürede yeniden başlat.
- Uygulama veri toplamaz ve kendiliğinden ağa bağlanmaz.

### Neler test edildi

1.1.0 sürümü (yeni adıyla PC Cleaner 1.2.0) tek bir Windows 11 Pro bilgisayarda, **yönetici yetkisi olmadan** test edildi:

- Tüm temizlik kategorilerinde tarama, kurulu programların listelenmesi ve kalıntı taraması.
- Kilitli bir dosyanın (kullanan program kapatılarak) ve izinleri engellenmiş bir klasörün zorla silinmesi.
- Korunan klasörler: `C:\`, Program Files, Windows ve AppData, kısa adlar ve bağlantılar üzerinden de reddediliyor.
- Yönlendirme saldırısı: silme sürerken klasörler bağlantılarla değiştirildi. Hedef dışındaki 101 dosyanın hiçbiri silinmedi.
- İngilizce arayüz ve 29 Aralık 2026'da 0 bilinen açık gösteren `npm audit`.

Otomatik test edilmeyenler: yönetici olarak tam temizlik, gerçek program kaldırma, geri yükleme noktası, eski sürücülerin ve Windows.old'un silinmesi, Windows 10 ve başka bilgisayarlar.

### Sorumluluk reddi

Bu program dosya, kayıt defteri girdisi, servis ve sürücü siler. **Veri kaybı dahil sorunlar yaşanabilir.** Önce önemli verilerini yedekle. Program "olduğu gibi", hiçbir garanti verilmeden sunulur. Kullanım riski ve sonuçların sorumluluğu sana aittir; geliştirici, yasaların izin verdiği ölçüde zararlardan sorumlu değildir.

### Kaynaktan derleme

Node.js gerekir. Komutlar yukarıdaki "Build from source" bölümündedir.

### Güvenlik

Güvenlik açıklarını lütfen Security sekmesindeki "Report a vulnerability" ile gizli olarak, diğer sorunları Issues sayfasından bildir.

### License / Lisans

[MIT with Commons Clause](LICENSE). You may use, change and share it for free, but you may not sell it.

Ücretsiz kullanabilir, değiştirebilir ve paylaşabilirsin, ama satamazsın.
