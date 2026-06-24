-- Enforce image-only, size-capped uploads on the screenshots bucket at the backend,
-- so it does not depend on the client (accept="image/*" is only a picker hint).
-- Run this in the Supabase SQL Editor.

update storage.buckets
set
  file_size_limit = 10485760, -- 10 MB
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
where id = 'journal-screenshots';
