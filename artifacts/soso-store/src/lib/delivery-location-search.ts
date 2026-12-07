import type { DeliveryDestinationCandidate, DeliveryDestinationSearchResult } from "@workspace/api-client-react";

export type RelevantDeliveryPlace = DeliveryDestinationCandidate & { matchKind: "street" | "area" };
export type DeliverySearchContext = { query: string; city: string; region: string };

const generic = new Set(("nigeria ng street st road rd close cl crescent cres avenue ave drive dr lane way estate estates " +
  "phase extension ext flat apartment unit block house building no number near beside behind opposite by the and of at in on " +
  "junction area town city state federal capital territory fct market church hospital school supermarket").split(" "));
const words = (text: string): string[] => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z]+|\d+/g) ?? [];
const regionWords = (text: string) => /^(fct|abuja|federal capital territory)$/i.test(text.trim())
  ? ["federal", "capital", "territory"] : words(text);
const unique = (parts: string[]) => [...new Map(parts.map(p => [p.trim().toLowerCase(), p.trim()])).values()].filter(Boolean);
const road = /\b(street|st|road|rd|close|cl|crescent|cres|avenue|ave|drive|dr|lane|way)\b/i;

function oneTypo(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (i < a.length || j < b.length ? 1 : 0) <= 1;
}

function addressParts({ query, city, region }: DeliverySearchContext): string[] {
  const locality = new Set([...words(city), ...regionWords(region), "nigeria", "ng"]);
  return query.split(",").map(s => s.trim()).filter(s =>
    words(s).some(w => !locality.has(w) && !/^\d{5,6}$/.test(w)));
}

function anchors(text: string, context: DeliverySearchContext): string[] {
  const locality = new Set([...words(context.city), ...regionWords(context.region)]);
  return words(text).filter(w => w.length >= 3 && !generic.has(w) && !locality.has(w) && !/^\d+$/.test(w));
}

/** At most three existing-provider requests; never fall back to city alone. */
export function deliverySearchQueries(context: DeliverySearchContext): string[] {
  const parts = addressParts(context);
  if (!parts.some(p => anchors(p, context).length)) return [];
  const locality = unique([context.city, context.region, "Nigeria"]);
  const first = parts[0]?.replace(/^\s*(?:no\.?\s*)?\d+[a-z]?(?:[/-]\d+[a-z]?)?\s+/i, "");
  const bounded = (details: string[]) => {
    const suffix = locality.join(", ");
    const prefix = details.join(", ").slice(0, Math.max(0, 253 - suffix.length)).trim();
    return prefix ? `${prefix}, ${suffix}` : "";
  };
  return unique([
    bounded(parts),
    ...(first && anchors(first, context).length ? [bounded([first])] : []),
    ...(parts.length > 1 ? [bounded(parts.slice(1))] : []),
  ]).filter(q => q.length >= 3).slice(0, 3);
}

/** Region and distinctive street/estate words must agree, not just "Lagos". */
export function classifyDeliveryPlace(
  candidate: DeliveryDestinationCandidate, context: DeliverySearchContext,
): RelevantDeliveryPlace["matchKind"] | null {
  const placeWords = words(`${candidate.label} ${candidate.city} ${candidate.region}`);
  const state = regionWords(context.region);
  const candidateState = regionWords(candidate.region);
  if (!state.length || !state.every(w => (candidateState.length ? candidateState : placeWords).includes(w))) return null;
  const city = words(context.city).filter(w => !state.includes(w) && !generic.has(w)
    && !(w === "abuja" && state.includes("territory")));
  if (!city.every(w => placeWords.some(p => oneTypo(w, p)))) return null;
  const parts = addressParts(context);
  const streetAnchors = anchors(parts[0] ?? "", context);
  const matches = (required: string[]) => required.length > 0
    && required.every(w => placeWords.some(p => oneTypo(w, p)));
  if (road.test(parts[0] ?? "") && matches(streetAnchors)) return "street";
  const areaAnchors = anchors(parts.slice(1).join(" "), context);
  if (matches(areaAnchors)) return "area";
  if (!road.test(parts[0] ?? "") && matches(streetAnchors)) return "area";
  return null;
}

export async function findRelevantDeliveryPlaces(
  context: DeliverySearchContext,
  lookup: (query: string) => Promise<DeliveryDestinationSearchResult>,
  isCurrent: () => boolean = () => true,
): Promise<{ candidates: RelevantDeliveryPlace[]; attribution: string }> {
  const areas: RelevantDeliveryPlace[] = [];
  let attribution = "";
  for (const query of deliverySearchQueries(context)) {
    if (!isCurrent()) return { candidates: [], attribution: "" };
    // Fail explicitly on outage/throttling; do not spend more requests or
    // disguise an unavailable provider as an address with no matches.
    const response = await lookup(query);
    if (!isCurrent()) return { candidates: [], attribution: "" };
    attribution = response.attribution;
    const streets: RelevantDeliveryPlace[] = [];
    for (const candidate of response.candidates) {
      const kind = classifyDeliveryPlace(candidate, context);
      if (!kind) continue;
      const match: RelevantDeliveryPlace = { ...candidate, matchKind: kind };
      if (kind === "street" && !response.broadened) streets.push(match);
      else areas.push({ ...match, matchKind: "area" });
    }
    if (streets.length) return { candidates: streets.slice(0, 5), attribution };
  }
  const seen = new Set<string>();
  return { candidates: areas.filter(c => {
    const key = `${c.label.toLowerCase()}:${c.lat.toFixed(5)}:${c.lng.toFixed(5)}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, 5), attribution };
}
