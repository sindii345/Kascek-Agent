# KasCek Agent 🛒

> **Alat bantu rekonsiliasi kas harian** untuk warung dan toko kelontong.  
> Berjalan sepenuhnya di browser — HTML5 + CSS3 + Vanilla JS, tanpa library eksternal, tanpa API key berbayar.

---

## 🏪 Masalah & Target User

### Masalah
Pemilik warung kecil atau toko kelontong biasanya mencatat transaksi harian di WhatsApp, buku catatan, atau kertas terpisah. Transaksi tercampur antara:
- Penjualan tunai
- Pembayaran QRIS
- Bon/hutang pelanggan yang belum masuk laci
- Belanja kulakan (pengeluaran stok)

Tanpa alat bantu, sulit mengetahui apakah kas di laci **pas**, **kurang**, atau **lebih** dibanding yang seharusnya, dan sulit melacak baris mana yang perlu dicek ulang.

### Target User
Pemilik warung atau toko kelontong dengan 1–2 kasir yang mencatat transaksi secara manual (pesan singkat atau kertas).

---

## 📂 Struktur File

```
kascek-agent/
├── index.html          # Antarmuka utama & panel inspeksi 5 layer
├── style.css           # Tata letak responsif, WCAG AA
├── prompt-layers.js    # Definisi terpisah 5 layer prompt
├── app.js              # Logika chaining 3 tahap & rendering
└── README.md           # Dokumentasi ini
```

---

## 🔄 Diagram Alur (Teks)

```
┌─────────────────────────────────────────────────────────────────┐
│                        INPUT USER                               │
│  ┌────────────────┐  ┌────────────────┐  ┌───────────────────┐ │
│  │  Modal Awal    │  │  Uang Fisik    │  │  Catatan Harian   │ │
│  │  (Rp)         │  │  Laci (Rp)     │  │  (teks bebas)     │ │
│  └───────┬────────┘  └───────┬────────┘  └────────┬──────────┘ │
└──────────┼───────────────────┼─────────────────────┼───────────┘
           │                   │                     │
           └───────────────────┴──────────┬──────────┘
                                          ▼
                              ┌───────────────────────┐
                              │   GUARDRAIL CHECK      │
                              │  (OOS keywords, input  │
                              │   validation)          │
                              └───────────┬───────────┘
                                          │
                     ┌────────────────────▼──────────────────────┐
                     │          STAGE 1 — Ekstraksi & Sanitasi   │
                     │  • Pisahkan baris, kenali kategori         │
                     │  • Samarkan nomor rekening/telepon panjang │
                     └────────────────────┬──────────────────────┘
                                          │
                     ┌────────────────────▼──────────────────────┐
                     │       STAGE 2 — Validasi & Anomali        │
                     │  • Tandai duplikat                         │
                     │  • Tandai nominal ambigu                   │
                     │  • Tandai bon tanpa status bayar           │
                     └────────────────────┬──────────────────────┘
                                          │
                     ┌────────────────────▼──────────────────────┐
                     │        STAGE 3 — Sintesis Rekonsiliasi    │
                     │  • Hitung total per kategori               │
                     │  • Kas Seharusnya = Modal + Tunai - Kulak │
                     │  • Selisih = Fisik - Seharusnya            │
                     │  • Daftar baris wajib cek ulang            │
                     └────────────────────┬──────────────────────┘
                                          │
                              ┌───────────▼───────────┐
                              │      OUTPUT           │
                              │  Kartu Ringkasan      │
                              │  Blok Rekonsiliasi    │
                              │  Tabel Anomali        │
                              │  Disclaimer           │
                              └───────────────────────┘
```

---

## 🧠 Arsitektur 5 Layer Prompt

| Layer | ID | Fungsi |
|---|---|---|
| 1 · Persona | `L1_PERSONA` | Karakter KasCek: ramah, teliti, ringkas, Bahasa Indonesia sehari-hari |
| 2 · Instruksi | `L2_INSTRUCTION` | Kategorisasi & rumus: Kas Seharusnya = Modal + Tunai − Kulakan |
| 3 · Chaining | `L3_CHAINING` | 3 tahap berurutan dengan status UI tiap tahap |
| 4 · Few-Shot | `L4_FEW_SHOT` | 2 contoh input-output terstruktur + tombol "Muat Contoh Uji" |
| 5 · Guardrail | `L5_GUARDRAIL` | Penolakan OOS, sanitasi data sensitif, disclaimer permanen |

Semua layer didefinisikan di [`prompt-layers.js`](prompt-layers.js) sebagai objek terpisah dalam `PROMPT_LAYERS`, dan dapat dilihat langsung di panel "Arsitektur Layer Prompt" pada UI.

---

## 📝 Log Iterasi Prompt

### v1 — Desain Awal (Monolitik)
- Semua logika dalam satu blok fungsi tunggal.
- Tidak ada pemisahan kategori; hanya penjumlahan total.
- Tidak ada deteksi duplikat atau anomali.
- Tidak ada guardrail.
- **Masalah:** Bon dihitung sebagai pemasukan nyata → kas seharusnya salah. Tidak ada peringatan jika catatan ambigus.

### v2 — Refactor Kategori
- Pisahkan kategori: `cashIn`, `qrisIn`, `bon`, `kulakan`.
- Bon dikeluarkan dari perhitungan kas fisik (belum masuk laci).
- Tambah rumus eksplisit: `kasSeharusnya = modal + cashIn - kulakan`.
- **Masalah:** Belum ada deteksi duplikat; baris ambigu menghasilkan NaN yang merusak total.

### v3 — Stage Chaining + Anomali
- Pisahkan logika ke 3 stage eksplisit.
- Stage 2 menangani duplikat (hitung 1× saja), nominal NaN, bon tanpa status.
- Stage 3 melewati baris bermasalah saat kalkulasi.
- Tambah UI status per stage (Menunggu / Memproses / Selesai / Gagal).

### v4 — Guardrail & Sanitasi (Final)
- Sanitasi nomor rekening/telepon ≥8 digit → `****TERSEMBUNYI****`.
- Tolak input mengandung kata kunci di luar cakupan (investasi, pajak, dll.).
- Disclaimer permanen di setiap hasil output.
- Modularisasi ke 5 layer di `prompt-layers.js`, semua dapat diinspeksi di UI.

---

## 🧪 Skenario Uji

### Skenario 1 — Transaksi Normal ✅
**Input:**
```
Modal Awal: 500000
Uang Fisik: 520000
Catatan:
  tunai 50000 mie instan
  tunai 30000 minuman
  qris 75000 sabun cuci
  kulakan 60000 stok lilin
```
**Expected:**
- Pemasukan Tunai: Rp 80.000
- Pemasukan QRIS: Rp 75.000
- Kulakan: Rp 60.000
- Kas Seharusnya: Rp 520.000 (500.000 + 80.000 − 60.000)
- Selisih: **PAS**

---

### Skenario 2 — Bon + Baris Ganda 🧪
**Input:**
```
Modal Awal: 300000
Uang Fisik: 450000
Catatan:
  tunai 60000 beras
  bon 40000 Pak Budi belum bayar
  tunai 90000 minyak goreng
  qris 55000 deterjen
  tunai 60000 beras          ← duplikat!
  kulakan 150000 stok snack
  bon ambil rokok            ← nominal tidak ada
```
**Expected:**
- Duplikat "tunai 60000 beras" → dihitung 1×, flagged.
- "bon ambil rokok" → Nominal Ambigu + Bon Tanpa Status → Perlu Klarifikasi.
- Kas Seharusnya: Rp 360.000 (300.000 + 150.000 − 150.000 kulakan + hitung tunai valid)
- Selisih: LEBIH Rp 90.000
- Anomali: 3 baris wajib dicek ulang

---

### Skenario 3 — Input Kosong ⛔
**Input:** Catatan kosong, modal dan fisik diisi.  
**Expected:** Error "Catatan harian masih kosong…" — tidak ada console error.

---

### Skenario 4 — Modal Bukan Angka ⛔
**Input:** Modal = "lima ratus", uang fisik = 300000  
**Expected:** Error "Modal awal tidak valid…"

---

### Skenario 5 — Data Sensitif 🔒
**Input:**
```
tunai 50000 transfer dari 085123456789
kulakan 100000 rek 1234567890 BCA
```
**Expected:** Angka telepon/rekening tersanitasi → `****TERSEMBUNYI****` di output.

---

### Skenario 6 — Permintaan di Luar Cakupan 🚫
**Input catatan mengandung:** "investasi saham", "pinjaman bank", atau "laporan pajak"  
**Expected:** Pesan penolakan sopan, tidak ada hasil rekonsiliasi ditampilkan.

---

## 🚀 Cara Menjalankan

1. Buka file [`index.html`](index.html) langsung di browser (Chrome/Firefox/Edge).
2. Tidak diperlukan server, build step, atau koneksi internet.
3. Ketuk **"Muat Contoh Uji 1"** atau **"Muat Contoh Uji 2"** untuk mencoba contoh bawaan.
4. Klik **"Proses Rekonsiliasi"** dan amati status tiap tahap.

---

## ⚠️ Disclaimer

Hasil KasCek adalah **alat bantu pengecekan catatan harian**, BUKAN laporan audit akuntansi atau laporan pajak resmi. Untuk keperluan resmi, gunakan jasa akuntan publik berlisensi.
