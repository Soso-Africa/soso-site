import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export type PinPoint = { lat: number; lng: number };

export type DeliveryPinMapProps = {
  point: PinPoint | null;
  onPick: (point: PinPoint) => void;
  disabled?: boolean;
};

const NIGERIA_VIEW: L.LatLngExpression = [9.08, 8.68];
const pinIcon = L.divIcon({
  className: "",
  html: '<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:#262626;border:3px solid #f6f1e7;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.35)"></div>',
  iconSize: [22, 22],
  iconAnchor: [11, 22],
});

export default function DeliveryPinMap({ point, onPick, disabled }: DeliveryPinMapProps) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    if (!host.current) return;
    const m = L.map(host.current, { center: NIGERIA_VIEW, zoom: 6, scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m);
    m.on("click", (e: L.LeafletMouseEvent) => {
      if (!disabledRef.current) pickRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
    });
    map.current = m;
    return () => { m.remove(); map.current = null; marker.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!point) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      const mk = L.marker([point.lat, point.lng], { icon: pinIcon, draggable: !disabled, keyboard: true, title: "Delivery point" }).addTo(m);
      mk.on("dragend", () => { const p = mk.getLatLng(); pickRef.current({ lat: p.lat, lng: p.lng }); });
      marker.current = mk;
      m.setView([point.lat, point.lng], Math.max(m.getZoom(), 16));
    } else {
      marker.current.setLatLng([point.lat, point.lng]);
      if (!m.getBounds().pad(-0.1).contains([point.lat, point.lng])) m.panTo([point.lat, point.lng]);
    }
  }, [point, disabled]);

  useEffect(() => {
    const mk = marker.current;
    if (!mk?.dragging) return;
    if (disabled) mk.dragging.disable(); else mk.dragging.enable();
  }, [disabled, point]);

  return (
    <div className="relative isolate z-0 w-full overflow-hidden border border-border">
      <div ref={host} role="application" aria-label="Delivery map. Click or tap to place the delivery pin; drag the pin to adjust."
        className="h-[300px] sm:h-[360px] w-full" data-testid="map-delivery-pin" />
    </div>
  );
}
