const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('temizlik', {
  bilgi: () => ipcRenderer.invoke('bilgi'),
  dilAyarla: (dil) => ipcRenderer.invoke('dil-ayarla', dil),
  disk: () => ipcRenderer.invoke('disk'),
  tara: () => ipcRenderer.invoke('tara'),
  temizle: (idler) => ipcRenderer.invoke('temizle', idler),
  ac: (id) => ipcRenderer.invoke('ac', id),
  taramaOlunca: (fn) => ipcRenderer.on('tarama', (_e, v) => fn(v)),
  ilerlemeOlunca: (fn) => ipcRenderer.on('ilerleme', (_e, v) => fn(v)),

  // Program kaldırıcı
  programlar: () => ipcRenderer.invoke('programlar'),
  simge: (yol) => ipcRenderer.invoke('simge', yol),
  kaldir: (id, secenek) => ipcRenderer.invoke('kaldir', id, secenek),
  kaldirmaOlunca: (fn) => ipcRenderer.on('kaldirma', (_e, v) => fn(v)),
  kalintiTara: (id) => ipcRenderer.invoke('kalinti-tara', id),
  kalintiSil: (idler) => ipcRenderer.invoke('kalinti-sil', idler),
  yedekAc: (yol) => ipcRenderer.invoke('yedek-ac', yol),

  // Zorla sil
  sec: (tur) => ipcRenderer.invoke('sec', tur),
  yolAl: (dosya) => webUtils.getPathForFile(dosya),
  kilitIncele: (yollar) => ipcRenderer.invoke('kilit-incele', yollar),
  kilitSil: (yollar, sureclerKapat) => ipcRenderer.invoke('kilit-sil', yollar, sureclerKapat),
  kilitIlerlemeOlunca: (fn) => ipcRenderer.on('kilit-ilerleme', (_e, v) => fn(v)),
  baglamYollari: () => ipcRenderer.invoke('baglam-yollari'),
  baglamOlunca: (fn) => ipcRenderer.on('baglam-sil', (_e, v) => fn(v)),
});
