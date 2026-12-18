"use client";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public busy = false,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, body?: unknown, method?: "GET" | "POST" | "DELETE"): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Network error — check your connection.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; busy?: boolean; message?: string };
  if (!res.ok) {
    if (res.status === 504) throw new ApiError("The server timed out on this step (the free AI tier can be slow). Retrying usually works.", 504);
    throw new ApiError(data.error || data.message || `Request failed (${res.status})`, res.status, !!data.busy);
  }
  return data as T;
}
