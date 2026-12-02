import { Router, Request, Response, NextFunction } from 'express';
import express from 'express';
import { TrackingService } from '../../services/tracking.service';
import { GpsSimulatorService } from '../../services/gps-simulator.service';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { telemetryIpRateLimiter, telemetryDeviceRateLimiter } from '../middleware/rate-limit.middleware';
import { config } from '../../config';
import { query } from '../../db/pool';

const router = Router();

// Middleware: enforce 2 KB payload cap specifically for telemetry ingestion
const telemetryJsonParser = express.json({ limit: `${config.tracking.maxPayloadSizeBytes}b` });

/**
 * Middleware: authenticate telemetry device via X-Device-Token header.
 * Attaches verified AuthenticatedDevice record to req.device before device rate limiter.
 */
async function authenticateDeviceMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.headers['x-device-token'] as string | undefined;
    const device = await TrackingService.authenticateDevice(rawToken);
    (req as any).device = device;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/v1/telemetry/ingest
 * Ingest high-frequency GPS telemetry from mobile/hardware tracking devices.
 * Dual-layer protection:
 * 1. telemetryIpRateLimiter: IP-based flood defense before authentication
 * 2. authenticateDeviceMiddleware: Server-side database verification of device token
 * 3. telemetryDeviceRateLimiter: Per-authenticated-device quota (prevents CGNAT starvation)
 */
router.post(
  '/ingest',
  telemetryIpRateLimiter,
  (req: Request, res: Response, next: NextFunction) => {
    const contentLength = req.headers['content-length'] ? parseInt(req.headers['content-length'], 10) : 0;
    const rawBodyLength = req.body ? Buffer.byteLength(JSON.stringify(req.body)) : 0;

    if (contentLength > config.tracking.maxPayloadSizeBytes || rawBodyLength > config.tracking.maxPayloadSizeBytes) {
      res.status(413).json({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Telemetry payload exceeds maximum permitted size of 2 KB.',
        },
      });
      return;
    }
    next();
  },
  authenticateDeviceMiddleware,
  telemetryDeviceRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const device = (req as any).device;
      const result = await TrackingService.ingestTelemetry(device, req.body);
      res.status(202).json(result);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/telemetry/routes
 * Returns configured route definitions and geographic waypoints for map visualization.
 */
router.get('/routes', async (req: Request, res: Response) => {
  const localityId = req.query.localityId as string | undefined;
  let lat = req.query.lat ? parseFloat(String(req.query.lat)) : undefined;
  let lon = req.query.lon ? parseFloat(String(req.query.lon)) : undefined;
  let name = req.query.name as string | undefined;

  if ((lat === undefined || isNaN(lat) || lon === undefined || isNaN(lon)) && localityId) {
    try {
      const { rows } = await query<{
        locality_name: string;
        center_latitude: string;
        center_longitude: string;
      }>(
        'SELECT locality_name, center_latitude, center_longitude FROM localities WHERE id = $1 LIMIT 1',
        [localityId]
      );
      if (rows[0]) {
        lat = parseFloat(rows[0].center_latitude);
        lon = parseFloat(rows[0].center_longitude);
        name = name || rows[0].locality_name;
      }
    } catch {
      // Non-fatal fallback to default route
    }
  }

  const route = GpsSimulatorService.getRouteDefinition(localityId, lat, lon, name);
  res.json({ data: route });
});

/**
 * POST /api/v1/telemetry/simulator/tick
 * Safe test endpoint to step a vehicle along its configured route.
 * Ingests simulated telemetry via the hardened TrackingService pipeline.
 * Prohibited in production.
 */
router.post(
  '/simulator/tick',
  requireAuth,
  requireVerifiedTenant,
  async (req: Request, res: Response, next: NextFunction) => {
    if (config.env === 'production') {
      res.status(403).json({
        error: {
          code: 'SIMULATOR_DISABLED_IN_PRODUCTION',
          message: 'GPS simulation controls are disabled in production environment.',
        },
      });
      return;
    }

    try {
      const vehicleId = req.body.vehicleId;
      if (!vehicleId) {
        res.status(400).json({
          error: {
            code: 'BAD_REQUEST',
            message: 'Missing required vehicleId in request body.',
          },
        });
        return;
      }

      const tenantId = req.tenant!.tenantId;
      const result = await GpsSimulatorService.stepVehicleSimulation(tenantId, vehicleId);
      res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/telemetry/simulator/reset
 * Resets the vehicle simulation state back to waypoint 0 (Depot).
 */
router.post(
  '/simulator/reset',
  requireAuth,
  requireVerifiedTenant,
  async (req: Request, res: Response, next: NextFunction) => {
    if (config.env === 'production') {
      res.status(403).json({
        error: {
          code: 'SIMULATOR_DISABLED_IN_PRODUCTION',
          message: 'GPS simulation controls are disabled in production environment.',
        },
      });
      return;
    }

    try {
      const vehicleId = req.body.vehicleId;
      if (!vehicleId) {
        res.status(400).json({
          error: {
            code: 'BAD_REQUEST',
            message: 'Missing required vehicleId in request body.',
          },
        });
        return;
      }

      GpsSimulatorService.resetVehicleSimulation(vehicleId);
      res.status(200).json({
        data: {
          vehicleId,
          status: 'RESET_TO_DEPOT',
          stepIndex: 0,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
