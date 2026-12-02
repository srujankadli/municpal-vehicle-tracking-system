import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.23B: Complaint Redressal Backend Service and API Integration Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;

  let vhmcLocalityId: string;
  let onpLocalityId: string;

  let vhmcCitizenToken: string;
  let vhmcCitizenUserId: string;

  let onpCitizenToken: string;
  let onpCitizenUserId: string;

  let vhmcAdminToken: string;
  let vhmcAdminUserId: string;

  let vhmcSupervisorToken: string;
  let vhmcSupervisorUserId: string;

  let vhmcDriverToken: string;

  let onpAdminToken: string;
  let onpAdminUserId: string;

  let vhmcPropertyId: string;

  before(async () => {
    // Start isolated PostgreSQL test cluster on port 5434
    await startPostgresTestServer(5434);

    const client = await runtimePool.connect();
    try {
      // 1. Resolve Tenants
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      vhmcTenantId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      onpTenantId = t2Rows[0].id;

      // 2. Resolve Localities
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
        vhmcLocalityId = rows[0].id;

        const { rows: propRows } = await tx.query(
          'SELECT id FROM properties WHERE tenant_id = $1 AND citizen_user_id IS NOT NULL LIMIT 1',
          [vhmcTenantId]
        );
        vhmcPropertyId = propRows[0]?.id;
      });

      await withTenantTransaction(onpTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [onpTenantId]);
        onpLocalityId = rows[0].id;
      });

      // 3. Resolve Users & Generate JWT Tokens
      // Citizen 1 (Sunita Patel in VHMC)
      const { rows: cit1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenUserId = cit1[0].id;
      vhmcCitizenToken = AuthService.generateToken({ userId: cit1[0].id, mobileNumber: cit1[0].mobile_number });

      // Citizen 2 (Ananya Roy in ONP)
      const { rows: cit2 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543214'");
      onpCitizenUserId = cit2[0].id;
      onpCitizenToken = AuthService.generateToken({ userId: cit2[0].id, mobileNumber: cit2[0].mobile_number });

      // VHMC Municipal Admin (Aarav Sharma)
      const { rows: adm1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      vhmcAdminUserId = adm1[0].id;
      vhmcAdminToken = AuthService.generateToken({ userId: adm1[0].id, mobileNumber: adm1[0].mobile_number });

      // VHMC Field Supervisor (Vikram Singh)
      const { rows: sup1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543211'");
      vhmcSupervisorUserId = sup1[0].id;
      vhmcSupervisorToken = AuthService.generateToken({ userId: sup1[0].id, mobileNumber: sup1[0].mobile_number });

      // VHMC Collection Staff / Driver (Ramesh Kumar)
      const { rows: drv1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      vhmcDriverToken = AuthService.generateToken({ userId: drv1[0].id, mobileNumber: drv1[0].mobile_number });

      // ONP Admin (Assign Unassigned User as ONP Municipal Admin)
      onpAdminUserId = '99999999-9999-9999-9999-999999999999';
      const { rows: adminRole } = await client.query("SELECT id FROM user_roles WHERE role_name = 'MUNICIPAL_ADMIN'");
      await withTenantTransaction(onpTenantId, async (tx) => {
        await tx.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
          VALUES ($1, $2, $3, TRUE, TRUE)
          ON CONFLICT (user_id, tenant_id) DO UPDATE SET role_id = EXCLUDED.role_id, is_active = TRUE
        `, [onpAdminUserId, onpTenantId, adminRole[0].id]);
      });
      onpAdminToken = AuthService.generateToken({ userId: onpAdminUserId, mobileNumber: '+919999999999' });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  let createdComplaintId = '';
  let createdTicketNumber = '';

  it('1. Citizen can successfully submit a complaint with valid fields and receives auto-generated ticket', async () => {
    const res = await request(app)
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        localityId: vhmcLocalityId,
        propertyId: vhmcPropertyId,
        category: 'OVERFLOWING_BIN',
        priority: 'HIGH',
        description: 'Pine Crest communal dustbin is overflowing onto the street.',
      });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.status, 'SUCCESS');
    assert.ok(res.body.data.id, 'Response must include complaint id');
    assert.ok(/^CMP-\d{4}-\d{5}$/.test(res.body.data.ticketNumber), 'Ticket must match CMP-YYYY-XXXXX format');
    assert.strictEqual(res.body.data.category, 'OVERFLOWING_BIN');
    assert.strictEqual(res.body.data.priority, 'HIGH');
    assert.strictEqual(res.body.data.status, 'SUBMITTED');
    assert.strictEqual(res.body.data.citizenUserId, vhmcCitizenUserId);
    assert.ok(res.body.data.slaDeadlineTimestamp, 'Must have SLA deadline');

    // Verify 24-hour deadline for HIGH priority
    const createdTime = new Date(res.body.data.createdAt).getTime();
    const slaTime = new Date(res.body.data.slaDeadlineTimestamp).getTime();
    const hoursDiff = (slaTime - createdTime) / (1000 * 60 * 60);
    assert.strictEqual(Math.round(hoursDiff), 24, 'HIGH priority must receive a provisional 24h deadline');

    createdComplaintId = res.body.data.id;
    createdTicketNumber = res.body.data.ticketNumber;
  });

  it('2. Rejects invalid complaint submissions (missing fields, invalid enums, short description)', async () => {
    // 2.1 Missing required fields
    const resMissing = await request(app)
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        category: 'MISSED_PICKUP',
      });
    assert.strictEqual(resMissing.status, 400);
    assert.strictEqual(resMissing.body.error.code, 'MISSING_REQUIRED_FIELDS');

    // 2.2 Invalid category enum
    const resBadCat = await request(app)
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        localityId: vhmcLocalityId,
        category: 'INVALID_CATEGORY',
        description: 'Valid description text here',
      });
    assert.strictEqual(resBadCat.status, 400);
    assert.strictEqual(resBadCat.body.error.code, 'INVALID_CATEGORY');

    // 2.3 Invalid priority enum
    const resBadPrio = await request(app)
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        localityId: vhmcLocalityId,
        category: 'MISSED_PICKUP',
        priority: 'EXTREME',
        description: 'Valid description text here',
      });
    assert.strictEqual(resBadPrio.status, 400);
    assert.strictEqual(resBadPrio.body.error.code, 'INVALID_PRIORITY');

    // 2.4 Short description (< 5 chars)
    const resShortDesc = await request(app)
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        localityId: vhmcLocalityId,
        category: 'MISSED_PICKUP',
        description: 'bad',
      });
    assert.strictEqual(resShortDesc.status, 400);
    assert.strictEqual(resShortDesc.body.error.code, 'INVALID_DESCRIPTION');

    // 2.5 Cross-tenant locality ID rejected
    const resCrossLoc = await request(app)
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        localityId: onpLocalityId, // Belongs to Oceanfront NP
        category: 'MISSED_PICKUP',
        description: 'Attempting cross-tenant locality',
      });
    assert.strictEqual(resCrossLoc.status, 404);
    assert.strictEqual(resCrossLoc.body.error.code, 'LOCALITY_NOT_FOUND');
  });

  it('3. Citizen can view their own complaint history with pagination, isolated from other citizens', async () => {
    // 3.1 Citizen 1 lists own complaints
    const resCit1 = await request(app)
      .get('/api/v1/complaints/my')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    assert.strictEqual(resCit1.status, 200);
    assert.ok(Array.isArray(resCit1.body.data.complaints));
    assert.ok(resCit1.body.data.complaints.length >= 1);
    assert.ok(resCit1.body.data.complaints.some((c: any) => c.id === createdComplaintId));

    // 3.2 Citizen 2 lists own complaints in ONP (isolated from Citizen 1 in VHMC)
    const resCit2 = await request(app)
      .get('/api/v1/complaints/my')
      .set('Authorization', `Bearer ${onpCitizenToken}`)
      .set('X-Tenant-Id', onpTenantId);

    assert.strictEqual(resCit2.status, 200);
    assert.ok(Array.isArray(resCit2.body.data.complaints));
    assert.strictEqual(resCit2.body.data.complaints.some((c: any) => c.id === createdComplaintId), false);
  });

  it('4. Enforces strict privacy boundaries: Citizen A cannot read Citizen B complaint by ID', async () => {
    // 4.1 Citizen 1 can retrieve own complaint
    const resOwn = await request(app)
      .get(`/api/v1/complaints/${createdComplaintId}`)
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    assert.strictEqual(resOwn.status, 200);
    assert.strictEqual(resOwn.body.data.id, createdComplaintId);

    // 4.2 Citizen 2 attempts to read Citizen 1 complaint under VHMC tenant context -> 403 Forbidden
    const resHacked = await request(app)
      .get(`/api/v1/complaints/${createdComplaintId}`)
      .set('Authorization', `Bearer ${onpCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    // Citizen 2 has no membership in VHMC, so requireVerifiedTenant blocks access
    assert.strictEqual(resHacked.status, 403);
    assert.strictEqual(resHacked.body.error.code, 'FORBIDDEN_TENANT_ACCESS');

    // 4.3 Citizen 2 attempts to read Citizen 1 complaint under ONP tenant context -> 404 Not Found (isolated by tenant RLS)
    const resOtherTenant = await request(app)
      .get(`/api/v1/complaints/${createdComplaintId}`)
      .set('Authorization', `Bearer ${onpCitizenToken}`)
      .set('X-Tenant-Id', onpTenantId);

    assert.strictEqual(resOtherTenant.status, 404);
    assert.strictEqual(resOtherTenant.body.error.code, 'RESOURCE_NOT_FOUND');
  });

  it('5. Staff triage list allows municipal staff but strictly blocks citizens and drivers', async () => {
    // 5.1 Municipal Admin can view triage list
    const resAdmin = await request(app)
      .get('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    assert.strictEqual(resAdmin.status, 200);
    assert.ok(Array.isArray(resAdmin.body.data.complaints));
    assert.ok(resAdmin.body.data.complaints.some((c: any) => c.id === createdComplaintId));

    // 5.2 Field Supervisor can view triage list
    const resSup = await request(app)
      .get('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    assert.strictEqual(resSup.status, 200);
    assert.ok(Array.isArray(resSup.body.data.complaints));

    // 5.3 Citizen is strictly forbidden from staff triage list
    const resCitizen = await request(app)
      .get('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    assert.strictEqual(resCitizen.status, 403);
    assert.strictEqual(resCitizen.body.error.code, 'FORBIDDEN_STAFF_ONLY');

    // 5.4 Driver is strictly forbidden from staff triage list
    const resDriver = await request(app)
      .get('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcDriverToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    assert.strictEqual(resDriver.status, 403);
    assert.strictEqual(resDriver.body.error.code, 'FORBIDDEN_STAFF_ONLY');
  });

  it('6. Staff can assign complaint to a field supervisor, validating tenant and role boundaries', async () => {
    // 6.1 Citizen cannot assign complaint
    const resCitAssign = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/assign`)
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ supervisorId: vhmcSupervisorUserId });

    assert.strictEqual(resCitAssign.status, 403);
    assert.strictEqual(resCitAssign.body.error.code, 'FORBIDDEN_STAFF_ONLY');

    // 6.2 Cannot assign citizen as supervisor
    const resBadRole = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/assign`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ supervisorId: vhmcCitizenUserId });

    assert.strictEqual(resBadRole.status, 400);
    assert.strictEqual(resBadRole.body.error.code, 'INVALID_SUPERVISOR_ROLE');

    // 6.3 Cannot assign user from another tenant
    const resCrossTenantSup = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/assign`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ supervisorId: onpCitizenUserId });

    assert.strictEqual(resCrossTenantSup.status, 404);
    assert.strictEqual(resCrossTenantSup.body.error.code, 'SUPERVISOR_NOT_FOUND');

    // 6.4 Valid assignment to VHMC Field Supervisor
    const resValidAssign = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/assign`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ supervisorId: vhmcSupervisorUserId });

    assert.strictEqual(resValidAssign.status, 200);
    assert.strictEqual(resValidAssign.body.data.assignedSupervisorId, vhmcSupervisorUserId);
    assert.strictEqual(resValidAssign.body.data.status, 'ASSIGNED');
    assert.ok(
      resValidAssign.body.data.assignedSupervisorName.includes('Vikram Gowda') ||
      resValidAssign.body.data.assignedSupervisorName.includes('Vikram Singh')
    );
  });

  it('7. Enforces explicit lifecycle status transitions and resolution note requirements', async () => {
    // 7.1 Citizen cannot update complaint status
    const resCitUpdate = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ status: 'RESOLVED', resolutionNotes: 'Trying to resolve own complaint' });

    assert.strictEqual(resCitUpdate.status, 403);
    assert.strictEqual(resCitUpdate.body.error.code, 'FORBIDDEN_STAFF_ONLY');

    // 7.2 Invalid transition: Cannot jump directly from ASSIGNED to RESOLVED without IN_PROGRESS
    const resJump = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ status: 'RESOLVED', resolutionNotes: 'Jumped straight to resolved' });

    assert.strictEqual(resJump.status, 400);
    assert.strictEqual(resJump.body.error.code, 'INVALID_STATUS_TRANSITION');

    // 7.3 Valid transition: ASSIGNED -> IN_PROGRESS
    const resInProgress = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ status: 'IN_PROGRESS', resolutionNotes: 'Cleaning crew dispatched to site.' });

    assert.strictEqual(resInProgress.status, 200);
    assert.strictEqual(resInProgress.body.data.status, 'IN_PROGRESS');

    // 7.4 Resolving requires resolution notes (>= 5 chars)
    const resNoNotes = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ status: 'RESOLVED', resolutionNotes: 'ok' });

    assert.strictEqual(resNoNotes.status, 400);
    assert.strictEqual(resNoNotes.body.error.code, 'RESOLUTION_NOTES_REQUIRED');

    // 7.5 Valid transition: IN_PROGRESS -> RESOLVED with detailed resolution notes
    const resResolved = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        status: 'RESOLVED',
        resolutionNotes: 'Communal bin thoroughly cleared, washed, and disinfected.',
      });

    assert.strictEqual(resResolved.status, 200);
    assert.strictEqual(resResolved.body.data.status, 'RESOLVED');
    assert.ok(resResolved.body.data.resolutionTimestamp !== null, 'resolutionTimestamp must be auto-stamped');

    // 7.6 Terminal state enforcement: RESOLVED complaint cannot be reopened or modified
    const resReopen = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ status: 'IN_PROGRESS' });

    assert.strictEqual(resReopen.status, 409);
    assert.strictEqual(resReopen.body.error.code, 'TERMINAL_STATUS_CONFLICT');

    // 7.7 Terminal state enforcement: RESOLVED complaint cannot be assigned
    const resReassign = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/assign`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ supervisorId: vhmcSupervisorUserId });

    assert.strictEqual(resReassign.status, 409);
    assert.strictEqual(resReassign.body.error.code, 'TERMINAL_STATUS_CONFLICT');
  });

  it('8. Supports complaint rejection flow with mandatory reason and terminal enforcement', async () => {
    // 8.1 Citizen creates second complaint
    const resNew = await request(app)
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${vhmcCitizenToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        localityId: vhmcLocalityId,
        category: 'ILLEGAL_DUMPING',
        priority: 'MEDIUM',
        description: 'Construction debris near vacant lot.',
      });
    assert.strictEqual(resNew.status, 201);
    const secondComplaintId = resNew.body.data.id;

    // 8.2 Rejecting requires reason notes (>= 5 chars)
    const resNoReason = await request(app)
      .patch(`/api/v1/complaints/${secondComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ status: 'REJECTED' });

    assert.strictEqual(resNoReason.status, 400);
    assert.strictEqual(resNoReason.body.error.code, 'REJECTION_REASON_REQUIRED');

    // 8.3 Valid rejection with explanatory reason
    const resRejected = await request(app)
      .patch(`/api/v1/complaints/${secondComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({
        status: 'REJECTED',
        resolutionNotes: 'Private construction site; owner has active municipal permit until Friday.',
      });

    assert.strictEqual(resRejected.status, 200);
    assert.strictEqual(resRejected.body.data.status, 'REJECTED');

    // 8.4 Terminal state enforcement: REJECTED complaint cannot be altered
    const resAlterRejected = await request(app)
      .patch(`/api/v1/complaints/${secondComplaintId}/status`)
      .set('Authorization', `Bearer ${vhmcAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId)
      .send({ status: 'IN_REVIEW' });

    assert.strictEqual(resAlterRejected.status, 409);
    assert.strictEqual(resAlterRejected.body.error.code, 'TERMINAL_STATUS_CONFLICT');
  });

  it('9. Enforces strict cross-tenant staff isolation across all complaint API endpoints', async () => {
    // 9.1 ONP Admin cannot read VHMC complaints in staff triage list
    const resTriage = await request(app)
      .get('/api/v1/complaints')
      .set('Authorization', `Bearer ${onpAdminToken}`)
      .set('X-Tenant-Id', onpTenantId);

    assert.strictEqual(resTriage.status, 200);
    assert.ok(
      !resTriage.body.data.complaints.some((c: any) => c.id === createdComplaintId),
      'ONP staff triage must never leak VHMC complaints'
    );

    // 9.2 ONP Admin cannot get VHMC complaint by ID under ONP tenant context
    const resCrossGet = await request(app)
      .get(`/api/v1/complaints/${createdComplaintId}`)
      .set('Authorization', `Bearer ${onpAdminToken}`)
      .set('X-Tenant-Id', onpTenantId);

    assert.strictEqual(resCrossGet.status, 404);
    assert.strictEqual(resCrossGet.body.error.code, 'RESOURCE_NOT_FOUND');

    // 9.3 ONP Admin cannot update VHMC complaint status under ONP tenant context
    const resCrossStatus = await request(app)
      .patch(`/api/v1/complaints/${createdComplaintId}/status`)
      .set('Authorization', `Bearer ${onpAdminToken}`)
      .set('X-Tenant-Id', onpTenantId)
      .send({ status: 'IN_PROGRESS' });

    assert.strictEqual(resCrossStatus.status, 404);
    assert.strictEqual(resCrossStatus.body.error.code, 'RESOURCE_NOT_FOUND');

    // 9.4 ONP Admin cannot spoof X-Tenant-Id as VHMC without valid membership
    const resSpoof = await request(app)
      .get('/api/v1/complaints')
      .set('Authorization', `Bearer ${onpAdminToken}`)
      .set('X-Tenant-Id', vhmcTenantId);

    assert.strictEqual(resSpoof.status, 403);
    assert.strictEqual(resSpoof.body.error.code, 'FORBIDDEN_TENANT_ACCESS');
  });
});
