import { Suspense, lazy, useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Crosshair, MapPin, Search, ShieldCheck } from "lucide-react";
import {
  useConfirmDeliveryDestination,
  useResolveDeliveryDestination,
  useSearchDeliveryDestinations,
  type DeliveryDestinationCandidate,
  type DeliveryDestinationConfirmation,
} from "@workspace/api-client-react";
import type { PinPoint } from "./DeliveryPinMap";

const DeliveryPinMap = lazy(() => import("./DeliveryPinMap"));

export type DeliveryLocationPickerProps = {
  ref?: Ref<DeliveryLocationPickerHandle>;
  address: string;
  city: string;
  region: string;
  onChange: (value: DeliveryDestinationConfirmation | null) => void;
  disabled?: boolean;
};
export type DeliveryLocationPickerHandle = {
  confirm: () => Promise<DeliveryDestinationConfirmation | null>;
  resetConfirmation: () => void;
};

type Notice = { tone: "info" | "warn" | "error"; text: string } | null;

const inputClass = "mt-2 w-full min-w-0 bg-transparent border border-border px-4 py-3 outline-none focus:border-foreground disabled:opacity-60";
const btn = "inline-flex items-center justify-center gap-2 border border-border px-3 py-2.5 text-xs font-semibold uppercase tracking-[.14em] text-foreground hover:bg-muted disabled:opacity-50 disabled:pointer-events-none";

function statusOf(error: unknown): number | undefined {
  return typeof error === "object" && error && "status" in error && typeof (error as { status: unknown }).status === "number"
    ? (error as { status: number }).status : undefined;
}
function failure(error: unknown, action: string): Notice {
  const status = statusOf(error);
  if (status === 422 || status === 400) return { tone: "warn", text: "The map service needs a little more location detail. Your address may still be correct and is kept here. Choose the matching area or adjust the point within your city and state; no house number or postcode is required." };
  if (status === 429) return { tone: "error", text: "Too many map requests in a short time. Wait a moment, then try again. Your address is kept." };
  if (status === 503) return { tone: "error", text: "The map service is temporarily unavailable. Try again shortly. Your address is kept." };
  return { tone: "error", text: `Something went wrong while trying to ${action}. Try again. Your address is kept.` };
}
const fmt = (n: number) => n.toFixed(6);
const samePoint = (a: PinPoint, b: PinPoint) => a.lat === b.lat && a.lng === b.lng;
const validPoint = (p: PinPoint) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

export function DeliveryLocationPicker({ address, city, region, onChange, disabled, ref }: DeliveryLocationPickerProps) {
  const search = useSearchDeliveryDestinations();
  const resolve = useResolveDeliveryDestination();
  const confirm = useConfirmDeliveryDestination();
  const searchRef = useRef(search.mutateAsync); searchRef.current = search.mutateAsync;
  const resolveRef = useRef(resolve.mutateAsync); resolveRef.current = resolve.mutateAsync;
  const confirmRef = useRef(confirm.mutateAsync); confirmRef.current = confirm.mutateAsync;
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;

  const gen = useRef(0);
  const expiryTimer = useRef<number | undefined>(undefined);
  const autoSearchTimer = useRef<number | undefined>(undefined);
  const manualEdited = useRef(false);
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<DeliveryDestinationCandidate[] | null>(null);
  const [attribution, setAttribution] = useState("");
  const [broadened, setBroadened] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [pin, setPin] = useState<PinPoint | null>(null);
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");
  const [mismatch, setMismatch] = useState<{ label: string; point: PinPoint } | null>(null);
  const [confirmed, setConfirmed] = useState<DeliveryDestinationConfirmation | null>(null);
  const [busy, setBusy] = useState<null | "search" | "select" | "locate" | "confirm">(null);
  const [notice, setNotice] = useState<Notice>(null);
  const ids = { q: useId(), lat: useId(), lng: useId(), check: useId() };

  // Any change drops confirmation and in-flight results.
  const invalidate = useCallback(() => {
    gen.current += 1;
    window.clearTimeout(expiryTimer.current);
    window.clearTimeout(autoSearchTimer.current);
    setConfirmed(null);
    setMismatch(null);
    setBusy(null);
    onChangeRef.current(null);
  }, []);

  useEffect(() => { invalidate(); setPin(null); setCandidates(null); setSelectedIdx(null); setNotice(null); }, [address, city, region, invalidate]);
  useEffect(() => () => { gen.current += 1; window.clearTimeout(expiryTimer.current); window.clearTimeout(autoSearchTimer.current); onChangeRef.current(null); }, []);

  const placePin = useCallback((p: PinPoint) => {
    invalidate();
    manualEdited.current = false;
    setPin(p);
    setManualLat(fmt(p.lat));
    setManualLng(fmt(p.lng));
    setNotice(null);
  }, [invalidate]);

  const runSearch = async (automaticQuery?: string) => {
    const q = (automaticQuery ?? query).trim().slice(0, 255);
    if (q.length < 3) { setNotice({ tone: "warn", text: "Enter at least 3 characters to search." }); return; }
    invalidate();
    const g = gen.current;
    setBusy("search"); setNotice(null); setSelectedIdx(null);
    try {
      const res = await searchRef.current({ data: { query: q } });
      if (g !== gen.current) return;
      setCandidates(res.candidates); setAttribution(res.attribution); setBroadened(Boolean(res.broadened));
      if (!res.candidates.length) setNotice({ tone: "info", text: "No matches found. Place the pin on the map yourself, use your location, or enter coordinates." });
      // A single locality-matching address may be proposed automatically, but
      // it is NOT accepted authority until the shopper explicitly reviews it.
      const only = res.candidates.length === 1 ? res.candidates[0] : undefined;
      if (only?.precision === "address" && !res.broadened
        && only.city.trim().toLowerCase() === city.trim().toLowerCase()
        && only.region.trim().toLowerCase() === region.trim().toLowerCase()) {
        manualEdited.current = false;
        setPin({ lat: only.lat, lng: only.lng });
        setManualLat(fmt(only.lat)); setManualLng(fmt(only.lng));
        setNotice({ tone: "info", text: "We found a possible delivery location. Please check the point below before continuing; it has not been confirmed yet." });
      }
    } catch (e) {
      if (g === gen.current) setNotice(failure(e, "search for this place"));
    } finally { if (g === gen.current) setBusy(null); }
  };

  // Nigerian addresses need not have numbers or postcodes. Search their own
  // area/landmark plus locality automatically, without asserting it is exact.
  useEffect(() => {
    if (!city.trim() || !region.trim() || !address.split(",")[0]?.trim()) return;
    setQuery(address.slice(0, 255));
    autoSearchTimer.current = window.setTimeout(() => { void runSearch(address); }, 1200);
    return () => window.clearTimeout(autoSearchTimer.current);
  }, [address, city, region]);

  const choose = async (idx: number) => {
    const c = candidates?.[idx];
    if (!c) return;
    invalidate();
    const g = gen.current;
    setSelectedIdx(idx); setBusy("select"); setNotice(null);
    try {
      const res = await resolveRef.current({ data: { candidateToken: c.candidateToken } });
      if (g !== gen.current) return;
      manualEdited.current = false;
      setPin({ lat: res.lat, lng: res.lng }); setManualLat(fmt(res.lat)); setManualLng(fmt(res.lng));
      setNotice({ tone: res.precision === "approximate" ? "warn" : "info", text: res.precision === "approximate"
         ? "This is only an approximate area. Move the pin to the actual delivery spot before continuing."
         : "Suggested point placed. Check that it marks your actual delivery spot." });
    } catch (e) {
      if (g === gen.current) { setSelectedIdx(null); setNotice(failure(e, "load this suggestion")); }
    } finally { if (g === gen.current) setBusy(null); }
  };

  const locate = () => {
    if (!("geolocation" in navigator)) { setNotice({ tone: "warn", text: "Location is not available on this device. Place the pin on the map instead." }); return; }
    invalidate();
    const g = gen.current;
    setBusy("locate"); setNotice(null);
    navigator.geolocation.getCurrentPosition((pos) => {
      if (g !== gen.current) return;
      setBusy(null);
      placePin({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      setNotice({ tone: "warn", text: "Device location can be off by many metres. Check the pin is on your delivery building, not just where you are now." });
    }, () => {
      if (g !== gen.current) return;
      setBusy(null);
      setNotice({ tone: "warn", text: "We could not read your location. Place the pin on the map or enter coordinates." });
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };

  const applyManual = () => {
    const p = { lat: Number(manualLat), lng: Number(manualLng) };
    if (manualLat.trim() === "" || manualLng.trim() === "" || !validPoint(p)) {
      setNotice({ tone: "warn", text: "Enter a latitude between -90 and 90 and a longitude between -180 and 180." });
      return;
    }
    placePin(p);
  };

  const nudge = (dLat: number, dLng: number) => { if (pin) placePin({ lat: pin.lat + dLat, lng: pin.lng + dLng }); };

  const doConfirm = async (): Promise<DeliveryDestinationConfirmation | null> => {
    window.clearTimeout(autoSearchTimer.current);
    if (manualEdited.current) {
      setNotice({ tone: "info", text: "Choose Place pin to apply the coordinates you entered, then review the delivery point." });
      return null;
    }
    if (confirmed && Date.parse(confirmed.expiresAt) > Date.now()) return confirmed;
    if (!pin) {
      setNotice({ tone: "info", text: busy === "search"
        ? "We are finding your area. Your address is kept—choose the matching place when the suggestions appear."
        : "Help us identify the right spot: choose a matching suggestion, add a nearby landmark, or use your location. Your address is kept." });
      return null;
    }
    const g = gen.current;
    const point = pin;
    setBusy("confirm"); setNotice(null);
    try {
      if (!mismatch) {
        const res = await resolveRef.current({ data: { point } });
        if (g !== gen.current) return null;
        const returned = { lat: res.lat, lng: res.lng };
        if (!samePoint(returned, point)) {
          // Never move the pin silently; ask the shopper to review once more.
          setMismatch({ label: res.label, point: returned });
          setNotice({ tone: "warn", text: "The map service matched a nearby general area. Your pin has not moved. Check it once more, then choose Confirm location & review order to keep your exact point." });
          return null;
        }
      }
      const result = await confirmRef.current({ data: { address, city, region, lat: point.lat, lng: point.lng, confirmed: true } });
      if (g !== gen.current) return null;
      const ms = Date.parse(result.expiresAt) - Date.now();
      if (!Number.isFinite(ms) || ms <= 0) { setNotice({ tone: "warn", text: "Please review the location again to refresh the delivery charge." }); return null; }
      setConfirmed(result);
      onChangeRef.current(result);
      window.clearTimeout(expiryTimer.current);
      expiryTimer.current = window.setTimeout(() => {
        gen.current += 1;
        setConfirmed(null);
        onChangeRef.current(null);
        setNotice({ tone: "warn", text: "Your location confirmation expired. Check the pin and confirm again." });
      }, Math.min(ms, 2_000_000_000));
      return result;
    } catch (e) {
      if (g === gen.current) setNotice(failure(e, "confirm this delivery point"));
      return null;
    } finally { if (g === gen.current) setBusy(null); }
  };
  useImperativeHandle(ref, () => ({ confirm: doConfirm, resetConfirmation: invalidate }));

  const off = disabled || busy !== null;
  const addressReady = address.trim().length >= 5 && city.trim() && region.trim();

  return (
    <fieldset className="min-w-0 space-y-4 text-sm" data-testid="delivery-location-picker">
      <legend className="font-semibold">Find your delivery location</legend>
      <p className="text-xs leading-relaxed text-secondary">
        We search automatically using your address, area or landmark, city and state—no house number or postcode is needed.
        Choose the matching place and check the point. Your original address and directions are kept.
      </p>

      <div>
        <label htmlFor={ids.q} className="block">Find a place (street, estate or landmark)</label>
        <div className="flex gap-2">
          <input id={ids.q} value={query} maxLength={255} disabled={disabled} data-testid="input-location-search"
            onChange={(e) => { setQuery(e.target.value); if (candidates) { setCandidates(null); setSelectedIdx(null); } invalidate(); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void runSearch(); } }}
            className={inputClass} placeholder="e.g. Admiralty Way, Lekki" />
          <button type="button" onClick={() => void runSearch()} disabled={off} className={`${btn} mt-2 shrink-0`} data-testid="button-location-search">
            <Search size={14} /> {busy === "search" ? "Searching" : "Search"}
          </button>
        </div>
        <button type="button" onClick={() => { invalidate(); setQuery(address.slice(0, 255)); }}
          disabled={off || !address.trim()} className="mt-2 text-xs underline underline-offset-4 text-secondary hover:text-foreground disabled:opacity-50">
          Use my typed address as the search
        </button>
      </div>

      {busy === "search" && <div className="space-y-2" aria-hidden>{[0, 1, 2].map((i) => <div key={i} className="h-12 bg-muted animate-pulse" />)}</div>}

      {candidates && candidates.length > 0 && (
        <div className="space-y-2" data-testid="list-location-candidates">
          <p className="text-xs text-secondary">
            Suggestions can be wrong, even when they look precise. Choosing one only moves the pin; you still need to check it.
            {broadened && " We widened the search because there was no close match, so these are likely only nearby areas."}
          </p>
          <ul className="border border-border divide-y divide-border">
            {candidates.map((c, i) => (
              <li key={`${c.lat}-${c.lng}-${i}`}>
                <button type="button" disabled={off} onClick={() => void choose(i)} data-testid={`button-candidate-${i}`}
                  aria-pressed={selectedIdx === i}
                  className={`w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-muted disabled:opacity-60 ${selectedIdx === i ? "bg-muted" : ""}`}>
                  <MapPin size={16} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block break-words">{c.label}</span>
                    <span className="block text-[11px] uppercase tracking-[.14em] text-secondary mt-1">
                      {c.precision === "approximate" ? "Approximate area - needs correction" : "Street-level suggestion - please verify"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {attribution && <p className="text-[11px] text-secondary" data-testid="text-search-attribution">Search results: {attribution}</p>}

      <Suspense fallback={<div className="h-[300px] sm:h-[360px] w-full bg-muted animate-pulse border border-border" aria-label="Loading map" />}>
        <DeliveryPinMap point={pin} onPick={placePin} disabled={off} />
      </Suspense>
      <p className="text-xs text-secondary">
        {pin ? "Drag the pin or tap the map to move it onto your building." : "The map opens on Nigeria for navigation only. Tap the map to place your pin."}
      </p>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={locate} disabled={off} className={btn} data-testid="button-use-my-location">
          <Crosshair size={14} /> {busy === "locate" ? "Locating" : "Use my location"}
        </button>
        {pin && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Nudge pin about 10 metres">
            <button type="button" className={btn} disabled={off} onClick={() => nudge(0.0001, 0)}>North</button>
            <button type="button" className={btn} disabled={off} onClick={() => nudge(-0.0001, 0)}>South</button>
            <button type="button" className={btn} disabled={off} onClick={() => nudge(0, -0.0001)}>West</button>
            <button type="button" className={btn} disabled={off} onClick={() => nudge(0, 0.0001)}>East</button>
          </div>
        )}
      </div>

      <details className="border border-border px-4 py-3">
        <summary className="cursor-pointer text-xs uppercase tracking-[.14em]">Enter coordinates instead</summary>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end mt-2">
          <label htmlFor={ids.lat} className="block">Latitude
            <input id={ids.lat} inputMode="decimal" value={manualLat} disabled={off} onChange={(e) => { manualEdited.current = true; invalidate(); setManualLat(e.target.value); }} className={inputClass} data-testid="input-latitude" />
          </label>
          <label htmlFor={ids.lng} className="block">Longitude
            <input id={ids.lng} inputMode="decimal" value={manualLng} disabled={off} onChange={(e) => { manualEdited.current = true; invalidate(); setManualLng(e.target.value); }} className={inputClass} data-testid="input-longitude" />
          </label>
          <button type="button" onClick={applyManual} disabled={off} className={btn} data-testid="button-apply-coordinates">Place pin</button>
        </div>
      </details>

      {notice && (
        <p role={notice.tone === "error" ? "alert" : "status"} data-testid="status-location"
          className={`border px-4 py-3 text-sm leading-relaxed ${notice.tone === "error" ? "border-destructive/30 bg-destructive/10 text-destructive" : notice.tone === "warn" ? "border-amber-700/30 bg-amber-50 text-amber-900" : "border-border bg-muted/40"}`}>
          {notice.text}
        </p>
      )}
      {mismatch && !confirmed && (
        <p className="text-xs text-secondary">Service area match: {mismatch.label} ({fmt(mismatch.point.lat)}, {fmt(mismatch.point.lng)}). Your pin: {pin && `${fmt(pin.lat)}, ${fmt(pin.lng)}`}.</p>
      )}

      {confirmed ? (
        <div className="border border-foreground p-4 space-y-2" data-testid="status-location-confirmed">
          <p className="flex items-center gap-2 font-semibold"><ShieldCheck size={16} /> Delivery point confirmed</p>
          <p className="text-xs text-secondary">{fmt(confirmed.point.lat)}, {fmt(confirmed.point.lng)} - valid until {new Date(confirmed.expiresAt).toLocaleTimeString()}</p>
          <p className="text-xs leading-relaxed text-secondary">
            This confirms the map point used to calculate delivery. It does not guarantee a courier can reach a specific house or gate,
            so keep your address, landmarks and directions accurate above.
          </p>
          <button type="button" onClick={invalidate} disabled={disabled} className={btn} data-testid="button-change-location">Change point</button>
        </div>
      ) : pin && (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-secondary">
            {mismatch ? "Your exact pin has been kept. " : ""}
            Check this marks your actual delivery location ({fmt(pin.lat)}, {fmt(pin.lng)}).
            Choose <strong>Confirm location &amp; review order</strong> below to confirm this point and see the delivery charge.
          </p>
          {!addressReady && <p className="text-xs text-secondary">Enter your area or landmark, city and state above.</p>}
        </div>
      )}
    </fieldset>
  );
}

export default DeliveryLocationPicker;
