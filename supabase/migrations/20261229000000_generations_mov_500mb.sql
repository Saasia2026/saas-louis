-- Rendus : le .mov (choix de Seedance 2.5) et les fichiers jusqu'à 500 Mo.
-- Refusés par le stockage, ils laissaient un rendu payé bloqué « en cours ».
update storage.buckets
set file_size_limit = 500 * 1024 * 1024,
    allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg', 'video/mp4', 'video/quicktime']
where id = 'generations';
