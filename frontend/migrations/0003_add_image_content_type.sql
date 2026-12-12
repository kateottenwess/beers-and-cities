ALTER TABLE location_images
ADD COLUMN content_type TEXT NOT NULL DEFAULT 'image/webp'
CHECK (content_type IN ('image/webp', 'image/jpeg', 'image/png'));
