// PC Temizlik — Program Kaldır sayfası.
// Programın kendi kaldırıcısını çalıştırır, ardından kalıntıları listeler; kullanıcı seçtiklerini siler.

const pr = {
  liste: [],
  simgeler: new Map(),   // simge yolu -> data URL (ya da null)
  yukleniyor: false,
};

const KALINTI_GRUPLARI = [
  { anahtar: 'pr.grup.dosya', turler: ['dosya'] },
  { anahtar: 'pr.grup.kayit', turler: ['anahtar', 'deger'] },
  { anahtar: 'pr.grup.diger', turler: ['servis', 'gorev'] },
];

function tarihYaz(yyyymmdd) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(yyyymmdd || '');
  if (!m) return '';
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(YEREL_AYAR[dil]);
}

// ---------- liste ----------

async function programlariYukle() {
  if (pr.yukleniyor) return;
  pr.yukleniyor = true;
  $('#pr-yenile').disabled = true;
  $('#pr-liste').replaceChildren(oge('div', 'liste-bos', t('pr.yukleniyor')));
  try {
    pr.liste = await api.programlar();
  } catch (e) {
    $('#pr-liste').replaceChildren(oge('div', 'liste-bos tehlike', t('pr.hataGenel', { m: hataMetni(e) })));
    return;
  } finally {
    pr.yukleniyor = false;
    $('#pr-yenile').disabled = false;
  }
  programlariCiz();
  simgeleriYukle();
}

function siraliProgramlar() {
  const ara = $('#pr-ara').value.trim().toLocaleLowerCase(YEREL_AYAR[dil]);
  const sira = $('#pr-sirala').value;
  const liste = pr.liste.filter((p) => !ara || `${p.ad} ${p.yayinci}`.toLocaleLowerCase(YEREL_AYAR[dil]).includes(ara));
  const ad = (a, b) => a.ad.localeCompare(b.ad, YEREL_AYAR[dil], { sensitivity: 'base' });
  if (sira === 'boyut') liste.sort((a, b) => (b.boyut || 0) - (a.boyut || 0) || ad(a, b));
  else if (sira === 'tarih') liste.sort((a, b) => (b.tarih || '').localeCompare(a.tarih || '') || ad(a, b));
  else liste.sort(ad);
  return liste;
}

function simgeOlustur(p) {
  const kutu = oge('span', 'satir-ikon');
  const veri = pr.simgeler.get(p.simgeYolu);
  if (veri) {
    const img = oge('img');
    img.src = veri;
    img.alt = '';
    kutu.append(img);
  } else {
    kutu.textContent = (p.ad.match(/\p{L}|\p{N}/u) || ['?'])[0].toLocaleUpperCase(YEREL_AYAR[dil]);
  }
  return kutu;
}

function programlariCiz() {
  const liste = siraliProgramlar();
  const toplam = pr.liste.reduce((a, p) => a + (p.boyut || 0), 0);
  $('#pr-sayi').textContent = `${t('pr.sayi', { n: sayiYaz(pr.liste.length) })} · ${boyutYaz(toplam)}`;
  if (!liste.length) {
    $('#pr-liste').replaceChildren(oge('div', 'liste-bos', t('pr.bulunamadi')));
    return;
  }
  $('#pr-liste').replaceChildren(...liste.map((p) => {
    const satir = oge('div', 'satir');
    satir.dataset.id = p.id;
    const metin = oge('span', 'metin');
    const alt = [p.yayinci, p.surum, tarihYaz(p.tarih)].filter(Boolean).join(' · ');
    metin.append(oge('span', 'satir-baslik', p.ad), oge('span', 'satir-alt', alt));
    if (!p.kaldiriciVar) metin.append(oge('span', 'kart-not uyari', t('pr.kaldiriciYok')));
    const boyut = oge('span', 'satir-boyut', p.boyut ? boyutYaz(p.boyut) : '');
    const dugme = oge('button', 'dugme ikincil kucuk', t('pr.kaldir'));
    dugme.addEventListener('click', () => kaldirmaOnayi(p));
    satir.append(simgeOlustur(p), metin, boyut, dugme);
    return satir;
  }));
}

// Simgeler yavaş gelebileceği için liste çizildikten sonra arka planda yüklenir.
async function simgeleriYukle() {
  const bekleyen = [...new Set(pr.liste.map((p) => p.simgeYolu).filter((y) => y && !pr.simgeler.has(y)))];
  const isci = async () => {
    while (bekleyen.length) {
      const yol = bekleyen.shift();
      let veri = null;
      try { veri = await api.simge(yol); } catch { /* simgesiz kalır */ }
      pr.simgeler.set(yol, veri);
      if (!veri) continue;
      for (const p of pr.liste.filter((x) => x.simgeYolu === yol)) {
        const satir = document.querySelector(`.satir[data-id="${CSS.escape(p.id)}"]`);
        if (satir) satir.querySelector('.satir-ikon').replaceWith(simgeOlustur(p));
      }
    }
  };
  await Promise.all([isci(), isci(), isci(), isci()]);
}

// ---------- kaldırma akışı ----------

function kaldirmaOnayi(p) {
  islem.ac(t('pr.onayBaslik', { ad: p.ad }));
  const metin = oge('p', 'pencere-metin', p.kaldiriciVar ? t('pr.onayMetin') : t('pr.onayEksik'));
  const secim = oge('label', 'secim-satiri');
  const kutu = oge('input');
  kutu.type = 'checkbox';
  secim.append(kutu, oge('span', null, t('pr.geriYukleme')));
  const icerik = [metin, secim];
  if (p.kaldiriciVar && p.kullaniciKomutu) icerik.push(oge('div', 'onay-uyari', t('pr.kullaniciKomutu', { k: p.kullaniciKomutu })));
  islem.icerik(...icerik);
  islem.dugmeler([
    { metin: t('vazgec'), tik: () => islem.kapat() },
    { metin: t('pr.kaldir'), tur: 'birincil', tik: () => kaldirmayiBaslat(p, kutu.checked) },
  ]);
}

api.kaldirmaOlunca((asama) => {
  if (!$('#islem').hidden) islem.calisiyor(t(`pr.asama.${asama}`));
});

async function kaldirmayiBaslat(p, geriYukleme) {
  islem.kapaninca = () => programlariYukle();
  islem.calisiyor(t(geriYukleme ? 'pr.asama.geriYukleme' : 'pr.asama.kaldirici'));
  let r;
  try {
    r = await api.kaldir(p.id, { geriYukleme });
  } catch (e) {
    hataGoster(e);
    return;
  }
  const notlar = [];
  if (r.geriYukleme === false) notlar.push(oge('div', 'onay-uyari', t('pr.geriYuklemeHata')));
  if (r.kaldiriciCalisti && r.anahtarKaldi) {
    islem.kilitli = false;
    islem.icerik(...notlar, oge('p', 'pencere-metin', t('pr.hala')));
    islem.dugmeler([
      { metin: t('kapat'), tik: () => islem.kapat() },
      { metin: t('pr.yineTara'), tur: 'birincil', tik: () => kalintilariGoster(p, []) },
    ]);
    return;
  }
  kalintilariGoster(p, notlar);
}

function hataGoster(e) {
  islem.kilitli = false;
  islem.icerik(oge('div', 'onay-uyari tehlike', t('pr.hataGenel', { m: hataMetni(e) })));
  islem.dugmeler([{ metin: t('kapat'), tik: () => islem.kapat() }]);
}

function kalintiSatiri(o, secili) {
  const satir = oge('label', 'kalinti');
  const kutu = oge('input');
  kutu.type = 'checkbox';
  kutu.checked = true;
  kutu.dataset.id = o.id;
  kutu.addEventListener('change', () => { if (kutu.checked) secili.add(o.id); else secili.delete(o.id); secili.guncelle(); });
  secili.add(o.id);
  let yol;
  if (o.tur === 'dosya') yol = o.yol;
  else if (o.tur === 'deger') yol = `${o.anahtar}  →  ${o.deger || '(Default)'}`;
  else if (o.tur === 'gorev') yol = `${o.anahtar}${o.deger}`;
  else if (o.tur === 'servis') yol = o.deger;
  else yol = o.anahtar;
  const metin = oge('span', 'metin');
  const alt = [t(`sebep.${o.sebep}`), o.tur === 'dosya' && o.boyut ? boyutYaz(o.boyut) : null].filter(Boolean).join(' · ');
  metin.append(oge('span', 'kalinti-yol', yol), oge('span', 'satir-alt', alt));
  satir.title = yol;
  satir.append(kutu, metin);
  return satir;
}

async function kalintilariGoster(p, notlar) {
  islem.calisiyor(t('pr.asama.tarama'));
  let r;
  try {
    r = await api.kalintiTara(p.id);
  } catch (e) {
    hataGoster(e);
    return;
  }
  islem.kilitli = false;
  islem.baslik(t('pr.kalintiBaslik', { ad: p.ad }));
  if (!r.ogeler.length) {
    islem.icerik(...notlar, oge('p', 'pencere-metin basari', t('pr.kalintiYok')));
    islem.dugmeler([{ metin: t('pr.bitti'), tur: 'birincil', tik: () => islem.kapat() }]);
    return;
  }

  const secili = new Set();
  let silDugmesi = null;
  secili.guncelle = () => {
    if (!silDugmesi) return;
    silDugmesi.textContent = t('pr.seciliSil', { n: secili.size });
    silDugmesi.disabled = secili.size === 0;
  };

  const gruplar = KALINTI_GRUPLARI.map((g) => {
    const ogeler = r.ogeler.filter((o) => g.turler.includes(o.tur));
    if (!ogeler.length) return null;
    const bolum = oge('div', 'kalinti-grup');
    const bas = oge('div', 'bolum-baslik');
    const hepsi = oge('button', 'baglanti', t('tz.tumunuSec'));
    hepsi.addEventListener('click', () => {
      const kutular = [...bolum.querySelectorAll('input')];
      const hepsiSecili = kutular.every((k) => k.checked);
      for (const k of kutular) { k.checked = !hepsiSecili; k.dispatchEvent(new Event('change')); }
    });
    bas.append(oge('h2', null, `${t(g.anahtar)} (${ogeler.length})`), hepsi);
    bolum.append(bas, ...ogeler.map((o) => kalintiSatiri(o, secili)));
    return bolum;
  }).filter(Boolean);

  islem.icerik(...notlar, ...gruplar, oge('p', 'bolum-not', t('pr.kalintiNot')));
  islem.dugmeler([
    { metin: t('vazgec'), tik: () => islem.kapat() },
    { metin: '', tur: 'birincil', tik: () => kalintilariSil(p, [...secili]) },
  ]);
  silDugmesi = $('#islem-dugmeler .birincil');
  secili.guncelle();
}

async function kalintilariSil(p, idler) {
  if (!idler.length) return;
  islem.calisiyor(t('pr.asama.siliniyor'));
  let r;
  try {
    r = await api.kalintiSil(idler);
  } catch (e) {
    hataGoster(e);
    return;
  }
  islem.kilitli = false;
  const say = (d) => r.sonuclar.filter((s) => s.durum === d).length;
  const silinen = say('silindi'), yeniden = say('yenidenBaslat'), hata = say('hata');
  let ozet = t('pr.sonuc', { n: silinen });
  if (yeniden) ozet += t('pr.sonucYeniden', { n: yeniden });
  if (hata) ozet += t('pr.sonucHata', { n: hata });
  const icerik = [oge('p', `pencere-metin ${hata ? 'uyari' : 'basari'}`, ozet)];
  const hatalar = r.sonuclar.filter((s) => s.durum === 'hata' && s.mesaj);
  if (hatalar.length) {
    const ul = oge('ul', 'hata-listesi');
    for (const h of hatalar.slice(0, 8)) ul.append(oge('li', null, mesajCevir(h.mesaj)));
    icerik.push(ul);
  }
  islem.icerik(...icerik);
  const dugmeler = [{ metin: t('pr.bitti'), tur: 'birincil', tik: () => islem.kapat() }];
  if (r.yedek) dugmeler.unshift({ metin: t('pr.yedekAc'), tik: () => api.yedekAc(r.yedek) });
  islem.dugmeler(dugmeler);
}

// ---------- başlangıç ----------

sayfaAcilinca.programlar = () => {
  $('#pr-ara').addEventListener('input', programlariCiz);
  $('#pr-sirala').addEventListener('change', programlariCiz);
  $('#pr-yenile').addEventListener('click', programlariYukle);
  programlariYukle();
};
