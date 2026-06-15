"use client";

import { MapContainer, TileLayer, Marker, useMapEvents } from "react-leaflet";
import L from "leaflet";

const defaultIcon = L.icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

interface MapPickerProps {
  position: [number, number] | null;
  onChange: (pos: [number, number] | null) => void;
}

function LocationMarker({ position, onChange }: MapPickerProps) {
  useMapEvents({
    click(e) {
      onChange([e.latlng.lat, e.latlng.lng]);
    },
  });

  return position === null ? null : (
    <Marker position={position} icon={defaultIcon} />
  );
}

export default function MapPicker({ position, onChange }: MapPickerProps) {
  // No need to track mounted state manually because dynamic(..., { ssr: false })
  // already ensures the component is only rendered on the client.

  return (
    <div className="h-[300px] w-full overflow-hidden rounded-2xl border border-[var(--line)] relative z-0">
      <MapContainer
        center={position || [23.8103, 90.4125]} // Dhaka default
        zoom={12}
        style={{ height: "100%", width: "100%", zIndex: 0 }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <LocationMarker position={position} onChange={onChange} />
      </MapContainer>
    </div>
  );
}