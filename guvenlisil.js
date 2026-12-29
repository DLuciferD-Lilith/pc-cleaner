// PC Temizlik — yönlendirmeye dayanıklı silme.
// Yönetici yetkisiyle yola göre silmek tehlikelidir: başka bir program, denetim ile silme arasında klasörü bir bağlantıyla
// değiştirip silmeyi başka yere yönlendirebilir. Burada her öğe önce açılır, açılan öğenin gerçek yolu beklenenle
// karşılaştırılır ve silme aynı tanıtıcı (handle) üzerinden yapılır; arada değişen bir yol sonucu etkileyemez.
const { ps } = require('./ortak');

const TIP = String.raw`
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Text; using System.Threading; using System.Threading.Tasks;
using System.Collections.Generic; using System.Runtime.InteropServices; using Microsoft.Win32.SafeHandles;
public static class GuvenliSil {
  [StructLayout(LayoutKind.Sequential, Pack = 1)] struct Yetki { public int Adet; public long Luid; public int Nitelik; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern SafeFileHandle CreateFile(string ad, uint erisim, uint paylasim, IntPtr g, uint kip, uint bayrak, IntPtr s);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetFinalPathNameByHandle(SafeFileHandle h, StringBuilder ad, uint n, uint bayrak);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetLongPathName(string kisa, StringBuilder uzun, uint n);
  [DllImport("kernel32.dll", EntryPoint = "GetFileInformationByHandle")] static extern bool BilgiAl(SafeFileHandle h, [Out] byte[] b);
  [DllImport("kernel32.dll")] static extern bool SetFileInformationByHandle(SafeFileHandle h, int sinif, ref int deger, int boyut);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr p, uint e, out IntPtr t);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern bool LookupPrivilegeValue(string s, string ad, out long luid);
  [DllImport("advapi32.dll")] static extern bool AdjustTokenPrivileges(IntPtr t, bool hepsi, ref Yetki y, int n, IntPtr a, IntPtr b);

  static readonly ParallelOptions Paralel = new ParallelOptions { MaxDegreeOfParallelism = Math.Max(8, Environment.ProcessorCount * 2) };
  public static long Bosaltilan, Silinen, Atlanan, Dogrulanamayan;
  static long sonBildirim;

  // Yöneticinin yedekleme/geri yükleme yetkileri: izinleri değiştirmeden okuma ve silme sağlar.
  public static void YetkiAc() {
    IntPtr t; if (!OpenProcessToken(GetCurrentProcess(), 0x28, out t)) return;
    foreach (var ad in new[] { "SeBackupPrivilege", "SeRestorePrivilege" }) {
      var y = new Yetki { Adet = 1, Nitelik = 2 };
      if (LookupPrivilegeValue(null, ad, out y.Luid)) AdjustTokenPrivileges(t, false, ref y, 0, IntPtr.Zero, IntPtr.Zero);
    }
  }

  static string Onek(string y) { return y.StartsWith(@"\\?\") ? y : y.StartsWith(@"\\") ? @"\\?\UNC\" + y.Substring(2) : @"\\?\" + y; }

  // yol: bağlantı içermemesi beklenen tam yol. kok=false ise klasörün kendisi kalır.
  public static void Sil(string yol, bool kok) {
    yol = Onek(yol);
    var sb = new StringBuilder(32768);
    uint n = GetLongPathName(yol, sb, 32768);
    if (n == 0) return;   // yok
    Isle(sb.ToString(), kok, true);
  }

  static void Isle(string yol, bool sil, bool ust) {
    // DELETE | FILE_READ_ATTRIBUTES; OPEN_REPARSE_POINT: bağlantının hedefi değil kendisi açılır.
    using (var h = CreateFile(yol, sil ? 0x10080u : 0x80u, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
      if (h.IsInvalid) {
        int hata = Marshal.GetLastWin32Error();
        if (hata == 2 || hata == 3) return;
        // Klasörün kendisi açılamasa da içindekiler silinebilir.
        if (sil && Isaret(yol)) { Icerik(yol); return; }
        Interlocked.Increment(ref Atlanan); return;
      }
      if (!Ayni(h, yol)) { Interlocked.Increment(ref Atlanan); return; }
      var b = new byte[52]; if (!BilgiAl(h, b)) { Interlocked.Increment(ref Atlanan); return; }
      uint oz = BitConverter.ToUInt32(b, 0);
      bool klasor = (oz & 0x10) != 0, baglanti = (oz & 0x400) != 0 && Baglanti(yol);
      long boyut = ((long)BitConverter.ToUInt32(b, 32) << 32) | BitConverter.ToUInt32(b, 36);
      if (baglanti && !sil) return;
      if (klasor && !baglanti) Icerik(yol);
      if (!sil) return;
      int ex = 0x13, eski = 1;   // DELETE | POSIX | IGNORE_READONLY; eski Windows'ta düz silme
      if (SetFileInformationByHandle(h, 21, ref ex, 4) || SetFileInformationByHandle(h, 4, ref eski, 1)) {
        if (!klasor && !baglanti) { Interlocked.Add(ref Bosaltilan, boyut); Interlocked.Increment(ref Silinen); Bildir(); }
      } else if (!klasor) Interlocked.Increment(ref Atlanan);
    }
  }

  static bool Isaret(string yol) { try { var a = File.GetAttributes(yol); return (a & FileAttributes.Directory) != 0 && (a & FileAttributes.ReparsePoint) == 0; } catch { return false; } }

  // OneDrive gibi bulut öğeleri de yeniden ayrıştırma noktasıdır; yalnızca junction ve symlink bağlantı sayılır.
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "FindFirstFileW")] static extern IntPtr FindFirstFile(string ad, IntPtr veri);
  [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr h);
  static bool Baglanti(string yol) {
    IntPtr v = Marshal.AllocHGlobal(1024);
    try {
      IntPtr f = FindFirstFile(yol, v); if (f == new IntPtr(-1)) return true;
      FindClose(f);
      return (Marshal.ReadInt32(v, 36) & 0x20000000) != 0;   // ad vekili (name surrogate) biti
    } finally { Marshal.FreeHGlobal(v); }
  }

  static bool Ayni(SafeFileHandle h, string yol) {
    var sb = new StringBuilder(32768);
    uint n = GetFinalPathNameByHandle(h, sb, 32768, 0);
    if (n == 0) { Interlocked.Increment(ref Dogrulanamayan); return false; }
    return string.Equals(sb.ToString().TrimEnd('\\'), yol.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
  }

  static void Icerik(string yol) {
    var adlar = new List<string>();
    try { foreach (var o in new DirectoryInfo(yol).EnumerateFileSystemInfos()) adlar.Add(o.Name); }
    catch { Interlocked.Increment(ref Atlanan); }
    Parallel.ForEach(adlar, Paralel, ad => Isle(yol.TrimEnd('\\') + "\\" + ad, true, false));
  }

  static void Bildir() {
    long simdi = DateTime.UtcNow.Ticks, son = Interlocked.Read(ref sonBildirim);
    if (simdi - son > 2000000 && Interlocked.CompareExchange(ref sonBildirim, simdi, son) == son) Console.WriteLine("B " + Interlocked.Read(ref Bosaltilan));
  }
}
'@
`;

// yollar: [{ yol, kok }]. secenek.yetki: yedekleme yetkileri kullanılsın mı (yalnızca kullanıcının seçtiği silmelerde).
async function guvenliSil(yollar, { yetki = false, bildir = null } = {}) {
  const r = await ps(`$girdi = (New-Object IO.StreamReader([Console]::OpenStandardInput(), (New-Object Text.UTF8Encoding $false))).ReadToEnd() | ConvertFrom-Json
${TIP}
if ($girdi.yetki) { [GuvenliSil]::YetkiAc() }
foreach ($y in @($girdi.yollar)) { [GuvenliSil]::Sil([string]$y.yol, [bool]$y.kok) }
'S ' + (ConvertTo-Json -Compress @{ bosaltilan = [GuvenliSil]::Bosaltilan; silinen = [GuvenliSil]::Silinen; atlanan = [GuvenliSil]::Atlanan; dogrulanamayan = [GuvenliSil]::Dogrulanamayan })`,
  JSON.stringify({ yetki, yollar }), (satir) => { if (bildir && satir.startsWith('B ')) bildir(Number(satir.slice(2))); });
  const son = r.cikti.split(/\r?\n/).pop();
  if (!son.startsWith('S ')) throw new Error(r.hata.split(/\r?\n/)[0] || 'psHata');
  return JSON.parse(son.slice(2));
}

module.exports = { guvenliSil };
