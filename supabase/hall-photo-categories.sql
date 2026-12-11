-- Apply after hall-photos.sql. Existing photos keep their alt text.
ALTER TABLE public.hall_photos
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'General'
    CHECK (char_length(trim(category)) BETWEEN 1 AND 60);
