"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  deletePost,
  searchPosts,
  semanticSearchPosts,
  type Post,
} from "@/lib/api";
import { EmptyState } from "./empty-state";
import { usernameFromToken } from "@/lib/session";

type Filters = { keywords?: string; user?: string; semantic?: string };

export function Feed({
  token,
  onExpired,
  revision,
}: {
  token: string;
  revision: number;
  onExpired: () => void;
}) {
  const [filters, setFilters] = useState<Filters>({});
  const [posts, setPosts] = useState<(Post & { score?: number })[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [deleteError, setDeleteError] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const username = usernameFromToken(token);

  async function remove(post: Post) {
    if (deletingId || post.user !== username || !window.confirm("Delete this post?")) return;
    setDeleteError("");
    setDeletingId(post.id);
    try {
      await deletePost(token, post.id);
      setPosts((current) => current.filter(({ id }) => id !== post.id));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired();
      else if (cause instanceof ApiError && cause.status === 404) {
        // Already gone: drop it from the list and say so.
        setPosts((current) => current.filter(({ id }) => id !== post.id));
        setDeleteError("This post no longer exists.");
      } else if (cause instanceof ApiError && cause.status === 403) {
        setDeleteError("You can only delete your own posts.");
      } else setDeleteError("The service could not delete this post.");
    } finally {
      setDeletingId("");
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    // A meaning search goes to the semantic endpoint; everything else uses keyword search.
    const search = filters.semantic
      ? semanticSearchPosts(token, filters.semantic, controller.signal)
      : searchPosts(token, filters, controller.signal);
    search
      .then((result) => {
        if (controller.signal.aborted) return;
        setPosts(result);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) onExpired();
        else if (filters.semantic && cause instanceof ApiError && cause.status === 503)
          setError("Search by meaning is not available right now. Try a caption search.");
        else setError("Could not load posts. Search again to retry.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [filters, token, onExpired, revision]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const query = String(data.get("query")).trim();
    setLoading(true);
    setError("");
    const scope = data.get("scope");
    // An empty meaning search has nothing to compare, so it shows the default feed.
    if (scope === "semantic") setFilters(query ? { semantic: query } : {});
    else setFilters(scope === "user" ? { user: query } : { keywords: query });
  }

  return (
    <section className="space-y-4" aria-label="Community posts">
      <form onSubmit={submit}>
        <label>
          Search posts <input name="query" type="search" maxLength={500} />
        </label>
        <label>
          Search by
          <select name="scope">
            <option value="keywords">Caption</option>
            <option value="user">Exact creator</option>
            <option value="semantic">Meaning (AI)</option>
          </select>
        </label>
        <button>Search</button>
      </form>

      {loading && <p role="status">Loading posts...</p>}
      {error && <p role="alert">{error}</p>}
      {deleteError && <p role="alert">{deleteError}</p>}
      {!loading && !error && posts.length === 0 && (
        <EmptyState title="No posts found">Try another caption or creator.</EmptyState>
      )}
      {!loading && !error && (
        <div className="grid gap-4 sm:grid-cols-2">
          {posts.map((post) => (
            <article key={post.id} className="panel">
              {post.type === "image" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={post.url} alt={post.message || "Community image"} loading="lazy" />
              )}
              {post.type === "video" && <video src={post.url} controls preload="metadata" />}
              {post.type === "unknown" && <p>Media unavailable</p>}
              <h3 className="font-semibold">{post.message}</h3>
              <p>By {post.user}</p>
              {post.score !== undefined && (
                <p className="text-sm text-slate-600">
                  Match {Math.round(Math.max(0, post.score) * 100)}%
                </p>
              )}
              {post.user === username && (
                <button disabled={!!deletingId} onClick={() => void remove(post)}>
                  {deletingId === post.id ? "Deleting..." : "Delete"}
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
