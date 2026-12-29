// PC Temizlik — program kaldırıcı.
// 1) Programın kendi kaldırıcısını çalıştırır ve bitmesini bekler (kendini geçici klasöre kopyalayan kaldırıcılar dahil).
// 2) Geride kalan klasörleri, kısayolları, kayıt defteri anahtarlarını, başlangıç kayıtlarını, servisleri ve
//    zamanlanmış görevleri arar. Hiçbir şey kullanıcı seçmeden silinmez.
// 3) Silmeden önce kayıt defteri girdileri ve görevler yedeklenir; klasörler Geri Dönüşüm Kutusu'na gönderilir.
const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { psJson, korunmaSebebi, altindaMi, bekle, ONEDRIVE, YEREL, ROAMING, PDATA, PF, PF86 } = require('./ortak');
const { boyutu } = require('./temizleyici');
const kilit = require('./kilit');

const YEDEK_KOKU = path.join(YEREL, 'PC Temizlik', 'Yedekler');
const BEKLEME_SINIRI = 30 * 60 * 1000;

let programlar = new Map();   // anahtar -> program
let sonTarama = new Map();    // kalıntı id -> öğe

// Klasör/anahtar adı olarak tek başına bir programı göstermeyen genel adlar.
const GENEL_ADLAR = new Set([
  'bin', 'app', 'apps', 'application', 'program', 'programs', 'uninstall', 'uninstaller', 'common', 'commonfiles',
  'windows', 'microsoft', 'system', 'system32', 'temp', 'tmp', 'users', 'x64', 'x86', 'setup', 'data', 'update',
  'updater', 'install', 'installer', 'tools', 'software', 'packages', 'packagecache', 'cache', 'config', 'plugins',
  'lib', 'resources', 'runtime', 'driver', 'drivers', 'classes', 'policies', 'wow6432node', 'clients', 'default',
]);

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}+#]/gu, '');

function adTemizle(ad) {
  return String(ad || '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\b(x64|x86|amd64|arm64|64-?bit|32-?bit|win64|win32|v?\d+(\.\d+)+[a-z]?)\b/gi, ' ')
    .replace(/[\s\-–—]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function yayinciTemizle(y) {
  return String(y || '')
    .replace(/[,.]?\s*\b(inc|ltd|llc|gmbh|corp|corporation|co|s\.?a|ab|limited|srl|bv|sp\.? z o\.?o)\b\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- program listesi ----------

async function listele() {
  const liste = await psJson(`
$kokler = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
          'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
          'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
$s = foreach ($k in $kokler) {
  foreach ($a in @(Get-ChildItem $k -ErrorAction SilentlyContinue)) {
    $p = Get-ItemProperty $a.PSPath -ErrorAction SilentlyContinue
    if (-not $p.DisplayName -or $p.SystemComponent -eq 1 -or $p.ParentKeyName -or $p.ReleaseType -match 'Update|Hotfix') { continue }
    if (-not ($p.UninstallString -or $p.QuietUninstallString)) { continue }
    [pscustomobject]@{
      anahtar = $a.Name; ad = [string]$p.DisplayName; yayinci = [string]$p.Publisher; surum = [string]$p.DisplayVersion
      boyut = ([int64]$p.EstimatedSize) * 1024; tarih = [string]$p.InstallDate; konum = [string]$p.InstallLocation
      kaldirma = [string]$(if ($p.UninstallString) { $p.UninstallString } else { $p.QuietUninstallString })
      simge = [string]$p.DisplayIcon
    }
  }
}
ConvertTo-Json -InputObject @($s) -Compress`);
  const gorulen = new Set();
  programlar = new Map();
  for (const p of liste) {
    const tekil = `${p.ad}|${p.surum}`.toLowerCase();
    if (gorulen.has(tekil)) continue;
    gorulen.add(tekil);
    p.konum = (p.konum || '').replace(/^"|"$/g, '').trim();
    const k = komutCoz(p.kaldirma);
    p.kaldiriciVar = await kaldiriciVarMi(k);
    p.simgeYolu = simgeYolu(p) || (k.exe && path.isAbsolute(k.exe) ? k.exe : null);
    programlar.set(p.anahtar, p);
  }
  return [...programlar.values()].map(({ anahtar, ad, yayinci, surum, boyut, tarih, konum, kaldiriciVar, simgeYolu, kaldirma }) => (
    // Kullanıcıya özel kayıtları yetkisiz programlar da yazabilir; onayda çalışacak komut gösterilir.
    { kullaniciKomutu: anahtar.startsWith('HKEY_CURRENT_USER') ? kaldirma : null, id: anahtar, ad, yayinci, surum, boyut, tarih, konum, kaldiriciVar, simgeYolu }));
}

function simgeYolu(p) {
  const y = (p.simge || '').replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, '').trim();
  return y && path.isAbsolute(y) && /\.(exe|ico|dll)$/i.test(y) ? y : null;
}

// Kaldırma satırını çalıştırılabilir dosya + argümanlara ayırır. MSI kurulumlarında "onar" yerine "kaldır" (/x) kullanılır.
function komutCoz(satir) {
  const ham = String(satir || '').trim();
  const guid = ham.match(/\{[0-9A-F-]{36}\}/i);
  if (/msiexec/i.test(ham) && guid) return { exe: 'msiexec.exe', argumanlar: ['/x', guid[0]], msi: true };
  let exe, kalan;
  if (ham.startsWith('"')) {
    const i = ham.indexOf('"', 1);
    exe = ham.slice(1, i < 0 ? undefined : i);
    kalan = i < 0 ? '' : ham.slice(i + 1).trim();
  } else {
    const m = ham.match(/^(.*?\.exe)(?=\s|$)/i);
    exe = m ? m[1] : ham.split(' ')[0];
    kalan = ham.slice(exe.length).trim();
  }
  return { exe, kalan };
}

async function kaldiriciVarMi(k) {
  if (k.msi || !path.isAbsolute(k.exe)) return true;
  try { await fsp.access(k.exe); return true; } catch { return false; }
}

// ---------- kaldırma ----------

async function geriYuklemeNoktasi(ad) {
  const r = await psJson(`
$yol = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore'
$eski = (Get-ItemProperty $yol -Name SystemRestorePointCreationFrequency -ErrorAction SilentlyContinue).SystemRestorePointCreationFrequency
Set-ItemProperty $yol -Name SystemRestorePointCreationFrequency -Value 0 -Type DWord -ErrorAction SilentlyContinue
try { Checkpoint-Computer -Description ("PC Temizlik: " + $girdi) -RestorePointType APPLICATION_UNINSTALL -ErrorAction Stop; $tamam = $true }
catch { $tamam = $false }
finally {
  if ($null -eq $eski) { Remove-ItemProperty $yol -Name SystemRestorePointCreationFrequency -ErrorAction SilentlyContinue }
  else { Set-ItemProperty $yol -Name SystemRestorePointCreationFrequency -Value $eski -ErrorAction SilentlyContinue }
}
ConvertTo-Json $tamam`, ad);
  return r === true;
}

async function anahtarVarMi(anahtar) {
  return (await psJson('ConvertTo-Json (Test-Path ("Registry::" + $girdi))', anahtar)) === true;
}

// Kaldırıcının kendisinden sonra başlattığı (ör. %TEMP%'e kopyalanıp yeniden açılan) süreçler hâlâ çalışıyor mu?
async function kaldiriciCalisiyor(baslangic) {
  const n = await psJson(`
$t = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$girdi).LocalDateTime
$s = @(Get-Process | Where-Object { $_.Name -ne 'TrustedInstaller' -and $_.Name -match 'unins|uninst|^au_|^un_|^un$|^_iu|setup|msiexec|remove|install' } |
  Where-Object { try { $_.StartTime -gt $t } catch { $false } })
ConvertTo-Json $s.Count`, baslangic - 2000);
  return n > 0;
}

// Programın kendi kaldırıcısını açar ve bitmesini bekler. bildir(asama) ile arayüze haber verir.
async function kaldir(id, secenek = {}, bildir = () => {}) {
  const p = programlar.get(id);
  if (!p) throw new Error('programYok');
  const sonuc = { geriYukleme: null, kaldiriciCalisti: false, anahtarKaldi: true };

  if (secenek.geriYukleme) {
    bildir('geriYukleme');
    sonuc.geriYukleme = await geriYuklemeNoktasi(p.ad);
  }

  const k = komutCoz(p.kaldirma);
  if (await kaldiriciVarMi(k)) {
    bildir('kaldirici');
    const baslangic = Date.now();
    await new Promise((coz, reddet) => {
      const s = k.msi
        ? spawn(k.exe, k.argumanlar, { stdio: 'ignore' })
        // Yolda boşluk olabileceği için argv[0] tırnaklı verilir; argümanlar kayıt defterindeki haliyle geçer.
        : spawn(k.exe, k.kalan ? [k.kalan] : [], { argv0: `"${k.exe}"`, windowsVerbatimArguments: true, stdio: 'ignore' });
      s.on('error', reddet);
      s.on('close', coz);
    });
    sonuc.kaldiriciCalisti = true;
    bildir('bekleniyor');
    while (Date.now() - baslangic < BEKLEME_SINIRI) {
      if (!(await anahtarVarMi(p.anahtar))) break;
      if (!(await kaldiriciCalisiyor(baslangic))) break;
      await bekle(2000);
    }
  }
  sonuc.anahtarKaldi = await anahtarVarMi(p.anahtar);
  return sonuc;
}

// ---------- kalıntı tarama ----------

function adaylar(p) {
  const adlar = new Set();
  const ekle = (s) => { const n = norm(s); if (n.length >= 3 && !GENEL_ADLAR.has(n)) adlar.add(n); };
  const temiz = adTemizle(p.ad);
  const yayinci = yayinciTemizle(p.yayinci);
  ekle(temiz);
  ekle(p.ad);
  // "Mozilla Firefox" -> "Firefox" (AppData\Mozilla\Firefox gibi yayıncı\program yapıları için)
  for (const on of [yayinci, yayinci.split(' ')[0]]) {
    if (on && temiz.toLowerCase().startsWith(on.toLowerCase() + ' ')) ekle(temiz.slice(on.length));
  }
  const dizinler = [];
  const k = komutCoz(p.kaldirma);
  for (const d of [p.konum, !k.msi && path.isAbsolute(k.exe) ? path.dirname(k.exe) : null]) {
    if (d && path.isAbsolute(d) && !korunmaSebebi(d)) {
      dizinler.push(path.resolve(d));
      ekle(path.basename(d));
    }
  }
  const yayincilar = new Set();
  for (const y of [p.yayinci, yayinci, yayinci.split(' ')[0]]) {
    const n = norm(y);
    if (n.length >= 3 && !GENEL_ADLAR.has(n) && !adlar.has(n)) yayincilar.add(n);
  }
  return { adlar, yayincilar, dizinler };
}

const KISAYOL = /\.(lnk|url)$/i;

function eslesir(ad, dosyaMi, adlar) {
  if (dosyaMi && !KISAYOL.test(ad)) return false;
  const n = norm(ad.replace(KISAYOL, ''));
  if (adlar.has(n)) return true;
  // "Uninstall Steam.lnk", "Steam (64-bit).lnk" gibi kısayollar
  return dosyaMi && [...adlar].some((a) => a.length >= 5 && n.includes(a));
}

async function dosyaKalintilari(p, ad) {
  const kokler = [
    PF, PF86, PDATA, ROAMING, YEREL, path.join(YEREL, '..', 'LocalLow'),
    path.join(PDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(ROAMING, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(os.homedir(), 'Desktop'), path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'),
    // Masaüstü OneDrive'a yönlendirilmişse kısayollar orada olur.
    ...ONEDRIVE.flatMap((k) => [path.join(k, 'Desktop'), path.join(k, 'Masaüstü')]),
  ];
  // Hâlâ kurulu başka programların klasörlerine dokunma.
  const digerleri = [...programlar.values()].filter((x) => x !== p && x.konum && path.isAbsolute(x.konum)).map((x) => x.konum);
  const bulunan = new Map();
  const ekle = (yol, sebep) => {
    if (korunmaSebebi(yol)) return;
    if (digerleri.some((d) => altindaMi(d, yol))) return;
    bulunan.set(path.resolve(yol).toLowerCase(), { yol: path.resolve(yol), sebep });
  };

  for (const d of ad.dizinler) ekle(d, 'kurulumKlasoru');
  for (const kok of kokler) {
    let ogeler;
    try { ogeler = await fsp.readdir(kok, { withFileTypes: true }); } catch { continue; }
    for (const o of ogeler) {
      const tam = path.join(kok, o.name);
      const dosyaMi = !o.isDirectory();
      if (eslesir(o.name, dosyaMi, ad.adlar)) { ekle(tam, dosyaMi ? 'kisayol' : 'programKlasoru'); continue; }
      if (dosyaMi || !ad.yayincilar.has(norm(o.name))) continue;
      // Yayıncı klasörü: içinde yalnızca bu programa ait öğeler varsa klasörün tamamı, yoksa yalnızca eşleşenler.
      let cocuklar;
      try { cocuklar = await fsp.readdir(tam, { withFileTypes: true }); } catch { continue; }
      const eslesen = cocuklar.filter((c) => eslesir(c.name, !c.isDirectory(), ad.adlar));
      if (cocuklar.length && eslesen.length === cocuklar.length) ekle(tam, 'yayinciKlasoru');
      else for (const c of eslesen) ekle(path.join(tam, c.name), c.isDirectory() ? 'programKlasoru' : 'kisayol');
    }
  }

  // Üst klasörü listede olan alt öğeleri çıkar.
  const liste = [...bulunan.values()].filter((x, _i, hepsi) => !hepsi.some((u) => u !== x && altindaMi(x.yol, u.yol)));
  const var_ = await Promise.all(liste.map((x) => fsp.lstat(x.yol).then(() => true, () => false)));
  const mevcut = liste.filter((_x, i) => var_[i]);
  const boyutlar = await Promise.all(mevcut.map((x) => boyutu(x.yol)));
  return mevcut.map((x, i) => ({ tur: 'dosya', yol: x.yol, boyut: boyutlar[i], sebep: x.sebep }));
}

async function kayitKalintilari(p, ad, programDizinleri) {
  const liste = await psJson(`
function N([string]$s) { (($s.ToLowerInvariant().Normalize([Text.NormalizationForm]::FormKD)) -replace '\\p{Mn}', '') -replace '[^\\p{L}\\p{N}+#]', '' }
$adlar = @($girdi.adlar); $yay = @($girdi.yayincilar)
$dizinler = @($girdi.dizinler | ForEach-Object { $_.ToLowerInvariant().TrimEnd('\\') + '\\' })
$korunan = @('microsoft','classes','policies','wow6432node','clients','registeredapplications','windows','odbc','intel','khronos','partner','setup','system','google','mozillaplugins')
$bulunan = New-Object Collections.ArrayList
function Ekle($tur, $anahtar, $deger, $sebep) { [void]$bulunan.Add([pscustomobject]@{ tur = $tur; anahtar = $anahtar; deger = $deger; sebep = $sebep }) }
function Icinde([string]$v) {
  if (-not $v -or -not $dizinler.Count) { return $false }
  $v = [Environment]::ExpandEnvironmentVariables($v).ToLowerInvariant().Replace('"', '')
  foreach ($d in $dizinler) { if ($v.Contains($d) -or ($v + '\\') -eq $d) { return $true } }
  return $false
}

foreach ($kok in 'HKCU:\\Software', 'HKLM:\\SOFTWARE', 'HKLM:\\SOFTWARE\\WOW6432Node') {
  foreach ($a in @(Get-ChildItem $kok -ErrorAction SilentlyContinue)) {
    $n = N $a.PSChildName
    if ($korunan -contains $n) { continue }
    if ($adlar -contains $n) { Ekle 'anahtar' $a.Name $null 'ayarlar'; continue }
    if ($yay -contains $n) {
      $cocuk = @(Get-ChildItem $a.PSPath -ErrorAction SilentlyContinue)
      $eslesen = @($cocuk | Where-Object { $adlar -contains (N $_.PSChildName) })
      if ($cocuk.Count -gt 0 -and $eslesen.Count -eq $cocuk.Count -and $a.ValueCount -eq 0) { Ekle 'anahtar' $a.Name $null 'yayinciAnahtari' }
      else { foreach ($c in $eslesen) { Ekle 'anahtar' $c.Name $null 'ayarlar' } }
    }
  }
}

if (Test-Path ("Registry::" + $girdi.kayit)) { Ekle 'anahtar' $girdi.kayit $null 'kaldirmaKaydi' }

foreach ($r in 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce',
               'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run', 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\RunOnce',
               'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run') {
  $k = Get-Item $r -ErrorAction SilentlyContinue
  if (-not $k) { continue }
  foreach ($d in $k.GetValueNames()) { if (Icinde ([string]$k.GetValue($d))) { Ekle 'deger' $k.Name $d 'baslangic' } }
}

foreach ($a in @(Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths', 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths' -ErrorAction SilentlyContinue)) {
  if (Icinde ([string]$a.GetValue(''))) { Ekle 'anahtar' $a.Name $null 'uygulamaYolu' }
}

foreach ($a in @(Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services' -ErrorAction SilentlyContinue)) {
  if (Icinde ([string]$a.GetValue('ImagePath', '', 'DoNotExpandEnvironmentNames'))) { Ekle 'servis' $a.Name $a.PSChildName 'servis' }
}

$atla = @('*', 'directory', 'folder', 'drive', 'allfilesystemobjects', 'unknown', 'lnkfile', 'exefile', 'batfile', 'cmdfile', 'http', 'https', 'mailto', 'ftp', 'clsid', 'interface', 'typelib', 'appid')
foreach ($kokAd in 'HKLM:\\SOFTWARE\\Classes', 'HKCU:\\Software\\Classes') {
  $kok = Get-Item $kokAd -ErrorAction SilentlyContinue
  if (-not $kok) { continue }
  $adlarK = @($kok.GetSubKeyNames() | Where-Object { -not $_.StartsWith('.') -and $atla -notcontains $_.ToLowerInvariant() })
  $uygulamalar = $kok.OpenSubKey('Applications')
  if ($uygulamalar) { $adlarK += @($uygulamalar.GetSubKeyNames() | ForEach-Object { "Applications\\$_" }); $uygulamalar.Close() }
  foreach ($ad in $adlarK) {
    if ($ad -eq 'Applications') { continue }
    $c = $kok.OpenSubKey("$ad\\shell\\open\\command")
    if (-not $c) { continue }
    $v = [string]$c.GetValue(''); $c.Close()
    if (Icinde $v) { Ekle 'anahtar' ($kok.Name + '\\' + $ad) $null 'iliskilendirme' }
  }
}

foreach ($t in @(Get-ScheduledTask -ErrorAction SilentlyContinue)) {
  foreach ($ac in @($t.Actions)) { if (Icinde ([string]$ac.Execute)) { Ekle 'gorev' $t.TaskPath $t.TaskName 'gorev'; break } }
}

ConvertTo-Json -InputObject @($bulunan) -Depth 3 -Compress`, { adlar: [...ad.adlar], yayincilar: [...ad.yayincilar], dizinler: programDizinleri, kayit: p.anahtar });

  // Kök ya da genel anahtarları asla önerme; üst anahtarı listede olan alt anahtarları çıkar.
  const guvenli = liste.filter((x) => x.tur !== 'anahtar' || x.anahtar.split('\\').filter(Boolean).length >= 3);
  const anahtarlar = guvenli.filter((x) => x.tur === 'anahtar').map((x) => x.anahtar.toLowerCase());
  return guvenli.filter((x) => x.tur !== 'anahtar' || !anahtarlar.some((u) => x.anahtar.toLowerCase().startsWith(u + '\\')));
}

async function kalintiTara(id) {
  const p = programlar.get(id);
  if (!p) throw new Error('programYok');
  const ad = adaylar(p);
  const dosyalar = await dosyaKalintilari(p, ad);
  // Program Files altında bulunan program klasörleri, kayıt defterinde yol eşleştirmesi için de kullanılır.
  const programDizinleri = [...new Set([
    ...ad.dizinler,
    ...dosyalar.filter((d) => d.sebep !== 'kisayol' && (altindaMi(d.yol, PF) || altindaMi(d.yol, PF86))).map((d) => d.yol),
  ])];
  const kayitlar = await kayitKalintilari(p, ad, programDizinleri);
  sonTarama = new Map();
  const ogeler = [...dosyalar, ...kayitlar].map((x, i) => ({ id: `k${i}`, ...x }));
  for (const o of ogeler) sonTarama.set(o.id, o);
  return { program: p.ad, ogeler };
}

// ---------- kalıntı silme ----------

async function kayitlariSil(ogeler, yedek) {
  if (!ogeler.length) return [];
  return psJson(`
New-Item -ItemType Directory -Force -Path $girdi.yedek | Out-Null
# Yedeği alınamayan girdi silinmez.
function Yedekle($anahtar, $dosya) {
  & reg.exe export $anahtar $dosya /y 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'yedekAlinamadi' }
}
$sonuc = foreach ($o in @($girdi.ogeler)) {
  $dosya = Join-Path $girdi.yedek ($o.id + '.reg')
  try {
    switch ($o.tur) {
      'gorev' {
        Export-ScheduledTask -TaskName $o.deger -TaskPath $o.anahtar -ErrorAction Stop | Out-File (Join-Path $girdi.yedek ($o.id + '.xml')) -Encoding utf8
        Unregister-ScheduledTask -TaskName $o.deger -TaskPath $o.anahtar -Confirm:$false -ErrorAction Stop
      }
      'servis' {
        Yedekle $o.anahtar $dosya
        & sc.exe stop $o.deger 2>$null | Out-Null
        & sc.exe delete $o.deger 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1060) { throw "sc.exe: $LASTEXITCODE" }
      }
      'deger' {
        Yedekle $o.anahtar $dosya
        if ($o.deger -eq '') { & reg.exe delete $o.anahtar /ve /f 2>$null | Out-Null } else { & reg.exe delete $o.anahtar /v $o.deger /f 2>$null | Out-Null }
        if ($LASTEXITCODE -ne 0) { throw "reg.exe: $LASTEXITCODE" }
      }
      default {
        Yedekle $o.anahtar $dosya
        & reg.exe delete $o.anahtar /f 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "reg.exe: $LASTEXITCODE" }
      }
    }
    [pscustomobject]@{ id = $o.id; durum = 'silindi' }
  } catch { [pscustomobject]@{ id = $o.id; durum = 'hata'; mesaj = $_.Exception.Message } }
}
ConvertTo-Json -InputObject @($sonuc) -Compress`, { yedek, ogeler });
}

// copeAt: Electron'un shell.trashItem işlevi (klasörler Geri Dönüşüm Kutusu'na gider).
async function kalintilariSil(idler, copeAt) {
  const secilen = idler.map((id) => sonTarama.get(id)).filter(Boolean);
  const tarih = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const yedek = path.join(YEDEK_KOKU, tarih);
  const sira = { gorev: 0, servis: 1, deger: 2, anahtar: 3 };
  const kayitlar = secilen.filter((x) => x.tur !== 'dosya').sort((a, b) => sira[a.tur] - sira[b.tur]);
  const sonuclar = await kayitlariSil(kayitlar, yedek);

  for (const d of secilen.filter((x) => x.tur === 'dosya')) {
    if (korunmaSebebi(d.yol)) { sonuclar.push({ id: d.id, durum: 'hata', mesaj: korunmaSebebi(d.yol) }); continue; }
    try {
      await copeAt(d.yol);
      sonuclar.push({ id: d.id, durum: 'silindi' });
    } catch {
      // Geri Dönüşüm Kutusu'na gönderilemeyen (kullanımda, çok büyük, izin yok) öğeler zorla silinir.
      const r = await kilit.zorlaSil(d.yol);
      sonuclar.push({ id: d.id, durum: r.durum, mesaj: r.mesaj });
    }
  }
  const yedekVar = await fsp.readdir(yedek).then((a) => a.length > 0, () => false);
  return { sonuclar, yedek: yedekVar ? yedek : null };
}

module.exports = { listele, kaldir, kalintiTara, kalintilariSil, YEDEK_KOKU };
