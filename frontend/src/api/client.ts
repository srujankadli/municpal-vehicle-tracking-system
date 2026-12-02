import type {
  LoginResponse,
  Municipality,
  Ward,
  Locality,
  Property,
  AssessmentRate,
  Bill,
  PaymentTransaction,
  CreateOrderResponse,
  SimulateSandboxPaymentInput,
  SimulateSandboxPaymentResponse,
  CitizenTrackingSnapshot,
  AuthorityVehicleSnapshot,
  RouteDefinition,
  SimulationStepResult,
  ChartOfAccount,
  JournalEntry,
  TrialBalanceReport,
  ReconciliationSummary,
  MonthlyCollectionSummary,
  Complaint,
  CreateComplaintInput,
  UpdateComplaintStatusInput,
  PaginatedComplaints,
  CollectionScheduleRecord,
  CreateScheduleInput,
  UpdateScheduleInput,
  ScheduleFilterParams,
  PaginatedSchedulesResult,
  CitizenTimetableResult,
  DriverAssignedStop,
  RecordStopOutcomeInput,
  CollectionStopRecord,
  SupervisorStopReviewParams,
  SupervisorStopReviewResult,
  ReviewStopRecordInput,
  DriverDirectoryFilterParams,
  PaginatedDriverDirectoryResult,
  DriverProfileDetail,
  AssignDriverShiftInput,
  DriverShiftSummary,
  DriverAssignedCollection,
  DriverReceivingAccount,
  CashCollectionAcknowledgement,
  RecordDriverCashInput,
  RecordDriverCashResponse,
  VerifyDriverCashOtpInput,
  VerifyDriverCashOtpResponse,
  SubmitDriverReceivingAccountInput,
  SystemHealthResponse,
  BengaluruCorporationResponse,
  BengaluruWardsResponse,
  BengaluruWardDetailResponse,
  ProvisionalViolationCategory,
  HouseholdRecord,
  ComplianceInspectionRecord,
  CreateInspectionInput,
  CreateInspectionResponse,
  EvidenceUploadResponse,
} from '../types/api.types';

const API_BASE_URL = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE_URL) || '';

class ApiClient {
  private token: string | null = null;
  private tenantId: string | null = null;
  private onUnauthorized: (() => void) | null = null;
  private etagCache = new Map<string, { etag: string; data: any }>();

  public setToken(token: string | null): void {
    this.token = token;
  }

  public setTenantId(tenantId: string | null): void {
    this.tenantId = tenantId;
  }

  public setOnUnauthorized(callback: () => void): void {
    this.onUnauthorized = callback;
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>),
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    if (this.tenantId) {
      headers['X-Tenant-Id'] = this.tenantId;
    }

    const isGet = !options.method || options.method.toUpperCase() === 'GET';
    if (isGet && this.etagCache.has(url)) {
      const cached = this.etagCache.get(url)!;
      if (!headers['If-None-Match']) {
        headers['If-None-Match'] = cached.etag;
      }
    }

    try {
      const response = await fetch(url, {
        ...options,
        headers,
      });

      if (response.status === 401) {
        if (this.onUnauthorized && !endpoint.includes('/auth/login')) {
          this.onUnauthorized();
        }
      }

      if (response.status === 304 && isGet && this.etagCache.has(url)) {
        return this.etagCache.get(url)!.data as T;
      }

      if (response.status === 204) {
        return {} as T;
      }

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const errorMsg =
          data?.error?.message ||
          data?.message ||
          `Request failed with status ${response.status} (${response.statusText})`;
        const error = new Error(errorMsg) as any;
        error.code = data?.error?.code || 'API_ERROR';
        error.status = response.status;
        error.details = data?.error?.details;
        error.remediation = data?.error?.remediation;
        throw error;
      }

      if (isGet && response.headers && typeof response.headers.get === 'function') {
        const etag = response.headers.get('ETag') || response.headers.get('etag');
        if (etag) {
          this.etagCache.set(url, { etag, data });
        }
      }

      return data as T;
    } catch (err: any) {
      if (err.name === 'TypeError' && err.message.includes('fetch')) {
        const networkError = new Error(
          'Unable to connect to the municipal backend server. Please verify the backend is running.'
        ) as any;
        networkError.code = 'NETWORK_ERROR';
        networkError.status = 0;
        throw networkError;
      }
      throw err;
    }
  }

  // ==========================================
  // Auth Endpoints
  // ==========================================
  public async login(mobileNumber: string, password: string): Promise<LoginResponse> {
    return this.request<LoginResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ mobileNumber, password }),
    });
  }

  public async register(payload: {
    fullName: string;
    mobileNumber: string;
    password: string;
    addressLine: string;
    propertyType?: string;
  }): Promise<LoginResponse & { property: any; household: any; message: string }> {
    return this.request<any>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getMe(): Promise<{ user: any; memberships: any[] }> {
    return this.request<{ user: any; memberships: any[] }>('/api/v1/auth/me');
  }

  // ==========================================
  // Public Discovery
  // ==========================================
  public async getMunicipalities(): Promise<{ count: number; data: Municipality[] }> {
    return this.request<{ count: number; data: Municipality[] }>('/api/v1/municipalities');
  }

  // ==========================================
  // Tenant Master Data
  // ==========================================
  public async getCurrentTenant(): Promise<{ tenant: any }> {
    return this.request<{ tenant: any }>('/api/v1/tenants/current');
  }

  public async getWards(): Promise<{ count: number; data: Ward[] }> {
    return this.request<{ count: number; data: Ward[] }>('/api/v1/tenants/wards');
  }

  public async getLocalities(wardId?: string): Promise<{ count: number; data: Locality[] }> {
    const query = wardId ? `?wardId=${encodeURIComponent(wardId)}` : '';
    return this.request<{ count: number; data: Locality[] }>(`/api/v1/tenants/localities${query}`);
  }

  public async listLocalities(wardId?: string): Promise<{ count: number; data: Locality[] }> {
    return this.getLocalities(wardId);
  }

  // ==========================================
  // Property Management
  // ==========================================
  public async listProperties(citizenUserId?: string): Promise<{ count: number; data: Property[] }> {
    const query = citizenUserId ? `?citizenUserId=${encodeURIComponent(citizenUserId)}` : '';
    return this.request<{ count: number; data: Property[] }>(`/api/v1/properties${query}`);
  }

  public async createProperty(payload: {
    localityId: string;
    propertyType: string;
    addressLine: string;
    citizenUserId?: string;
    customIdentifier?: string;
  }): Promise<{ data: Property }> {
    return this.request<{ data: Property }>('/api/v1/properties', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getAssessmentRates(): Promise<{ count: number; data: AssessmentRate[] }> {
    return this.request<{ count: number; data: AssessmentRate[] }>('/api/v1/properties/rates');
  }

  public async getPropertyDetail(id: string): Promise<{
    status: string;
    data: {
      property: Property;
      bills: Bill[];
      billsCount: number;
    };
  }> {
    return this.request<{
      status: string;
      data: {
        property: Property;
        bills: Bill[];
        billsCount: number;
      };
    }>(`/api/v1/properties/${encodeURIComponent(id)}`);
  }

  public async updatePropertyStatus(
    id: string,
    isActive: boolean,
    reason?: string
  ): Promise<{ status: string; message: string; data: Property }> {
    return this.request<{ status: string; message: string; data: Property }>(
      `/api/v1/properties/${encodeURIComponent(id)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ isActive, reason }),
      }
    );
  }

  // ==========================================
  // Bills & Payments
  // ==========================================
  public async listCitizenBills(filters?: {
    billingPeriod?: string;
    status?: string;
    propertyId?: string;
  }): Promise<{
    status: string;
    data: {
      bills: Bill[];
      count: number;
      currentBillingPeriod?: string;
      selectedBillingPeriod?: string;
    };
  }> {
    const params = new URLSearchParams();
    if (filters?.billingPeriod && filters.billingPeriod !== 'ALL') params.append('billingPeriod', filters.billingPeriod);
    if (filters?.status && filters.status !== 'ALL') params.append('status', filters.status);
    if (filters?.propertyId) params.append('propertyId', filters.propertyId);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request<{
      status: string;
      data: {
        bills: Bill[];
        count: number;
        currentBillingPeriod?: string;
        selectedBillingPeriod?: string;
      };
    }>(`/api/v1/payments/bills${query}`);
  }

  public async listPaymentHistory(): Promise<{
    status: string;
    data: { payments: PaymentTransaction[]; count: number };
  }> {
    return this.request<{ status: string; data: { payments: PaymentTransaction[]; count: number } }>(
      '/api/v1/payments/history'
    );
  }

  public async getPaymentDetails(id: string): Promise<{ status: string; data: { payment: PaymentTransaction } }> {
    return this.request<{ status: string; data: { payment: PaymentTransaction } }>(`/api/v1/payments/${id}`);
  }

  public async createPaymentOrder(payload: {
    billId?: string;
    propertyId?: string;
    paymentMethod: string;
    amountMinorUnits: string | number;
    currency?: string;
    idempotencyKey?: string;
  }): Promise<CreateOrderResponse> {
    return this.request<CreateOrderResponse>('/api/v1/payments/create-order', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /**
   * Safe server-verified mock payment sandbox simulator:
   * Requests the server to simulate gateway outcome (SUCCESS, FAILURE, PENDING).
   * Server signs HMAC webhook internally, executes full deduplication, row-locking,
   * updates bill status, and posts balanced double-entry ledger entries.
   */
  public async simulateSandboxPaymentOutcome(
    payload: SimulateSandboxPaymentInput
  ): Promise<SimulateSandboxPaymentResponse> {
    return this.request<SimulateSandboxPaymentResponse>('/api/v1/payments/sandbox/simulate-outcome', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }


  /**
   * Helper for sandbox simulator: trigger mock payment capture webhook
   */
  public async simulateMockPaymentCapture(
    gatewayOrderId: string,
    amountMinorUnits: number | string,
    signature: string
  ): Promise<any> {
    const payload = JSON.stringify({
      event: 'payment.captured',
      id: `evt_sim_${Date.now()}`,
      timestamp: new Date().toISOString(),
      payload: {
        payment: {
          entity: {
            id: `pay_sim_${Date.now()}`,
            order_id: gatewayOrderId,
            amount: Number(amountMinorUnits),
            currency: 'INR',
            status: 'captured',
            method: 'upi_mock',
          },
        },
      },
    });

    return this.request<any>('/api/v1/webhooks/payments/mock_gateway', {
      method: 'POST',
      headers: {
        'x-mock-signature': signature,
      },
      body: payload,
    });
  }

  // ==========================================
  // Citizen Vehicle Tracking
  // ==========================================
  public async getCitizenTracking(
    localityId?: string,
    vehicleId?: string
  ): Promise<{ data: CitizenTrackingSnapshot[] }> {
    const params = new URLSearchParams();
    if (localityId) params.append('localityId', localityId);
    if (vehicleId) params.append('vehicleId', vehicleId);
    const queryString = params.toString() ? `?${params.toString()}` : '';

    return this.request<{ data: CitizenTrackingSnapshot[] }>(`/api/v1/citizen/tracking${queryString}`);
  }

  // ==========================================
  // Municipal Authority Fleet Tracking
  // ==========================================
  public async getAuthorityFleetTracking(filters?: {
    wardId?: string;
    localityId?: string;
    operationalStatus?: string;
    vehicleId?: string;
  }): Promise<{ count: number; data: AuthorityVehicleSnapshot[] }> {
    const params = new URLSearchParams();
    if (filters?.wardId) params.append('wardId', filters.wardId);
    if (filters?.localityId) params.append('localityId', filters.localityId);
    if (filters?.operationalStatus) params.append('operationalStatus', filters.operationalStatus);
    if (filters?.vehicleId) params.append('vehicleId', filters.vehicleId);
    const queryString = params.toString() ? `?${params.toString()}` : '';

    return this.request<{ count: number; data: AuthorityVehicleSnapshot[] }>(
      `/api/v1/authority/tracking${queryString}`
    );
  }

  // ==========================================
  // Vehicle GPS Simulation & Route Geometry
  // ==========================================
  public async getRouteDefinition(
    localityId?: string,
    lat?: number | null,
    lon?: number | null,
    name?: string | null
  ): Promise<{ data: RouteDefinition }> {
    const params = new URLSearchParams();
    if (localityId) params.set('localityId', localityId);
    if (lat != null && !isNaN(lat)) params.set('lat', String(lat));
    if (lon != null && !isNaN(lon)) params.set('lon', String(lon));
    if (name) params.set('name', name);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request<{ data: RouteDefinition }>(`/api/v1/telemetry/routes${qs}`);
  }

  public async stepVehicleSimulation(vehicleId: string): Promise<{ data: SimulationStepResult }> {
    return this.request<{ data: SimulationStepResult }>('/api/v1/telemetry/simulator/tick', {
      method: 'POST',
      body: JSON.stringify({ vehicleId }),
    });
  }

  public async resetVehicleSimulation(vehicleId: string): Promise<{ data: { vehicleId: string; status: string; stepIndex: number } }> {
    return this.request<{ data: { vehicleId: string; status: string; stepIndex: number } }>('/api/v1/telemetry/simulator/reset', {
      method: 'POST',
      body: JSON.stringify({ vehicleId }),
    });
  }

  // ==========================================
  // Municipal Admin Accounting
  // ==========================================
  public async getChartOfAccounts(): Promise<{ count: number; data: ChartOfAccount[] }> {
    return this.request<{ count: number; data: ChartOfAccount[] }>('/api/v1/accounting/accounts');
  }

  public async createJournalDraft(payload: {
    postingDate: string;
    businessEventType: string;
    businessEventId: string;
    currency?: string;
    description: string;
    lines: {
      lineNumber: number;
      accountId: string;
      entryType: 'DEBIT' | 'CREDIT';
      amountMinorUnits: string | number;
      memo?: string;
    }[];
  }): Promise<{ data: JournalEntry }> {
    return this.request<{ data: JournalEntry }>('/api/v1/accounting/journals', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async postJournal(id: string): Promise<{ data: JournalEntry }> {
    return this.request<{ data: JournalEntry }>(`/api/v1/accounting/journals/${id}/post`, {
      method: 'POST',
    });
  }

  public async reverseJournal(id: string, reason: string): Promise<{ data: JournalEntry }> {
    return this.request<{ data: JournalEntry }>(`/api/v1/accounting/journals/${id}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  public async getTrialBalance(): Promise<{ status: string; data: TrialBalanceReport }> {
    return this.request<{ status: string; data: TrialBalanceReport }>('/api/v1/accounting/trial-balance');
  }

  public async getReconciliationReport(): Promise<{ status: string; data: ReconciliationSummary }> {
    return this.request<{ status: string; data: ReconciliationSummary }>('/api/v1/accounting/reconciliation');
  }

  public async getFinancialAuditLogs(limit: number = 50): Promise<{ status: string; count: number; data: any[] }> {
    return this.request<{ status: string; count: number; data: any[] }>(`/api/v1/accounting/audit-logs?limit=${limit}`);
  }

  // ==========================================
  // Monthly Citizen Billing
  // ==========================================
  public async generateMonthlyBill(payload: {
    propertyId: string;
    billingPeriod: string;
    dueDate?: string;
    customAmountMinorUnits?: string;
    notes?: string;
  }): Promise<{ status: string; message: string; data: Bill }> {
    return this.request<{ status: string; message: string; data: Bill }>('/api/v1/billing/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async listMonthlyBills(filters?: {
    billingPeriod?: string;
    status?: string;
    propertyId?: string;
    driverId?: string;
    localityId?: string;
    limit?: number;
  }): Promise<{ status: string; count: number; data: Bill[] }> {
    const params = new URLSearchParams();
    if (filters?.billingPeriod) params.append('billingPeriod', filters.billingPeriod);
    if (filters?.status) params.append('status', filters.status);
    if (filters?.propertyId) params.append('propertyId', filters.propertyId);
    if (filters?.driverId) params.append('driverId', filters.driverId);
    if (filters?.localityId) params.append('localityId', filters.localityId);
    if (filters?.limit) params.append('limit', String(filters.limit));
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request<{ status: string; count: number; data: Bill[] }>(`/api/v1/billing/bills${query}`);
  }

  public async getMonthlyCollectionSummary(billingPeriod?: string): Promise<{ status: string; data: MonthlyCollectionSummary }> {
    const query = billingPeriod ? `?billingPeriod=${encodeURIComponent(billingPeriod)}` : '';
    return this.request<{ status: string; data: MonthlyCollectionSummary }>(`/api/v1/billing/monthly-summary${query}`);
  }

  public async getReceipt(receiptNumber: string): Promise<{ status: string; data: any }> {
    return this.request<{ status: string; data: any }>(`/api/v1/billing/receipts/${encodeURIComponent(receiptNumber)}`);
  }

  // ==========================================
  // Phase 9B: Direct Driver Payments & Cash
  // ==========================================
  public async confirmCitizenCash(collectionReference: string): Promise<any> {
    return this.request<any>('/api/v1/payments/cash/acknowledge', {
      method: 'POST',
      body: JSON.stringify({ collectionReference }),
    });
  }

  public async disputeCitizenCash(collectionReference: string, disputeReason: string): Promise<any> {
    return this.request<any>('/api/v1/payments/cash/dispute', {
      method: 'POST',
      body: JSON.stringify({ collectionReference, disputeReason }),
    });
  }

  public async listDriverAccountsForReview(status?: string): Promise<{ status: string; count: number; data: any[] }> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request<{ status: string; count: number; data: any[] }>(`/api/v1/accounting/driver-accounts${query}`);
  }

  public async verifyDriverAccount(id: string, notes?: string): Promise<any> {
    return this.request<any>(`/api/v1/accounting/driver-accounts/${id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ notes }),
    });
  }

  public async rejectDriverAccount(id: string, reason: string): Promise<any> {
    return this.request<any>(`/api/v1/accounting/driver-accounts/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  public async revokeDriverAccount(id: string, reason: string): Promise<any> {
    return this.request<any>(`/api/v1/accounting/driver-accounts/${id}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  public async listCashCollectionsForAudit(filters?: { status?: string; driverUserId?: string }): Promise<{ status: string; count: number; data: any[] }> {
    const params = new URLSearchParams();
    if (filters?.status) params.append('status', filters.status);
    if (filters?.driverUserId) params.append('driverUserId', filters.driverUserId);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request<{ status: string; count: number; data: any[] }>(`/api/v1/accounting/cash-collections${query}`);
  }

  public async supervisorVerifyCash(collectionReference: string, supervisorNotes: string): Promise<any> {
    return this.request<any>('/api/v1/accounting/cash/supervisor-verify', {
      method: 'POST',
      body: JSON.stringify({ collectionReference, supervisorNotes }),
    });
  }

  public async reverseCashCollection(collectionReference: string, reversalReason: string): Promise<any> {
    return this.request<any>('/api/v1/accounting/cash/reverse', {
      method: 'POST',
      body: JSON.stringify({ collectionReference, reversalReason }),
    });
  }

  // =========================================================================
  // Complaint Redressal API Endpoints
  // =========================================================================

  public async submitComplaint(input: CreateComplaintInput): Promise<{ status: string; message: string; data: Complaint }> {
    return this.request<{ status: string; message: string; data: Complaint }>('/api/v1/complaints', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public async listCitizenComplaints(params?: {
    page?: number;
    limit?: number;
    status?: string;
    category?: string;
  }): Promise<{ status: string; data: PaginatedComplaints }> {
    const qp = new URLSearchParams();
    if (params?.page) qp.append('page', String(params.page));
    if (params?.limit) qp.append('limit', String(params.limit));
    if (params?.status) qp.append('status', params.status);
    if (params?.category) qp.append('category', params.category);
    const queryString = qp.toString() ? `?${qp.toString()}` : '';
    return this.request<{ status: string; data: PaginatedComplaints }>(`/api/v1/complaints/my${queryString}`);
  }

  public async listStaffComplaints(params?: {
    page?: number;
    limit?: number;
    status?: string;
    category?: string;
    localityId?: string;
    assignedSupervisorId?: string;
  }): Promise<{ status: string; data: PaginatedComplaints }> {
    const qp = new URLSearchParams();
    if (params?.page) qp.append('page', String(params.page));
    if (params?.limit) qp.append('limit', String(params.limit));
    if (params?.status) qp.append('status', params.status);
    if (params?.category) qp.append('category', params.category);
    if (params?.localityId) qp.append('localityId', params.localityId);
    if (params?.assignedSupervisorId) qp.append('assignedSupervisorId', params.assignedSupervisorId);
    const queryString = qp.toString() ? `?${qp.toString()}` : '';
    return this.request<{ status: string; data: PaginatedComplaints }>(`/api/v1/complaints${queryString}`);
  }

  public async getComplaintById(id: string): Promise<{ status: string; data: Complaint }> {
    return this.request<{ status: string; data: Complaint }>(`/api/v1/complaints/${id}`);
  }

  public async assignComplaintSupervisor(
    id: string,
    supervisorId: string
  ): Promise<{ status: string; message: string; data: Complaint }> {
    return this.request<{ status: string; message: string; data: Complaint }>(`/api/v1/complaints/${id}/assign`, {
      method: 'PATCH',
      body: JSON.stringify({ supervisorId }),
    });
  }

  public async updateComplaintStatus(
    id: string,
    input: UpdateComplaintStatusInput
  ): Promise<{ status: string; message: string; data: Complaint }> {
    return this.request<{ status: string; message: string; data: Complaint }>(`/api/v1/complaints/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  // ==========================================
  // Phase 9K.24: Waste Collection Schedules
  // ==========================================

  public async getCitizenTimetable(params?: {
    localityId?: string;
    propertyId?: string;
  }): Promise<{ status: string; data: CitizenTimetableResult[] }> {
    const qp = new URLSearchParams();
    if (params?.localityId) qp.append('localityId', params.localityId);
    if (params?.propertyId) qp.append('propertyId', params.propertyId);
    const query = qp.toString() ? `?${qp.toString()}` : '';
    return this.request<{ status: string; data: CitizenTimetableResult[] }>(`/api/v1/schedules/timetable${query}`);
  }

  public async listStaffSchedules(
    params?: ScheduleFilterParams
  ): Promise<{ status: string; data: PaginatedSchedulesResult }> {
    const qp = new URLSearchParams();
    if (params?.page) qp.append('page', String(params.page));
    if (params?.limit) qp.append('limit', String(params.limit));
    if (params?.localityId) qp.append('localityId', params.localityId);
    if (params?.dayOfWeek) qp.append('dayOfWeek', params.dayOfWeek);
    if (params?.wasteCategory) qp.append('wasteCategory', params.wasteCategory);
    if (params?.isActive !== undefined) qp.append('isActive', String(params.isActive));
    if (params?.effectiveDate) qp.append('effectiveDate', params.effectiveDate);
    const query = qp.toString() ? `?${qp.toString()}` : '';
    return this.request<{ status: string; data: PaginatedSchedulesResult }>(`/api/v1/schedules${query}`);
  }

  public async getScheduleById(id: string): Promise<{ status: string; data: CollectionScheduleRecord }> {
    return this.request<{ status: string; data: CollectionScheduleRecord }>(`/api/v1/schedules/${id}`);
  }

  public async createSchedule(
    input: CreateScheduleInput
  ): Promise<{ status: string; message: string; data: CollectionScheduleRecord }> {
    return this.request<{ status: string; message: string; data: CollectionScheduleRecord }>('/api/v1/schedules', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public async updateSchedule(
    id: string,
    input: UpdateScheduleInput
  ): Promise<{ status: string; message: string; data: CollectionScheduleRecord }> {
    return this.request<{ status: string; message: string; data: CollectionScheduleRecord }>(`/api/v1/schedules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  public async deleteSchedule(id: string): Promise<{ status: string; message: string }> {
    return this.request<{ status: string; message: string }>(`/api/v1/schedules/${id}`, {
      method: 'DELETE',
    });
  }

  // ==========================================
  // Phase 9K.24C: Driver Stop Logging & Route Adherence
  // ==========================================

  public async getDriverAssignedStops(
    serviceDate?: string
  ): Promise<{ status: string; count: number; data: DriverAssignedStop[] }> {
    const qp = serviceDate ? `?serviceDate=${encodeURIComponent(serviceDate)}` : '';
    return this.request<{ status: string; count: number; data: DriverAssignedStop[] }>(
      `/api/v1/driver-stops${qp}`
    );
  }

  public async recordStopOutcome(
    input: RecordStopOutcomeInput
  ): Promise<{ status: string; message: string; data: CollectionStopRecord }> {
    return this.request<{ status: string; message: string; data: CollectionStopRecord }>(
      '/api/v1/driver-stops',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  }

  public async getSupervisorStopReviews(
    params?: SupervisorStopReviewParams
  ): Promise<{ status: string; data: SupervisorStopReviewResult }> {
    const qp = new URLSearchParams();
    if (params?.serviceDate) qp.append('serviceDate', params.serviceDate);
    if (params?.localityId) qp.append('localityId', params.localityId);
    if (params?.driverUserId) qp.append('driverUserId', params.driverUserId);
    if (params?.outcome) qp.append('outcome', params.outcome);
    if (params?.exceptionsOnly !== undefined) qp.append('exceptionsOnly', String(params.exceptionsOnly));
    if (params?.page) qp.append('page', String(params.page));
    if (params?.limit) qp.append('limit', String(params.limit));
    const query = qp.toString() ? `?${qp.toString()}` : '';
    return this.request<{ status: string; data: SupervisorStopReviewResult }>(
      `/api/v1/driver-stops/supervisor/review${query}`
    );
  }

  public async reviewStopRecord(
    id: string,
    input: ReviewStopRecordInput
  ): Promise<{ status: string; message: string; data: CollectionStopRecord }> {
    return this.request<{ status: string; message: string; data: CollectionStopRecord }>(
      `/api/v1/driver-stops/supervisor/review/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    );
  }

  // ==========================================
  // Phase 9K.27: Driver Workforce Visibility
  // ==========================================

  public async listDrivers(
    params?: DriverDirectoryFilterParams
  ): Promise<{ status: string; data: PaginatedDriverDirectoryResult }> {
    const qp = new URLSearchParams();
    if (params?.search) qp.append('search', params.search);
    if (params?.localityId) qp.append('localityId', params.localityId);
    if (params?.vehicleId) qp.append('vehicleId', params.vehicleId);
    if (params?.shiftStatus) qp.append('shiftStatus', params.shiftStatus);
    if (params?.isActive !== undefined) qp.append('isActive', String(params.isActive));
    if (params?.serviceDate) qp.append('serviceDate', params.serviceDate);
    if (params?.page) qp.append('page', String(params.page));
    if (params?.limit) qp.append('limit', String(params.limit));
    const query = qp.toString() ? `?${qp.toString()}` : '';
    return this.request<{ status: string; data: PaginatedDriverDirectoryResult }>(`/api/v1/drivers${query}`);
  }

  public async getDriverDetail(
    id: string,
    serviceDate?: string
  ): Promise<{ status: string; data: DriverProfileDetail }> {
    const qp = serviceDate ? `?serviceDate=${encodeURIComponent(serviceDate)}` : '';
    return this.request<{ status: string; data: DriverProfileDetail }>(`/api/v1/drivers/${id}${qp}`);
  }

  public async getDriverSelfProfile(): Promise<{ status: string; data: DriverProfileDetail }> {
    return this.request<{ status: string; data: DriverProfileDetail }>('/api/v1/driver/me/profile');
  }

  public async assignDriverShift(
    id: string,
    input: AssignDriverShiftInput
  ): Promise<{ status: string; message: string; data: DriverShiftSummary }> {
    return this.request<{ status: string; message: string; data: DriverShiftSummary }>(`/api/v1/drivers/${id}/shifts`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  // ==========================================
  // System Health & Monitoring
  // ==========================================
  public async getHealth(): Promise<SystemHealthResponse> {
    return this.request<SystemHealthResponse>('/health');
  }

  // ==========================================
  // Driver Portal Self-Service Operations
  // ==========================================
  public async getDriverAssignments(): Promise<{ status: string; count: number; data: DriverAssignedCollection[] }> {
    return this.request<{ status: string; count: number; data: DriverAssignedCollection[] }>('/api/v1/driver/assignments');
  }

  public async getDriverCollections(): Promise<{ status: string; count: number; data: CashCollectionAcknowledgement[] }> {
    return this.request<{ status: string; count: number; data: CashCollectionAcknowledgement[] }>('/api/v1/driver/collections');
  }

  public async getDriverReceivingAccounts(): Promise<{ status: string; count: number; data: DriverReceivingAccount[] }> {
    return this.request<{ status: string; count: number; data: DriverReceivingAccount[] }>('/api/v1/driver/receiving-accounts');
  }

  public async recordDriverCash(input: RecordDriverCashInput): Promise<RecordDriverCashResponse> {
    return this.request<RecordDriverCashResponse>('/api/v1/driver/cash-collections', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public async verifyDriverCashOtp(input: VerifyDriverCashOtpInput): Promise<VerifyDriverCashOtpResponse> {
    return this.request<VerifyDriverCashOtpResponse>('/api/v1/driver/cash-collections/verify-otp', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public async submitDriverReceivingAccount(
    input: SubmitDriverReceivingAccountInput
  ): Promise<{ status: string; message: string; data: DriverReceivingAccount }> {
    return this.request<{ status: string; message: string; data: DriverReceivingAccount }>(
      '/api/v1/driver/receiving-accounts',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  }

  // ==========================================
  // Bengaluru Central Municipal Reference Endpoints
  // ==========================================
  public async getBengaluruCorporation(): Promise<BengaluruCorporationResponse> {
    return this.request<BengaluruCorporationResponse>(
      '/api/v1/reference/bengaluru-central/corporation'
    );
  }

  public async getBengaluruWards(summary: boolean = false): Promise<BengaluruWardsResponse> {
    const qs = summary ? '?summary=true' : '';
    return this.request<BengaluruWardsResponse>(
      `/api/v1/reference/bengaluru-central/wards${qs}`
    );
  }

  public async getBengaluruWard(wardNumber: number): Promise<BengaluruWardDetailResponse> {
    return this.request<BengaluruWardDetailResponse>(
      `/api/v1/reference/bengaluru-central/wards/${wardNumber}`
    );
  }

  // ==========================================
  // Gate 3D: Compliance Workflow & Evidence Endpoints
  // ==========================================

  public async getComplianceCategories(): Promise<{ status: string; data: ProvisionalViolationCategory[] }> {
    return this.request<{ status: string; data: ProvisionalViolationCategory[] }>('/api/v1/compliance/categories');
  }

  public async getDriverPropertyHouseholds(propertyId: string): Promise<{ status: string; count: number; data: HouseholdRecord[] }> {
    return this.request<{ status: string; count: number; data: HouseholdRecord[] }>(
      `/api/v1/compliance/driver/properties/${encodeURIComponent(propertyId)}/households`
    );
  }

  public async createComplianceInspection(
    input: CreateInspectionInput
  ): Promise<CreateInspectionResponse> {
    return this.request<CreateInspectionResponse>('/api/v1/compliance/driver/inspections', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public async getDriverComplianceInspections(
    params?: { limit?: number; offset?: number }
  ): Promise<{ status: string; data: ComplianceInspectionRecord[] }> {
    const qp = new URLSearchParams();
    if (params?.limit) qp.append('limit', String(params.limit));
    if (params?.offset) qp.append('offset', String(params.offset));
    const qs = qp.toString() ? `?${qp.toString()}` : '';
    return this.request<{ status: string; data: ComplianceInspectionRecord[] }>(
      `/api/v1/compliance/driver/inspections${qs}`
    );
  }

  public async getComplianceInspectionById(
    id: string
  ): Promise<{
    status: string;
    data: {
      inspection: ComplianceInspectionRecord;
      household: HouseholdRecord;
      violationReport: any | null;
    };
  }> {
    return this.request<{
      status: string;
      data: {
        inspection: ComplianceInspectionRecord;
        household: HouseholdRecord;
        violationReport: any | null;
      };
    }>(`/api/v1/compliance/inspections/${encodeURIComponent(id)}`);
  }

  public async uploadComplianceEvidence(
    formData: FormData
  ): Promise<EvidenceUploadResponse> {
    const url = `${API_BASE_URL}/api/v1/compliance/evidence/upload`;
    const headers: Record<string, string> = {};

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    if (this.tenantId) {
      headers['X-Tenant-Id'] = this.tenantId;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: formData,
    });

    if (res.status === 401 && this.onUnauthorized) {
      this.onUnauthorized();
    }

    const data = await res.json();
    if (!res.ok) {
      const err: any = new Error(data?.error?.message || `HTTP ${res.status}: Upload failed.`);
      err.code = data?.error?.code;
      err.status = res.status;
      throw err;
    }

    return data;
  }

  public async getTodaySchedule(): Promise<{
    status: string;
    schedule: {
      dayOfWeek: string;
      category: string;
      categoryLabel: string;
      binColor: string;
      standardFinePaise: number;
    };
  }> {
    return this.request<any>('/api/v1/compliance/today-schedule');
  }

  public async issueHouseholdFine(payload: {
    householdId?: string;
    propertyId?: string;
    scheduledWasteCategory?: string;
    wasteCategoryPresented: string;
    violationReason: string;
    fineAmountPaise: number;
    photoEvidence: string;
    notes?: string;
  }): Promise<{ status: string; fine: any; message: string }> {
    return this.request<any>('/api/v1/compliance/driver/fines/household', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async issueRoadsideFine(payload: {
    locationStreet: string;
    offenderDescription?: string;
    violationType?: string;
    fineAmountPaise: number;
    photoEvidence: string;
    notes?: string;
  }): Promise<{ status: string; fine: any; message: string }> {
    return this.request<any>('/api/v1/compliance/driver/fines/roadside', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getDriverFinesSummary(): Promise<{
    status: string;
    stats: {
      household_fines_today: number;
      household_fines_amount_paise: number;
      roadside_fines_today: number;
      roadside_fines_amount_paise: number;
      total_fines_amount_today_paise: number;
    };
    recent_fines: Array<{
      id: string;
      fine_number: string;
      type: 'HOUSEHOLD_SEGREGATION' | 'ROADSIDE_LITTERING';
      fine_amount_paise: number;
      details: string;
      photo_evidence_data: string;
      created_at: string;
      status: string;
    }>;
  }> {
    return this.request<any>('/api/v1/compliance/driver/fines/summary');
  }
}

export const apiClient = new ApiClient();
