// PC Temizlik — kategori tanımları, boyut tarama ve silme işlemleri (ana süreçte çalışır).
// Kullanımdaki dosyalar silinemez; bunlar atlanır ve "atlanan" olarak sayılır.
// Disk Temizleme (cleanmgr) kullanılmaz: eski Windows klasörleri doğrudan, eski sürücüler pnputil ile,
// Teslim İyileştirme kendi PowerShell komutuyla temizlenir.
const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { ps, psJson, bekle, yoneticiMi, korunmaSebebi, ARAC, S32 } = require('./ortak');
const { guvenliSil } = require('./guvenlisil');
const { zorlaSil, gezginiBaslat } = require('./kilit');

const WIN = process.env.SystemRoot || 'C:\\Windows';
const SISTEM_SURUCU = (process.env.SystemDrive || 'C:') + '\\';
const YEREL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const PDATA = process.env.ProgramData || 'C:\\ProgramData';
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const NV_OTA = path.join(PDATA, 'NVIDIA Corporation', 'NVIDIA App', 'UpdateFramework', 'ota-artifacts');
const DO_ONBELLEK = path.join(WIN, 'ServiceProfiles', 'NetworkService', 'AppData', 'Local', 'Microsoft', 'Windows', 'DeliveryOptimization', 'Cache');
const KUCUK_RESIM_KLASORU = path.join(YEREL, 'Microsoft', 'Windows', 'Explorer');

// %TEMP% kullanıcı tarafından değiştirilebilir (ör. TEMP=D:\\). Adı geçici klasöre benzemeyen ya da korunan bir yeri
// göstermediğinden emin olunamazsa içi boşaltılmaz, Windows'un varsayılan geçici klasörü kullanılır.
function geciciKlasor() {
  const y = path.resolve(os.tmpdir());
  return /^(te?mp|temporary|gecici|geçici)$/i.test(path.basename(y)) && !korunmaSebebi(y) ? y : path.join(YEREL, 'Temp');
}

// ---------- yardımcılar ----------

async function psSayi(betik) {
  const r = await ps(betik);
  const n = Number(r.cikti.split(/\r?\n/).pop());
  return Number.isFinite(n) ? n : 0;
}

async function varMi(yol) {
  try { await fsp.lstat(yol); return true; } catch { return false; }
}

// Bağlantıları (junction/symlink) izlemeden klasör boyutunu toplar.
async function boyutu(yol) {
  let st;
  try { st = await fsp.lstat(yol); } catch { return 0; }
  if (st.isSymbolicLink()) return 0;
  if (!st.isDirectory()) return st.size;
  let toplam = 0;
  const yigin = [yol];
  while (yigin.length) {
    const grup = yigin.splice(0, 32);
    await Promise.all(grup.map(async (klasor) => {
      let ogeler;
      try { ogeler = await fsp.readdir(klasor, { withFileTypes: true }); } catch { return; }
      const dosyalar = [];
      for (const o of ogeler) {
        if (o.isSymbolicLink()) continue;
        const tam = path.join(klasor, o.name);
        if (o.isDirectory()) yigin.push(tam); else dosyalar.push(tam);
      }
      const boyutlar = await Promise.all(dosyalar.map((f) => fsp.lstat(f).then((s) => s.size, () => 0)));
      for (const b of boyutlar) toplam += b;
    }));
  }
  return toplam;
}

function yeniSonuc(bildir) {
  let son = 0;
  return {
    bosaltilan: 0, silinen: 0, atlanan: 0, yenidenBaslat: false,
    bildir() {
      const simdi = Date.now();
      if (bildir && simdi - son > 150) { son = simdi; bildir(this.bosaltilan); }
    },
  };
}

async function bosAlan() {
  try { const s = await fsp.statfs(SISTEM_SURUCU); return s.bavail * s.bsize; } catch { return 0; }
}

// Sürücü deposunda (DriverStore) aynı sürücünün yenisi kurulu olan eski sürümleri.
// Aynı .inf adı + sağlayıcı + sınıf bir sürücü sayılır; en yeni sürüm kalır.
const ESKI_SURUCU_BETIGI = `
$liste = @(Get-WindowsDriver -Online -ErrorAction Stop)
$eski = $liste | Group-Object { '{0}|{1}|{2}' -f [IO.Path]::GetFileName($_.OriginalFileName), $_.ProviderName, $_.ClassName } |
  Where-Object Count -gt 1 | ForEach-Object { $_.Group | Sort-Object Date, { try { [version]$_.Version } catch { [version]'0.0' } } -Descending | Select-Object -Skip 1 }
$sonuc = foreach ($d in @($eski)) {
  $klasor = Split-Path -Parent $d.OriginalFileName
  $boyut = [int64](Get-ChildItem -LiteralPath $klasor -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
  [pscustomobject]@{ inf = $d.Driver; klasor = $klasor; boyut = $boyut }
}`;

async function eskiSuruculer() {
  try { return (await psJson(`${ESKI_SURUCU_BETIGI}
ConvertTo-Json -InputObject @($sonuc) -Compress`)) || []; } catch { return []; }
}

// /force kullanılmaz: bir aygıtın kullandığı sürücüyü pnputil silmeyi reddeder.
async function eskiSuruculeriSil() {
  return psSayi(`${ESKI_SURUCU_BETIGI}
$bos = [int64]0
foreach ($d in @($sonuc)) {
  pnputil.exe /delete-driver $d.inf | Out-Null
  if (-not (Test-Path -LiteralPath $d.klasor)) { $bos += $d.boyut }
}
$bos`);
}

const GERI_DONUSUM_TIPI = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class GeriDonusum {
  [StructLayout(LayoutKind.Sequential)]
  public struct Bilgi { public int cbSize; public long Boyut; public long Adet; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHQueryRecycleBin(string kok, ref Bilgi bilgi);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHEmptyRecycleBin(IntPtr hwnd, string kok, uint bayrak);
}
'@
`;

function geriDonusumBoyutu() {
  return psSayi(`${GERI_DONUSUM_TIPI}
$b = New-Object GeriDonusum+Bilgi
$b.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($b)
[void][GeriDonusum]::SHQueryRecycleBin($null, [ref]$b)
$b.Boyut`);
}

async function teslimBoyutu() {
  const snap = await psSayi('try { [int64](Get-DeliveryOptimizationPerfSnap -ErrorAction Stop).CacheSizeBytes } catch { 0 }');
  const klasor = await boyutu(DO_ONBELLEK);
  return Math.max(snap, klasor);
}

async function kucukResimDosyalari() {
  let adlar = [];
  try { adlar = await fsp.readdir(KUCUK_RESIM_KLASORU); } catch { return []; }
  return adlar.filter((a) => /^thumbcache_.*\.db$/i.test(a)).map((a) => path.join(KUCUK_RESIM_KLASORU, a));
}

async function kucukResimBoyutu() {
  const dosyalar = await kucukResimDosyalari();
  const b = await Promise.all(dosyalar.map(boyutu));
  return b.reduce((a, x) => a + x, 0);
}

// Yol listesi: { yol, kok } — kok:true ise klasörün kendisi de silinir.
async function yollarinBoyutu(yollar) {
  const b = await Promise.all(yollar.map((y) => boyutu(y.yol)));
  return b.reduce((a, x) => a + x, 0);
}

async function yollariSil(yollar, sonuc) {
  const once = sonuc.bosaltilan;
  const r = await guvenliSil(yollar.map((y) => ({ yol: y.yol, kok: !!y.kok })), { bildir: (b) => { sonuc.bosaltilan = once + b; sonuc.bildir(); } });
  sonuc.bosaltilan = once + r.bosaltilan;
  sonuc.silinen += r.silinen;
  sonuc.atlanan += r.atlanan;
}

// ---------- tarayıcılar ----------
// Geçmiş ve önbellek silinir. Şifreler, yer imleri, çerezler (oturumlar) ve açık sekmeler korunur.
// Tarayıcı açıksa dosyaları kilitli olduğu için temizlikten önce kapatılır.

const GECMIS_DOSYALARI = [
  'History', 'History-journal', 'Visited Links', 'Top Sites', 'Top Sites-journal',
  'Shortcuts', 'Shortcuts-journal', 'Network Action Predictor', 'Network Action Predictor-journal',
  'Favicons', 'Favicons-journal',
];
const PROFIL_ONBELLEKLERI = ['Cache', 'Code Cache', 'GPUCache'];
const KOK_ONBELLEKLERI = ['ShaderCache', 'GrShaderCache', 'GraphiteDawnCache', 'GPUPersistentCache'];

const TARAYICILAR = [
  { id: 'chrome', ad: 'Google Chrome', surec: 'chrome.exe', kokler: [path.join(YEREL, 'Google', 'Chrome', 'User Data')] },
  { id: 'edge', ad: 'Microsoft Edge', surec: 'msedge.exe', kokler: [path.join(YEREL, 'Microsoft', 'Edge', 'User Data')] },
  {
    id: 'opera', ad: 'Opera', surec: 'opera.exe',
    kokler: ['Opera Stable', 'Opera GX Stable'].flatMap((ad) => [path.join(ROAMING, 'Opera Software', ad), path.join(YEREL, 'Opera Software', ad)]),
  },
];

// Kökün kendisi ya da alt klasörlerinden History/Cache/Preferences içerenler profildir.
async function profiller(kok) {
  if (!(await varMi(kok))) return [];
  let altlar = [];
  try { altlar = (await fsp.readdir(kok, { withFileTypes: true })).filter((o) => o.isDirectory()).map((o) => path.join(kok, o.name)); } catch { /* boş */ }
  const adaylar = [kok, ...altlar];
  const sonuc = [];
  for (const k of adaylar) {
    const isaretler = await Promise.all(['History', 'Cache', 'Preferences'].map((a) => varMi(path.join(k, a))));
    if (isaretler.some(Boolean)) sonuc.push(k);
  }
  return sonuc;
}

async function tarayiciYollari(t) {
  const yollar = [];
  let bulundu = false;
  for (const kok of t.kokler) {
    if (!(await varMi(kok))) continue;
    bulundu = true;
    for (const a of KOK_ONBELLEKLERI) yollar.push({ yol: path.join(kok, a) });
    for (const p of await profiller(kok)) {
      for (const a of GECMIS_DOSYALARI) yollar.push({ yol: path.join(p, a), kok: true });
      for (const a of PROFIL_ONBELLEKLERI) yollar.push({ yol: path.join(p, a) });
    }
  }
  return { bulundu, yollar };
}

function calisiyorMu(surec) {
  return new Promise((coz) => {
    const s = spawn(ARAC.tasklist, ['/FI', `IMAGENAME eq ${surec}`, '/NH'], { windowsHide: true, cwd: S32 });
    let cikti = '';
    s.stdout.on('data', (d) => { cikti += d; });
    s.on('close', () => coz(cikti.toLowerCase().includes(surec)));
    s.on('error', () => coz(false));
  });
}

// agac=false: yalnızca sürecin kendisi kapatılır. Gezgin'de şarttır: masaüstünden açılan bütün programlar
// (PC Temizlik dahil) onun alt sürecidir ve /T hepsini kaydetmeden kapatır.
async function kapat(surec, agac = true) {
  if (!(await calisiyorMu(surec))) return;
  await new Promise((coz) => {
    const s = spawn(ARAC.taskkill, ['/F', ...(agac ? ['/T'] : []), '/IM', surec], { windowsHide: true, stdio: 'ignore', cwd: S32 });
    s.on('close', coz); s.on('error', coz);
  });
  // Kilitlerin bırakılması için kısa bekleme
  for (let i = 0; i < 10 && await calisiyorMu(surec); i++) await bekle(300);
  await bekle(500);
}

function tarayiciKategorisi(t) {
  return {
    id: t.id,
    baslik: `${t.ad} geçmişi`,
    aciklama: 'Ziyaret geçmişi ve önbellek. Şifreler, yer imleri, açık oturumlar ve sekmeler korunur.',
    ikon: 'tarayici', secili: false, tarayici: t.ad, klasorler: t.kokler,
    async tara() {
      const { bulundu, yollar } = await tarayiciYollari(t);
      if (!bulundu) return { var: false, boyut: 0 };
      return { var: true, boyut: await yollarinBoyutu(yollar), acik: await calisiyorMu(t.surec) };
    },
    async temizle(sonuc) {
      await kapat(t.surec);
      const { yollar } = await tarayiciYollari(t);
      await yollariSil(yollar, sonuc);
    },
  };
}

// ---------- kategoriler ----------

const SURUCU_YOLLARI = [
  { yol: path.join(NV_OTA, 'grd') },
  { yol: path.join(NV_OTA, 'crd') },
  { yol: path.join(PDATA, 'NVIDIA Corporation', 'Downloader') },
  { yol: path.join(SISTEM_SURUCU, 'NVIDIA'), kok: true },
  { yol: path.join(SISTEM_SURUCU, 'AMD'), kok: true },
];

const HATA_YOLLARI = [
  { yol: path.join(PDATA, 'Microsoft', 'Windows', 'WER', 'ReportArchive') },
  { yol: path.join(PDATA, 'Microsoft', 'Windows', 'WER', 'ReportQueue') },
  { yol: path.join(PDATA, 'Microsoft', 'Windows', 'WER', 'Temp') },
  { yol: path.join(YEREL, 'Microsoft', 'Windows', 'WER') },
  { yol: path.join(YEREL, 'CrashDumps') },
  { yol: path.join(WIN, 'Minidump') },
  { yol: path.join(WIN, 'MEMORY.DMP'), kok: true },
];

const ESKI_WINDOWS = ['Windows.old', '$Windows.~BT', '$Windows.~WS', '$GetCurrent'].map((ad) => path.join(SISTEM_SURUCU, ad));

// Windows yükseltmesi şu an çalışıyorsa $Windows.~BT/$GetCurrent onun dosyalarıdır; silinmez.
async function kurulumSuruyor() {
  return (await psSayi("@(Get-Process -Name SetupHost,SetupPrep,Windows10UpgraderApp -ErrorAction SilentlyContinue).Count")) > 0;
}

const kategoriler = [
  {
    id: 'kullanici-temp',
    baslik: 'Kullanıcı geçici dosyaları',
    aciklama: 'Programların %TEMP% klasörüne bıraktığı dosyalar. Kullanımda olanlar atlanır.',
    ikon: 'saat', secili: true,
    yollar: [{ yol: geciciKlasor() }],
  },
  {
    id: 'windows-temp',
    baslik: 'Windows geçici dosyaları',
    aciklama: 'C:\\Windows\\Temp klasöründeki sistem geçici dosyaları.',
    ikon: 'pencere', secili: true,
    yollar: [{ yol: path.join(WIN, 'Temp') }],
  },
  {
    id: 'windows-old',
    baslik: 'Önceki Windows kurulumu',
    aciklama: 'Windows.old, $WINDOWS.~BT ve $GetCurrent klasörleri. Silinince önceki Windows sürümüne geri dönülemez.',
    ikon: 'arsiv', secili: true, klasorler: ESKI_WINDOWS, uyari: 'Windows.old silinince önceki Windows sürümüne geri dönemezsin.',
    async tara() {
      const varlar = (await Promise.all(ESKI_WINDOWS.map(varMi))).some(Boolean);
      if (!varlar) return { var: false, boyut: 0 };
      return { var: true, boyut: await yollarinBoyutu(ESKI_WINDOWS.map((yol) => ({ yol }))) };
    },
    async temizle(sonuc) {
      if (await kurulumSuruyor()) throw new Error('kurulumSuruyor');
      // Boşalan yer sürücünün boş alanından ölçülür; 50 GB'lık ağacı silmeden önce ve sonra gezmek dakikalar sürer.
      const once = await bosAlan();
      // Doğrudan silinir; silinemeyenlerin sahiplik/izinleri açılıp tekrar denenir,
      // kullanımda kalanlar bir sonraki açılışta silinmek üzere işaretlenir.
      let isaretli = false;
      for (const yol of ESKI_WINDOWS) {
        if (!(await varMi(yol))) continue;
        const r = await zorlaSil(yol);
        if (r.durum === 'yenidenBaslat') isaretli = true;
      }
      sonuc.bosaltilan = Math.max(0, await bosAlan() - once);
      const kalan = (await Promise.all(ESKI_WINDOWS.map(varMi))).some(Boolean);
      if (kalan && !isaretli) throw new Error('silinemedi');
      sonuc.yenidenBaslat = kalan;
    },
  },
  {
    id: 'guncelleme',
    baslik: 'Windows Update dosyaları',
    aciklama: 'İndirilip kurulmuş güncellemelerin önbelleği. Güncelleme servisi durdurulur, temizlenir, yeniden başlatılır.',
    ikon: 'guncelleme', secili: true,
    yollar: [{ yol: path.join(WIN, 'SoftwareDistribution', 'Download') }],
    async temizle(sonuc) {
      await ps('Stop-Service -Name wuauserv,bits -Force -ErrorAction SilentlyContinue');
      try { await yollariSil(this.yollar, sonuc); }
      finally { await ps('Start-Service -Name bits,wuauserv -ErrorAction SilentlyContinue'); }
    },
  },
  {
    id: 'teslim',
    baslik: 'Teslim İyileştirme dosyaları',
    aciklama: 'Güncellemeleri başka bilgisayarlarla paylaşmak için tutulan önbellek.',
    ikon: 'bulut', secili: true, klasorler: [DO_ONBELLEK],
    async tara() { return { var: true, boyut: await teslimBoyutu() }; },
    async temizle(sonuc) {
      const once = await teslimBoyutu();
      await ps('Delete-DeliveryOptimizationCache -Force -ErrorAction SilentlyContinue');
      sonuc.bosaltilan = Math.max(0, once - await teslimBoyutu());
    },
  },
  {
    id: 'kucuk-resim',
    baslik: 'Küçük resim önbelleği',
    aciklama: 'Klasörlerdeki resim ve video önizlemeleri. Gerektikçe yeniden oluşturulur.',
    ikon: 'resim', secili: true, klasorler: [KUCUK_RESIM_KLASORU],
    async tara() { return { var: true, boyut: await kucukResimBoyutu() }; },
    async temizle(sonuc) {
      const once = await kucukResimBoyutu();
      // Gezginin kullanmadığı dosyalar doğrudan silinir; kilitli kalanlar için Gezgin birkaç saniyeliğine kapatılır.
      await yollariSil((await kucukResimDosyalari()).map((yol) => ({ yol, kok: true })), yeniSonuc());
      if (await kucukResimBoyutu() > 0) {
        await kapat('explorer.exe', false);
        try { await yollariSil((await kucukResimDosyalari()).map((yol) => ({ yol, kok: true })), yeniSonuc()); }
        finally { await gezginiBaslat(); }
      }
      sonuc.bosaltilan = Math.max(0, once - await kucukResimBoyutu());
    },
  },
  {
    id: 'geri-donusum',
    baslik: 'Geri Dönüşüm Kutusu',
    aciklama: 'Tüm sürücülerdeki geri dönüşüm kutuları boşaltılır.',
    ikon: 'cop', secili: true, klasorler: ['shell:RecycleBinFolder'],
    async tara() { return { var: true, boyut: await geriDonusumBoyutu() }; },
    async temizle(sonuc) {
      const once = await geriDonusumBoyutu();
      // 7 = onay sorma + ilerleme gösterme + ses çalma
      await ps(`${GERI_DONUSUM_TIPI}\n[void][GeriDonusum]::SHEmptyRecycleBin([IntPtr]::Zero, $null, 7)`);
      sonuc.bosaltilan = Math.max(0, once - await geriDonusumBoyutu());
    },
  },
  {
    id: 'surucu',
    baslik: 'Sürücü kurulum artıkları',
    aciklama: 'Kurulduktan sonra kalan NVIDIA/AMD sürücü indirmeleri ve Windows\'un sakladığı eski sürücü sürümleri.',
    ikon: 'cip', secili: true,
    yollar: SURUCU_YOLLARI,
    async tara() {
      const [klasorler, eski] = await Promise.all([yollarinBoyutu(this.yollar), eskiSuruculer()]);
      return { var: true, boyut: klasorler + eski.reduce((a, d) => a + d.boyut, 0) };
    },
    async temizle(sonuc) {
      await yollariSil(this.yollar, sonuc);
      sonuc.bosaltilan += await eskiSuruculeriSil();
    },
  },
  {
    id: 'hata',
    baslik: 'Hata raporları ve dökümler',
    aciklama: 'Çöken programların ve mavi ekranların döküm dosyaları, Windows hata raporları.',
    ikon: 'uyari', secili: true,
    yollar: HATA_YOLLARI,
  },
  ...TARAYICILAR.map(tarayiciKategorisi),
];

// ---------- dışa açılanlar ----------

function liste() {
  return kategoriler.map(({ id, baslik, aciklama, ikon, secili, uyari, tarayici }) => ({ id, baslik, aciklama, ikon, secili, uyari: uyari || null, tarayici: tarayici || null }));
}

async function tara(id) {
  const k = kategoriler.find((x) => x.id === id);
  if (k.tara) return k.tara();
  return { var: true, boyut: await yollarinBoyutu(k.yollar) };
}

async function temizle(id, bildir) {
  const k = kategoriler.find((x) => x.id === id);
  const sonuc = yeniSonuc(bildir);
  if (k.temizle) await k.temizle(sonuc);
  else await yollariSil(k.yollar, sonuc);
  return { bosaltilan: sonuc.bosaltilan, silinen: sonuc.silinen, atlanan: sonuc.atlanan, yenidenBaslat: sonuc.yenidenBaslat };
}

// Kategorinin var olan ilk klasörünü Gezgin'de açar; dosyaysa Gezgin'de seçili gösterir.
async function klasoruAc(id) {
  const k = kategoriler.find((x) => x.id === id);
  const adaylar = k.klasorler || (k.yollar || []).map((y) => y.yol);
  for (const yol of adaylar) {
    let arg;
    if (yol.startsWith('shell:')) arg = [yol];
    else {
      let st;
      try { st = await fsp.stat(yol); } catch { continue; }
      arg = st.isDirectory() ? [yol] : [`/select,${yol}`];
    }
    spawn(ARAC.gezgin, arg, { detached: true, stdio: 'ignore', cwd: S32 }).unref();
    return true;
  }
  return false;
}

async function diskBilgisi() {
  try {
    const s = await fsp.statfs(SISTEM_SURUCU);
    return { surucu: SISTEM_SURUCU.slice(0, 2), toplam: s.blocks * s.bsize, bos: s.bavail * s.bsize };
  } catch { return null; }
}

module.exports = { liste, tara, temizle, klasoruAc, diskBilgisi, yoneticiMi, boyutu, _test: { boyutu, yollariSil, yeniSonuc } };
