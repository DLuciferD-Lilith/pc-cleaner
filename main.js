// PC Temizlik — ana süreç. Pencereyi açar, tarama/temizlik isteklerini temizleyici.js'e iletir.
const { app, BrowserWindow, ipcMain, nativeTheme, Menu, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const temizleyici = require('./temizleyici');
const kaldirici = require('./kaldirici');
const kilit = require('./kilit');
const { altindaMi, yoneticiMi, ARAC, S32 } = require('./ortak');

let pencere = null;
let mesgul = false;

// Sağ tıkla açılınca çalışma klasörü o dosyanın klasörüdür; oradan program ya da DLL yüklenmesin.
try { process.chdir(S32); } catch { /* olduğu yerde kalır */ }
process.env.NoDefaultCurrentDirectoryInExePath = '1';

const tekKopya = app.requestSingleInstanceLock();
if (!tekKopya) app.quit();

// ---------- sağ tık "Zorla sil" ----------
// Yükleyici dosya/klasör sağ tık menüsüne `"PC Temizlik.exe" --zorla-sil "<yol>"` komutunu ekler.
// Birden çok öğe seçilince Windows her öğe için ayrı başlatır; sonrakiler second-instance ile buraya gelir.

const SAG_TIK_ANAHTARLARI = ['HKCR\\*\\shell\\PCTemizlikZorlaSil', 'HKCR\\Directory\\shell\\PCTemizlikZorlaSil'];
const SAG_TIK_METNI = { tr: 'PC Temizlik ile zorla sil', en: 'Force delete with PC Temizlik', de: 'Mit PC Temizlik erzwungen löschen' };

let baglamBekleyen = [];   // arayüz hazır olmadan gelen yollar

function baglamYollari(argv) {
  if (!argv.includes('--zorla-sil')) return [];
  return argv.slice(1).filter((a) => !a.startsWith('--') && path.isAbsolute(a)).map((a) => path.normalize(a));
}

function baglamGeldi(yollar) {
  if (!yollar.length) return;
  if (pencere && !pencere.isDestroyed() && !pencere.webContents.isLoading()) gonder('baglam-sil', yollar);
  else baglamBekleyen.push(...yollar);
}

baglamGeldi(baglamYollari(process.argv));

ipcMain.handle('baglam-yollari', () => baglamBekleyen.splice(0));

function regCalistir(argumanlar) {
  return new Promise((coz) => {
    const s = spawn(ARAC.reg, argumanlar, { windowsHide: true, stdio: 'ignore' });
    s.on('close', (kod) => coz(kod === 0));
    s.on('error', () => coz(false));
  });
}

// Menü metnini uygulama diline çevirir. Yalnızca yükleyicinin oluşturduğu anahtarlar varsa (kurulu sürüm) dokunur.
async function sagTikMetniAyarla(dil) {
  if (!app.isPackaged || !SAG_TIK_METNI[dil]) return;
  for (const anahtar of SAG_TIK_ANAHTARLARI) {
    if (await regCalistir(['query', anahtar])) await regCalistir(['add', anahtar, '/v', 'MUIVerb', '/d', SAG_TIK_METNI[dil], '/f']);
  }
}

function ustCubukRenkleri() {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#0f1115', symbolColor: '#e7e9ee', height: 44 }
    : { color: '#f4f5f8', symbolColor: '#1b1e25', height: 44 };
}

function pencereAc() {
  pencere = new BrowserWindow({
    width: 1080,
    height: 780,
    minWidth: 820,
    minHeight: 620,
    show: false,
    title: 'PC Temizlik',
    icon: path.join(__dirname, 'simge.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1115' : '#f4f5f8',
    titleBarStyle: 'hidden',
    titleBarOverlay: ustCubukRenkleri(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // Arayüz yalnızca kendi sayfasını gösterir; yeni pencere ve başka adres yok (dil değişimindeki yenileme hariç).
  pencere.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  pencere.webContents.on('will-navigate', (e) => { if (e.url !== pencere.webContents.getURL()) e.preventDefault(); });
  pencere.loadFile(path.join(__dirname, 'arayuz', 'index.html'));
  pencere.once('ready-to-show', () => pencere.show());
  pencere.on('close', (e) => { if (mesgul) e.preventDefault(); });
}

function gonder(kanal, veri) {
  if (pencere && !pencere.isDestroyed()) pencere.webContents.send(kanal, veri);
}

// ---------- dil ----------
// Yükleyici seçilen dili HKLM\Software\PC Temizlik\Dil değerine (Windows dil kodu) yazar.
// Uygulama içinden seçilen dil ayarlar.json'da tutulur; yeniden kurulumda farklı dil seçilirse o geçerli olur.

const DILLER = ['tr', 'en', 'de'];
const KURULUM_DILLERI = { 1055: 'tr', 1033: 'en', 1031: 'de' };

const ayarYolu = () => path.join(app.getPath('userData'), 'ayarlar.json');

function ayarlariOku() {
  try { return JSON.parse(fs.readFileSync(ayarYolu(), 'utf8')) || {}; } catch { return {}; }
}

function ayarlariYaz(ayarlar) {
  fs.mkdirSync(path.dirname(ayarYolu()), { recursive: true });
  fs.writeFileSync(ayarYolu(), JSON.stringify(ayarlar, null, 2));
}

function kayitDili(gorunum) {
  return new Promise((coz) => {
    const s = spawn(ARAC.reg, ['query', 'HKLM\\Software\\PC Temizlik', '/v', 'Dil', gorunum], { windowsHide: true });
    let cikti = '';
    s.stdout.on('data', (d) => { cikti += d; });
    s.on('close', () => coz(KURULUM_DILLERI[Number((/REG_\w+\s+(\S+)/.exec(cikti) || [])[1])] || null));
    s.on('error', () => coz(null));
  });
}

// Yükleyici 32 bit olduğu için değer WOW6432Node altına da düşebilir; iki görünüme de bakılır.
async function kurulumDili() {
  return (await kayitDili('/reg:64')) || (await kayitDili('/reg:32'));
}

async function dilBul() {
  const ayarlar = ayarlariOku();
  const kurulum = await kurulumDili();
  if (kurulum && kurulum !== ayarlar.kurulum) {
    ayarlariYaz({ ...ayarlar, dil: kurulum, kurulum });
    return kurulum;
  }
  if (DILLER.includes(ayarlar.dil)) return ayarlar.dil;
  const sistem = app.getLocale().slice(0, 2);
  return DILLER.includes(sistem) ? sistem : 'en';
}

// Dil değişince arayüz yenilenir; süren bir işlemin durumu kaybolmasın diye o sırada reddedilir.
ipcMain.handle('dil-ayarla', (_e, dil) => {
  if (mesgul || !DILLER.includes(dil)) return false;
  ayarlariYaz({ ...ayarlariOku(), dil });
  sagTikMetniAyarla(dil);
  return true;
});

ipcMain.handle('bilgi', async () => {
  const dil = await dilBul();
  sagTikMetniAyarla(dil);
  return {
    kategoriler: temizleyici.liste(),
    yonetici: yoneticiMi(),
    disk: await temizleyici.diskBilgisi(),
    dil,
  };
});

// Aynı anda yalnızca bir silme işlemi çalışır; pencere bu sırada kapatılamaz.
async function tekIslem(fn) {
  if (mesgul) throw new Error('mesgul');
  mesgul = true;
  try { return await fn(); } finally { mesgul = false; }
}

// ---------- program kaldırıcı ----------

ipcMain.handle('programlar', () => kaldirici.listele());

ipcMain.handle('simge', async (_e, yol) => {
  if (typeof yol !== 'string' || !path.isAbsolute(yol) || yol.startsWith('\\\\')) return null;   // ağ yollarına bağlanma
  try {
    const img = await app.getFileIcon(yol, { size: 'normal' });
    return img.isEmpty() ? null : img.toDataURL();
  } catch { return null; }
});

ipcMain.handle('kaldir', (_e, id, secenek) => tekIslem(() => kaldirici.kaldir(id, secenek || {}, (asama) => gonder('kaldirma', asama))));

ipcMain.handle('kalinti-tara', (_e, id) => kaldirici.kalintiTara(id));

ipcMain.handle('kalinti-sil', (_e, idler) => tekIslem(() => kaldirici.kalintilariSil(idler, (yol) => shell.trashItem(yol))));

ipcMain.handle('yedek-ac', (_e, yol) => {
  if (typeof yol === 'string' && altindaMi(yol, kaldirici.YEDEK_KOKU) && fs.statSync(yol, { throwIfNoEntry: false })?.isDirectory()) shell.openPath(yol);
});

// ---------- zorla sil ----------

const kendiSureclerimiz = () => app.getAppMetrics().map((m) => m.pid);

ipcMain.handle('sec', async (_e, tur) => {
  const r = await dialog.showOpenDialog(pencere, {
    properties: [tur === 'klasor' ? 'openDirectory' : 'openFile', 'multiSelections', 'showHiddenFiles'],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('kilit-incele', (_e, yollar) => kilit.incele(yollar, kendiSureclerimiz()));

ipcMain.handle('kilit-sil', (_e, yollar, sureclerKapat) => tekIslem(async () => {
  for (const yol of yollar) {
    let r;
    try { r = await kilit.zorlaSil(yol, { sureclerKapat: !!sureclerKapat, korunanPidler: kendiSureclerimiz() }); }
    catch (e) { r = { yol, durum: 'hata', mesaj: e.message }; }
    gonder('kilit-ilerleme', r);
  }
}));

ipcMain.handle('disk', () => temizleyici.diskBilgisi());

ipcMain.handle('ac', (_e, id) => temizleyici.klasoruAc(id));

ipcMain.handle('tara', async () => {
  await Promise.all(temizleyici.liste().map(async ({ id }) => {
    try {
      gonder('tarama', { id, ...(await temizleyici.tara(id)) });
    } catch (e) {
      gonder('tarama', { id, var: true, boyut: 0, hata: e.message });
    }
  }));
});

ipcMain.handle('temizle', (_e, idler) => tekIslem(async () => {
  for (const id of idler) {
    gonder('ilerleme', { id, durum: 'calisiyor', bosaltilan: 0 });
    try {
      const r = await temizleyici.temizle(id, (bosaltilan) => gonder('ilerleme', { id, durum: 'calisiyor', bosaltilan }));
      gonder('ilerleme', { id, durum: 'bitti', ...r });
    } catch (e) {
      gonder('ilerleme', { id, durum: 'hata', mesaj: e.message });
    }
  }
}));

nativeTheme.on('updated', () => {
  if (pencere && !pencere.isDestroyed()) pencere.setTitleBarOverlay(ustCubukRenkleri());
});

app.on('second-instance', (_e, argv) => {
  baglamGeldi(baglamYollari(argv));
  if (!pencere) return;
  if (pencere.isMinimized()) pencere.restore();
  pencere.focus();
});

app.whenReady().then(() => {
  if (!tekKopya) return;
  Menu.setApplicationMenu(null);
  pencereAc();
});

app.on('window-all-closed', () => app.quit());
