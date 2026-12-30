import { ApiError, request } from "./api";

export type Hospital = {
  id: string;
  name_zh: string;
  name_en: string | null;
};

export type Campus = Hospital & {
  hospital_id: string;
  address_zh: string;
  address_en: string | null;
  active: boolean;
  booking_enabled: boolean;
};

export type Catalog = { hospitals: Hospital[]; campuses: Campus[] };
export type ServiceType = "volunteer" | "paid";
export type VisitFilters = { date: string; period: "" | "morning" | "afternoon" | "evening" };
export type DirectoryFilters = VisitFilters & {
  hospitalId: string; campusId: string; language: string; type: ServiceType | ""; offset: number;
  help?: true;
};
export type Availability = { start_at: string; end_at: string };
export type ServiceCase = { title: string; description: string };
export type CompanionContent = {
  service_type: ServiceType;
  campus_ids: string[];
  display_name: string;
  bio: string;
  skills: string[];
  languages: string[];
  cases: ServiceCase[];
  ai_translation: boolean;
  hourly_rate_cents: number;
  availability: Availability[];
};

export type Companion = CompanionContent & { id: string; supported_tasks: string[] };
export type ProfileStatus = "draft" | "pending" | "changes_requested" | "published" | "rejected" | "paused";
export type CompanionProfile = Companion & {
  status: ProfileStatus;
  has_published_version: boolean;
  is_public: boolean;
  review_reason: string | null;
  revision: number;
};

export type CompanionPage = { items: Companion[]; total: number };

async function readItems<T>(path: "/hospitals" | "/campuses", signal: AbortSignal): Promise<T[]> {
  const response = await request(path, { signal });
  const data: { items: T[] } = await response.json();
  if (!Array.isArray(data.items)) throw new Error("Invalid catalog response.");
  return data.items;
}

export async function getCatalog(signal: AbortSignal): Promise<Catalog> {
  const [hospitals, campuses] = await Promise.all([
    readItems<Hospital>("/hospitals", signal), readItems<Campus>("/campuses", signal),
  ]);
  return { hospitals, campuses };
}

function visitQuery({ date, period }: VisitFilters) {
  const query = new URLSearchParams();
  if (date) query.set("date", date);
  if (date && period) query.set("period", period);
  return query;
}

export async function getCompanions(
  filters: DirectoryFilters, limit: number, signal: AbortSignal,
): Promise<CompanionPage> {
  const query = visitQuery(filters);
  query.set("limit", String(limit));
  query.set("offset", String(filters.offset));
  if (filters.campusId) query.set("campus_id", filters.campusId);
  if (filters.hospitalId) query.set("hospital_id", filters.hospitalId);
  if (filters.language) query.set("language", filters.language);
  if (filters.help) query.set("type", "volunteer");
  else if (filters.type) query.set("type", filters.type);
  const response = await request("/companions", { signal }, query);
  return response.json();
}

export async function getCompanion(id: string, filters: VisitFilters, signal: AbortSignal): Promise<Companion> {
  const response = await request(`/companions/${encodeURIComponent(id)}`, { signal }, visitQuery(filters));
  return response.json();
}

export async function getCompanionProfile(signal: AbortSignal): Promise<CompanionProfile | null> {
  try {
    const response = await request("/companion-profile", { signal });
    return response.json();
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export async function saveCompanionProfile(
  content: CompanionContent, expectedRevision: number | undefined,
): Promise<CompanionProfile> {
  const response = await request("/companion-profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...content, expected_revision: expectedRevision }),
  });
  return response.json();
}

export async function submitCompanionProfile(expectedRevision: number, pledge: boolean): Promise<CompanionProfile> {
  const response = await request("/companion-profile/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expected_revision: expectedRevision, volunteer_pledge: pledge }),
  });
  return response.json();
}

export async function pauseVolunteering(expectedRevision: number): Promise<CompanionProfile> {
  const response = await request("/companion-profile/pause", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expected_revision: expectedRevision }),
  });
  return response.json();
}
