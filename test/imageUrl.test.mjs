// Uji helper foto lewat CDN Vercel (src/imageUrl.js) — tanpa jaringan/DOM.
// Jalankan: node test/imageUrl.test.mjs
import { imgUrl, cardImg, cdnEnabled, swapOnError, IMG_W, IMG_Q } from '../src/imageUrl.js'
import { readFileSync } from 'node:fs'

let pass = 0, fail = 0
const ok = (label, cond) => { if (cond) { pass++; console.log('  ok   ' + label) } else { fail++; console.log('  FAIL ' + label) } }

const prefix = 'https://kaaxeqbocgylrqwxuurc.supabase.co/storage/v1/object/public/'
const full = prefix + 'unit-photos/xsr-155/abc-foto.webp'
const on = { enabled: true, prefix }
const off = { enabled: false, prefix }

console.log('--- imgUrl ---')
const u = imgUrl(full, 'card', on)
ok('foto Supabase → /_vercel/image', u.startsWith('/_vercel/image?url='))
ok('url di-encode utuh', decodeURIComponent(new URL(u, 'https://x').searchParams.get('url')) === full)
ok('lebar kartu 640, q 70', u.endsWith('&w=640&q=70'))
ok('detail 1080', imgUrl(full, 'detail', on).includes('&w=1080&'))
ok('jenis tak dikenal → kartu', imgUrl(full, 'aneh', on).includes('&w=640&'))
ok('CDN mati → URL asli', imgUrl(full, 'card', off) === full)
ok('URL bukan Storage Market → apa adanya', imgUrl('https://evil.example/x.jpg', 'card', on) === 'https://evil.example/x.jpg')
ok('blob: → apa adanya', imgUrl('blob:abc', 'card', on) === 'blob:abc')
ok('kosong → apa adanya', imgUrl('', 'card', on) === '' && imgUrl(null, 'card', on) === null)

console.log('\n--- cardImg ---')
const c1 = cardImg(full, on)
ok('CDN hidup: src CDN, cadangan foto asli', c1.src.startsWith('/_vercel/image') && c1.fallbackSrc === full)
const c2 = cardImg(full, off)
ok('CDN mati: src thumbnail, cadangan foto asli', c2.src === prefix + 'unit-photos/xsr-155/abc-foto.thumb.webp' && c2.fallbackSrc === full)

console.log('\n--- cdnEnabled ---')
ok('hanya build produksi', cdnEnabled({ PROD: true }) && !cdnEnabled({ PROD: false }) && !cdnEnabled({}))
ok('saklar VITE_IMAGE_CDN=off', !cdnEnabled({ PROD: true, VITE_IMAGE_CDN: 'off' }) && !cdnEnabled({ PROD: true, VITE_IMAGE_CDN: 'OFF' }))

console.log('\n--- swapOnError ---')
const el = { dataset: {}, src: 'cdn-1' }
const h = swapOnError('asli-1')
h({ currentTarget: el }); ok('gagal → tukar ke cadangan', el.src === 'asli-1')
el.src = 'asli-1-rusak'; h({ currentTarget: el }); ok('cadangan ikut gagal → tak loop', el.src === 'asli-1-rusak')
swapOnError('asli-2')({ currentTarget: el }); ok('foto lain di elemen sama tetap bisa jatuh ke cadangannya', el.src === 'asli-2')

console.log('\n--- cocok dengan vercel.json ---')
const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).images
ok('semua lebar diizinkan di vercel.json', Object.values(IMG_W).every((w) => cfg.sizes.includes(w)))
ok('semua kualitas diizinkan di vercel.json', Object.values(IMG_Q).every((q) => cfg.qualities.includes(q)))
const rp = cfg.remotePatterns[0]
ok('host Storage cocok remotePatterns', new RegExp(rp.hostname).test(new URL(full).hostname))
ok('path Storage cocok remotePatterns', new RegExp(rp.pathname).test(new URL(full).pathname))
ok('cache CDN ≥ 30 hari', cfg.minimumCacheTTL >= 30 * 86400)

console.log('\n' + pass + ' lulus, ' + fail + ' gagal')
process.exit(fail ? 1 : 0)
