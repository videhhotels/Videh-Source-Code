import { HALL } from "@/lib/data";
import { HALL_PHOTO_BUCKET, type HallImageSet, type HallPhoto } from "@/lib/hall-photo-types";

export const HALL_PHOTOS_TAG = "hall-photos";

export async function getHallPhotos(): Promise<HallImageSet> {
  const fallback = {
    images: HALL.gallery?.length ? HALL.gallery : [HALL.image],
    alts: HALL.galleryAlt,
    cover: HALL.image,
  };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return fallback;

  try {
    const response = await fetch(
      `${url}/rest/v1/hall_photos?select=storage_path,alt_text,is_cover&order=sort_order.asc,id.asc`,
      { headers: { apikey: key }, signal: AbortSignal.timeout(5000), next: { tags: [HALL_PHOTOS_TAG], revalidate: 300 } },
    );
    if (!response.ok) return fallback;
    const photos: Pick<HallPhoto, "storage_path" | "alt_text" | "is_cover">[] = await response.json();
    if (!photos.length) return fallback;
    const images = photos.map(photo =>
      `${url}/storage/v1/object/public/${HALL_PHOTO_BUCKET}/${encodeURIComponent(photo.storage_path)}`,
    );
    const cover = photos.findIndex(photo => photo.is_cover);
    const bundled = fallback.images
      .map((image, index) => ({ image, alt: fallback.alts?.[index] || `${HALL.name} — photo ${index + 1}` }))
      .filter(photo => !images.includes(photo.image));
    return {
      images: [...images, ...bundled.map(photo => photo.image)],
      alts: [...photos.map(photo => photo.alt_text), ...bundled.map(photo => photo.alt)],
      cover: images[Math.max(0, cover)],
    };
  } catch {
    return fallback;
  }
}
