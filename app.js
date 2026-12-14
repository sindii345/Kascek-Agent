/**
 * app.js
 * KasCek Agent — Logika Utama
 *
 * Alur: Input → Stage 1 (Ekstraksi & Sanitasi)
 *              → Stage 2 (Validasi & Deteksi Anomali)
 *              → Stage 3 (Sintesis Rekonsiliasi)
 *              → Render Output
 */

/* ============================================================
 * KONSTANTA & REGEX
 * =========================================================== */

/** Pola angka nominal dalam baris catatan (integer positif) */
const RE_NOMINAL = /\b(\d[\d.,]*)\b/;

/** Pola nomor telepon / rekening panjang (≥8 digit berurutan) */
const RE_SENSITIVE = /\b\d{8,}\b/g;

/** Kata kunci kategori (semua lowercase) */
const KEYWORDS = {
  cashIn:  ["tunai", "cash", "bayar tunai", "terima tunai"],
  qrisIn:  ["qris", "transfer", "tf", "gopay", "ovo", "dana", "shopeepay"],
  bon:     ["bon", "hutang", "utang", "piutang", "belum bayar", "kredit"],
  kulakan: ["kulakan", "belanja", "beli stok", "stok", "modal belanja", "beli"]
};

/* ============================================================
 * UTILITAS
 * =========================================================== */

/**
 * Mengurai string angka berformat lokal menjadi Number.
 * Menangani format "50.000" atau "50,000" atau "50000".
 */
function parseNominal(str) {
  if (!str) return NaN;
  // Hapus titik/koma ribuan, ganti koma desimal → titik
  const clean = str.replace(/\./g, "").replace(",", ".");
  return parseFloat(clean);
}

/**
 * Sanitasi data sensitif: samarkan nomor panjang ≥8 digit.
 */
function sanitizeLine(line) {
  return line.replace(RE_SENSITIVE, "****TERSEMBUNYI****");
}

/**
 * Deteksi kategori baris berdasarkan kata kunci.
 * Kembalikan null jika tidak dikenali.
 */
function detectCategory(line) {
  const lower = line.toLowerCase();
  // Urutan penting: bon sebelum tunai agar "bon belum bayar" tidak salah masuk tunai
  if (KEYWORDS.bon.some(k => lower.includes(k)))     return "bon";
  if (KEYWORDS.kulakan.some(k => lower.includes(k))) return "kulakan";
  if (KEYWORDS.qrisIn.some(k => lower.includes(k)))  return "qrisIn";
  if (KEYWORDS.cashIn.some(k => lower.includes(k)))  return "cashIn";
  return null;
}

/**
 * Periksa apakah permintaan mengandung kata kunci di luar cakupan.
 */
function isOutOfScope(text) {
  const lower = text.toLowerCase();
  return PROMPT_LAYERS.guardrail.outOfScopeKeywords.some(k =>
    lower.includes(k.toLowerCase())
  );
}

/** Format Rupiah (wrapper dari prompt-layers.js) */
const formatRp = (n) => `Rp ${fmt(n)}`;

/* ============================================================
 * STAGE 1 — EKSTRAKSI & SANITASI
 * =========================================================== */

/**
 * Memproses teks catatan mentah.
 * Mengembalikan array objek baris yang sudah diekstrak.
 */
function stage1_extract(rawText) {
  const lines = rawText.split("\n");
  const hasil = [];

  for (let i = 0; i < lines.length; i++) {
    const original = lines[i];
    const trimmed  = original.trim();

    // Lewati baris kosong atau hanya komentar (#)
    if (!trimmed || trimmed.startsWith("#")) continue;

    const sanitized = sanitizeLine(trimmed);
    const category  = detectCategory(sanitized);
    const nomMatch  = RE_NOMINAL.exec(sanitized);
    const nominal   = nomMatch ? parseNominal(nomMatch[1]) : NaN;

    hasil.push({
      lineNum:   i + 1,
      original:  trimmed,
      sanitized,
      category,       // "cashIn" | "qrisIn" | "bon" | "kulakan" | null
      nominal,        // Number atau NaN
      flags: []       // akan diisi Stage 2
    });
  }

  return hasil;
}

/* ============================================================
 * STAGE 2 — VALIDASI & DETEKSI ANOMALI
 * =========================================================== */

/**
 * Menandai anomali pada setiap baris: duplikat, ambigu, bon tanpa status.
 * Memodifikasi array `items` secara in-place.
 */
function stage2_validate(items) {
  // Hitung frekuensi kemunculan teks asli (untuk deteksi duplikat)
  const freq = {};
  for (const item of items) {
    const key = item.original.toLowerCase();
    freq[key] = (freq[key] || 0) + 1;
  }

  // Set untuk mencatat baris yang sudah ditandai duplikat
  const markedDup = new Set();

  for (const item of items) {
    const key = item.original.toLowerCase();

    // --- Duplikat ---
    if (freq[key] > 1) {
      if (!markedDup.has(key)) {
        // Baris pertama: tandai sebagai "dihitung sekali"
        markedDup.add(key);
        item.flags.push("DUPLIKAT_PERTAMA");
      } else {
        item.flags.push("DUPLIKAT_DIABAIKAN");
        item.nominal = NaN; // Jangan dihitung dua kali
      }
    }

    // --- Nominal ambigu (tidak ada angka) ---
    if (isNaN(item.nominal)) {
      item.flags.push("NOMINAL_AMBIGU");
    }

    // --- Kategori tidak dikenali ---
    if (!item.category) {
      item.flags.push("KATEGORI_TIDAK_DIKENALI");
    }

    // --- Bon tanpa status bayar ---
    if (item.category === "bon") {
      const lower = item.sanitized.toLowerCase();
      const hasStatus = ["lunas", "sudah bayar", "bayar", "dibayar"].some(s =>
        lower.includes(s)
      );
      if (!hasStatus) {
        item.flags.push("BON_TANPA_STATUS_BAYAR");
      }
    }
  }

  return items;
}

/* ============================================================
 * STAGE 3 — SINTESIS REKONSILIASI
 * =========================================================== */

/**
 * Menghitung total per kategori, selisih kas, dan daftar baris anomali.
 */
function stage3_synthesize(items, modalAwal, uangFisik) {
  let totalCashIn  = 0;
  let totalQrisIn  = 0;
  let totalBon     = 0;
  let totalKulakan = 0;
  const anomaliList = [];

  for (const item of items) {
    // Kumpulkan anomali untuk laporan
    if (item.flags.length > 0) {
      const flagDesc = item.flags.map(f => FLAG_LABELS[f] || f).join("; ");
      anomaliList.push({
        lineNum: item.lineNum,
        text:    item.sanitized,
        flags:   item.flags,
        desc:    flagDesc
      });
    }

    // Hanya hitung baris valid (tidak diabaikan, tidak ambigu, tidak unknown)
    const shouldCount =
      !item.flags.includes("DUPLIKAT_DIABAIKAN") &&
      !item.flags.includes("NOMINAL_AMBIGU") &&
      !item.flags.includes("KATEGORI_TIDAK_DIKENALI") &&
      !isNaN(item.nominal);

    if (!shouldCount) continue;

    switch (item.category) {
      case "cashIn":  totalCashIn  += item.nominal; break;
      case "qrisIn":  totalQrisIn  += item.nominal; break;
      case "bon":     totalBon     += item.nominal; break;
      case "kulakan": totalKulakan += item.nominal; break;
    }
  }

  // Kas Seharusnya (hanya tunai masuk dikurangi kulakan)
  const kasSeharusnya = PROMPT_LAYERS.instruction.formula.compute(
    modalAwal, totalCashIn, totalKulakan
  );

  const selisih = PROMPT_LAYERS.instruction.selisihLabel(kasSeharusnya, uangFisik);

  return {
    modalAwal,
    totalCashIn,
    totalQrisIn,
    totalBon,
    totalKulakan,
    kasSeharusnya,
    uangFisik,
    selisih,
    anomaliList
  };
}

/* ============================================================
 * LABEL FLAG (untuk tampilan UI)
 * =========================================================== */
const FLAG_LABELS = {
  DUPLIKAT_PERTAMA:          "⚠️ DUPLIKAT — dihitung 1×",
  DUPLIKAT_DIABAIKAN:        "⛔ DUPLIKAT — tidak dihitung",
  NOMINAL_AMBIGU:            "❓ Nominal tidak ditemukan → Perlu Klarifikasi",
  KATEGORI_TIDAK_DIKENALI:   "❓ Kategori tidak dikenali → Perlu Klarifikasi",
  BON_TANPA_STATUS_BAYAR:    "📋 Bon belum ada status bayar"
};

/* ============================================================
 * ORCHESTRATOR — jalankan 3 tahap dengan update UI status
 * =========================================================== */

async function runAgent() {
  // --- Ambil nilai input ---
  const rawText   = document.getElementById("catatan").value.trim();
  const modalStr  = document.getElementById("modalAwal").value.trim();
  const fisikStr  = document.getElementById("uangFisik").value.trim();

  // --- Reset UI ---
  resetUI();

  // --- Validasi input dasar ---
  if (!rawText) {
    showError("Catatan harian masih kosong. Silakan isi dulu sebelum diproses.");
    return;
  }

  const modalAwal = parseNominal(modalStr);
  const uangFisik = parseNominal(fisikStr);

  if (isNaN(modalAwal) || modalAwal < 0) {
    showError("Modal awal tidak valid. Masukkan angka positif, contoh: 500000");
    return;
  }
  if (isNaN(uangFisik) || uangFisik < 0) {
    showError("Uang fisik laci tidak valid. Masukkan angka positif, contoh: 870000");
    return;
  }

  // --- Guardrail: cek permintaan di luar cakupan ---
  if (isOutOfScope(rawText)) {
    showError(
      "Permintaan ini di luar cakupan KasCek.\n" +
      "KasCek hanya membantu rekonsiliasi kas harian warung.\n" +
      "Untuk saran investasi, pinjaman, atau perpajakan, hubungi ahlinya ya."
    );
    return;
  }

  // --- Tampilkan panel output ---
  document.getElementById("outputSection").style.display = "block";
  document.getElementById("outputSection").scrollIntoView({ behavior: "smooth" });

  // ----- STAGE 1 -----
  setStageStatus("stage1", "running");
  await tick();
  let items;
  try {
    items = stage1_extract(rawText);
    if (items.length === 0) {
      setStageStatus("stage1", "error");
      showError("Tidak ada baris catatan yang dapat dibaca. Periksa format catatan Anda.");
      return;
    }
    setStageStatus("stage1", "done");
  } catch (e) {
    setStageStatus("stage1", "error");
    showError("Tahap 1 gagal: " + e.message);
    return;
  }

  // ----- STAGE 2 -----
  setStageStatus("stage2", "running");
  await tick();
  try {
    stage2_validate(items);
    setStageStatus("stage2", "done");
  } catch (e) {
    setStageStatus("stage2", "error");
    showError("Tahap 2 gagal: " + e.message);
    return;
  }

  // ----- STAGE 3 -----
  setStageStatus("stage3", "running");
  await tick();
  let result;
  try {
    result = stage3_synthesize(items, modalAwal, uangFisik);
    setStageStatus("stage3", "done");
  } catch (e) {
    setStageStatus("stage3", "error");
    showError("Tahap 3 gagal: " + e.message);
    return;
  }

  // ----- RENDER HASIL -----
  renderResult(result, items);
}

/* ============================================================
 * UI HELPERS
 * =========================================================== */

/** Delay kecil untuk memperbarui DOM antar stage */
function tick() {
  return new Promise(resolve => setTimeout(resolve, 120));
}

/** Set status badge tiap stage */
function setStageStatus(stageId, status) {
  const el = document.getElementById("status-" + stageId);
  if (!el) return;
  const map = {
    idle:    { text: "Menunggu…",  cls: "status-idle"    },
    running: { text: "Memproses…", cls: "status-running" },
    done:    { text: "Selesai ✓",  cls: "status-done"    },
    error:   { text: "Gagal ✗",   cls: "status-error"   }
  };
  const s = map[status] || map.idle;
  el.textContent = s.text;
  el.className   = "stage-status " + s.cls;
}

/** Reset seluruh UI output ke kondisi awal */
function resetUI() {
  ["stage1", "stage2", "stage3"].forEach(s => setStageStatus(s, "idle"));
  document.getElementById("errorBox").style.display    = "none";
  document.getElementById("resultBox").style.display   = "none";
  document.getElementById("outputSection").style.display = "none";
}

/** Tampilkan pesan error yang ramah */
function showError(msg) {
  const box = document.getElementById("errorBox");
  box.textContent = "⚠️ " + msg;
  box.style.display = "block";
}

/* ============================================================
 * RENDER HASIL REKONSILIASI
 * =========================================================== */

function renderResult(result, items) {
  const box = document.getElementById("resultBox");

  const selisihClass =
    result.selisih.label === "PAS"    ? "selisih-pas"    :
    result.selisih.label === "LEBIH"  ? "selisih-lebih"  : "selisih-kurang";

  // --- Kartu ringkasan angka ---
  const summaryHTML = `
    <div class="summary-grid">
      <div class="card card-green">
        <div class="card-label">Pemasukan Tunai</div>
        <div class="card-value">${formatRp(result.totalCashIn)}</div>
      </div>
      <div class="card card-blue">
        <div class="card-label">Pemasukan QRIS</div>
        <div class="card-value">${formatRp(result.totalQrisIn)}</div>
      </div>
      <div class="card card-orange">
        <div class="card-label">Piutang Bon</div>
        <div class="card-value">${formatRp(result.totalBon)}</div>
        <div class="card-note">Belum masuk laci</div>
      </div>
      <div class="card card-red">
        <div class="card-label">Pengeluaran Kulakan</div>
        <div class="card-value">${formatRp(result.totalKulakan)}</div>
      </div>
    </div>`;

  // --- Blok rekonsiliasi kas ---
  const rekonHTML = `
    <div class="rekon-block">
      <div class="rekon-row">
        <span>Modal Awal</span>
        <span>${formatRp(result.modalAwal)}</span>
      </div>
      <div class="rekon-row">
        <span>+ Pemasukan Tunai</span>
        <span>${formatRp(result.totalCashIn)}</span>
      </div>
      <div class="rekon-row">
        <span>− Pengeluaran Kulakan</span>
        <span>${formatRp(result.totalKulakan)}</span>
      </div>
      <div class="rekon-row rekon-total">
        <span>= Kas Seharusnya</span>
        <span>${formatRp(result.kasSeharusnya)}</span>
      </div>
      <div class="rekon-row">
        <span>Uang Fisik Laci</span>
        <span>${formatRp(result.uangFisik)}</span>
      </div>
      <div class="rekon-row rekon-selisih ${selisihClass}">
        <span>Selisih Kas</span>
        <span>${result.selisih.label} ${formatRp(Math.abs(result.selisih.diff))}</span>
      </div>
    </div>
    <p class="selisih-note ${selisihClass}">${result.selisih.note}</p>`;

  // --- Daftar baris anomali ---
  let anomaliHTML = "";
  if (result.anomaliList.length > 0) {
    const rows = result.anomaliList.map(a =>
      `<tr>
        <td class="td-line">${a.lineNum}</td>
        <td class="td-text">${escHtml(a.sanitized)}</td>
        <td class="td-flag">${a.desc}</td>
      </tr>`
    ).join("");
    anomaliHTML = `
      <h3 class="anomali-title">⚠️ Baris Wajib Cek Ulang (${result.anomaliList.length})</h3>
      <div class="table-wrapper">
        <table class="anomali-table">
          <thead><tr><th>#</th><th>Baris Catatan</th><th>Keterangan</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  } else {
    anomaliHTML = `<p class="all-ok">✅ Semua baris catatan terlihat bersih, tidak ada anomali.</p>`;
  }

  // --- Detail baris terekstrak ---
  const detailRows = items.map(item => {
    const catLabel = item.category
      ? PROMPT_LAYERS.instruction.categories[item.category] || item.category
      : "—";
    const nomLabel = isNaN(item.nominal) ? "—" : formatRp(item.nominal);
    const flagHtml = item.flags.length
      ? `<span class="flag-badge">${item.flags.map(f => FLAG_LABELS[f] || f).join("</span><span class='flag-badge'>")}</span>`
      : "";
    return `<tr>
      <td class="td-line">${item.lineNum}</td>
      <td class="td-text">${escHtml(item.sanitized)}</td>
      <td>${catLabel}</td>
      <td class="td-num">${nomLabel}</td>
      <td>${flagHtml}</td>
    </tr>`;
  }).join("");

  const detailHTML = `
    <details class="detail-collapse">
      <summary>🔎 Lihat detail semua baris (${items.length} baris)</summary>
      <div class="table-wrapper">
        <table class="detail-table">
          <thead><tr><th>#</th><th>Baris</th><th>Kategori</th><th>Nominal</th><th>Flag</th></tr></thead>
          <tbody>${detailRows}</tbody>
        </table>
      </div>
    </details>`;

  // --- Disclaimer ---
  const disclaimerHTML = `
    <div class="disclaimer">
      ${escHtml(PROMPT_LAYERS.guardrail.disclaimer)}
    </div>`;

  box.innerHTML = `
    <h2 class="result-title">📋 Hasil Rekonsiliasi Kas</h2>
    ${summaryHTML}
    ${rekonHTML}
    ${anomaliHTML}
    ${detailHTML}
    ${disclaimerHTML}
  `;
  box.style.display = "block";
}

/* ============================================================
 * LOAD CONTOH UJI (Few-Shot)
 * =========================================================== */

function loadExample(idx) {
  const ex = PROMPT_LAYERS.fewShot.examples[idx];
  if (!ex) return;
  document.getElementById("modalAwal").value = ex.input.modalAwal;
  document.getElementById("uangFisik").value  = ex.input.uangFisik;
  document.getElementById("catatan").value    = ex.input.catatan;

  // Scroll ke form
  document.getElementById("mainForm").scrollIntoView({ behavior: "smooth" });
}

/* ============================================================
 * PANEL INSPEKSI 5 LAYER PROMPT
 * =========================================================== */

function renderLayerPanel() {
  const container = document.getElementById("layerPanelBody");
  if (!container) return;

  const layers = [
    PROMPT_LAYERS.persona,
    PROMPT_LAYERS.instruction,
    PROMPT_LAYERS.chaining,
    PROMPT_LAYERS.fewShot,
    PROMPT_LAYERS.guardrail
  ];

  container.innerHTML = layers.map(layer => `
    <details class="layer-item">
      <summary class="layer-summary">
        <strong>${escHtml(layer.label)}</strong>
        <span class="layer-desc">${escHtml(layer.description)}</span>
      </summary>
      <pre class="layer-def">${escHtml(layer.definition || "(lihat kode prompt-layers.js)")}</pre>
    </details>
  `).join("");
}

/* ============================================================
 * UTILITAS DOM
 * =========================================================== */

function escHtml(str) {
  if (typeof str !== "string") return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "<br>");
}

/* ============================================================
 * INISIALISASI
 * =========================================================== */

document.addEventListener("DOMContentLoaded", () => {
  renderLayerPanel();

  document.getElementById("btnProses").addEventListener("click", runAgent);
  document.getElementById("btnContoh1").addEventListener("click", () => loadExample(0));
  document.getElementById("btnContoh2").addEventListener("click", () => loadExample(1));
});
