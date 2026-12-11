"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "../../../lib/supabase";
import {
  DEFAULT_HALL_PHOTO_CATEGORY, HALL_PHOTO_BUCKET, HALL_PHOTO_CATEGORY_MAX_LENGTH,
  HALL_PHOTO_EXTENSIONS, HALL_PHOTO_MAX_BYTES, type HallPhoto,
} from "@/lib/hall-photo-types";

type PhotoDetails = Pick<HallPhoto, "alt_text" | "category">;

const photoCategories = [
  DEFAULT_HALL_PHOTO_CATEGORY, "Main hall", "Entrance", "Stage", "Seating",
  "Dining", "Rooms", "Exterior", "Other",
];

function CategorySelect({ value, disabled, onChange }: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <select value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
      {!photoCategories.includes(value) && <option value={value}>{value}</option>}
      {photoCategories.map(name => <option key={name} value={name}>{name}</option>)}
    </select>
  );
}

async function refreshGallery() {
  const { data, error } = await getSupabase().auth.getSession();
  if (error || !data.session) throw new Error("Sign in again to refresh the public gallery.");
  const response = await fetch("/api/hall-photos/revalidate", {
    method: "POST",
    headers: { Authorization: `Bearer ${data.session.access_token}` },
  });
  if (!response.ok) throw new Error("Could not refresh the public gallery.");
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : "The request failed. Please try again.";
}

export default function HallPhotosAdmin() {
  const [photos, setPhotos] = useState<HallPhoto[]>([]);
  const [edits, setEdits] = useState<Record<string, PhotoDetails>>({});
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState("");
  const [category, setCategory] = useState(DEFAULT_HALL_PHOTO_CATEGORY);
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<string[]>([]);

  const load = useCallback(async () => {
    const { data, error } = await getSupabase().from("hall_photos").select("*")
      .order("sort_order").order("id");
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as HallPhoto[];
    setPhotos(rows);
    setEdits(Object.fromEntries(rows.map(photo => [photo.id, {
      alt_text: photo.alt_text,
      category: photo.category ?? DEFAULT_HALL_PHOTO_CATEGORY,
    }])));
  }, []);

  useEffect(() => {
    load().catch(error => setError(describe(error))).finally(() => setLoading(false));
  }, [load]);

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setError(describe(error));
    } finally {
      setBusy("");
    }
  }

  async function publish(removedPath?: string) {
    const paths = removedPath ? [...pendingRemoval, removedPath] : pendingRemoval;
    setPendingRemoval(paths);
    setNeedsRefresh(true);
    await refreshGallery();
    setNeedsRefresh(false);

    if (paths.length) {
      const { error } = await getSupabase().storage.from(HALL_PHOTO_BUCKET).remove(paths);
      if (error) throw new Error("The photos are out of the gallery, but their files could not be removed. Retry the cleanup.");
      setPendingRemoval([]);
    }
  }

  async function save(label: string, success: string, action: () => Promise<void>, removedPath?: string) {
    await run(label, async () => {
      await action();
      try {
        await publish(removedPath);
        setNotice(success);
      } catch (error) {
        setNotice("The database change was saved.");
        setError(describe(error));
      }
      try {
        await load();
      } catch (error) {
        setError(previous => [previous, `Could not reload the photo list: ${describe(error)}`].filter(Boolean).join(" "));
      }
    });
  }

  function readDetails(altText: string, category: string): PhotoDetails | null {
    const alt_text = altText.trim();
    const categoryName = category.trim() || DEFAULT_HALL_PHOTO_CATEGORY;
    if (categoryName.length > HALL_PHOTO_CATEGORY_MAX_LENGTH) {
      setError(`Enter a category of up to ${HALL_PHOTO_CATEGORY_MAX_LENGTH} characters.`);
      return null;
    }
    if (!alt_text || alt_text.length > 200) {
      setError("Enter alt text between 1 and 200 characters.");
      return null;
    }
    return { alt_text, category: categoryName };
  }

  function upload() {
    if (!file) return;
    const extension = HALL_PHOTO_EXTENSIONS[file.type];
    if (!extension || file.size <= 0 || file.size > HALL_PHOTO_MAX_BYTES) {
      setError("Select a JPEG, PNG, or WebP image up to 5 MB.");
      return;
    }
    const details = readDetails(alt, category);
    if (!details) return;

    void save("Uploading photo…", "Photo uploaded.", async () => {
      const supabase = getSupabase();
      const bucket = supabase.storage.from(HALL_PHOTO_BUCKET);
      const path = `${crypto.randomUUID()}.${extension}`;
      const upload = await bucket.upload(path, file, { contentType: file.type, upsert: false });
      if (upload.error) throw new Error(upload.error.message);

      setBusy("Saving photo details…");
      const { error } = await supabase.from("hall_photos").insert({ storage_path: path, ...details });
      if (error) {
        // A connection error can occur after the insert commits. Check before removing the image.
        const check = await supabase.from("hall_photos").select("id").eq("storage_path", path).maybeSingle();
        if (check.error) throw new Error("Could not confirm the save. The uploaded file was kept. Reload the photo list before retrying.");
        if (!check.data) {
          const cleanup = await bucket.remove([path]);
          throw new Error(cleanup.error
            ? "Could not save the photo details or remove the uploaded file."
            : `Could not save the photo details. The uploaded file was removed. ${error.message}`);
        }
      }
      setFile(null);
      setAlt("");
      setCategory(DEFAULT_HALL_PHOTO_CATEGORY);
    });
  }

  function move(photo: HallPhoto, direction: -1 | 1) {
    void save("Moving photo…", "Photo order saved.", async () => {
      const { error } = await getSupabase().rpc("move_hall_photo", { photo_id: photo.id, direction });
      if (error) throw new Error(error.message);
    });
  }

  function setCover(photo: HallPhoto) {
    void save("Saving cover…", "Cover photo saved.", async () => {
      const { error } = await getSupabase().rpc("set_hall_photo_cover", { photo_id: photo.id });
      if (error) throw new Error(error.message);
    });
  }

  function saveDetails(photo: HallPhoto) {
    const edit = edits[photo.id];
    const details = readDetails(edit.alt_text, edit.category);
    if (!details) return;
    void save("Saving photo details…", "Photo details saved.", async () => {
      const { data, error } = await getSupabase().from("hall_photos").update(details)
        .eq("id", photo.id).select("id").maybeSingle();
      if (error || !data) throw new Error(error?.message ?? "This photo no longer exists.");
    });
  }

  function editDetails(id: string, field: keyof PhotoDetails, value: string) {
    setEdits(current => ({ ...current, [id]: { ...current[id], [field]: value } }));
  }

  function remove(photo: HallPhoto) {
    if (!window.confirm(`Remove “${photo.alt_text}” from the hall gallery?`)) return;
    void save("Removing photo…", "Photo removed.", async () => {
      const { data, error } = await getSupabase().from("hall_photos").delete()
        .eq("id", photo.id).select("id").maybeSingle();
      if (error || !data) throw new Error(error?.message ?? "This photo no longer exists.");
    }, photo.storage_path);
  }

  const locked = loading || Boolean(busy);
  return (
    <section className="hall-photos-admin" aria-labelledby="hall-photos-title">
      <h2 id="hall-photos-title">Hall Photos</h2>
      <form onSubmit={event => { event.preventDefault(); upload(); }}>
        <label className="hall-photo-upload-alt">Alt text
          <input type="text" value={alt} onChange={event => setAlt(event.target.value)}
            placeholder="Describe the photo" required maxLength={200} disabled={locked} />
        </label>
        <label>Photo (JPEG, PNG, or WebP, up to 5 MB)
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={locked}
            ref={input => { if (input && !file) input.value = ""; }}
            onChange={event => setFile(event.target.files?.[0] ?? null)} />
        </label>
        <label>Category
          <CategorySelect value={category} disabled={locked} onChange={setCategory} />
        </label>
        <button className="sb-btn" disabled={locked || !file}>Upload photo</button>
      </form>
      {(loading || busy || notice) && <p role="status">{loading ? "Loading photos…" : busy || notice}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="hall-photo-actions">
        <button className="sb-btn" type="button" disabled={locked}
          onClick={() => void run("Loading photos…", load)}>Reload photos</button>
        {(needsRefresh || pendingRemoval.length > 0) && (
          <button className="sb-btn" type="button" disabled={locked}
            onClick={() => void run("Refreshing gallery…", async () => {
              await publish();
              setNotice("Public gallery refreshed.");
            })}>Retry refresh and cleanup</button>
        )}
      </div>
      {!loading && !photos.length && !error && <p>The public gallery is using bundled photos.</p>}
      <ol>
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <div className="hall-photo-preview">
              <img src={getSupabase().storage.from(HALL_PHOTO_BUCKET).getPublicUrl(photo.storage_path).data.publicUrl}
                alt={photo.alt_text} width={112} height={80} loading="lazy" />
              <label>Alt text <span className="hall-photo-sr-only">for photo {index + 1}</span>
                <input type="text" value={edits[photo.id]?.alt_text ?? photo.alt_text}
                  maxLength={200} disabled={locked}
                  onChange={event => editDetails(photo.id, "alt_text", event.target.value)} />
              </label>
            </div>
            <div>
              <label>Category <span className="hall-photo-sr-only">for photo {index + 1}</span>
                <CategorySelect value={edits[photo.id]?.category ?? DEFAULT_HALL_PHOTO_CATEGORY}
                  disabled={locked} onChange={value => editDetails(photo.id, "category", value)} />
              </label>
              <div className="hall-photo-actions">
                <button className="sb-btn" type="button" disabled={locked || (
                  edits[photo.id]?.alt_text.trim() === photo.alt_text &&
                  (edits[photo.id]?.category.trim() || DEFAULT_HALL_PHOTO_CATEGORY) ===
                    (photo.category ?? DEFAULT_HALL_PHOTO_CATEGORY)
                )} onClick={() => saveDetails(photo)}>Save details</button>
                <button className="sb-btn" type="button" disabled={locked || index === 0}
                  onClick={() => move(photo, -1)}>Move up</button>
                <button className="sb-btn" type="button" disabled={locked || index === photos.length - 1}
                  onClick={() => move(photo, 1)}>Move down</button>
                <button className="sb-btn" type="button" disabled={locked || photo.is_cover}
                  onClick={() => setCover(photo)}>{photo.is_cover ? "Cover photo" : "Set as cover"}</button>
                <button className="sb-btn" type="button" disabled={locked} onClick={() => remove(photo)}>Remove</button>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
