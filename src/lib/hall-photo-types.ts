export const HALL_PHOTO_BUCKET = "hall-photos";
export const HALL_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_HALL_PHOTO_CATEGORY = "General";
export const HALL_PHOTO_CATEGORY_MAX_LENGTH = 60;
export const HALL_PHOTO_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export type HallPhoto = {
  id: string;
  storage_path: string;
  alt_text: string;
  category: string;
  sort_order: number;
  is_cover: boolean;
};

export type HallImageSet = { images: string[]; alts?: string[]; cover: string };
