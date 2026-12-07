-- ============================================================
-- 0023 — Kode stok Motorell Ops (MG001, MG002, …) di listing Market.
-- Diisi oleh fungsi ops-sync (kiriman listing dan event status). Internal untuk tim: JANGAN ditampilkan ke pembeli.
-- Jalankan SEBELUM deploy ulang ops-sync.
-- Rollback: drop index if exists listings_kode_stok_uq; alter table public.listings drop column if exists kode_stok;
-- ============================================================
alter table public.listings add column if not exists kode_stok text;
do $$ begin
  alter table public.listings add constraint listings_kode_stok_format check (kode_stok is null or kode_stok ~ '^MG[0-9]{3,}$');
exception when duplicate_object then null; end $$;
create unique index if not exists listings_kode_stok_uq on public.listings (kode_stok) where kode_stok is not null;
