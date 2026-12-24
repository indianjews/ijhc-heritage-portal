-- 0054 — My Space banner image (the personal space's landscape header).
--
-- `profiles.my_space_banner_image`:
--   null        automatic: a stable pick from public/images/ for this account;
--   'none'      no photograph, the museum gradient;
--   '<file>'    one file name from public/images/ (no folders, no paths).
-- The server checks the name against the files actually there; the constraint
-- below only keeps anything path-like out of the column.
--
-- No new policy: profiles keeps `profiles_admin_update` (0007) as its only
-- UPDATE policy. A person changes their own banner through
-- PATCH /api/my-space/banner, which writes only this column, only on their
-- own row, with the service role.
--
-- Additive only. Undo SQL is in docs/RUNBOOK.md.

alter table public.profiles
  add column if not exists my_space_banner_image text;

alter table public.profiles
  add constraint profiles_my_space_banner_image_check
    check (my_space_banner_image is null
      or (char_length(my_space_banner_image) between 1 and 128
          and my_space_banner_image ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
          and position('..' in my_space_banner_image) = 0));

comment on column public.profiles.my_space_banner_image is
  'My Space banner: null = automatic, ''none'' = no image, else a file name in public/images/. Set through PATCH /api/my-space/banner.';
