-- SET STAFF CODE. Paste into the Supabase SQL editor only after apply,
-- verify and smoketest have passed.
-- Version: 20261221120000_vcp_results_export
-- Stores the sha256 of the normalised staff code in vcp.staff_access,
-- replacing any earlier hash. The code itself is never stored anywhere.
--
-- HOW TO GET THE 64 HEX CHARACTERS, away from the SQL editor:
--   1. Normalise the staff code: keep only letters A to Z and digits 0 to 9,
--      then make every letter upper case. The result must be at least 20
--      characters, or every export call is refused.
--   2. Compute the sha256 of that normalised text, encoded as UTF8, as 64
--      lower case hex characters. Nothing else, no newline at the end.
-- Never type the staff code itself into the SQL editor: the editor keeps a
-- history. Only the hash goes in.
--
-- The line holding the hash is the decode line inside the insert below.
-- Replace PASTE_64_HEX_CHARACTERS_HERE on that line in the SQL editor only,
-- never in this file. This file in git keeps the placeholder.
-- If the placeholder is left in, decode fails and nothing changes. If the
-- hex is not exactly 64 characters, staff_access_code_sha256_chk fails and
-- nothing changes.
-- One transaction. The final select returns only the row count and
-- updated_at. It never selects the hash.
-- The Supabase CLI is never used.

BEGIN;

insert into vcp.staff_access (id, code_sha256, updated_at)
values (
  1,
  decode('PASTE_64_HEX_CHARACTERS_HERE', 'hex'),
  now()
)
on conflict (id) do update
  set code_sha256 = excluded.code_sha256,
      updated_at = excluded.updated_at;

COMMIT;

select count(*) as row_count, max(updated_at) as updated_at
from vcp.staff_access;
