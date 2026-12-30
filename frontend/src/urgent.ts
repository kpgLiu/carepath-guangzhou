import cues from "../../backend/app/care/urgent.json" with { type: "json" };

// Share warning cues with the server so the offline card does not wait for API access.
const urgent = new RegExp(cues.join("|"), "i");

export function urgentCue(value: string): boolean {
  const text = value.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ");
  return urgent.test(text) || urgent.test(text.replace(/(?<=[一-龥])\s+(?=[一-龥])/gu, ""));
}
