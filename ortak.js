// PC Temizlik — modüllerin paylaştığı yardımcılar: PowerShell çalıştırma, korunan yollar.
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');

const WIN = process.env.SystemRoot || 'C:\\Windows';
const SISTEM_SURUCU = (process.env.SystemDrive || 'C:') + '\\';
const YEREL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const PDATA = process.env.ProgramData || 'C:\\ProgramData';
const PF = process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files';
const PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

// Yükseltilmiş (yüksek bütünlük düzeyli) belirteçle mi çalışıyoruz? Sonuç süreç boyunca değişmez.
let yonetici = null;
function yoneticiMi() {
  if (yonetici === null) {
    const r = spawnSync(ARAC.whoami, ['/groups'], { windowsHide: true, encoding: 'latin1' });
    yonetici = /S-1-16-(12288|16384)/.test(r.stdout || '');
  }
  return yonetici;
}

// Uygulama yönetici yetkisiyle çalışır. Windows araçları tam yollarıyla çağrılır; yoksa sağ tıklanan klasördeki
// sahte bir reg.exe/powershell.exe yönetici olarak çalışabilir (Windows önce çalışma klasörüne bakar).
const S32 = path.join(WIN, 'System32');
const ARAC = {
  powershell: path.join(S32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  gezgin: path.join(WIN, 'explorer.exe'),
  ...Object.fromEntries(['reg', 'icacls', 'attrib', 'taskkill', 'tasklist', 'whoami'].map((a) => [a, path.join(S32, a + '.exe')])),
};

// PSModulePath: kullanıcının yazabildiği modül klasörlerinden modül yüklenmesin.
const PS_BASI = `$env:PSModulePath = '${path.join(S32, 'WindowsPowerShell', 'v1.0', 'Modules').replace(/'/g, "''")}'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
`;

// girdi verilirse betiğin standart girdisine yazılır.
function ps(betik, girdi = '', satirGelince = null) {
  return new Promise((coz) => {
    // Hatalar düz metin yazılır; PowerShell kendi haline bırakılırsa stderr'e CLIXML yazar.
    const tam = `${PS_BASI}try {
${betik}
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
    const kodlu = Buffer.from(tam, 'utf16le').toString('base64');
    // Add-Type derlemeleri kullanıcının değiştirebildiği %TEMP% yerine Windows\\Temp'te yapılır (yönetici isek).
    const env = { ...process.env };
    if (yoneticiMi()) env.TEMP = env.TMP = path.join(WIN, 'Temp');
    const s = spawn(ARAC.powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', kodlu], { windowsHide: true, cwd: S32, env });
    s.stdin.on('error', () => {});   // betik girdiyi okumadan biterse
    s.stdin.end(girdi, 'utf8');
    let cikti = '', hata = '';
    s.stdout.setEncoding('utf8');
    s.stderr.setEncoding('utf8');
    s.stdout.on('data', (d) => { cikti += d; });
    if (satirGelince) readline.createInterface({ input: s.stdout }).on('line', satirGelince);
    s.stderr.on('data', (d) => { hata += d; });
    s.on('close', (kod) => coz({ kod, cikti: cikti.trim(), hata: hata.trim() }));
    s.on('error', (e) => coz({ kod: -1, cikti: '', hata: e.message }));
  });
}

// Girdiyi standart girdiden JSON olarak $girdi'ye verir, betiğin son satırda yazdığı JSON'u ayrıştırıp döndürür.
// Geçici dosya kullanılmaz: yetkisiz bir program dosyayı değiştirip yönetici yetkisiyle başka yolları sildirebilirdi.
async function psJson(betik, girdi = null) {
  const r = await ps(`$girdi = (New-Object IO.StreamReader([Console]::OpenStandardInput(), (New-Object Text.UTF8Encoding $false))).ReadToEnd() | ConvertFrom-Json
${betik}`, JSON.stringify(girdi));
  try { return JSON.parse(r.cikti.split(/\r?\n/).pop()); } catch { throw new Error(r.hata.split(/\r?\n/)[0] || 'psHata'); }
}

const kucuk = (y) => path.resolve(y).replace(/[\\/]+$/, '').toLowerCase();
const altindaMi = (yol, kok) => { const y = kucuk(yol), k = kucuk(kok); return y === k || y.startsWith(k + '\\'); };

// Kendisi silinmemesi gereken klasörler (içleri silinebilir).
const KORUNAN_KOKLER = [
  PF, PF86, PDATA, YEREL, ROAMING, path.join(YEREL, '..', 'LocalLow'),
  os.homedir(), path.dirname(os.homedir()), path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Documents'),
  path.join(os.homedir(), 'Downloads'),
  ...['Pictures', 'Music', 'Videos'].map((a) => path.join(os.homedir(), a)),
  path.join(path.dirname(os.homedir()), 'Default'), process.env.PUBLIC || 'C:\\Users\\Public', path.join(PF, 'WindowsApps'),
  path.join(PDATA, 'Microsoft', 'Windows'), path.join(ROAMING, 'Microsoft', 'Windows'), path.join(YEREL, 'Microsoft', 'Windows'), path.join(YEREL, 'Packages'),
  path.join(PF, 'Common Files'), path.join(PF86, 'Common Files'),
  path.join(PDATA, 'Microsoft'), path.join(ROAMING, 'Microsoft'), path.join(YEREL, 'Microsoft'),
  path.join(PDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), path.join(ROAMING, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
].map(kucuk);

// Silinmesi Windows'u bozabilecek yollar için sebep kodu döndürür (arayüzde çevrilir), güvenliyse null.
function korunmaSebebi(yol) {
  return sebepBul(kucuk(yol)) || sebepBul(kucuk(gercekYol(yol)));
}

// Kısa adları (PROGRA~1) ve üst klasörlerdeki bağlantıları çözer; yoksa koruma bu yollarla atlatılabilir.
// Yolun kendisi bağlantıysa çözülmez, çünkü silinecek olan hedefi değil bağlantıdır.
function gercekYol(yol) {
  const tam = path.resolve(yol).replace(/^\\\\[?.]\\UNC\\/i, '\\\\').replace(/^\\\\[?.]\\/, '')
    .replace(/^\\\\(localhost|127\.0\.0\.1|\[?::1\]?)\\([a-z])\$/i, '$2:');
  try {
    if (!fs.lstatSync(tam).isSymbolicLink()) return fs.realpathSync.native(tam);
    return path.join(fs.realpathSync.native(path.dirname(tam)), path.basename(tam));
  } catch { return tam; }
}

function sebepBul(y) {
  if (/^[a-z]:$/.test(y) || /^\\\\[^\\]+\\[^\\]+$/.test(y)) return 'surucuKoku';
  if (altindaMi(y, WIN)) return 'windows';
  // Korunan bir klasörü içeren üst klasörler de (ör. AppData) korunur.
  if (KORUNAN_KOKLER.some((k) => altindaMi(k, y))) return 'sistemKlasoru';
  const ad = path.basename(y);
  if (/^[a-z]:$/.test(kucuk(path.dirname(y))) && ['pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'dumpstack.log', 'bootmgr', 'boot', 'recovery', 'system volume information', '$recycle.bin', 'efi'].includes(ad)) {
    return 'windowsKullaniyor';
  }
  const kendi = path.dirname(process.execPath);
  if (altindaMi(y, kendi) || altindaMi(kendi, y)) return 'kendisi';
  return null;
}

// OneDrive kökleri (kişisel ve iş hesabı). Burada silinen öğeler buluttan da silinir; engellenmez, yalnızca uyarılır.
const ONEDRIVE = [...new Set(['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'].map((a) => process.env[a]).filter(Boolean))];
const onedriveIcinde = (yol) => ONEDRIVE.some((k) => altindaMi(yol, k));

function bekle(ms) { return new Promise((c) => setTimeout(c, ms)); }

module.exports = { gercekYol, ps, psJson, yoneticiMi, ARAC, S32, korunmaSebebi, altindaMi, onedriveIcinde, bekle, ONEDRIVE, WIN, SISTEM_SURUCU, YEREL, ROAMING, PDATA, PF, PF86 };
