-- Case-insensitive trigram search.
--
-- pg_trgm's `%` operator and similarity() are CASE-SENSITIVE, so an all-caps query
-- ("NANITAL") produced different trigrams than the stored name ("Nainital") and matched
-- far fewer rows than the lower-case spelling. The API now compares on lower(name); this
-- functional GIN index serves those lower(name) predicates (the existing idx_poi_name_trgm
-- on raw name can't). pg_trgm is already enabled by 20261109120000_trgm_search.sql. Idempotent.
create index if not exists idx_poi_name_lower_trgm
  on points_of_interest using gin (lower(name) gin_trgm_ops);
