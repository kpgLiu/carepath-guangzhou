const API_PREFIX = "/api/v1";

type Endpoint =
  | "/health"
  | "/auth/login"
  | "/auth/session"
  | "/auth/logout"
  | "/auth/register"
  | "/auth/verification/request"
  | "/hospitals"
  | "/campuses"
  | "/companions"
  | `/companions/${string}`
  | "/companion-profile"
  | "/companion-profile/submit"
  | "/companion-profile/pause"
  | "/assistance"
  | `/assistance/${string}`
  | "/payments/capabilities"
  | "/bookings"
  | `/bookings/${string}`;

export type SessionUser = {
  id: string;
  email: string;
  roles: string[];
};

export class ApiError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super("The API request failed.");
    this.name = "ApiError";
  }
}

export async function request(path: Endpoint, options: RequestInit = {}, query?: URLSearchParams): Promise<Response> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  const search = query?.toString();
  const response = await fetch(API_PREFIX + path + (search ? `?${search}` : ""), {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const error = isRecord(data) ? data.error : null;
    const code = isRecord(error) && typeof error.code === "string" ? error.code : undefined;
    throw new ApiError(response.status, code);
  }
  return response;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseUser(data: unknown): SessionUser {
  const user = isRecord(data) ? data.user : undefined;
  if (
    !isRecord(user) ||
    typeof user.id !== "string" ||
    typeof user.email !== "string" ||
    !Array.isArray(user.roles) ||
    !user.roles.every((role): role is string => typeof role === "string")
  ) {
    throw new Error("Invalid user response.");
  }
  return { id: user.id, email: user.email, roles: user.roles };
}

export async function checkHealth(signal: AbortSignal): Promise<void> {
  const response = await request("/health", { signal });
  const data: unknown = await response.json();
  if (!isRecord(data) || data.status !== "ok") {
    throw new Error("Invalid health response.");
  }
}

export async function readSession(signal?: AbortSignal): Promise<SessionUser | null> {
  try {
    const response = await request("/auth/session", { signal });
    const data: unknown = await response.json();
    if (isRecord(data) && data.user === null) {
      return null;
    }
    return parseUser(data);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export async function signIn(email: string, password: string): Promise<void> {
  await request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

export async function signOut(): Promise<void> {
  await request("/auth/logout", { method: "POST" });
}

export async function requestVerification(email: string): Promise<void> {
  const response = await request("/auth/verification/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data: unknown = await response.json();
  if (!isRecord(data) || data.status !== "sent") {
    throw new Error("Invalid verification response.");
  }
}

export async function register(email: string, password: string, code: string): Promise<SessionUser> {
  const response = await request("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, code }),
  });
  return parseUser(await response.json());
}
