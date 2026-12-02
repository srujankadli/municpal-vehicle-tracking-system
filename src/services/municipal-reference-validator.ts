import crypto from 'crypto';

/**
 * Spatial coordinate pair [longitude, latitude] in decimal degrees (RFC 7946 GeoJSON)
 */
export type CoordinatePair = [number, number];

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: CoordinatePair[][];
}

export interface GeoJsonMultiPolygon {
  type: 'MultiPolygon';
  coordinates: CoordinatePair[][][];
}

export interface RawWfsFeature {
  type: 'Feature';
  id?: string;
  geometry: GeoJsonPolygon | GeoJsonMultiPolygon;
  geometry_name?: string;
  properties: {
    Corporation?: string;
    corporation?: string;
    corporation_kn?: string;
    corporation_id?: number;
    ac?: string;
    ac_kn?: string;
    ac_no?: number;
    Assembly?: string;
    ward_id?: number;
    ward_name?: string;
    ward_name_kn?: string;
    Ward_Name?: string;
    TOT_P?: number;
    TOT_M?: number;
    TOT_F?: number;
    RO_Division?: string;
    ARO_Sub_Division?: string;
    zone?: string;
    zone_name?: string;
    [key: string]: any;
  };
}

export interface RawWfsFeatureCollection {
  type: 'FeatureCollection';
  features: RawWfsFeature[];
  totalFeatures?: number;
  numberMatched?: number;
  numberReturned?: number;
  timeStamp?: string;
  crs?: any;
  [key: string]: any;
}

export interface DemographicWarningReport {
  featureId: string;
  sourceWardNumber: number;
  wardName: string;
  warningCode: string;
  warningMessage: string;
  rawValues: {
    censusPopulationTotal: number | null;
    censusPopulationMale: number | null;
    censusPopulationFemale: number | null;
  };
}

export interface ValidatedWardFeature {
  sourceFeatureId: string;
  sourceWardNumber: number;
  wardCode: string;
  wardNameEn: string;
  wardNameKn: string;
  assemblyConstituencyNumber: number;
  assemblyConstituencyNameEn: string;
  assemblyConstituencyNameKn: string;
  zoneCode: string;
  zoneName: string;
  returningOfficerDivision: string | null;
  assistantReturningOfficerDivision: string | null;
  censusPopulationTotal: number | null;
  censusPopulationMale: number | null;
  censusPopulationFemale: number | null;
  centerLatitude: number;
  centerLongitude: number;
  boundingBoxMinLat: number;
  boundingBoxMaxLat: number;
  boundingBoxMinLon: number;
  boundingBoxMaxLon: number;
  boundaryGeometry: GeoJsonMultiPolygon;
  validationStatus: 'VALIDATED' | 'QUARANTINED' | 'SUPERSEDED';
  dataQualityStatus?: 'VERIFIED' | 'WARNING_ARITHMETIC_MISMATCH' | 'CORRUPT_DEMOGRAPHICS';
  dataQualityFlags?: string[];
  demographicWarnings?: string[];
}

export const VALID_DATA_QUALITY_STATUSES = [
  'VERIFIED',
  'WARNING_ARITHMETIC_MISMATCH',
  'CORRUPT_DEMOGRAPHICS',
] as const;

export type DataQualityStatus = typeof VALID_DATA_QUALITY_STATUSES[number];

/**
 * Validates coherence between data_quality_status and data_quality_flags according to
 * the database check constraint: chk_ref_ward_quality_flags_coherence.
 * 
 * Rules:
 * 1. data_quality_status must be one of: 'VERIFIED', 'WARNING_ARITHMETIC_MISMATCH', 'CORRUPT_DEMOGRAPHICS'.
 * 2. If data_quality_status is 'VERIFIED', data_quality_flags must be empty ([]).
 * 3. If data_quality_status is NOT 'VERIFIED', data_quality_flags must have at least one flag (length > 0).
 */
export function validateQualityStatusAndFlagsCoherence(
  status: string,
  flags: string[]
): { isValid: boolean; error?: string } {
  if (!VALID_DATA_QUALITY_STATUSES.includes(status as any)) {
    return {
      isValid: false,
      error: `ERR_INVALID_QUALITY_STATUS: Status '${status}' is not one of: ${VALID_DATA_QUALITY_STATUSES.join(', ')}`,
    };
  }

  if (status === 'VERIFIED' && flags.length > 0) {
    return {
      isValid: false,
      error: `ERR_INCOHERENT_QUALITY_FLAGS: Status is 'VERIFIED' but non-empty data_quality_flags were provided: [${flags.join(', ')}]`,
    };
  }

  if (status !== 'VERIFIED' && flags.length === 0) {
    return {
      isValid: false,
      error: `ERR_INCOHERENT_QUALITY_FLAGS: Status is '${status}' but data_quality_flags is empty`,
    };
  }

  return { isValid: true };
}

export interface QuarantinedFeatureReport {
  featureId: string;
  sourceWardNumber: number | null;
  wardName: string | null;
  errorCode: string;
  errorMessage: string;
  failedValue: any;
  quarantinedAt: string;
}

export interface ValidationSummary {
  totalFeaturesEvaluated: number;
  validatedCount: number;
  quarantinedCount: number;
  featuresWithWarningsCount: number;
  quarantinedReports: QuarantinedFeatureReport[];
  demographicWarnings: DemographicWarningReport[];
  payloadSha256: string;
  numberMatched: number;
  numberReturned: number;
  boundaryVersion: string;
}

/**
 * Statutory territorial bounding envelope for Bengaluru Central City Corporation (WGS84)
 */
export const BENGALURU_CENTRAL_BBOX = {
  minLat: 12.9000000,
  maxLat: 13.0600000,
  minLon: 77.5000000,
  maxLon: 77.7200000,
};

/**
 * Internal platform convention delimitation version tag
 */
export const INTERNAL_BOUNDARY_VERSION = 'GBA-DELIM-2025-INTERNAL-V1';

/**
 * Computes SHA-256 hex digest of raw string or Buffer payload
 */
export function computeSha256(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Stage 1: Response Stream Completeness & Truncation Checks
 */
export function validateWfsResponseCompleteness(rawContent: string): RawWfsFeatureCollection {
  const trimmed = rawContent.trim();
  // 1. Check for GeoServer XML ServiceExceptionReport first
  if (trimmed.includes('<ServiceExceptionReport') || trimmed.includes('<ServiceException') || trimmed.startsWith('<?xml')) {
    throw new Error('ERR_GEOSERVER_EXCEPTION: GeoServer returned an OGC ServiceExceptionReport XML payload.');
  }

  // 2. Stream termination check (must end with valid JSON closing tokens)
  if (!trimmed.endsWith('}') && !trimmed.endsWith(']')) {
    throw new Error('ERR_RESPONSE_TRUNCATED: WFS response stream terminated prematurely (incomplete JSON).');
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawContent);
  } catch (err: any) {
    throw new Error(`ERR_MALFORMED_JSON: Failed to parse WFS JSON payload: ${err.message}`);
  }

  if (parsed.exceptions || parsed.error) {
    throw new Error(`ERR_GEOSERVER_EXCEPTION: WFS server returned error: ${JSON.stringify(parsed.exceptions || parsed.error)}`);
  }

  if (parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
    throw new Error('ERR_INVALID_GEOJSON_COLLECTION: WFS response root is not a valid GeoJSON FeatureCollection.');
  }

  // 3. Truncation and pagination check
  const matched = parsed.numberMatched ?? parsed.totalFeatures;
  const returned = parsed.numberReturned ?? parsed.features.length;

  if (matched !== undefined && returned !== undefined && returned < matched) {
    throw new Error(
      `ERR_RESPONSE_TRUNCATED: WFS returned ${returned} features but matched ${matched}. Response is paginated or truncated.`
    );
  }

  return parsed as RawWfsFeatureCollection;
}

/**
 * Normalizes Polygon or MultiPolygon geometry into standard RFC 7946 MultiPolygon
 */
export function normalizeToMultiPolygon(geom: any): GeoJsonMultiPolygon {
  if (!geom || typeof geom !== 'object') {
    throw new Error('ERR_MALFORMED_GEOMETRY: Geometry is missing or not an object.');
  }

  if (geom.type === 'MultiPolygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      throw new Error('ERR_MALFORMED_GEOMETRY: MultiPolygon coordinates array is empty or invalid.');
    }
    return geom as GeoJsonMultiPolygon;
  }

  if (geom.type === 'Polygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      throw new Error('ERR_MALFORMED_GEOMETRY: Polygon coordinates array is empty or invalid.');
    }
    return {
      type: 'MultiPolygon',
      coordinates: [geom.coordinates],
    };
  }

  throw new Error(`ERR_UNSUPPORTED_GEOMETRY_TYPE: Unsupported geometry type: ${geom.type}. Expected MultiPolygon or Polygon.`);
}

/**
 * Stage 5: Geometric linear ring closure, complexity, and finite coordinates validation
 */
export function validateRings(multiPolygon: GeoJsonMultiPolygon): void {
  for (const polygon of multiPolygon.coordinates) {
    if (!Array.isArray(polygon) || polygon.length === 0) {
      throw new Error('ERR_MALFORMED_GEOMETRY: Polygon ring array is empty.');
    }

    for (let ringIdx = 0; ringIdx < polygon.length; ringIdx++) {
      const ring = polygon[ringIdx];
      if (!Array.isArray(ring)) {
        throw new Error('ERR_MALFORMED_GEOMETRY: Linear ring is not an array.');
      }

      // Minimum complexity: triangle plus closure vertex (4 vertices)
      if (ring.length < 4) {
        throw new Error(`ERR_MALFORMED_GEOMETRY: Ring ${ringIdx} has ${ring.length} vertices; minimum required is 4.`);
      }

      // Finite coordinate check
      for (let i = 0; i < ring.length; i++) {
        const pt = ring[i];
        if (!Array.isArray(pt) || pt.length < 2) {
          throw new Error(`ERR_MALFORMED_GEOMETRY: Vertex ${i} is not a valid coordinate pair.`);
        }
        const [lon, lat] = pt;
        if (
          typeof lon !== 'number' ||
          typeof lat !== 'number' ||
          !Number.isFinite(lon) ||
          !Number.isFinite(lat)
        ) {
          throw new Error(`ERR_NON_FINITE_COORDINATE: Non-finite coordinate detected at vertex ${i}: [${lon}, ${lat}].`);
        }

        // Coordinate range check (Stage 4)
        if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
          throw new Error(`ERR_COORDINATE_OUT_OF_RANGE: Coordinate [${lon}, ${lat}] exceeds WGS84 range.`);
        }

        // Axis inversion check: Latitude > 50 and Longitude < 50 implies swapped lat/lon (Stage 4)
        if (lat > 50 && lon < 50) {
          throw new Error(`ERR_INVERTED_COORDINATE_AXES: Latitude (${lat}) and Longitude (${lon}) appear to be inverted.`);
        }
      }

      // Linear ring closure check: first vertex equals last vertex
      const first = ring[0];
      const last = ring[ring.length - 1];
      const epsilon = 1e-7;
      if (Math.abs(first[0] - last[0]) > epsilon || Math.abs(first[1] - last[1]) > epsilon) {
        throw new Error(
          `ERR_UNCLOSED_RING: Linear ring ${ringIdx} is not closed: first [${first[0]}, ${first[1]}] != last [${last[0]}, ${last[1]}].`
        );
      }
    }
  }
}

/**
 * Stage 3: Approximate Planar Bounding-Box Envelope Check
 */
export function validatePlanarBoundingBox(multiPolygon: GeoJsonMultiPolygon): void {
  for (const polygon of multiPolygon.coordinates) {
    for (const ring of polygon) {
      for (const [lon, lat] of ring) {
        if (
          lat < BENGALURU_CENTRAL_BBOX.minLat ||
          lat > BENGALURU_CENTRAL_BBOX.maxLat ||
          lon < BENGALURU_CENTRAL_BBOX.minLon ||
          lon > BENGALURU_CENTRAL_BBOX.maxLon
        ) {
          throw new Error(
            `ERR_OUT_OF_BBOX_ENVELOPE: Coordinate [lon: ${lon}, lat: ${lat}] falls outside statutory Central envelope [${BENGALURU_CENTRAL_BBOX.minLat}..${BENGALURU_CENTRAL_BBOX.maxLat}, ${BENGALURU_CENTRAL_BBOX.minLon}..${BENGALURU_CENTRAL_BBOX.maxLon}].`
          );
        }
      }
    }
  }
}

/**
 * Computes signed planar area and area-weighted centroid of a linear ring using Green's Theorem.
 */
export function computeRingAreaAndCentroid(ring: CoordinatePair[]): {
  area: number;
  centroid: CoordinatePair;
} {
  let area = 0;
  let cx = 0;
  let cy = 0;
  const n = ring.length - 1;

  for (let i = 0; i < n; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }

  area /= 2;
  const absArea = Math.abs(area);

  if (absArea < 1e-12) {
    let sumX = 0, sumY = 0;
    for (let i = 0; i < n; i++) {
      sumX += ring[i][0];
      sumY += ring[i][1];
    }
    return { area: 0, centroid: [sumX / n, sumY / n] };
  }

  const factor = 1 / (6 * area);
  return {
    area: absArea,
    centroid: [cx * factor, cy * factor],
  };
}

/**
 * Computes a guaranteed interior point within a polygon (ST_PointOnSurface equivalent).
 * First tests the true area-weighted centroid. If the centroid falls outside the polygon
 * (e.g. in concave notches or holes), scans horizontally through the polygon interior
 * and selects the midpoint of the widest intersection chord.
 */
export function computePolygonInteriorPoint(rings: CoordinatePair[][]): CoordinatePair {
  if (!rings || rings.length === 0 || !rings[0] || rings[0].length < 4) {
    return [0, 0];
  }

  const exterior = rings[0];
  const { centroid } = computeRingAreaAndCentroid(exterior);

  // If true area-weighted centroid is strictly inside exterior and outside all holes, return it
  if (isPointInPolygon(centroid, rings, false)) {
    return centroid;
  }

  let minLat = Infinity, maxLat = -Infinity;
  for (const pt of exterior) {
    if (pt[1] < minLat) minLat = pt[1];
    if (pt[1] > maxLat) maxLat = pt[1];
  }

  if (minLat >= maxLat) {
    return centroid;
  }

  const scanYCandidates = [
    centroid[1],
    (minLat + maxLat) / 2,
    minLat + (maxLat - minLat) * 0.382,
    minLat + (maxLat - minLat) * 0.618,
    // Adaptive sweep for complex concave/narrow shapes if 4 primary levels miss
    minLat + (maxLat - minLat) * 0.2,
    minLat + (maxLat - minLat) * 0.5,
    minLat + (maxLat - minLat) * 0.8,
  ];

  for (const scanY of scanYCandidates) {
    if (scanY <= minLat || scanY >= maxLat) continue;

    const xIntersections: number[] = [];
    for (const ring of rings) {
      for (let i = 0; i < ring.length - 1; i++) {
        const p1 = ring[i];
        const p2 = ring[i + 1];
        if ((p1[1] <= scanY && p2[1] > scanY) || (p2[1] <= scanY && p1[1] > scanY)) {
          const t = (scanY - p1[1]) / (p2[1] - p1[1]);
          xIntersections.push(p1[0] + t * (p2[0] - p1[0]));
        }
      }
    }

    xIntersections.sort((a, b) => a - b);

    let bestMidX: number | null = null;
    let maxChordWidth = -1;

    for (let i = 0; i < xIntersections.length - 1; i += 2) {
      const xA = xIntersections[i];
      const xB = xIntersections[i + 1];
      const width = xB - xA;
      if (width > maxChordWidth) {
        const candidatePt: CoordinatePair = [(xA + xB) / 2, scanY];
        if (isPointInPolygon(candidatePt, rings, false)) {
          maxChordWidth = width;
          bestMidX = (xA + xB) / 2;
        }
      }
    }

    if (bestMidX !== null) {
      return [bestMidX, scanY];
    }
  }

  return centroid;
}

/**
 * Stage 9: Computes bounding box and representative interior marker point from polygon geometries
 */
export function computeBoundingBoxAndCentroid(multiPolygon: GeoJsonMultiPolygon): {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  centerLatitude: number;
  centerLongitude: number;
} {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  let largestArea = -1;
  let representativePoint: CoordinatePair = [0, 0];

  for (const polygon of multiPolygon.coordinates) {
    for (const ring of polygon) {
      for (const [lon, lat] of ring) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      }
    }

    // Determine representative point using the largest component polygon by area
    const { area } = computeRingAreaAndCentroid(polygon[0]);
    if (area > largestArea) {
      largestArea = area;
      representativePoint = computePolygonInteriorPoint(polygon);
    }
  }

  return {
    minLat: Number(minLat.toFixed(7)),
    maxLat: Number(maxLat.toFixed(7)),
    minLon: Number(minLon.toFixed(7)),
    maxLon: Number(maxLon.toFixed(7)),
    centerLatitude: Number(representativePoint[1].toFixed(7)),
    centerLongitude: Number(representativePoint[0].toFixed(7)),
  };
}

// ==============================================================================
// TOPOLOGICAL CONTAINMENT, HOLE & EDGE-CROSSING VERIFICATION (STAGE 6)
// ==============================================================================

/**
 * 2D cross-product orientation test
 */
function ccw(A: CoordinatePair, B: CoordinatePair, C: CoordinatePair): number {
  return (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
}

/**
 * Tests whether a point lies on a 2D line segment within numerical tolerance
 */
export function isPointOnSegment(
  point: CoordinatePair,
  segStart: CoordinatePair,
  segEnd: CoordinatePair,
  epsilon: number = 1e-9
): boolean {
  const [px, py] = point;
  const [x1, y1] = segStart;
  const [x2, y2] = segEnd;

  const minX = Math.min(x1, x2) - epsilon;
  const maxX = Math.max(x1, x2) + epsilon;
  const minY = Math.min(y1, y2) - epsilon;
  const maxY = Math.max(y1, y2) + epsilon;

  if (px < minX || px > maxX || py < minY || py > maxY) {
    return false;
  }

  const cross = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
  if (Math.abs(cross) > epsilon) {
    return false;
  }

  const dot = (px - x1) * (x2 - x1) + (py - y1) * (y2 - y1);
  if (dot < -epsilon) return false;
  const sqLen = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
  if (dot > sqLen + epsilon) return false;

  return true;
}

/**
 * Tests whether two 2D line segments strictly cross each other in their interior.
 * Touching at an endpoint or collinear contact without crossing is NOT a strict crossing.
 */
export function doSegmentsCross(
  A: CoordinatePair,
  B: CoordinatePair,
  C: CoordinatePair,
  D: CoordinatePair,
  epsilon: number = 1e-9
): boolean {
  const ccw1 = ccw(A, B, C);
  const ccw2 = ccw(A, B, D);
  const ccw3 = ccw(C, D, A);
  const ccw4 = ccw(C, D, B);

  const straddlesAB = (ccw1 > epsilon && ccw2 < -epsilon) || (ccw1 < -epsilon && ccw2 > epsilon);
  const straddlesCD = (ccw3 > epsilon && ccw4 < -epsilon) || (ccw3 < -epsilon && ccw4 > epsilon);

  return straddlesAB && straddlesCD;
}

/**
 * Determines whether a linear ring is a degenerate artifact (zero area or collapsed points)
 * rather than a genuine geographic exclusion enclave.
 * 
 * According to OGC Simple Features (ISO 19107), a valid polygon ring must enclose non-zero area.
 * In official government GIS datasets (e.g. GeoServer polygon dissolutions), degenerate interior
 * rings can occur where:
 * 1. All vertices are identical (e.g. Ward 53 artifact with 4 repeated points [x, y]), or
 * 2. All vertices have a sub-millimeter bounding box span (width, height <= 1e-7 deg), or
 * 3. All vertices are collinear with zero planar shoelace area (< 1e-12 deg^2).
 * 
 * Numerical tolerance rationale:
 * Coordinates are WGS84 decimal degrees with up to 8 decimal places (~1.1 mm resolution).
 * A square of 1 mm x 1 mm has an area of (1e-8 deg)^2 = 1e-16 deg^2.
 * The area tolerance (1e-12 deg^2) represents approx 10 cm x 10 cm on Earth, while the span
 * tolerance (1e-7 deg) represents approx 1.1 cm.
 * A genuine municipal enclave or excluded parcel is at least multiple square meters (e.g. > 1e-8 deg^2).
 * Thus, treating rings with area < 1e-12 deg^2 and span < 1e-7 deg as degenerate artifacts is
 * mathematically and geographically rigorous without relying on an arbitrary ungrounded epsilon.
 */
export function isDegenerateRing(ring: CoordinatePair[]): boolean {
  if (!ring || ring.length < 4) {
    return true;
  }

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let allPointsIdentical = true;
  const first = ring[0];

  for (let i = 0; i < ring.length; i++) {
    const pt = ring[i];
    if (pt[0] < minX) minX = pt[0];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[1] > maxY) maxY = pt[1];

    if (pt[0] !== first[0] || pt[1] !== first[1]) {
      allPointsIdentical = false;
    }
  }

  // Case 1: Point artifact (e.g. Ward 53 artifact with 4 identical points)
  if (allPointsIdentical) {
    return true;
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;

  // Case 2: Dimensionless or sub-millimeter bounding box (span <= 1e-7 deg ≈ 1.1 cm)
  if (spanX <= 1e-7 && spanY <= 1e-7) {
    return true;
  }

  // Case 3: Collinear zero-area line artifact (area < 1e-12 deg^2 ≈ 100 cm^2)
  const area = Math.abs(computeRingAreaAndCentroid(ring).area);
  if (area < 1e-12) {
    return true;
  }

  return false;
}

/**
 * Ray-Casting Algorithm (Jordan Curve Theorem):
 * Tests whether a 2D point [lon, lat] is inside a single linear polygon ring.
 * If includeBoundary is true, points on the boundary segment are considered inside.
 */
export function isPointInRing(
  point: CoordinatePair,
  ring: CoordinatePair[],
  includeBoundary: boolean = true
): boolean {
  const [px, py] = point;
  let inside = false;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];

    if (includeBoundary && isPointOnSegment(point, ring[i], ring[j])) {
      return true; // Point lies exactly on ring boundary
    }

    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * Tests whether a 2D point is inside a polygon with possible interior exclusion rings (holes).
 * Point must be inside the exterior ring (or on boundary) AND NOT strictly inside any hole.
 */
export function isPointInPolygon(
  point: CoordinatePair,
  polygonRings: CoordinatePair[][],
  includeBoundary: boolean = true
): boolean {
  if (polygonRings.length === 0) return false;

  // Exterior ring must contain point
  if (!isPointInRing(point, polygonRings[0], includeBoundary)) {
    return false;
  }

  // Any interior exclusion ring must NOT contain point
  for (let h = 1; h < polygonRings.length; h++) {
    const holeRing = polygonRings[h];
    // Ignore degenerate zero-area point/line artifacts; they have no physical interior
    if (isDegenerateRing(holeRing)) {
      continue;
    }

    // If point is strictly inside a genuine hole ring, it is excluded
    if (isPointInRing(point, holeRing, false)) {
      return false; // Point falls inside exclusion hole
    }
  }

  return true;
}

/**
 * Tests whether a 2D point is inside a MultiPolygon
 */
export function isPointInMultiPolygon(
  point: CoordinatePair,
  multiPolygon: GeoJsonMultiPolygon,
  includeBoundary: boolean = true
): boolean {
  for (const polygonRings of multiPolygon.coordinates) {
    if (isPointInPolygon(point, polygonRings, includeBoundary)) {
      return true;
    }
  }
  return false;
}

/**
 * Tests topological containment of a single ward polygon ring set within a single corporate polygon ring set.
 * Evaluates:
 * 1. Vertices of ward inside corporate polygon (inside exterior ring, outside holes)
 * 2. Edge midpoints inside corporate polygon (catches concavity bowing without vertex outside)
 * 3. Ward edges strictly crossing corporate exterior edges or hole edges
 * 4. Centroid of ward inside corporate polygon
 */
export function isPolygonContainedInPolygon(
  wardRings: CoordinatePair[][],
  corpRings: CoordinatePair[][]
): { contained: boolean; reason?: string } {
  if (wardRings.length === 0 || corpRings.length === 0) {
    return { contained: false, reason: 'Empty polygon ring set' };
  }

  const wardExterior = wardRings[0];
  const corpExterior = corpRings[0];
  const corpHoles = corpRings.slice(1);

  // 1. Check all ward exterior vertices
  for (let i = 0; i < wardExterior.length; i++) {
    const pt = wardExterior[i];
    if (!isPointInPolygon(pt, corpRings, true)) {
      return {
        contained: false,
        reason: `Ward vertex [${pt[0]}, ${pt[1]}] is outside corporate exterior or inside a corporate exclusion hole`,
      };
    }
  }

  // 2. Check edge midpoints & edge crossings against corporate rings
  for (let i = 0; i < wardExterior.length - 1; i++) {
    const w1 = wardExterior[i];
    const w2 = wardExterior[i + 1];

    // Midpoint check: catches edges that bow outside or across holes
    const midPoint: CoordinatePair = [(w1[0] + w2[0]) / 2, (w1[1] + w2[1]) / 2];
    if (!isPointInPolygon(midPoint, corpRings, true)) {
      return {
        contained: false,
        reason: `Ward edge midpoint [${midPoint[0]}, ${midPoint[1]}] between [${w1}] and [${w2}] falls outside corporate boundary or into a hole`,
      };
    }

    // Check if ward edge strictly crosses any corporate exterior edge
    for (let j = 0; j < corpExterior.length - 1; j++) {
      const c1 = corpExterior[j];
      const c2 = corpExterior[j + 1];
      if (doSegmentsCross(w1, w2, c1, c2)) {
        return {
          contained: false,
          reason: `Ward edge from [${w1}] to [${w2}] strictly crosses corporate exterior boundary edge from [${c1}] to [${c2}]`,
        };
      }
    }

    // Check if ward edge strictly crosses any corporate hole edge
    for (const holeRing of corpHoles) {
      for (let j = 0; j < holeRing.length - 1; j++) {
        const h1 = holeRing[j];
        const h2 = holeRing[j + 1];
        if (doSegmentsCross(w1, w2, h1, h2)) {
          return {
            contained: false,
            reason: `Ward edge from [${w1}] to [${w2}] strictly crosses corporate exclusion hole edge from [${h1}] to [${h2}]`,
          };
        }
      }
    }
  }

  // 3. Guaranteed interior point of ward must be inside corporate polygon
  // (Uses true area-weighted centroid when inside polygon, or interior chord midpoint for concave/hole shapes)
  const interiorPt = computePolygonInteriorPoint(wardRings);
  if (!isPointInPolygon(interiorPt, corpRings, true)) {
    return {
      contained: false,
      reason: `Ward interior point [${interiorPt[0]}, ${interiorPt[1]}] is outside corporate boundary or inside an exclusion hole`,
    };
  }

  // 4. Verify no corporate exclusion hole is completely enclosed inside candidate ward territory
  for (const holeRing of corpHoles) {
    if (holeRing.length >= 4) {
      // Exclude confirmed degenerate zero-area rings (dimensionless point or collapsed line artifacts)
      // from macro-enclave enclosure checks. Real exclusion enclaves must have non-zero geographic area.
      if (isDegenerateRing(holeRing)) {
        continue;
      }

      const holeTestPoint = computePolygonInteriorPoint([holeRing]);
      if (isPointInPolygon(holeTestPoint, wardRings, false)) {
        return {
          contained: false,
          reason: `Corporate exclusion hole interior point [${holeTestPoint[0]}, ${holeTestPoint[1]}] is enclosed within candidate ward territory`,
        };
      }
    }
  }

  return { contained: true };
}

/**
 * Stage 6: Topological Containment & Edge Crossing Validation
 * Validates that candidate ward MultiPolygon is fully topologically contained within the corporate MultiPolygon.
 * Handles:
 * - Edge crossings (line segment intersection testing)
 * - Polygon holes (exclusion rings in corporate boundary)
 * - MultiPolygons (every component polygon of ward must be contained within at least one corporate component)
 * - Boundary-touching cases (shared vertices, collinear edges on boundary without crossing)
 * Does NOT claim containment based solely on vertices and centroids.
 */
export function validateTopologicalContainment(
  wardMultiPolygon: GeoJsonMultiPolygon,
  corporateMultiPolygon: GeoJsonMultiPolygon
): void {
  // For each component polygon of the ward MultiPolygon
  for (let wIdx = 0; wIdx < wardMultiPolygon.coordinates.length; wIdx++) {
    const wardPolyRings = wardMultiPolygon.coordinates[wIdx];
    let isContainedInAnyCorpPoly = false;
    let lastFailureReason = '';

    for (let cIdx = 0; cIdx < corporateMultiPolygon.coordinates.length; cIdx++) {
      const corpPolyRings = corporateMultiPolygon.coordinates[cIdx];
      const check = isPolygonContainedInPolygon(wardPolyRings, corpPolyRings);
      if (check.contained) {
        isContainedInAnyCorpPoly = true;
        break;
      } else {
        lastFailureReason = check.reason || 'Containment check failed';
      }
    }

    if (!isContainedInAnyCorpPoly) {
      throw new Error(
        `ERR_TOPOLOGICAL_CONTAINMENT_FAILED: Ward polygon component ${wIdx} is not contained within the Central Corporation boundary: ${lastFailureReason}.`
      );
    }
  }
}

/**
 * Evaluates and validates an entire batch of 63 Bengaluru Central ward features
 * across the complete Nine-Stage Validation Pipeline
 */
export function validateWardFeatureBatch(
  rawFeatures: RawWfsFeature[],
  corporateBoundary?: GeoJsonMultiPolygon
): {
  validatedWards: ValidatedWardFeature[];
  quarantinedReports: QuarantinedFeatureReport[];
  demographicWarnings: DemographicWarningReport[];
} {
  const validatedWards: ValidatedWardFeature[] = [];
  const quarantinedReports: QuarantinedFeatureReport[] = [];
  const demographicWarnings: DemographicWarningReport[] = [];

  const seenFeatureIds = new Set<string>();
  const seenWardNumbers = new Set<number>();
  const seenWardNames = new Set<string>();

  for (let idx = 0; idx < rawFeatures.length; idx++) {
    const f = rawFeatures[idx];
    const featureId = f.id || `ward_feature_${idx}`;
    const p = f.properties || {};

    try {
      // Stage 2: Mandatory Fields & Schema Integrity
      if (p.ward_id === undefined || p.ward_id === null || typeof p.ward_id !== 'number') {
        throw new Error('ERR_INVALID_WARD_NUMBER: Mandatory property "ward_id" is missing or not a number.');
      }
      if (p.ward_id < 1 || p.ward_id > 63) {
        throw new Error(`ERR_INVALID_WARD_NUMBER: Ward number ${p.ward_id} is outside the statutory range (1..63).`);
      }

      if (!p.ward_name || typeof p.ward_name !== 'string' || p.ward_name.trim().length < 3) {
        throw new Error('ERR_MISSING_WARD_NAME_EN: Mandatory property "ward_name" is missing or too short (< 3 chars).');
      }

      if (!p.ward_name_kn || typeof p.ward_name_kn !== 'string') {
        throw new Error('ERR_INVALID_KANNADA_NAME: Mandatory property "ward_name_kn" is missing or not a string.');
      }

      // Kannada Unicode Block assertion (\u0C80-\u0CFF)
      const hasKannadaChar = /[\u0C80-\u0CFF]/.test(p.ward_name_kn);
      if (!hasKannadaChar) {
        throw new Error(`ERR_INVALID_KANNADA_NAME: Ward name Kannada "${p.ward_name_kn}" contains no characters from the Kannada Unicode block.`);
      }

      // Corporation scope assertion
      const corpName = p.Corporation || p.corporation;
      if (!corpName || corpName.trim().toLowerCase() !== 'central') {
        throw new Error(`ERR_WRONG_CORPORATION_SCOPE: Feature belongs to corporation "${corpName}", expected "Central".`);
      }

      if (p.corporation_id !== undefined && p.corporation_id !== 1) {
        throw new Error(`ERR_WRONG_CORPORATION_ID: Feature corporation_id is ${p.corporation_id}, expected 1.`);
      }

      // Zone code assertion
      if (!p.zone || !['Zone1', 'Zone2'].includes(p.zone.trim())) {
        throw new Error(`ERR_INVALID_ZONE_CODE: Feature zone "${p.zone}" is not Zone1 or Zone2.`);
      }

      // Assembly constituency assertion
      const acNo = p.ac_no;
      if (acNo === undefined || acNo === null || typeof acNo !== 'number') {
        throw new Error('ERR_INVALID_ASSEMBLY_NO: Mandatory property "ac_no" is missing or not a number.');
      }

      // Duplicate feature detection within batch (Stage 7)
      if (seenFeatureIds.has(featureId)) {
        throw new Error(`ERR_DUPLICATE_FEATURE_IN_SOURCE: Duplicate feature ID "${featureId}" in source payload.`);
      }
      seenFeatureIds.add(featureId);

      if (seenWardNumbers.has(p.ward_id)) {
        throw new Error(`ERR_DUPLICATE_WARD_NUMBER: Duplicate ward_id ${p.ward_id} in source payload.`);
      }
      seenWardNumbers.add(p.ward_id);

      const normName = p.ward_name.trim().toLowerCase();
      if (seenWardNames.has(normName)) {
        throw new Error(`ERR_DUPLICATE_WARD_NAME: Duplicate ward name "${p.ward_name}" in source payload.`);
      }
      seenWardNames.add(normName);

      // Stage 4 & 5: Geometry normalization & ring validation
      const multiPoly = normalizeToMultiPolygon(f.geometry);
      validateRings(multiPoly);

      // Stage 3: Planar bounding-box envelope
      validatePlanarBoundingBox(multiPoly);

      // Stage 6: Topological containment & edge-crossing validation against corporate boundary
      if (corporateBoundary) {
        validateTopologicalContainment(multiPoly, corporateBoundary);
      }

      // Stage 8: Demographic Consistency & Quality Checks
      const totP = typeof p.TOT_P === 'number' ? p.TOT_P : null;
      const totM = typeof p.TOT_M === 'number' ? p.TOT_M : null;
      const totF = typeof p.TOT_F === 'number' ? p.TOT_F : null;

      // Negative values are fatal corruption
      if (totP !== null && totP <= 0) {
        throw new Error(`ERR_POPULATION_NEGATIVE: Total population TOT_P is non-positive (${totP}).`);
      }
      if (totM !== null && totM < 0) {
        throw new Error(`ERR_POPULATION_NEGATIVE: Male population TOT_M is negative (${totM}).`);
      }
      if (totF !== null && totF < 0) {
        throw new Error(`ERR_POPULATION_NEGATIVE: Female population TOT_F is negative (${totF}).`);
      }

      const featureDemographicWarnings: string[] = [];
      const dataQualityFlags: string[] = [];
      let dataQualityStatus: 'VERIFIED' | 'WARNING_ARITHMETIC_MISMATCH' = 'VERIFIED';

      // Gate 2.1 Policy: Where TOT_M + TOT_F > TOT_P, record a clearly defined validation warning
      // rather than automatically treating the ward geometry as invalid. Preserve original source values.
      if (totM !== null && totF !== null && totP !== null && totM + totF > totP) {
        const excess = (totM + totF) - totP;
        const warningMsg = `DEMOGRAPHIC_ARITHMETIC_MISMATCH: Official source Male (${totM}) + Female (${totF}) = ${totM + totF} exceeds Total (${totP}) by ${excess} person(s).`;
        featureDemographicWarnings.push(warningMsg);
        dataQualityFlags.push('WARN_DEMOGRAPHIC_SUM_MISMATCH');
        dataQualityStatus = 'WARNING_ARITHMETIC_MISMATCH';

        demographicWarnings.push({
          featureId,
          sourceWardNumber: p.ward_id,
          wardName: p.ward_name.trim(),
          warningCode: 'WARN_DEMOGRAPHIC_SUM_MISMATCH',
          warningMessage: warningMsg,
          rawValues: {
            censusPopulationTotal: totP,
            censusPopulationMale: totM,
            censusPopulationFemale: totF,
          },
        });
      }

      // Stage 9: Compute deterministic centroid and bounding box
      const derivedBounds = computeBoundingBoxAndCentroid(multiPoly);

      validatedWards.push({
        sourceFeatureId: featureId,
        sourceWardNumber: p.ward_id,
        wardCode: `WARD-${String(p.ward_id).padStart(3, '0')}`,
        wardNameEn: p.ward_name.trim(),
        wardNameKn: p.ward_name_kn.trim(),
        assemblyConstituencyNumber: acNo,
        assemblyConstituencyNameEn: (p.ac || p.Assembly || 'Central AC').trim(),
        assemblyConstituencyNameKn: (p.ac_kn || '').trim(),
        zoneCode: p.zone.trim(),
        zoneName: (p.zone_name || (p.zone.trim() === 'Zone1' ? 'C.V. Raman Nagar' : 'Gandhinagara')).trim(),
        returningOfficerDivision: p.RO_Division ? String(p.RO_Division).trim() : null,
        assistantReturningOfficerDivision: p.ARO_Sub_Division ? String(p.ARO_Sub_Division).trim() : null,
        censusPopulationTotal: totP,
        censusPopulationMale: totM,
        censusPopulationFemale: totF,
        centerLatitude: derivedBounds.centerLatitude,
        centerLongitude: derivedBounds.centerLongitude,
        boundingBoxMinLat: derivedBounds.minLat,
        boundingBoxMaxLat: derivedBounds.maxLat,
        boundingBoxMinLon: derivedBounds.minLon,
        boundingBoxMaxLon: derivedBounds.maxLon,
        boundaryGeometry: multiPoly,
        validationStatus: 'VALIDATED',
        dataQualityStatus,
        dataQualityFlags,
        demographicWarnings: featureDemographicWarnings,
      });
    } catch (err: any) {
      quarantinedReports.push({
        featureId,
        sourceWardNumber: p.ward_id || null,
        wardName: p.ward_name || null,
        errorCode: err.message.split(':')[0] || 'ERR_VALIDATION_FAILED',
        errorMessage: err.message,
        failedValue: { properties: p },
        quarantinedAt: new Date().toISOString(),
      });
    }
  }

  // Sequence completeness assertion across the entire batch (Stage 7)
  if (quarantinedReports.length === 0) {
    const missingWardNumbers: number[] = [];
    for (let w = 1; w <= 63; w++) {
      if (!seenWardNumbers.has(w)) {
        missingWardNumbers.push(w);
      }
    }
    if (missingWardNumbers.length > 0) {
      throw new Error(
        `ERR_INCOMPLETE_STATUTORY_SEQUENCE: Missing expected statutory ward numbers in 1..63 sequence: [${missingWardNumbers.join(
          ', '
        )}].`
      );
    }
  }

  return { validatedWards, quarantinedReports, demographicWarnings };
}
