// PC Temizlik — kilitli dosya silici.
// Dosyayı kullanan süreçleri Windows Yeniden Başlatma Yöneticisi (rstrtmgr) ile bulur; kullanıcı onaylarsa
// bu süreçleri kapatır (servisleri durdurur), erişim engellerini (salt okunur, sahiplik, izinler) kaldırıp siler.
// Yine de silinemeyenler Windows'un bir sonraki açılışında silinmek üzere işaretlenir (MoveFileEx).
// Windows klasörü, sürücü kökleri ve kritik sistem süreçleri korunur.
const fsp = require('fs').promises;
const path = require('path');
const { spawn } = require('child_process');
const { ps, psJson, yoneticiMi, ARAC, S32, korunmaSebebi, gercekYol, onedriveIcinde, bekle } = require('./ortak');
const { guvenliSil } = require('./guvenlisil');

const DOSYA_SINIRI = 20000;
// Kapatılırsa Windows çöker ya da oturum kapanır.
const KRITIK_SURECLER = new Set([
  'system', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe', 'services.exe', 'lsass.exe',
  'lsaiso.exe', 'memcompression', 'fontdrvhost.exe', 'dwm.exe', 'sihost.exe', 'svchost.exe',
]);

const KILIT_TIPI = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class KilitBul {
  [StructLayout(LayoutKind.Sequential)] public struct RM_UNIQUE_PROCESS { public int dwProcessId; public uint ZamanAlt; public uint ZamanUst; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType; public uint AppStatus; public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint nf, string[] f, uint na, IntPtr a, uint ns, IntPtr s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint gerek, ref uint adet, [In, Out] RM_PROCESS_INFO[] bilgi, out uint sebep);
  public static RM_PROCESS_INFO[] Bul(string[] dosyalar) {
    var bos = new RM_PROCESS_INFO[0];
    uint h; if (RmStartSession(out h, 0, new StringBuilder(64)) != 0) return bos;
    try {
      for (int i = 0; i < dosyalar.Length; i += 1000) {
        int n = Math.Min(1000, dosyalar.Length - i); var parca = new string[n]; Array.Copy(dosyalar, i, parca, 0, n);
        if (RmRegisterResources(h, (uint)n, parca, 0, IntPtr.Zero, 0, IntPtr.Zero) != 0) return bos;
      }
      RM_PROCESS_INFO[] bilgi = null; uint gerek, adet = 0, sebep;
      for (int d = 0; d < 5; d++) {
        int r = RmGetList(h, out gerek, ref adet, bilgi, out sebep);
        if (r == 0) { if (adet == 0) return bos; var s = new RM_PROCESS_INFO[adet]; Array.Copy(bilgi, s, adet); return s; }
        if (r != 234) return bos;
        adet = gerek; bilgi = new RM_PROCESS_INFO[gerek];
      }
      return bos;
    } finally { RmEndSession(h); }
  }
}
'@
`;

const ACILISTA_SIL_TIPI = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class AcilistaSil {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool MoveFileEx(string kaynak, string hedef, int bayrak);
  public static int Isaretle(string[] yollar) { int n = 0; foreach (var y in yollar) if (MoveFileEx(y, null, 4)) n++; return n; }
}
'@
`;

async function varMi(yol) {
  try { await fsp.lstat(yol); return true; } catch { return false; }
}

// Bağlantıları izlemeden alt öğeleri listeler. sonSira=true ise önce içerik sonra klasör gelir (silme sırası).
async function gez(kok, sinir, sonSira) {
  const dosyalar = [], klasorler = [];
  let boyut = 0, eksik = false;
  async function yuru(yol) {
    if (dosyalar.length >= sinir) { eksik = true; return; }
    let st;
    try { st = await fsp.lstat(yol); } catch { return; }
    if (!st.isDirectory() || st.isSymbolicLink()) { dosyalar.push(yol); boyut += st.size; return; }
    let ogeler = [];
    try { ogeler = await fsp.readdir(yol); } catch { /* erişim yok */ }
    if (!sonSira) klasorler.push(yol);
    for (const ad of ogeler) await yuru(path.join(yol, ad));
    if (sonSira) klasorler.push(yol);
  }
  await yuru(kok);
  return { dosyalar, klasorler, boyut, eksik };
}

function sureciSinifla(p, korunanPidler) {
  const exe = p.yol ? path.basename(p.yol).toLowerCase() : (p.ad || '').toLowerCase();
  return {
    pid: p.pid,
    ad: p.ad || exe,
    exe,
    servis: p.servis || null,
    kritik: p.tur === 1000 || p.pid <= 4 || (KRITIK_SURECLER.has(exe) && !p.servis),
    kendisi: korunanPidler.includes(p.pid),
    gezgin: p.tur === 4 || exe === 'explorer.exe',
  };
}

// Her yol için kendisini kullanan süreçleri döndürür.
async function surecleriBul(dosyaGruplari, korunanPidler) {
  if (!dosyaGruplari.some((g) => g.length)) return dosyaGruplari.map(() => []);
  const sonuc = await psJson(`${KILIT_TIPI}
$sonuc = foreach ($o in @($girdi)) {
  $liste = if (@($o).Count) { [KilitBul]::Bul([string[]]@($o)) } else { @() }
  $s = foreach ($p in $liste) {
    $yol = $null
    try { $yol = (Get-Process -Id $p.Process.dwProcessId -ErrorAction Stop).Path } catch {}
    [pscustomobject]@{ pid = $p.Process.dwProcessId; ad = $p.strAppName; servis = $p.strServiceShortName; tur = $p.ApplicationType; yol = $yol }
  }
  [pscustomobject]@{ surecler = @($s) }
}
ConvertTo-Json -InputObject @($sonuc) -Depth 4 -Compress`, dosyaGruplari);
  return sonuc.map((o) => {
    const gorulen = new Set();
    return (o.surecler || []).filter((p) => !gorulen.has(p.pid) && gorulen.add(p.pid)).map((p) => sureciSinifla(p, korunanPidler));
  });
}

// Seçilen yolların durumunu (boyut, kullanan süreçler, korunma) çıkarır.
async function incele(yollar, korunanPidler = []) {
  const bilgiler = await Promise.all(yollar.map(async (yol) => {
    const sebep = korunmaSebebi(yol);
    let st;
    try { st = await fsp.lstat(yol); } catch { return { yol, var: false, korunan: sebep, dosyalar: [] }; }
    const g = sebep ? { dosyalar: [], boyut: 0, eksik: false } : await gez(yol, DOSYA_SINIRI, false);
    return {
      yol, var: true, klasor: st.isDirectory(), korunan: sebep, onedrive: onedriveIcinde(yol),
      boyut: g.boyut, dosyaSayisi: g.dosyalar.length, eksik: g.eksik, dosyalar: g.dosyalar,
    };
  }));
  const surecler = await surecleriBul(bilgiler.map((b) => b.dosyalar), korunanPidler);
  return bilgiler.map(({ dosyalar, ...b }, i) => ({ ...b, surecler: surecler[i] }));
}

function calistir(komut, argumanlar) {
  return new Promise((coz) => {
    const s = spawn(komut, argumanlar, { windowsHide: true, stdio: 'ignore', cwd: S32 });
    s.on('close', coz); s.on('error', () => coz(-1));
  });
}

// Yalnızca gerçek yolu doğrulanamayan birimlerde (bazı ağ ve sanal diskler) yola göre silmeye düşülür.
async function silmeyiDene(yol, klasor) {
  let r = { dogrulanamayan: 0 };
  try { r = await guvenliSil([{ yol: gercekYol(yol), kok: true }], { yetki: true }); } catch { /* aşağıda kontrol edilir */ }
  if (r.dogrulanamayan) {
    // Klasörde yeniden deneme kapalı: her alt düzeyde katlanır ve engelli bir ağaçta yarım dakikayı bulur.
    try { await fsp.rm(yol, { recursive: true, force: true, maxRetries: klasor ? 0 : 3, retryDelay: 200 }); } catch { /* aşağıda kontrol edilir */ }
  }
  return !(await varMi(yol));
}

// Sahipliği Yöneticiler grubuna alır, izinleri sıfırlar ve tam erişim verir; gizli/sistem/salt okunur işaretlerini kaldırır.
// SID kullanıldığı için Windows dilinden bağımsızdır. icacls /T ve attrib /s bağlantıların (junction) içine girip
// silinen klasörün dışındaki dosyaların izinlerini de sıfırladığından ağaç burada, bağlantılar izlenmeden gezilir.
async function erisimAc(kok) {
  const izin = (hedef, ...islem) => calistir(ARAC.icacls, [hedef, ...islem, '/L', '/C', '/Q']);
  await izin(kok, '/setowner', '*S-1-5-32-544');
  await izin(kok, '/reset');
  await calistir(ARAC.attrib, ['-r', '-s', '-h', kok, '/L']);
  let klasorler = [];
  try {
    const st = await fsp.lstat(kok);
    if (st.isDirectory() && !st.isSymbolicLink()) klasorler = [kok];
  } catch { return; }
  // (OI)(CI): alt öğeler, izinleri sıfırlanınca bu yetkiyi kökten devralır.
  await izin(kok, '/grant', klasorler.length ? '*S-1-5-32-544:(OI)(CI)F' : '*S-1-5-32-544:F');
  while (klasorler.length) {
    await Promise.all(klasorler.splice(-16).map(async (k) => {
      // Klasörün doğrudan alt öğeleri; içleri ancak bundan sonra listelenebilir.
      await izin(path.join(k, '*'), '/setowner', '*S-1-5-32-544');
      await izin(path.join(k, '*'), '/reset');
      try {
        for (const o of await fsp.readdir(k, { withFileTypes: true })) {
          if (o.isDirectory() && !o.isSymbolicLink()) klasorler.push(path.join(k, o.name));
        }
      } catch { /* erişim yok ya da silinmiş */ }
    }));
  }
}

// Kalan her şeyi bir sonraki açılışta silinmek üzere işaretler (yönetici yetkisi gerekir).
async function acilistaSil(yol) {
  const g = await gez(yol, 200000, true);
  const sirali = [...g.dosyalar, ...g.klasorler];
  if (!sirali.length) return 0;
  const r = await psJson(`${ACILISTA_SIL_TIPI}\nConvertTo-Json ([AcilistaSil]::Isaretle([string[]]@($girdi)))`, sirali);
  return Number(r) || 0;
}

// Süreçleri kapatır, servisleri durdurur. Gezgin kapatıldıysa true döner (sonra yeniden başlatılmalı).
async function surecleriKapat(surecler) {
  const kapatilacak = surecler.filter((p) => !p.kritik && !p.kendisi);
  const servisler = [...new Set(kapatilacak.filter((p) => p.servis).map((p) => p.servis))];
  if (servisler.length) {
    await psJson(`foreach ($s in @($girdi)) { Stop-Service -Name $s -Force -ErrorAction SilentlyContinue }\n'true'`, servisler);
  }
  const pidler = kapatilacak.filter((p) => !p.servis).map((p) => p.pid);
  for (const pid of pidler) { try { process.kill(pid); } catch { /* zaten kapanmış */ } }
  for (let i = 0; i < 15; i++) {
    const yasayan = pidler.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
    if (!yasayan.length) break;
    await bekle(200);
  }
  await bekle(300);
  return kapatilacak.some((p) => p.gezgin);
}

function gezginiBaslat() {
  // Windows Gezgin'i çoğunlukla kendisi yeniden başlatır; başlatmadıysa biz açarız.
  return bekle(1500).then(() => ps("if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process (Join-Path $env:SystemRoot 'explorer.exe') }"));
}

// Tek bir yolu siler. secenek.sureclerKapat: kullanan süreçler önce kapatılsın mı.
async function zorlaSil(yol, secenek = {}) {
  const sebep = korunmaSebebi(yol);
  if (sebep) return { yol, durum: 'korunuyor', mesaj: sebep };
  let st;
  try { st = await fsp.lstat(yol); } catch { return { yol, durum: 'silindi', kapatilan: [] }; }
  const klasor = st.isDirectory() && !st.isSymbolicLink();

  let kapatilan = [];
  let gezginKapandi = false;
  if (secenek.sureclerKapat) {
    const [bilgi] = await incele([yol], secenek.korunanPidler || []);
    kapatilan = bilgi.surecler.filter((p) => !p.kritik && !p.kendisi);
    gezginKapandi = await surecleriKapat(bilgi.surecler);
  }
  try {
    if (await silmeyiDene(yol, klasor)) return { yol, durum: 'silindi', kapatilan };
    // Yöneticiyken izin değiştirmek gerekmez: silme, yedekleme yetkileriyle yapılır (bkz. guvenlisil.js).
    if (!yoneticiMi()) {
      await erisimAc(yol);
      if (await silmeyiDene(yol, klasor)) return { yol, durum: 'silindi', kapatilan };
    }
    const isaretlenen = await acilistaSil(yol);
    if (isaretlenen > 0) return { yol, durum: 'yenidenBaslat', isaretlenen, kapatilan };
    return { yol, durum: 'hata', mesaj: 'silinemedi', kapatilan };
  } finally {
    if (gezginKapandi) await gezginiBaslat();
  }
}

module.exports = { incele, zorlaSil, gezginiBaslat };
