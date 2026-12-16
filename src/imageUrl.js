// ============================================================
// Foto lewat CDN Vercel (Image Optimization) — penghemat EGRESS Supabase.
//
// Masalah: setiap foto etalase/detail diunduh LANGSUNG dari Supabase Storage,
// jadi setiap pengunjung = egress Supabase (kuota Free 5 GB/bulan). Foto lama
// 400-800 KB, foto dari sync Ops tak punya thumbnail, dan detail di desktop dulu
// memuat semua foto penuh sekaligus.
//
// Solusi: <img> memakai /_vercel/image?url=<foto Supabase>&w=<lebar>&q=<kualitas>.
// Vercel mengambil foto asli dari Supabase SEKALI, mengecilkannya ke lebar yang
// diminta (WebP), lalu menyimpannya di CDN sampai 31 hari (minimumCacheTTL di
// vercel.json). Pengunjung berikutnya dilayani CDN Vercel → Supabase tidak
// dihitung lagi. Daftar lebar & kualitas yang diizinkan ada di vercel.json
// ("images"); nilai di sini HARUS ada di daftar itu.
//
// Pengaman:
//  - Hanya URL publik Storage project Market yang dilewatkan CDN; URL lain
//    (data:, blob:, aset lokal) dikembalikan apa adanya.
//  - Di `vite dev` (tak ada /_vercel/image) → URL asli.
//  - Saklar darurat: set VITE_IMAGE_CDN=off di Vercel lalu redeploy → semua foto
//    kembali langsung dari Supabase (kartu tetap pakai thumbnail *.thumb.*).
//  - Bila CDN gagal (mis. kuota Hobby Vercel habis → 402), onError tiap <img>
//    menukar ke URL Supabase asli, jadi foto tidak pernah tampil rusak.
// ============================================================
import { thumbKey } from './photoUpload.js'

const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {}

// Lebar & kualitas yang diizinkan (cermin vercel.json → images.sizes / qualities).
export const IMG_W = { strip: 256, card: 640, detail: 1080, zoom: 1920 }
export const IMG_Q = { strip: 60, card: 70, detail: 75, zoom: 75 }

const STORAGE_PATH = '/storage/v1/object/public/'

// Host Storage yang boleh lewat CDN: dari VITE_SUPABASE_URL, cadangan project Market.
function storagePrefix() {
  const base = String(ENV.VITE_SUPABASE_URL || 'https://kaaxeqbocgylrqwxuurc.supabase.co').replace(/\/+$/, '')
  return base + STORAGE_PATH
}

export function cdnEnabled(env = ENV) {
  return !!env.PROD && String(env.VITE_IMAGE_CDN || '').toLowerCase() !== 'off'
}

// URL lewat CDN Vercel untuk satu foto Supabase. `kind` = strip | card | detail | zoom.
export function imgUrl(src, kind = 'card', { enabled = cdnEnabled(), prefix = storagePrefix() } = {}) {
  const s = String(src || '')
  if (!enabled || !s || !s.startsWith(prefix)) return src
  const w = IMG_W[kind] || IMG_W.card
  const q = IMG_Q[kind] || IMG_Q.card
  return '/_vercel/image?url=' + encodeURIComponent(s) + '&w=' + w + '&q=' + q
}

// Sumber gambar untuk kartu/daftar: { src, fallbackSrc }.
//  - CDN hidup  → versi 640px dari CDN, cadangan foto asli.
//  - CDN mati   → thumbnail *.thumb.* (kalau ada), cadangan foto asli.
export function cardImg(full, opts) {
  if (!full) return { src: full, fallbackSrc: full }
  const viaCdn = imgUrl(full, 'card', opts)
  return { src: viaCdn !== full ? viaCdn : thumbKey(full), fallbackSrc: full }
}

// onError untuk <img> biasa: tukar ke URL cadangan. Dicatat PER URL cadangan,
// jadi elemen yang sama (src berganti foto) tetap bisa jatuh ke cadangan baru,
// tapi cadangan yang ikut gagal tidak memicu loop.
export function swapOnError(fallback) {
  return (e) => {
    const el = e.currentTarget
    if (!el || !fallback || el.dataset.fellBack === fallback) return
    el.dataset.fellBack = fallback
    el.src = fallback
  }
}
