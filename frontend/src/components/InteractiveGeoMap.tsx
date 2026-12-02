import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { RouteWaypoint, GeoJsonMultiPolygon } from '../types/api.types';

export type LeafletTileMode = 'street' | 'satellite';

export interface WardPolygonLayerItem {
  wardNumber: number;
  wardName: string;
  wardNameKannada?: string;
  geometry: GeoJsonMultiPolygon;
  isWarning?: boolean;
}

interface InteractiveGeoMapProps {
  mode: LeafletTileMode;
  height?: string;
  centerLat?: number;
  centerLon?: number;
  zoom?: number;
  // Vehicle & Route tracking props
  vehicleMarker?: {
    lat: number;
    lon: number;
    label: string;
    registrationNumber?: string;
    freshness?: string;
    localityName?: string;
  } | null;
  waypoints?: RouteWaypoint[];
  // Ward boundary polygon props (for MunicipalReferenceScreen)
  wardPolygons?: WardPolygonLayerItem[];
  selectedWardNumber?: number | null;
  onSelectWard?: (wardNumber: number) => void;
}

const STREET_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const STREET_ATTR = '&copy; OpenStreetMap contributors';

const SATELLITE_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const SATELLITE_ATTR = 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics';

// Greater Bengaluru City Bounds (Yelahanka to Electronic City, Kengeri to Whitefield)
const BENGALURU_CITY_LEAFLET_BOUNDS: L.LatLngBoundsExpression = [
  [12.8340, 77.4600],
  [13.1430, 77.7800],
];

const BENGALURU_ZONES: Array<{ name: string; lat: number; lon: number }> = [
  { name: 'Yelahanka Zone', lat: 13.1007, lon: 77.5963 },
  { name: 'Dasarahalli Zone', lat: 13.0439, lon: 77.5130 },
  { name: 'Bengaluru North', lat: 13.0285, lon: 77.5890 },
  { name: 'Bengaluru East', lat: 13.0125, lon: 77.6698 },
  { name: 'Mahadevapura / Whitefield', lat: 12.9698, lon: 77.7499 },
  { name: 'Bengaluru Central', lat: 12.9716, lon: 77.5946 },
  { name: 'Bengaluru West', lat: 12.9850, lon: 77.5350 },
  { name: 'RR Nagar / Kengeri', lat: 12.9150, lon: 77.5100 },
  { name: 'Bengaluru South', lat: 12.9050, lon: 77.5850 },
  { name: 'Bommanahalli / Electronic City', lat: 12.8550, lon: 77.6600 },
];

export const InteractiveGeoMap: React.FC<InteractiveGeoMapProps> = ({
  mode,
  height = '380px',
  centerLat = 12.9716,
  centerLon = 77.5946,
  zoom = 14,
  vehicleMarker,
  waypoints,
  wardPolygons,
  selectedWardNumber,
  onSelectWard,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const fitCoordsRef = useRef<L.LatLngExpression[]>([]);

  const handleViewEntireBengaluru = () => {
    const map = mapRef.current;
    if (!map) return;
    map.fitBounds(BENGALURU_CITY_LEAFLET_BOUNDS, { padding: [16, 16] });
  };

  const handleFocusActive = () => {
    const map = mapRef.current;
    if (!map) return;
    const coords = fitCoordsRef.current;
    if (coords.length > 1) {
      map.fitBounds(L.latLngBounds(coords), { padding: [36, 36], maxZoom: 15 });
    } else if (coords.length === 1) {
      map.setView(coords[0], zoom);
    } else {
      map.setView([centerLat, centerLon], zoom);
    }
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [centerLat, centerLon],
      zoom,
      zoomControl: true,
    });

    const overlayGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayGroupRef.current = overlayGroup;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayGroupRef.current = null;
    };
  }, []);

  // Switch tile layer when mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const url = mode === 'satellite' ? SATELLITE_TILE_URL : STREET_TILE_URL;
    const attribution = mode === 'satellite' ? SATELLITE_ATTR : STREET_ATTR;

    tileLayerRef.current = L.tileLayer(url, {
      attribution,
      maxZoom: 19,
    }).addTo(map);
  }, [mode]);

  // Render overlays (vehicle, route waypoints, ward polygons)
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    fitCoordsRef.current = [];

    // Greater Bengaluru City Zone markers (subtle city-wide spatial context)
    BENGALURU_ZONES.forEach((z) => {
      L.circleMarker([z.lat, z.lon], {
        radius: 4,
        color: '#38bdf8',
        weight: 1.5,
        fillColor: '#0f172a',
        fillOpacity: 0.7,
      })
        .bindTooltip(`🏙️ ${z.name}`, { direction: 'top' })
        .addTo(group);
    });

    // 1. Ward Polygons
    if (wardPolygons && wardPolygons.length > 0) {
      const boundsPoints: L.LatLngExpression[] = [];
      let selectedLayer: L.GeoJSON | null = null;

      wardPolygons.forEach((wp) => {
        const isSelected = selectedWardNumber === wp.wardNumber;
        const fillColor = isSelected
          ? '#10b981'
          : wp.isWarning
          ? '#f59e0b'
          : '#0ea5e9';
        const strokeColor = isSelected
          ? '#10b981'
          : mode === 'satellite'
          ? '#fbbf24'
          : '#1e293b';

        const geoLayer = L.geoJSON(
          {
            type: 'Feature',
            properties: { wardNumber: wp.wardNumber },
            geometry: wp.geometry as any,
          } as any,
          {
            style: {
              color: strokeColor,
              weight: isSelected ? 3 : 1.5,
              fillColor,
              fillOpacity: isSelected ? 0.42 : mode === 'satellite' ? 0.18 : 0.2,
            },
          }
        );

        geoLayer.bindTooltip(
          `<strong>Ward ${wp.wardNumber}: ${wp.wardName}</strong>${wp.wardNameKannada ? `<br/>${wp.wardNameKannada}` : ''}`,
          { sticky: true }
        );

        if (onSelectWard) {
          geoLayer.on('click', () => onSelectWard(wp.wardNumber));
        }

        geoLayer.addTo(group);
        if (isSelected) {
          selectedLayer = geoLayer;
        }

        const layerBounds = geoLayer.getBounds();
        if (layerBounds.isValid()) {
          boundsPoints.push(layerBounds.getSouthWest(), layerBounds.getNorthEast());
        }
      });

      fitCoordsRef.current = boundsPoints;
      if (selectedLayer) {
        const sb = (selectedLayer as L.GeoJSON).getBounds();
        if (sb.isValid()) {
          map.fitBounds(sb, { padding: [30, 30], maxZoom: 15 });
        }
      } else {
        // Default to Entire Bengaluru City view so all zones + wards are visible in city context
        map.fitBounds(BENGALURU_CITY_LEAFLET_BOUNDS, { padding: [16, 16] });
      }
      return;
    }

    // 2. Route Polyline & Waypoints
    const fitCoords: L.LatLngExpression[] = [];
    if (waypoints && waypoints.length > 0) {
      const latLngs: L.LatLngExpression[] = [];
      waypoints.forEach((wp, idx) => {
        if (wp.latitude == null || wp.longitude == null) return;
        const pt: L.LatLngExpression = [wp.latitude, wp.longitude];
        latLngs.push(pt);
        fitCoords.push(pt);

        const isStart = idx === 0;
        const isEnd = idx === waypoints.length - 1;
        if (isStart || isEnd || wp.isStop) {
          const color = isStart ? '#0284c7' : isEnd ? '#10b981' : '#f59e0b';
          const label = isStart
            ? '🏛️ Depot'
            : isEnd
            ? '♻️ Compost Plant'
            : `📍 ${wp.stopName || wp.label || 'Stop'}`;

          L.circleMarker(pt, {
            radius: isStart || isEnd ? 8 : 6,
            color: '#ffffff',
            weight: 2,
            fillColor: color,
            fillOpacity: 0.95,
          })
            .bindTooltip(label)
            .addTo(group);
        }
      });

      if (latLngs.length > 1) {
        L.polyline(latLngs, {
          color: mode === 'satellite' ? '#38bdf8' : '#0284c7',
          weight: 4,
          opacity: 0.85,
          dashArray: '8 6',
        }).addTo(group);
      }
    }

    // 3. Live Vehicle Marker
    if (vehicleMarker && vehicleMarker.lat && vehicleMarker.lon) {
      const vPt: L.LatLngExpression = [vehicleMarker.lat, vehicleMarker.lon];
      fitCoords.push(vPt);

      const truckIcon = L.divIcon({
        className: 'custom-truck-leaflet-icon',
        html: `<div style="background:#10b981;color:#fff;border:2px solid #fff;border-radius:8px;padding:4px 7px;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,0.45);display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;">🚛</div>`,
        iconSize: [34, 30],
        iconAnchor: [17, 15],
      });

      L.marker(vPt, { icon: truckIcon })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4;">
            <strong>${vehicleMarker.label}</strong><br/>
            ${vehicleMarker.registrationNumber ? `Reg: ${vehicleMarker.registrationNumber}<br/>` : ''}
            ${vehicleMarker.localityName ? `Locality: ${vehicleMarker.localityName}<br/>` : ''}
            Coords: ${vehicleMarker.lat.toFixed(4)}° N, ${vehicleMarker.lon.toFixed(4)}° E
          </div>`
        )
        .addTo(group);
    }

    fitCoordsRef.current = fitCoords;
    if (fitCoords.length > 1) {
      map.fitBounds(L.latLngBounds(fitCoords), { padding: [36, 36], maxZoom: 16 });
    } else if (fitCoords.length === 1) {
      map.setView(fitCoords[0], zoom);
    }
  }, [vehicleMarker, waypoints, wardPolygons, selectedWardNumber, mode, zoom, onSelectWard]);

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height,
        borderRadius: 'var(--radius-lg, 8px)',
        overflow: 'hidden',
        border: '1px solid var(--border-default)',
      }}
    >
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <div
        style={{
          position: 'absolute',
          top: '10px',
          right: '10px',
          zIndex: 500,
          display: 'flex',
          gap: '0.4rem',
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <button
          type="button"
          onClick={handleViewEntireBengaluru}
          style={{
            background: 'rgba(15, 23, 42, 0.9)',
            color: '#38bdf8',
            padding: '4px 10px',
            borderRadius: '6px',
            fontSize: '0.72rem',
            fontWeight: 700,
            border: '1px solid rgba(56, 189, 248, 0.45)',
            cursor: 'pointer',
          }}
        >
          🌆 Entire Bengaluru City
        </button>
        <button
          type="button"
          onClick={handleFocusActive}
          style={{
            background: 'rgba(15, 23, 42, 0.9)',
            color: '#10b981',
            padding: '4px 10px',
            borderRadius: '6px',
            fontSize: '0.72rem',
            fontWeight: 700,
            border: '1px solid rgba(16, 185, 129, 0.45)',
            cursor: 'pointer',
          }}
        >
          🎯 Focus Active
        </button>
        <div
          style={{
            background: 'rgba(15, 23, 42, 0.85)',
            color: '#f8fafc',
            padding: '4px 10px',
            borderRadius: '6px',
            fontSize: '0.72rem',
            fontWeight: 700,
            border: '1px solid rgba(255,255,255,0.15)',
            pointerEvents: 'none',
          }}
        >
          {mode === 'satellite' ? '🛰️ Satellite Imagery (Esri)' : '🛣️ Street Map (OpenStreetMap)'}
        </div>
      </div>
    </div>
  );
};
