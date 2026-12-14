# Log Iterasi Prompt — KasCek Agent

## v1 (Draf Awal)
- Status: Generasi pertama
- Cakupan: Prompt 3 layer (Role & Context, Task & Requirements, Constraints & Output) dengan 5 layer logika agen terpisah.
- Temuan uji: Kata "transfer" pada baris pembayaran supplier berpotensi masuk kategori QRIS, dan baris duplikat identik perlu dipisahkan tegas dari hitungan tunai otomatis.

## v2 (Targeted Refinement)
- Layer yang direvisi: Layer 2 (Task & Requirements)
- Alasan revisi: Memisahkan pembayaran keluar ke supplier dari pemasukan QRIS serta mengecualikan nominal baris duplikat identik dari total kas tunai otomatis.
- Hasil setelah revisi: Baris transfer supplier tidak lagi dihitung sebagai pemasukan QRIS, dan baris duplikat tampil sebagai catatan pembanding terpisah tanpa error di konsol browser.