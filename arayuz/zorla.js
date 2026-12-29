// PC Temizlik — Zorla Sil sayfası (kilitli dosya ve klasörler).

const zs = {
  ogeler: new Map(),   // yol -> { yol, bilgi, durum: 'inceleniyor' | 'hazir' | 'siliniyor' | sonuç durumu, mesaj }
  mesgul: false,
};

const DOSYA_SVG = '<svg viewBox="0 0 24 24"><path d="M14 3H7.5A1.5 1.5 0 0 0 6 4.5v15A1.5 1.5 0 0 0 7.5 21h9a1.5 1.5 0 0 0 1.5-1.5V7Z"/><path d="M14 3v4h4"/></svg>';
const KLASOR_SVG = '<svg viewBox="0 0 24 24"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/></svg>';
const KILIT_SVG = '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

function silinebilirler() {
  return [...zs.ogeler.values()].filter((o) => o.durum === 'hazir' && o.bilgi?.var && !o.bilgi.korunan);
}

function sureciYaz(p) {
  const ek = p.kritik ? ` — ${t('zs.kritik')}` : (p.servis ? ` — ${t('zs.servis')}: ${p.servis}` : '');
  return `${p.ad} (${p.exe || '?'}, PID ${p.pid})${ek}`;
}

function zsSatiri(o) {
  const satir = oge('div', 'satir');
  const ikon = oge('span', 'satir-ikon');
  ikon.innerHTML = o.bilgi?.klasor ? KLASOR_SVG : DOSYA_SVG;
  const metin = oge('span', 'metin');
  metin.append(oge('span', 'satir-baslik kalinti-yol', o.yol));
  satir.title = o.yol;

  const b = o.bilgi;
  const sag = oge('span', 'satir-boyut');
  if (o.durum === 'inceleniyor' || o.durum === 'siliniyor') {
    sag.append(oge('span', 'donen'));
    metin.append(oge('span', 'satir-alt', t(o.durum === 'inceleniyor' ? 'zs.inceleniyor' : 'zs.siliniyor')));
  } else if (o.durum !== 'hazir') {
    // silme sonucu
    const sinif = { silindi: 'basari', yenidenBaslat: 'uyari', korunuyor: 'uyari', hata: 'tehlike' }[o.durum];
    sag.append(oge('span', `durum-cip ${sinif}`, t(`zs.durum.${o.durum}`)));
    if (o.mesaj) metin.append(oge('span', `kart-not ${sinif}`, mesajCevir(o.mesaj)));
  } else if (!b.var) {
    metin.append(oge('span', 'satir-alt', t('zs.yok')));
  } else if (b.korunan) {
    metin.append(oge('span', 'kart-not uyari', mesajCevir(b.korunan)));
    sag.append(oge('span', 'durum-cip uyari', t('zs.durum.korunuyor')));
  } else {
    const alt = [boyutYaz(b.boyut), b.klasor ? t('zs.dosyaSayisi', { n: sayiYaz(b.dosyaSayisi) }) : null, b.eksik ? t('zs.fazla', { n: sayiYaz(b.dosyaSayisi) }) : null];
    metin.append(oge('span', 'satir-alt', alt.filter(Boolean).join(' · ')));
    if (b.surecler.length) {
      const kilitler = oge('span', 'surecler');
      const bas = oge('span', 'surec-bas');
      bas.innerHTML = KILIT_SVG;
      bas.append(t('zs.kullanan'));
      kilitler.append(bas, ...b.surecler.map((p) => oge('span', `surec${p.kritik || p.kendisi ? ' kritik' : ''}`, sureciYaz(p))));
      metin.append(kilitler);
    } else {
      metin.append(oge('span', 'kart-not basari', t('zs.kullanmiyor')));
    }
  }

  const cikar = oge('button', 'simge-dugme');
  cikar.title = t('zs.cikar');
  cikar.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  cikar.disabled = zs.mesgul;
  cikar.addEventListener('click', () => { zs.ogeler.delete(o.yol); zsCiz(); });

  satir.append(ikon, metin, sag, cikar);
  return satir;
}

function zsCiz() {
  const ogeler = [...zs.ogeler.values()];
  $('#zs-liste').replaceChildren(...ogeler.map(zsSatiri));
  $('#zs-alt').hidden = ogeler.length === 0;
  $('#zs-sil').disabled = zs.mesgul || silinebilirler().length === 0;
  $('#zs-temizle').disabled = zs.mesgul;
  $('#zs-dosya').disabled = $('#zs-klasor').disabled = zs.mesgul;
}

async function zsEkle(yollar) {
  const yeni = yollar.filter((y) => y && !zs.ogeler.has(y));
  if (!yeni.length || zs.mesgul) return;
  for (const yol of yeni) zs.ogeler.set(yol, { yol, durum: 'inceleniyor' });
  zsCiz();
  await zsIncele(yeni);
}

async function zsIncele(yollar) {
  let bilgiler;
  try {
    bilgiler = await api.kilitIncele(yollar);
  } catch (e) {
    for (const yol of yollar) { const o = zs.ogeler.get(yol); if (o) Object.assign(o, { durum: 'hata', mesaj: hataMetni(e) }); }
    zsCiz();
    return;
  }
  for (const b of bilgiler) {
    const o = zs.ogeler.get(b.yol);
    if (o) Object.assign(o, { bilgi: b, durum: 'hazir', mesaj: null });
  }
  zsCiz();
}

function zsOnay() {
  const ogeler = silinebilirler();
  if (!ogeler.length) return;
  const kapanacak = new Map();
  for (const o of ogeler) for (const p of o.bilgi.surecler) if (!p.kritik && !p.kendisi) kapanacak.set(p.pid, p);

  const tek = ogeler.length === 1 ? ogeler[0] : null;
  islem.ac(tek
    ? t(tek.bilgi.klasor ? 'zs.onayTekKlasor' : 'zs.onayTekDosya', { ad: tek.yol.split(/[\\/]/).filter(Boolean).pop() })
    : t('zs.onayBaslik', { n: ogeler.length }));
  const ul = oge('ul', 'onay-liste');
  for (const o of ogeler.slice(0, 12)) {
    const li = oge('li');
    li.append(oge('span', 'kalinti-yol', o.yol), oge('span', null, boyutYaz(o.bilgi.boyut)));
    ul.append(li);
  }
  if (ogeler.length > 12) ul.append(oge('li', null, `+${ogeler.length - 12}`));
  const icerik = [ul, oge('div', 'onay-uyari', t('zs.onayKalici'))];
  if (ogeler.some((o) => o.bilgi.onedrive)) icerik.push(oge('div', 'onay-uyari', t('zs.onedrive')));
  const kutu = oge('input');
  kutu.type = 'checkbox';
  kutu.checked = true;
  if (kapanacak.size) {
    const secim = oge('label', 'secim-satiri');
    secim.append(kutu, oge('span', null, t('zs.sureclerKapat')));
    const uyari = oge('div', 'onay-uyari', t('zs.onayKapat', { l: [...new Set([...kapanacak.values()].map((p) => p.ad))].join(', ') }));
    kutu.addEventListener('change', () => { uyari.hidden = !kutu.checked; });
    icerik.push(secim, uyari);
  }
  islem.icerik(...icerik);
  islem.dugmeler([
    { metin: t('vazgec'), tik: () => islem.kapat() },
    { metin: t('zs.sil'), tur: 'birincil', tik: () => { islem.kapat(); zsSil(ogeler.map((o) => o.yol), kapanacak.size > 0 && kutu.checked); } },
  ]);
}

async function zsSil(yollar, sureclerKapat) {
  zs.mesgul = true;
  for (const yol of yollar) zs.ogeler.get(yol).durum = 'siliniyor';
  zsCiz();
  try {
    await api.kilitSil(yollar, sureclerKapat);
  } catch (e) {
    for (const yol of yollar) {
      const o = zs.ogeler.get(yol);
      if (o && o.durum === 'siliniyor') Object.assign(o, { durum: 'hata', mesaj: hataMetni(e) });
    }
  } finally {
    zs.mesgul = false;
    zsCiz();
    if (baglam.bekleyen.length) baglamdanSil(baglam.bekleyen.splice(0));
  }
}

// ---------- sağ tık "Zorla sil" ----------
// Gezgin'den gelen yollar listeye eklenir, incelenir ve doğrudan silme onayı sorulur.

const baglam = { hazir: false, bekleyen: [] };

async function baglamdanSil(yollar) {
  // Süren bir program kaldırma penceresinin üzerine onay açılmaz; pencere kapanınca devam edilir.
  if (!baglam.hazir || zs.mesgul || islem.kilitli) { baglam.bekleyen.push(...yollar); return; }
  sayfaGoster('zorla');
  await zsEkle(yollar);
  // Bu arada başka öğeler de geldiyse onay hepsini kapsayacak şekilde yeniden açılır.
  if (!zs.mesgul && !islem.kilitli && [...zs.ogeler.values()].every((o) => o.durum !== 'inceleniyor')) zsOnay();
}

api.baglamOlunca(baglamdanSil);

// Arayüz (dil vb.) hazır olunca çağrılır. Sağ tıkla açıldıysa true döner.
async function baglamBaslat() {
  baglam.hazir = true;
  const yollar = [...await api.baglamYollari(), ...baglam.bekleyen.splice(0)];
  if (yollar.length) baglamdanSil(yollar);
  return yollar.length > 0;
}

api.kilitIlerlemeOlunca((r) => {
  const o = zs.ogeler.get(r.yol);
  if (!o) return;
  Object.assign(o, { durum: r.durum, mesaj: r.mesaj || null });
  zsCiz();
});

// ---------- başlangıç ----------

// Pencereye bırakılan dosyalar sayfayı açmaya çalışmasın.
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());

sayfaAcilinca.zorla = () => {
  const alan = $('#zs-birak');
  alan.addEventListener('dragenter', (e) => { e.preventDefault(); alan.classList.add('ustunde'); });
  alan.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  alan.addEventListener('dragleave', (e) => { if (!alan.contains(e.relatedTarget)) alan.classList.remove('ustunde'); });
  alan.addEventListener('drop', (e) => {
    e.preventDefault();
    alan.classList.remove('ustunde');
    zsEkle([...e.dataTransfer.files].map((f) => api.yolAl(f)));
  });
  $('#zs-dosya').addEventListener('click', async () => zsEkle(await api.sec('dosya')));
  $('#zs-klasor').addEventListener('click', async () => zsEkle(await api.sec('klasor')));
  $('#zs-temizle').addEventListener('click', () => { zs.ogeler.clear(); zsCiz(); });
  $('#zs-sil').addEventListener('click', zsOnay);
  zsCiz();
};
