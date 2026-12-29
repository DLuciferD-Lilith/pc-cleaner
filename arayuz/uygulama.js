// PC Temizlik — arayüz
const api = window.temizlik;
const $ = (s, k = document) => k.querySelector(s);

const IKONLAR = {
  saat: { renk: '#60a5fa', svg: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
  pencere: { renk: '#38bdf8', svg: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>' },
  arsiv: { renk: '#a78bfa', svg: '<rect x="3" y="4" width="18" height="4.5" rx="1.2"/><path d="M5 8.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8.5M10 12.5h4"/>' },
  guncelleme: { renk: '#2dd4bf', svg: '<path d="M20 11a8 8 0 0 0-14.9-3M4 13a8 8 0 0 0 14.9 3"/><path d="M4 4v4h4M20 20v-4h-4"/>' },
  bulut: { renk: '#22d3ee', svg: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.6a4 4 0 0 1-.5 7.9Z"/><path d="M12 10.5v5.5M9.6 13.8 12 16.2l2.4-2.4"/>' },
  resim: { renk: '#f472b6', svg: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>' },
  cop: { renk: '#34d399', svg: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5h6V7"/>' },
  cip: { renk: '#a3e635', svg: '<rect x="7" y="7" width="10" height="10" rx="1.6"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>' },
  uyari: { renk: '#fb923c', svg: '<path d="M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/><path d="M12 10v4M12 17h.01"/>' },
  tarayici: { renk: '#facc15', svg: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>' },
};
const TARAYICI_RENK = { chrome: '#4ade80', edge: '#38bdf8', opera: '#f87171' };
const ONAY_SVG = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const DISK_SVG = '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 14h.01M11 14h6"/></svg>';

const durum = {
  kategoriler: [],
  sonuclar: {},        // id -> { var, boyut, acik }
  secili: new Set(),
  disk: null,
  asama: 'tarama',     // tarama | hazir | temizlik | bitti
  bosaltilan: {},      // id -> bayt
  atlanan: 0,
};
const kartlar = {};

// ---------- yardımcılar ----------

function boyutYaz(b) {
  if (b == null) return '—';
  const birimler = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = b, i = 0;
  while (n >= 1024 && i < birimler.length - 1) { n /= 1024; i++; }
  const basamak = i >= 3 || (i === 2 && n < 10) ? 1 : 0;
  return `${n.toLocaleString(YEREL_AYAR[dil], { maximumFractionDigits: basamak })} ${birimler[i]}`;
}

function seciliKaydet() {
  try { localStorage.setItem('secili', JSON.stringify([...durum.secili])); } catch { /* yok say */ }
}

function seciliYukle() {
  try {
    const v = JSON.parse(localStorage.getItem('secili'));
    if (Array.isArray(v)) return new Set(v);
  } catch { /* yok say */ }
  return null;
}

function temizlenebilir(id) {
  const s = durum.sonuclar[id];
  return s && s.var !== false;
}

function seciliToplam() {
  let t = 0;
  for (const id of durum.secili) if (temizlenebilir(id)) t += durum.sonuclar[id].boyut || 0;
  return t;
}

function seciliIdler() {
  return durum.kategoriler.map((k) => k.id).filter((id) => durum.secili.has(id) && temizlenebilir(id));
}

// Etiket, sınıf ve metinle öğe oluşturur (metin her zaman textContent olarak yazılır).
function oge(etiket, sinif, metin) {
  const el = document.createElement(etiket);
  if (sinif) el.className = sinif;
  if (metin != null) el.textContent = metin;
  return el;
}

// IPC hatası "Error invoking remote method 'x': Error: kod" biçiminde gelir; kodu çevirir.
function hataMetni(e) {
  return mesajCevir(String(e?.message || e).replace(/^[\s\S]*Error: /, ''));
}

// ---------- ortak işlem penceresi (program kaldırma, zorla silme) ----------

const islem = {
  kilitli: false,   // iş sürerken Esc/dışarı tıklama pencereyi kapatmaz
  ac(baslik) {
    $('#islem-baslik').textContent = baslik;
    $('#islem').hidden = false;
    this.kilitli = false;
  },
  baslik(metin) { $('#islem-baslik').textContent = metin; },
  icerik(...dugumler) { $('#islem-icerik').replaceChildren(...dugumler); },
  // dugmeler: [{ metin, tur: 'birincil' | 'ikincil', tik }]
  dugmeler(liste) {
    $('#islem-dugmeler').replaceChildren(...liste.map((d) => {
      const b = oge('button', `dugme ${d.tur || 'ikincil'}`, d.metin);
      b.addEventListener('click', d.tik);
      return b;
    }));
    const birincil = $('#islem-dugmeler .birincil');
    if (birincil) birincil.focus();
  },
  calisiyor(metin) {
    this.kilitli = true;
    const kutu = oge('div', 'calisma');
    kutu.append(oge('span', 'donen'), oge('span', null, metin));
    this.icerik(kutu);
    this.dugmeler([]);
  },
  kapat() {
    if (this.kilitli) return;
    $('#islem').hidden = true;
    if (this.kapaninca) { const f = this.kapaninca; this.kapaninca = null; f(); }
    // Pencere açıkken sağ tıkla gelen öğeler
    if (baglam.bekleyen.length) baglamdanSil(baglam.bekleyen.splice(0));
  },
};

// ---------- kartlar ----------

function kartOlustur(k) {
  const el = $('#kart-sablon').content.firstElementChild.cloneNode(true);
  const ikon = IKONLAR[k.ikon] || IKONLAR.saat;
  const ikonEl = $('.ikon', el);
  ikonEl.innerHTML = `<svg viewBox="0 0 24 24">${ikon.svg}</svg>`;
  ikonEl.style.setProperty('--renk', TARAYICI_RENK[k.id] || ikon.renk);
  $('.baslik-yazi', el).textContent = k.baslik;
  $('.kart-aciklama', el).textContent = k.aciklama;
  el.title = t('tz.klasoruAc');
  const kutu = $('input', el);
  kutu.checked = durum.secili.has(k.id);
  el.classList.toggle('secili', kutu.checked);
  kutu.addEventListener('change', () => {
    if (kutu.checked) durum.secili.add(k.id); else durum.secili.delete(k.id);
    el.classList.toggle('secili', kutu.checked);
    seciliKaydet();
    ozetCiz();
  });
  // Anahtar dışında karta tıklanınca ilgili klasör Gezgin'de açılır.
  el.addEventListener('click', async (e) => {
    if (e.target.closest('.anahtar') || el.classList.contains('yok')) return;
    const acildi = await api.ac(k.id);
    if (!acildi) {
      const notEl = $('.kart-not', el);
      const onceki = [notEl.className, notEl.textContent];
      notEl.className = 'kart-not uyari';
      notEl.textContent = t('tz.klasorYok');
      setTimeout(() => { [notEl.className, notEl.textContent] = onceki; }, 2500);
    }
  });
  kartlar[k.id] = el;
  return el;
}

function kartGuncelle(id) {
  const el = kartlar[id];
  const s = durum.sonuclar[id];
  const k = durum.kategoriler.find((x) => x.id === id);
  const boyutEl = $('.boyut', el);
  const notEl = $('.kart-not', el);
  const kutu = $('input', el);
  if (!s) return;
  el.classList.remove('taraniyor');
  boyutEl.className = 'boyut';
  notEl.className = 'kart-not';
  notEl.textContent = '';

  if (s.var === false) {
    el.classList.add('yok');
    kutu.disabled = true;
    boyutEl.classList.add('bos');
    boyutEl.textContent = k.tarayici ? t('tz.yukluDegil') : t('tz.bulunamadi');
    return;
  }
  el.classList.remove('yok');
  kutu.disabled = durum.asama === 'temizlik';
  el.classList.toggle('kilitli', kutu.disabled);
  if (s.boyut > 0) boyutEl.textContent = boyutYaz(s.boyut);
  else { boyutEl.classList.add('bos'); boyutEl.textContent = t('tz.temiz'); }
  if (s.acik) {
    const cip = document.createElement('span');
    cip.className = 'cip';
    cip.title = t('tz.acikIpucu');
    cip.textContent = t('tz.acik');
    boyutEl.prepend(cip);
  }
  if (s.hata) { notEl.classList.add('tehlike'); notEl.textContent = t('tz.taranamadi', { m: s.hata }); }
}

// ---------- özet ----------

function halkaCiz(oranKullanilan, oranTemiz, bitti) {
  const C = 2 * Math.PI * 52;
  const kul = $('#halka-kullanilan');
  const tmz = $('#halka-temiz');
  const gorunur = oranTemiz > 0 ? Math.max(oranTemiz, 0.025) : 0;
  kul.style.strokeDasharray = `${oranKullanilan * C} ${C}`;
  tmz.style.strokeDasharray = `${gorunur * C} ${C}`;
  tmz.style.strokeDashoffset = `${-Math.max(0, oranKullanilan - gorunur) * C}`;
  $('.halka').classList.toggle('bitti', !!bitti);
}

function ozetCiz() {
  const d = durum.disk;
  const toplam = seciliToplam();
  const taramaBitti = durum.kategoriler.every((k) => durum.sonuclar[k.id]);
  const baslik = $('#baslik');
  const alt = $('#alt-baslik');

  if (d) {
    $('#disk-bilgi').innerHTML = `${DISK_SVG}<span>${t('tz.surucuBilgi', { s: d.surucu, bos: boyutYaz(d.bos), toplam: boyutYaz(d.toplam) })}</span>`;
  }
  const oranKullanilan = d ? (d.toplam - d.bos) / d.toplam : 0;

  if (durum.asama === 'tarama' && !taramaBitti) {
    $('#toplam').textContent = boyutYaz(toplam);
    $('#toplam-etiket').textContent = t('tz.taraniyor');
    halkaCiz(oranKullanilan, d ? toplam / d.toplam : 0);
  } else if (durum.asama === 'temizlik' || durum.asama === 'bitti') {
    const bos = Object.values(durum.bosaltilan).reduce((a, b) => a + b, 0);
    $('#toplam').textContent = boyutYaz(bos);
    $('#toplam-etiket').textContent = t('tz.bosaltildi');
    halkaCiz(oranKullanilan, d ? bos / d.toplam : 0, durum.asama === 'bitti');
    if (durum.asama === 'bitti') {
      baslik.textContent = t('tz.tamamlandi');
      alt.textContent = t('tz.yerAcildi', { b: boyutYaz(bos) }) + (durum.atlanan
        ? t('tz.atlandi', { n: sayiYaz(durum.atlanan) })
        : '');
    }
  } else {
    durum.asama = 'hazir';
    const n = seciliIdler().length;
    $('#toplam').textContent = boyutYaz(toplam);
    $('#toplam-etiket').textContent = t('tz.temizlenebilir');
    halkaCiz(oranKullanilan, d ? toplam / d.toplam : 0);
    baslik.textContent = toplam > 0 ? t('tz.hazir') : (n ? t('tz.zatenTemiz') : t('tz.secilmedi'));
    alt.textContent = n
      ? t('tz.bulundu', { n, b: boyutYaz(toplam) })
      : t('tz.sec');
  }

  const mesgul = durum.asama === 'temizlik' || (durum.asama === 'tarama' && !taramaBitti);
  $('#tara-dugme').disabled = mesgul;
  $('#temizle-dugme').disabled = mesgul || durum.asama === 'bitti' || seciliIdler().length === 0;
  document.querySelectorAll('[data-hepsi]').forEach((b) => { b.disabled = mesgul; });
}

// ---------- tarama ----------

async function tara() {
  durum.asama = 'tarama';
  durum.sonuclar = {};
  durum.bosaltilan = {};
  durum.atlanan = 0;
  for (const k of durum.kategoriler) {
    const el = kartlar[k.id];
    el.className = 'kart taraniyor' + (durum.secili.has(k.id) ? ' secili' : '');
    $('.boyut', el).className = 'boyut';
    $('.boyut', el).innerHTML = '<span class="iskelet"></span>';
    $('.kart-not', el).textContent = '';
    $('input', el).disabled = false;
  }
  $('#baslik').textContent = t('tz.baslikTarama');
  $('#alt-baslik').textContent = t('tz.altTarama');
  ozetCiz();
  durum.disk = await api.disk();
  await api.tara();
  ozetCiz();
}

api.taramaOlunca((v) => {
  durum.sonuclar[v.id] = v;
  kartGuncelle(v.id);
  ozetCiz();
});

// ---------- temizlik ----------

function onayGoster() {
  const idler = seciliIdler();
  const liste = $('#onay-liste');
  liste.innerHTML = '';
  for (const id of idler) {
    const k = durum.kategoriler.find((x) => x.id === id);
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span></span>';
    li.children[0].textContent = k.baslik;
    li.children[1].textContent = durum.sonuclar[id].boyut > 0 ? boyutYaz(durum.sonuclar[id].boyut) : t('tz.temiz');
    liste.appendChild(li);
  }
  const toplamLi = document.createElement('li');
  toplamLi.className = 'toplam';
  toplamLi.innerHTML = '<span></span><span></span>';
  toplamLi.children[0].textContent = t('tz.toplam');
  toplamLi.children[1].textContent = boyutYaz(seciliToplam());
  liste.appendChild(toplamLi);

  const uyarilar = $('#onay-uyarilar');
  uyarilar.innerHTML = '';
  const ekle = (metin) => {
    const d = document.createElement('div');
    d.className = 'onay-uyari';
    d.textContent = metin;
    uyarilar.appendChild(d);
  };
  for (const id of idler) {
    const k = durum.kategoriler.find((x) => x.id === id);
    if (k.uyari) ekle(k.uyari);
  }
  const aciklar = idler.filter((id) => durum.sonuclar[id].acik).map((id) => durum.kategoriler.find((x) => x.id === id).tarayici);
  if (aciklar.length) ekle(t('tz.acikTarayici', { l: aciklar.join(', ') }));

  $('#onay').hidden = false;
  $('#onay-tamam').focus();
}

function onayKapat() { $('#onay').hidden = true; }

async function temizle() {
  onayKapat();
  const idler = seciliIdler();
  durum.asama = 'temizlik';
  durum.bosaltilan = {};
  durum.atlanan = 0;
  for (const id of idler) {
    kartlar[id].classList.add('sirada');
    $('.boyut', kartlar[id]).innerHTML = `<span class="kart-not">${t('tz.sirada')}</span>`;
  }
  for (const k of durum.kategoriler) {
    $('input', kartlar[k.id]).disabled = true;
    kartlar[k.id].classList.add('kilitli');
  }
  $('#baslik').textContent = t('tz.temizleniyor');
  $('#alt-baslik').textContent = t('tz.temizlikAlt');
  ozetCiz();

  let hata = null;
  try { await api.temizle(idler); } catch (e) { hata = hataMetni(e); }

  durum.asama = 'bitti';
  durum.disk = await api.disk();
  for (const k of durum.kategoriler) {
    $('input', kartlar[k.id]).disabled = durum.sonuclar[k.id]?.var === false;
    kartlar[k.id].classList.remove('kilitli', 'sirada');
    if (hata) kartGuncelle(k.id);
  }
  ozetCiz();
  if (hata) {
    $('#baslik').textContent = t('tz.hata');
    $('#alt-baslik').textContent = hata;
  }
}

api.ilerlemeOlunca((v) => {
  const el = kartlar[v.id];
  const k = durum.kategoriler.find((x) => x.id === v.id);
  const boyutEl = $('.boyut', el);
  const notEl = $('.kart-not', el);
  el.classList.remove('sirada');
  if (v.durum === 'calisiyor') {
    el.classList.add('calisiyor');
    boyutEl.className = 'boyut';
    boyutEl.innerHTML = '<span class="donen"></span>';
    if (v.bosaltilan) boyutEl.insertAdjacentText('beforeend', boyutYaz(v.bosaltilan));
    $('#alt-baslik').textContent = t('tz.kategoriTemizleniyor', { k: k.baslik });
    durum.bosaltilan[v.id] = v.bosaltilan || 0;
  } else if (v.durum === 'bitti') {
    el.classList.remove('calisiyor');
    durum.bosaltilan[v.id] = v.bosaltilan;
    durum.atlanan += v.atlanan || 0;
    boyutEl.className = 'boyut basari';
    boyutEl.innerHTML = ONAY_SVG;
    boyutEl.insertAdjacentText('beforeend', v.bosaltilan > 0 ? boyutYaz(v.bosaltilan) : t('tz.tamam'));
    notEl.className = 'kart-not basari';
    const ozet = v.bosaltilan > 0 ? t('tz.bosaltildiNot', { b: boyutYaz(v.bosaltilan) }) : t('tz.zatenTemizdi');
    notEl.textContent = v.yenidenBaslat
      ? t('tz.yenidenBaslatNot', { o: ozet })
      : v.atlanan ? t('tz.atlananNot', { o: ozet, n: sayiYaz(v.atlanan) }) : ozet;
    if (v.atlanan || v.yenidenBaslat) notEl.className = 'kart-not uyari';
  } else if (v.durum === 'hata') {
    el.classList.remove('calisiyor');
    boyutEl.className = 'boyut';
    boyutEl.textContent = t('tz.hata');
    notEl.className = 'kart-not tehlike';
    notEl.textContent = mesajCevir(v.mesaj);
  }
  ozetCiz();
});

// ---------- başlangıç ----------

// Kategori metinleri arka uçtan değil, seçili dilden gelir.
function kategoriCevir(k) {
  const kok = k.tarayici ? 'kat.tarayici' : `kat.${k.id}`;
  return {
    ...k,
    baslik: t(`${kok}.baslik`, { ad: k.tarayici }),
    aciklama: t(`${kok}.aciklama`),
    uyari: k.uyari ? t(`kat.${k.id}.uyari`) : null,
  };
}

// ---------- sekmeler ve dil ----------

const sayfaAcilinca = {};   // sayfa adı -> ilk açılışta çalışacak işlev (diğer betikler doldurur)

function sayfaGoster(ad) {
  document.querySelectorAll('.sekme').forEach((s) => {
    s.classList.toggle('etkin', s.dataset.sayfa === ad);
    s.setAttribute('aria-selected', s.dataset.sayfa === ad);
  });
  document.querySelectorAll('.sayfa').forEach((s) => { s.hidden = s.id !== `sayfa-${ad}`; });
  if (sayfaAcilinca[ad]) { const f = sayfaAcilinca[ad]; delete sayfaAcilinca[ad]; f(); }
}

async function baslat() {
  const bilgi = await api.bilgi();
  dilAyarla(bilgi.dil);
  dilUygula();
  $('#dil-secim').value = dil;
  $('#dil-secim').addEventListener('change', async (e) => {
    if (await api.dilAyarla(e.target.value)) location.reload();
    else e.target.value = dil;   // işlem sürerken değiştirilemez
  });
  document.querySelectorAll('.sekme').forEach((s) => s.addEventListener('click', () => sayfaGoster(s.dataset.sayfa)));
  durum.kategoriler = bilgi.kategoriler.map(kategoriCevir);
  durum.disk = bilgi.disk;
  durum.secili = seciliYukle() || new Set(bilgi.kategoriler.filter((k) => k.secili).map((k) => k.id));
  $('#yonetici-uyari').hidden = bilgi.yonetici;

  for (const k of durum.kategoriler) {
    const hedef = k.tarayici ? '#tarayici-izgara' : '#sistem-izgara';
    $(hedef).appendChild(kartOlustur(k));
  }

  document.querySelectorAll('[data-hepsi]').forEach((b) => {
    b.addEventListener('click', () => {
      const grup = durum.kategoriler.filter((k) => (b.dataset.hepsi === 'tarayici') === !!k.tarayici && durum.sonuclar[k.id]?.var !== false);
      const hepsiSecili = grup.every((k) => durum.secili.has(k.id));
      for (const k of grup) {
        if (hepsiSecili) durum.secili.delete(k.id); else durum.secili.add(k.id);
        const kutu = $('input', kartlar[k.id]);
        kutu.checked = !hepsiSecili;
        kartlar[k.id].classList.toggle('secili', !hepsiSecili);
      }
      seciliKaydet();
      ozetCiz();
    });
  });

  $('#tara-dugme').addEventListener('click', tara);
  $('#temizle-dugme').addEventListener('click', onayGoster);
  $('#onay-vazgec').addEventListener('click', onayKapat);
  $('#onay-tamam').addEventListener('click', temizle);
  $('#onay').addEventListener('click', (e) => { if (e.target.id === 'onay') onayKapat(); });
  $('#islem').addEventListener('click', (e) => { if (e.target.id === 'islem') islem.kapat(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#onay').hidden) onayKapat();
    else if (!$('#islem').hidden) islem.kapat();
  });

  // Sağ tık "Zorla sil" ile açıldıysa temizlik taraması, sekmesi açılana kadar bekler.
  if (await baglamBaslat()) sayfaAcilinca.temizlik = tara;
  else tara();
}

// Diğer sayfa betikleri (programlar.js, zorla.js) yüklendikten sonra başla.
document.addEventListener('DOMContentLoaded', baslat);
