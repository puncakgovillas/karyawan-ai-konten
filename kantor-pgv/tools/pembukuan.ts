// Pintu ke aplikasi pembukuan.puncakgovillas.com buat Manajer PGV.
// Pakai: bun tools/pembukuan.ts ref
//        bun tools/pembukuan.ts ringkas <dari YYYY-MM-DD> <sampai YYYY-MM-DD> [villa]
//        bun tools/pembukuan.ts cek '<json>'
//        bun tools/pembukuan.ts simpan '<json dengan "ref">'
// Token dibaca dari env PGV_PEMBUKUAN_TOKEN (diisi sendiri oleh Yunus, jangan ditulis di file).
const BASE = "https://pembukuan.puncakgovillas.com";
const token = process.env.PGV_PEMBUKUAN_TOKEN;
if (!token) {
  console.error("PGV_PEMBUKUAN_TOKEN belum di-set di komputer ini.");
  process.exit(2);
}
const [cmd, ...args] = process.argv.slice(2);
const headers = { Authorization: `Bearer ${token}`, "content-type": "application/json" };

let res: Response;
if (cmd === "ref") {
  res = await fetch(`${BASE}/agent/ref`, { headers });
} else if (cmd === "ringkas") {
  const [dari, sampai, villa] = args;
  const q = new URLSearchParams({ dari, sampai, ...(villa ? { villa } : {}) });
  res = await fetch(`${BASE}/agent/ringkas?${q}`, { headers });
} else if (cmd === "cek" || cmd === "simpan") {
  const body = JSON.parse(args[0] ?? "{}");
  if (cmd === "simpan" && !body.ref) {
    console.error('Wajib ada "ref" unik, misal "tg-<message_id>".');
    process.exit(2);
  }
  res = await fetch(`${BASE}/agent/${cmd}`, { method: "POST", headers, body: JSON.stringify(body) });
} else {
  console.error("Perintah: ref | ringkas | cek | simpan");
  process.exit(2);
}
console.log(res.status, await res.text());
