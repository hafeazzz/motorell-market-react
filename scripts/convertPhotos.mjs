// ============================================================
// scripts/convertPhotos.mjs — perkecil foto LAMA tanpa menimpa apa pun.
//
// Beda dengan optimizeStorage.mjs (yang menimpa file di tempat), skrip ini:
//   - TIDAK menghapus dan TIDAK menimpa foto asli. Foto kecil diunggah sebagai
//     file BARU di sebelahnya:
//        .../1784106109380-7.jpg  →  .../1784106109380-7.opt.webp        (≤1280px)
//                                    .../1784106109380-7.opt.thumb.webp  (≤480px)
//   - Hanya foto yang DIPAKAI listing / titip jual dan lebih besar dari --min-kb.
//   - Database baru diubah di langkah terpisah (--update-db), dan hanya untuk
//     foto yang file barunya sudah dicek ada & ukurannya cocok.
//   - Sebelum mengubah database, isi kolom photos yang lama disimpan ke file
//     cadangan, jadi bisa dikembalikan dengan --revert.
//
// Langkah (urut):
//   1) node scripts/convertPhotos.mjs                 # lihat rencana saja
//   2) node scripts/convertPhotos.mjs --apply         # buat & unggah file baru
//   3) cek beberapa foto .opt.webp di browser (link ada di convert-photos-map.json)
//   4) node scripts/convertPhotos.mjs --update-db     # arahkan listing ke file baru
//   (batal) node scripts/convertPhotos.mjs --revert convert-photos-db-backup-<waktu>.json
//
// Opsi: --min-kb 250 (default)   --limit 5 (uji beberapa foto dulu)
//
// PRASYARAT (sekali):  npm ci   lalu   npm i --no-save sharp
// KREDENSIAL (JANGAN commit — repo ini publik). PowerShell (Windows):
//   $env:SUPABASE_URL="https://kaaxeqbocgylrqwxuurc.supabase.co"
//   $env:SUPABASE_SERVICE_ROLE_KEY="<service_role dari Dashboard → Settings → API>"
// bash/macOS:  export SUPABASE_URL=...   export SUPABASE_SERVICE_ROLE_KEY=...
//
// Catatan egress: langkah --apply mengunduh tiap foto besar sekali (total
// ±150-200 MB untuk data sekarang). Itu sekali saja; setelahnya pengunjung
// memuat versi kecil.
// ============================================================
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const args = process.argv.slice(2)
const flag = (n) => args.includes(n)
const opt = (n, d) => { const i = args.indexOf(n); return i > -1 && args[i + 1] ? args[i + 1] : d }

const APPLY = flag('--apply')
const UPDATE_DB = flag('--update-db')
const REVERT = opt('--revert', null)
const MIN_KB = Number(opt('--min-kb', 250))
const LIMIT = Number(opt('--limit', Infinity)) || Infinity
const MAP_FILE = 'convert-photos-map.json'

const FULL_MAX = 1280, THUMB_MAX = 480, FULL_Q = 75, THUMB_Q = 65, CACHE = '31536000'
const BUCKETS = ['unit-photos', 'titip-jual-photos']
const TABLES = [
  { table: 'listings', select: 'id,title,photos' },
  { table: 'titip_jual_units', select: 'id,merek,model,photos' },
]

const URL_ = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!URL_ || !KEY) {
  console.error('✗ Set SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY dulu (lihat bagian atas file ini).')
  process.exit(1)
}
const PUBLIC = URL_ + '/storage/v1/object/public/'
const sb = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } })

const kb = (b) => Math.round(b / 1024) + ' KB'
const mb = (b) => (b / 1048576).toFixed(1) + ' MB'
const isOpt = (u) => /\.opt(\.thumb)?\.webp$/i.test(u)
const optKey = (key) => key.replace(/\.[a-z0-9]+$/i, '') + '.opt.webp'
const optThumbKey = (key) => key.replace(/\.[a-z0-9]+$/i, '') + '.opt.thumb.webp'

// URL publik → { bucket, key } bila foto ini milik Storage Market; selain itu null.
function parse(url) {
  const s = String(url || '').split('?')[0]
  if (!s.startsWith(PUBLIC)) return null
  const rest = s.slice(PUBLIC.length)
  const bucket = rest.split('/')[0]
  if (!BUCKETS.includes(bucket)) return null
  return { bucket, key: decodeURIComponent(rest.slice(bucket.length + 1)) }
}
const publicUrl = (bucket, key) => PUBLIC + bucket + '/' + key.split('/').map(encodeURIComponent).join('/')

// Ukuran file lewat HEAD (tanpa mengunduh isinya).
async function headSize(url) {
  const r = await fetch(url, { method: 'HEAD' })
  if (!r.ok) return { ok: false, status: r.status }
  return { ok: true, size: Number(r.headers.get('content-length') || 0), type: r.headers.get('content-type') || '' }
}

async function loadRows() {
  const out = []
  for (const t of TABLES) {
    const { data, error } = await sb.from(t.table).select(t.select)
    if (error) throw new Error(t.table + ': ' + error.message)
    for (const row of data || []) out.push({ table: t.table, row })
  }
  return out
}

function loadMap() {
  return existsSync(MAP_FILE) ? JSON.parse(readFileSync(MAP_FILE, 'utf8')) : {}
}

// ---------- langkah 1 & 2: rencana / buat file baru ----------
async function convert() {
  let sharp = null
  if (APPLY) {
    try { sharp = (await import('sharp')).default }
    catch { console.error('✗ Butuh "sharp". Jalankan:  npm i --no-save sharp'); process.exit(1) }
  }
  const rows = await loadRows()
  const urls = new Set()
  for (const { row } of rows) for (const u of row.photos || []) if (parse(u) && !isOpt(u)) urls.add(String(u).split('?')[0])
  console.log(`Foto dipakai di listing + titip jual: ${urls.size}`)

  const map = loadMap()
  let todo = 0, before = 0, after = 0, skipped = 0, failed = 0
  for (const url of urls) {
    if (todo >= LIMIT) break
    if (map[url]?.verified) { skipped++; continue }
    const head = await headSize(url)
    if (!head.ok) { console.log(`  ! ${url} tidak bisa dibuka (HTTP ${head.status}), dilewati`); failed++; continue }
    if (head.size < MIN_KB * 1024) { skipped++; continue }
    todo++
    const { bucket, key } = parse(url)
    if (!APPLY) { console.log(`  • ${kb(head.size).padStart(8)}  ${bucket}/${key}`); before += head.size; continue }
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error('unduh gagal HTTP ' + res.status)
      const input = Buffer.from(await res.arrayBuffer())
      const full = await sharp(input).rotate().resize({ width: FULL_MAX, height: FULL_MAX, fit: 'inside', withoutEnlargement: true }).webp({ quality: FULL_Q }).toBuffer()
      const thumb = await sharp(input).rotate().resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside', withoutEnlargement: true }).webp({ quality: THUMB_Q }).toBuffer()
      if (full.length >= input.length) { console.log(`  = ${bucket}/${key} sudah kecil, dilewati`); skipped++; continue }
      const newKey = optKey(key), newThumb = optThumbKey(key)
      for (const [k, buf] of [[newKey, full], [newThumb, thumb]]) {
        // upsert:false → kalau nama itu sudah ada, tidak ditimpa.
        const { error } = await sb.storage.from(bucket).upload(k, buf, { contentType: 'image/webp', cacheControl: CACHE, upsert: false })
        if (error && !/exist|duplicate/i.test(error.message)) throw new Error('unggah ' + k + ': ' + error.message)
      }
      // Cek: file baru bisa dibuka publik, bertipe WebP, dan ukurannya sama.
      const newUrl = publicUrl(bucket, newKey)
      const chk = await headSize(newUrl), chkT = await headSize(publicUrl(bucket, newThumb))
      const verified = chk.ok && chkT.ok && chk.size === full.length && chkT.size === thumb.length && /webp/.test(chk.type)
      map[url] = { newUrl, oldSize: input.length, newSize: full.length, thumbSize: thumb.length, verified }
      writeFileSync(MAP_FILE, JSON.stringify(map, null, 2))
      before += input.length; after += full.length
      console.log(`  ${verified ? '✓' : '✗ CEK GAGAL'} ${kb(input.length).padStart(8)} → ${kb(full.length).padStart(7)}  ${bucket}/${key}`)
      if (!verified) failed++
    } catch (e) {
      failed++
      console.log(`  ✗ ${bucket}/${key}: ${e.message}`)
    }
  }
  console.log('')
  if (!APPLY) {
    console.log(`Rencana: ${todo} foto (${mb(before)}) akan dibuatkan versi kecil. ${skipped} sudah kecil/selesai.`)
    console.log('Belum ada yang diubah. Jalankan lagi dengan --apply untuk membuat file baru.')
  } else {
    console.log(`Selesai: ${todo - failed} foto, ${mb(before)} → ${mb(after)}. Dilewati ${skipped}, gagal ${failed}.`)
    console.log(`Daftar ada di ${MAP_FILE}. Database BELUM diubah.`)
    console.log('Cek beberapa newUrl di browser, lalu jalankan:  node scripts/convertPhotos.mjs --update-db')
  }
}

// ---------- langkah 4: arahkan database ke file baru ----------
async function updateDb() {
  const map = loadMap()
  const ready = Object.entries(map).filter(([, m]) => m.verified)
  if (!ready.length) { console.log(`Belum ada foto terverifikasi di ${MAP_FILE}. Jalankan --apply dulu.`); return }
  // Cek ulang tiap file baru tepat sebelum dipakai.
  const ok = new Map()
  for (const [oldUrl, m] of ready) {
    const h = await headSize(m.newUrl)
    if (h.ok && h.size === m.newSize) ok.set(oldUrl, m.newUrl)
    else console.log(`  ! ${m.newUrl} tidak lagi cocok, foto lama tetap dipakai`)
  }
  const rows = await loadRows()
  const backup = [], ts = new Date().toISOString().replace(/[:.]/g, '-')
  const backupFile = `convert-photos-db-backup-${ts}.json`
  let changedRows = 0, changedPhotos = 0
  for (const { table, row } of rows) {
    const photos = row.photos || []
    const next = photos.map((u) => ok.get(String(u).split('?')[0]) || u)
    const n = next.filter((u, i) => u !== photos[i]).length
    if (!n) continue
    backup.push({ table, id: row.id, photos })
    writeFileSync(backupFile, JSON.stringify(backup, null, 2)) // simpan dulu, baru ubah
    const { error } = await sb.from(table).update({ photos: next }).eq('id', row.id)
    if (error) { console.log(`  ✗ ${table} ${row.id}: ${error.message}`); backup.pop(); writeFileSync(backupFile, JSON.stringify(backup, null, 2)); continue }
    changedRows++; changedPhotos += n
    console.log(`  ✓ ${table} ${row.title || [row.merek, row.model].filter(Boolean).join(' ') || row.id}: ${n} foto`)
  }
  console.log(`\nSelesai: ${changedPhotos} foto di ${changedRows} baris diarahkan ke versi kecil.`)
  if (changedRows) console.log(`Isi lama disimpan di ${backupFile}. Untuk membatalkan:  node scripts/convertPhotos.mjs --revert ${backupFile}`)
  console.log('Foto asli tetap ada di Storage (tidak dihapus).')
}

// ---------- batal: kembalikan kolom photos dari file cadangan ----------
async function revert(file) {
  const backup = JSON.parse(readFileSync(file, 'utf8'))
  for (const b of backup) {
    const { error } = await sb.from(b.table).update({ photos: b.photos }).eq('id', b.id)
    console.log(error ? `  ✗ ${b.table} ${b.id}: ${error.message}` : `  ✓ ${b.table} ${b.id} dikembalikan`)
  }
}

try {
  if (REVERT) await revert(REVERT)
  else if (UPDATE_DB) await updateDb()
  else await convert()
} catch (e) {
  console.error('✗ ' + e.message)
  process.exit(1)
}
