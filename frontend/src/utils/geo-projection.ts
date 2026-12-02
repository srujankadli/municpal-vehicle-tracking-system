import type { RouteWaypoint, GeoJsonMultiPolygon } from '../types/api.types';

export interface ProjectedPoint {
  x: number;
  y: number;
}

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

/**
 * Official geographic bounding box for Entire Bengaluru Metropolitan City (GBA / BBMP)
 * Covers North (Yelahanka), South (Bommanahalli / Electronic City), East (Whitefield / Mahadevapura),
 * West (Kengeri / RR Nagar), and Central Bengaluru.
 */
export const BENGALURU_CITY_BOUNDS: GeoBounds = {
  minLat: 12.8340,
  maxLat: 13.1430,
  minLon: 77.4600,
  maxLon: 77.7800,
};

const DEFAULT_BOUNDS: GeoBounds = {
  minLat: 13.0010,
  maxLat: 13.0145,
  minLon: 77.6590,
  maxLon: 77.6720,
};

/**
 * Official geographic bounding box for Bengaluru Central City Corporation (BCCC)
 * Latitude range: [12.9163445, 13.0123891] N
 * Longitude range: [77.5438649, 77.6804387] E
 */
export const BENGALURU_CENTRAL_BOUNDS: GeoBounds = {
  minLat: 12.9163445,
  maxLat: 13.0123891,
  minLon: 77.5438649,
  maxLon: 77.6804387,
};

/**
 * Projects a WGS84 geographic coordinate (lat, lon) to a 2D SVG canvas coordinate (x, y).
 * Uses equirectangular planar projection calibrated for local municipal bounds.
 */
export function projectGeoToSvg(
  lat: number | string | null | undefined,
  lon: number | string | null | undefined,
  bounds: GeoBounds = DEFAULT_BOUNDS,
  canvasWidth = 600,
  canvasHeight = 360,
  padding = 44
): ProjectedPoint | null {
  if (lat == null || lon == null) {
    return null;
  }

  const nLat = typeof lat === 'string' ? parseFloat(lat) : lat;
  const nLon = typeof lon === 'string' ? parseFloat(lon) : lon;
  if (isNaN(nLat) || isNaN(nLon)) {
    return null;
  }

  // Reject contextual (0.0, 0.0) or out-of-bounds invalid fixes
  if (Math.abs(nLat) < 0.0001 && Math.abs(nLon) < 0.0001) {
    return null;
  }

  const usableWidth = canvasWidth - 2 * padding;
  const usableHeight = canvasHeight - 2 * padding;

  const latSpan = bounds.maxLat - bounds.minLat || 0.01;
  const lonSpan = bounds.maxLon - bounds.minLon || 0.01;

  // Clamp normalized factors between 0 and 1 with slight margin
  const normX = Math.max(0, Math.min(1, (nLon - bounds.minLon) / lonSpan));
  const normY = Math.max(0, Math.min(1, (nLat - bounds.minLat) / latSpan));

  const x = Math.round(padding + normX * usableWidth);
  // SVG y=0 is at top, higher latitude is north (top)
  const y = Math.round(padding + (1 - normY) * usableHeight);

  return { x, y };
}

/**
 * Generates an SVG path 'd' attribute string connecting route waypoints.
 */
export function generateRouteSvgPath(
  waypoints: RouteWaypoint[],
  bounds: GeoBounds = DEFAULT_BOUNDS,
  canvasWidth = 600,
  canvasHeight = 360
): string {
  if (!waypoints || waypoints.length === 0) return '';

  const points = waypoints
    .map((wp) => projectGeoToSvg(wp.latitude, wp.longitude, bounds, canvasWidth, canvasHeight))
    .filter((pt): pt is ProjectedPoint => pt !== null);

  if (points.length === 0) return '';

  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i].x} ${points[i].y}`;
  }

  return d;
}

/**
 * Generates an SVG path 'd' attribute string from a GeoJSON MultiPolygon or Polygon.
 * Supports evenodd fill rule for interior holes.
 */
export function generateMultiPolygonSvgPath(
  multiPolygon: GeoJsonMultiPolygon | { type?: string; coordinates?: any } | null | undefined,
  bounds: GeoBounds = BENGALURU_CENTRAL_BOUNDS,
  canvasWidth = 800,
  canvasHeight = 600,
  padding = 24
): string {
  if (!multiPolygon || !multiPolygon.coordinates || !Array.isArray(multiPolygon.coordinates)) {
    return '';
  }

  const polygons: number[][][][] =
    multiPolygon.type === 'Polygon'
      ? [multiPolygon.coordinates as number[][][]]
      : (multiPolygon.coordinates as number[][][][]);

  const pathParts: string[] = [];

  for (const poly of polygons) {
    if (!Array.isArray(poly)) continue;
    for (const ring of poly) {
      if (!Array.isArray(ring) || ring.length < 3) continue;

      let ringStr = '';
      for (let i = 0; i < ring.length; i++) {
        const coord = ring[i];
        if (!coord || coord.length < 2) continue;
        const lon = coord[0];
        const lat = coord[1];
        const pt = projectGeoToSvg(lat, lon, bounds, canvasWidth, canvasHeight, padding);
        if (!pt) continue;

        if (ringStr === '') {
          ringStr = `M ${pt.x} ${pt.y}`;
        } else {
          ringStr += ` L ${pt.x} ${pt.y}`;
        }
      }
      if (ringStr !== '') {
        ringStr += ' Z';
        pathParts.push(ringStr);
      }
    }
  }

  return pathParts.join(' ');
}

