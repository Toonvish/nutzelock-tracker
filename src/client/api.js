// Fetch wrapper: JSON in/out, throws on non-2xx with the server's error message.

// Per-tab id: the server echoes it in WS publishes so this tab can ignore
// events caused by its own writes (no redundant refetch after every edit).
export const CLIENT_ID = crypto.randomUUID();

export const api = async (path, opts = {}) => {
  // Only send the id to our own server — a custom header on cross-origin
  // requests (PokeAPI) would break CORS preflight.
  const ownOrigin = path.startsWith("/");
  const res = await fetch(path, {
    ...opts,
    headers: {
      "content-type": "application/json",
      ...(ownOrigin ? { "x-client-id": CLIENT_ID } : {}),
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};
