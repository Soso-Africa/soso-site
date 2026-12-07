import React, { Suspense, lazy, useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Crosshair, MapPin, ShieldCheck } from "lucide-react";
import {
  useConfirmDeliveryDestination,
  useResolveDeliveryDestination,
  useSearchDeliveryDestinations,
  type DeliveryDestinationConfirmation,
} from "@workspace/api-client-react";
import { findRelevantDeliveryPlaces, type RelevantDeliveryPlace } from "@/lib/delivery-location-search";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { PinPoint } from "./DeliveryPinMap";

const DeliveryPinMap = lazy(() => import("./DeliveryPinMap"));

export type DeliveryLocationPickerProps = {
  ref?: Ref<DeliveryLocationPickerHandle>;
  address: string;
  city: string;
  region: string;
  onChange: (value: DeliveryDestinationConfirmation | null) => void;
  onNeedHelp?: () => void;
  onContinue?: () => void;
  disabled?: boolean;
};
export type DeliveryLocationPickerHandle = {
  confirm: () => Promise<DeliveryDestinationConfirmation | null>;
  resetConfirmation: () => void;
};

type Notice = { tone: "info" | "warn" | "error"; text: string } | null;

function statusOf(error: unknown): number | undefined {
  return typeof error === "object" && error && "status" in error && typeof (error as { status: unknown }).status === "number"
    ? (error as { status: number }).status : undefined;
}
function failure(error: unknown, action: string): Notice {
  const status = statusOf(error);
  if (status === 422 || status === 400) return { tone: "warn", text: "We couldn’t confirm this spot. Your address is kept. Check the location, city and state, or ask us for help." };
  if (status === 429) return { tone: "error", text: "Too many map requests in a short time. Wait a moment, then try again. Your address is kept." };
  if (status === 503) return { tone: "error", text: "The map service is temporarily unavailable. Try again shortly. Your address is kept." };
  return { tone: "error", text: `Something went wrong while trying to ${action}. Try again. Your address is kept.` };
}
const samePoint = (a: PinPoint, b: PinPoint) => a.lat === b.lat && a.lng === b.lng;

export function DeliveryLocationPicker({ address, city, region, onChange, onNeedHelp, onContinue, disabled, ref }: DeliveryLocationPickerProps) {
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
  const reviewedPoint = useRef<PinPoint | null>(null);
  const pendingReview = useRef(false);
  const [candidates, setCandidates] = useState<RelevantDeliveryPlace[] | null>(null);
  const [attribution, setAttribution] = useState("");
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [pin, setPin] = useState<PinPoint | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [needsLocationReview, setNeedsLocationReview] = useState(false);
  const [confirmed, setConfirmed] = useState<DeliveryDestinationConfirmation | null>(null);
  const [busy, setBusy] = useState<null | "search" | "locate" | "confirm">(null);
  const [notice, setNotice] = useState<Notice>(null);

  // Any change drops confirmation and in-flight results.
  const invalidate = useCallback(() => {
    gen.current += 1;
    window.clearTimeout(expiryTimer.current);
    window.clearTimeout(autoSearchTimer.current);
    reviewedPoint.current = null;
    pendingReview.current = false;
    setConfirmed(null);
    setBusy(null);
    onChangeRef.current(null);
  }, []);

  useEffect(() => {
    invalidate(); setPin(null); setCandidates(null); setSelectedIdx(null); setNotice(null);
    setShowMap(false); setNeedsLocationReview(false);
  }, [address, city, region, invalidate]);
  useEffect(() => () => { gen.current += 1; window.clearTimeout(expiryTimer.current); window.clearTimeout(autoSearchTimer.current); onChangeRef.current(null); }, []);

  const placePin = useCallback((p: PinPoint) => {
    invalidate();
    setPin(p);
    setNeedsLocationReview(false);
    setShowMap(true);
    setNotice(null);
  }, [invalidate]);

  const runSearch = async () => {
    const q = address.trim();
    if (q.length < 3 || !city.trim() || !region.trim()) return;
    invalidate();
    setPin(null); setNeedsLocationReview(false); setShowMap(false);
    const g = gen.current;
    setBusy("search"); setNotice(null); setSelectedIdx(null);
    try {
      const res = await findRelevantDeliveryPlaces(
        { query: q, city, region },
        query => searchRef.current({ data: { query } }),
        () => g === gen.current,
      );
      if (g !== gen.current) return;
      setCandidates(res.candidates); setAttribution(res.attribution);
      if (!res.candidates.length) setNotice({ tone: "info", text: "Add an estate or nearby landmark to your address to help us find it, or use your current location if you are there." });
      // A unique relevant area can centre the optional review map, but cannot
      // become pricing authority without the shopper selecting their spot.
      const only = res.candidates.length === 1 ? res.candidates[0] : undefined;
      if (only) {
        setPin({ lat: only.lat, lng: only.lng });
        setSelectedIdx(0);
        setNeedsLocationReview(only.matchKind === "area" || only.precision === "approximate");
        setShowMap(pendingReview.current);
      }
    } catch (e) {
      if (g === gen.current) setNotice(failure(e, "search for this place"));
    } finally { if (g === gen.current) setBusy(null); }
  };

  // Nigerian addresses need not have numbers or postcodes. Search their own
  // area/landmark plus locality automatically, without asserting it is exact.
  useEffect(() => {
    if (!city.trim() || !region.trim() || !address.split(",")[0]?.trim()) return;
    autoSearchTimer.current = window.setTimeout(() => { void runSearch(); }, 1200);
    return () => window.clearTimeout(autoSearchTimer.current);
  }, [address, city, region]);

  const choose = (idx: number) => {
    const c = candidates?.[idx];
    if (!c) return;
    invalidate();
    setSelectedIdx(idx);
    setPin({ lat: c.lat, lng: c.lng });
    const areaOnly = c.matchKind === "area" || c.precision === "approximate";
    setNeedsLocationReview(areaOnly); setShowMap(true);
    setNotice(null);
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
      const uncertain = !Number.isFinite(pos.coords.accuracy) || pos.coords.accuracy > 100;
      setNeedsLocationReview(uncertain);
      setNotice({ tone: "info", text: uncertain
        ? "Your device could only find the general area. Tap your delivery spot on the map to finish."
        : "Your device location is shown on the map. Check this is the delivery address, not a different place you are visiting." });
    }, () => {
      if (g !== gen.current) return;
      setBusy(null);
      setNotice({ tone: "info", text: "Your device did not share its location. Your address is kept. Choose a matching estate or landmark above, or ask us for help." });
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };

  const doConfirm = async (): Promise<DeliveryDestinationConfirmation | null> => {
    window.clearTimeout(autoSearchTimer.current);
    if (busy) {
      if (busy === "search") pendingReview.current = true;
      return null;
    }
    if (confirmed && Date.parse(confirmed.expiresAt) > Date.now()) return confirmed;
    if (!pin) {
      if (candidates === null) { void runSearch(); pendingReview.current = true; }
      else setNotice({ tone: "info", text: candidates.length
        ? "Choose the place that matches your delivery address."
        : "Add an estate or landmark to your address, or use your current location if you are there." });
      return null;
    }
    if (needsLocationReview || !reviewedPoint.current || !samePoint(reviewedPoint.current, pin)) {
      setShowMap(true); setNotice(null); return null;
    }
    const g = gen.current;
    const point = pin;
    setBusy("confirm"); setNotice(null);
    try {
      // The service may describe a nearby landmark. Its result is provisional:
      // never replace the location explicitly selected/reviewed by the shopper.
      await resolveRef.current({ data: { point } });
      if (g !== gen.current) return null;
      const result = await confirmRef.current({ data: { address, city, region, lat: point.lat, lng: point.lng, confirmed: true } });
      if (g !== gen.current) return null;
      if (!samePoint(result.point, point)) throw new Error("Confirmation moved the selected location");
      const ms = Date.parse(result.expiresAt) - Date.now();
      if (!Number.isFinite(ms) || ms <= 0) { setNotice({ tone: "warn", text: "Please review the location again to refresh the delivery charge." }); return null; }
      setConfirmed(result);
      onChangeRef.current(result);
      window.clearTimeout(expiryTimer.current);
      expiryTimer.current = window.setTimeout(() => {
        gen.current += 1;
        reviewedPoint.current = null;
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

  const acceptLocation = async () => {
    if (!pin || needsLocationReview || off) return;
    // The explicit dialog action is the shopper's review. A ref makes this
    // available synchronously to the parent form, without a state/submit race.
    reviewedPoint.current = { ...pin };
    if (onContinue) { setShowMap(false); onContinue(); }
    else if (await doConfirm()) setShowMap(false);
  };
  const statusMessage = notice && (
    <p role={notice.tone === "error" ? "alert" : "status"} data-testid="status-location"
      className={`text-xs leading-relaxed ${notice.tone === "error" ? "text-destructive" : "text-secondary"}`}>
      {notice.text}
    </p>
  );

  if (!addressReady) return null;

  return (
    <div className="min-w-0 space-y-2 text-sm" data-testid="delivery-location-picker">
      {busy === "search" && <p role="status" className="text-xs text-secondary">Finding your delivery area…</p>}

      {!confirmed && candidates && candidates.length > 0 && (
        <div className="space-y-2" data-testid="list-location-candidates">
          {candidates.length > 1 && <p className="text-xs text-secondary">Which area matches your address?</p>}
          <ul className="border border-border divide-y divide-border">
            {candidates.map((c, i) => (
              <li key={`${c.lat}-${c.lng}-${i}`}>
                <button type="button" disabled={off} onClick={() => void choose(i)} data-testid={`button-candidate-${i}`}
                  aria-pressed={selectedIdx === i}
                  className={`w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-muted disabled:opacity-60 ${selectedIdx === i ? "bg-muted" : ""}`}>
                  <MapPin size={16} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words">{c.label}</span>
                    <span className="block text-[11px] uppercase tracking-[.14em] text-secondary mt-1">
                        {c.matchKind === "area" || c.precision === "approximate"
                          ? "Area match · check delivery spot" : "Street match · check delivery spot"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!confirmed && attribution && <p className="text-[11px] text-secondary" data-testid="text-search-attribution">Search results: {attribution}</p>}

      {!confirmed && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-secondary">
        <button type="button" onClick={locate} disabled={off} className="inline-flex items-center gap-1.5 underline underline-offset-4 disabled:opacity-50" data-testid="button-use-my-location">
          <Crosshair size={14} /> {busy === "locate" ? "Finding your location" : "At this address? Use my location"}
        </button>
        {onNeedHelp && <button type="button" onClick={onNeedHelp} disabled={off}
          className="underline underline-offset-4" data-testid="button-location-help">Address help</button>}
        {pin && selectedIdx === null && <button type="button" onClick={() => setShowMap(true)} disabled={off}
          className="underline underline-offset-4" data-testid="button-check-delivery-spot">Check delivery spot</button>}
        {(candidates?.length === 0 || notice?.tone === "error") && <button type="button" onClick={() => void runSearch()} disabled={off}
          className="underline underline-offset-4" data-testid="button-retry-location-search">Try again</button>}
      </div>}

      {!showMap && statusMessage}

      {confirmed && (
        <div className="flex items-center justify-between gap-3 text-xs" data-testid="status-location-confirmed">
          <span className="inline-flex items-center gap-2"><ShieldCheck size={14} /> Delivery location confirmed</span>
          <button type="button" onClick={() => { invalidate(); setShowMap(true); }} disabled={disabled}
            className="underline underline-offset-4" data-testid="button-change-location">Change</button>
        </div>
      )}
      <Dialog open={showMap} onOpenChange={open => { setShowMap(open); if (!open && busy === "locate") invalidate(); }}>
        <DialogContent className="max-w-xl gap-3 p-4 sm:p-6" data-testid="dialog-delivery-location">
          <DialogTitle>Check your delivery spot</DialogTitle>
          <DialogDescription className="text-sm">
            {needsLocationReview ? "We found the general area, not the exact building. Tap where your delivery should arrive."
              : "Does this mark the right place? Tap to adjust it if needed."}
          </DialogDescription>
          <p className="text-xs text-secondary break-words">{address}</p>
          <Suspense fallback={<div className="h-[300px] w-full bg-muted animate-pulse" aria-label="Loading map" />}>
            <DeliveryPinMap point={pin} onPick={placePin} disabled={off} />
          </Suspense>
          <button type="button" onClick={locate} disabled={off} className="text-xs underline underline-offset-4"
            data-testid="button-dialog-use-my-location">At the delivery address now? Use my current location</button>
          {statusMessage}
          <button type="button" onClick={() => void acceptLocation()} disabled={off || !pin || needsLocationReview}
            className="w-full bg-foreground text-background py-3.5 text-sm font-semibold disabled:opacity-40"
            data-testid="button-accept-delivery-location">Use this spot &amp; review order</button>
          {needsLocationReview && <p className="text-xs text-secondary">Tap your delivery spot to continue. No coordinates needed.</p>}
          {onNeedHelp && <button type="button" onClick={() => { setShowMap(false); onNeedHelp(); }}
            className="text-xs underline underline-offset-4" data-testid="button-dialog-location-help">I need help finding this address</button>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default DeliveryLocationPicker;
