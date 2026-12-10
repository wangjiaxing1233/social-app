"use client";

import { useState, type FormEvent } from "react";
import { ApiError, MAX_DIRECT_UPLOAD_BYTES, contentTypeOf, publishMedia } from "@/lib/api";

export function Composer({
  token,
  onPublished,
  onExpired,
}: {
  token: string;
  onPublished: () => void;
  onExpired: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // null while idle; 0 to 1 while the file is uploading.
  const [progress, setProgress] = useState<number | null>(null);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const message = String(data.get("message")).trim();
    const file = data.get("media");
    setError("");
    setNotice("");

    if (
      !message ||
      !(file instanceof File) ||
      !file.size ||
      file.size > MAX_DIRECT_UPLOAD_BYTES ||
      !contentTypeOf(file.name)
    ) {
      setError("Add a caption and a JPG, PNG, GIF, MP4, or MOV up to 100 MB.");
      return;
    }

    setBusy(true);
    setProgress(0);
    try {
      await publishMedia(token, message, file, setProgress);
      form.reset();
      setNotice("Published. Search again if indexing is still in progress.");
      onPublished();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setError("Your session was renewed. Please publish again.");
        onExpired();
      }
      else setError(cause instanceof Error ? cause.message : "Could not publish.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <form onSubmit={publish} aria-label="Create a post">
      <h2 className="text-xl font-semibold">Create a post</h2>
      <label>
        Caption <textarea name="message" required maxLength={500} />
      </label>
      <label>
        Media
        <input name="media" type="file" accept=".jpg,.jpeg,.png,.gif,.mp4,.mov" required />
      </label>
      {progress !== null && (
        <label>
          Uploading {Math.round(progress * 100)}%
          <progress value={progress} max={1} className="w-full" />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <button disabled={busy}>{busy ? "Publishing..." : "Publish"}</button>
    </form>
  );
}
