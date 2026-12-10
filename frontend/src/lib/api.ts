export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "https://networkai-513519.wl.r.appspot.com"
).replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(public status: number) {
    super(status === 401 ? "Please check your sign-in." : `Request failed (${status}).`);
  }
}

async function request(path: string, init: RequestInit = {}, token?: string) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(API_BASE_URL + path, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!response.ok) throw new ApiError(response.status);
  return response;
}

function credentials(username: string, password: string): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: username.trim(), password }),
  };
}

export async function registerAccount(username: string, password: string) {
  await request("/users", credentials(username, password));
}

export async function login(username: string, password: string) {
  const response = await request("/auth/login", credentials(username, password));
  return (await response.text()).trim();
}

export type Post = {
  id: string;
  user: string;
  message: string;
  url: string;
  type: "image" | "video" | "unknown";
};

export async function searchPosts(
  token: string,
  filters: { keywords?: string; user?: string } = {},
  signal?: AbortSignal,
): Promise<Post[]> {
  const query = new URLSearchParams();
  if (filters.user?.trim()) query.set("user", filters.user.trim());
  else if (filters.keywords?.trim()) query.set("keywords", filters.keywords.trim());
  const suffix = query.size ? `?${query}` : "";
  const response = await request(`/posts/search${suffix}`, { signal }, token);
  const result: Post[] | null = await response.json();
  return result ?? [];
}

// score is the cosine similarity between the query and the caption: closer to 1 is closer in meaning.
export type ScoredPost = Post & { score: number };

export async function semanticSearchPosts(
  token: string,
  query: string,
  signal?: AbortSignal,
  limit = 10,
): Promise<ScoredPost[]> {
  const params = new URLSearchParams({ q: query.trim(), limit: String(limit) });
  const response = await request(`/posts/semantic-search?${params}`, { signal }, token);
  const result: ScoredPost[] | null = await response.json();
  return result ?? [];
}

export async function createPost(token: string, message: string, media: File) {
  const data = new FormData();
  data.set("message", message.trim());
  const filename = media.name.replace(/\.[^.]+$/, (ext) => ext.toLowerCase());
  data.set("media_file", media, filename);
  await request("/posts", { method: "POST", body: data }, token);
}

export async function deletePost(token: string, postId: string) {
  await request(`/posts/${encodeURIComponent(postId)}`, { method: "DELETE" }, token);
}

// ---- Direct upload: the file goes straight to Cloud Storage through a signed URL ----

export const MAX_DIRECT_UPLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_FORM_UPLOAD_BYTES = 10 * 1024 * 1024;

// The signed URL only accepts the exact Content-Type it was created for.
const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

export function contentTypeOf(filename: string): string | undefined {
  const ext = filename.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
  return CONTENT_TYPES[ext];
}

type UploadTicket = {
  post_id: string;
  upload_url: string;
  method: string;
  headers: Record<string, string>;
  expires_at: number;
};

function jsonInit(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

// PUT the file with XMLHttpRequest, because fetch cannot report upload progress.
function putFile(
  ticket: UploadTicket,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(ticket.method || "PUT", ticket.upload_url);
    for (const [name, value] of Object.entries(ticket.headers ?? {})) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload to storage failed (${xhr.status}).`));
    xhr.onerror = () => reject(new Error("Upload to storage failed. Check your connection."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled.", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

// Publishes through a signed URL (up to 100 MB, with progress). A backend without
// the direct-upload routes answers 404 or 405, so fall back to the original form upload.
export async function publishMedia(
  token: string,
  message: string,
  media: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
) {
  const contentType = contentTypeOf(media.name);
  if (!contentType) throw new Error("Choose a JPG, PNG, GIF, MP4, or MOV file.");

  let ticket: UploadTicket;
  try {
    const response = await request(
      "/posts/upload-url",
      { ...jsonInit({ filename: media.name, content_type: contentType }), signal },
      token,
    );
    ticket = await response.json();
  } catch (cause) {
    if (cause instanceof ApiError && (cause.status === 404 || cause.status === 405)) {
      if (media.size > MAX_FORM_UPLOAD_BYTES) {
        throw new Error("This server only accepts files up to 10 MB.");
      }
      await createPost(token, message, media);
      onProgress(1);
      return;
    }
    throw cause;
  }

  await putFile(ticket, media, onProgress, signal);
  await request(
    "/posts/complete",
    { ...jsonInit({ post_id: ticket.post_id, message: message.trim() }), signal },
    token,
  );
}

// ---- Sessions: short-lived access token plus a single-use refresh token ----

export type Session = {
  accessToken: string;
  refreshToken?: string; // missing when the backend only supports /auth/login
  expiresAt?: number; // milliseconds since epoch
};

type TokenPair = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
};

function toSession(pair: TokenPair): Session {
  if (!pair?.access_token || !pair.refresh_token) {
    throw new Error("The server returned an incomplete sign-in response.");
  }
  return {
    accessToken: pair.access_token,
    refreshToken: pair.refresh_token,
    expiresAt: Date.now() + pair.expires_in * 1000,
  };
}

// Signs in through /auth/token. A backend without it falls back to /auth/login,
// which returns a 24-hour access token and no refresh token.
export async function signIn(username: string, password: string): Promise<Session> {
  try {
    const response = await request("/auth/token", credentials(username, password));
    return toSession(await response.json());
  } catch (cause) {
    if (cause instanceof ApiError && (cause.status === 404 || cause.status === 405)) {
      const accessToken = await login(username, password);
      if (!accessToken) throw new Error("The server returned an empty token.");
      return { accessToken };
    }
    throw cause;
  }
}

export async function refreshSession(refreshToken: string): Promise<Session> {
  const response = await request("/auth/refresh", jsonInit({ refresh_token: refreshToken }));
  return toSession(await response.json());
}

// Revokes the access token and the refresh token on the server.
export async function signOutSession(session: Session) {
  await request(
    "/auth/logout",
    jsonInit(session.refreshToken ? { refresh_token: session.refreshToken } : {}),
    session.accessToken,
  );
}
