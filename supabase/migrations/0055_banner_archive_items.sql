-- 0055 — A My Space banner can be any published archive photograph.
--
-- `profiles.my_space_banner_image` (0054) now also takes 'item:<uuid>': an
-- item of the public archive, chosen in the banner picker. The server checks
-- it is published (accepted, public, catalogued, not binned) and has a
-- picture, when it is chosen and every time the banner is drawn; an item
-- withdrawn later simply falls back to the automatic photograph.
--
-- Only the constraint changes: a plain file name as before, or exactly
-- 'item:' and a lower-case UUID. Still no '/', '\' or '..' anywhere.
-- Additive in effect (every value 0054 allowed is still allowed). Undo SQL is
-- in docs/RUNBOOK.md.

alter table public.profiles
  drop constraint if exists profiles_my_space_banner_image_check;

alter table public.profiles
  add constraint profiles_my_space_banner_image_check
    check (my_space_banner_image is null
      or (char_length(my_space_banner_image) between 1 and 128
          and position('..' in my_space_banner_image) = 0
          and (my_space_banner_image ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
               or my_space_banner_image ~ '^item:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')));

comment on column public.profiles.my_space_banner_image is
  'My Space banner: null = automatic, ''none'' = no image, a file name in public/images/, or item:<uuid> of a published archive item. Set through PATCH /api/my-space/banner.';
