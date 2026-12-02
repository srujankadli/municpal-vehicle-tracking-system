import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  DriverAssignedCollection,
  DriverReceivingAccount,
  DriverAssignedStop,
  CollectionOutcome,
  StopExceptionReason,
  DriverProfileDetail,
  ComplianceInspectionRecord,
  ProvisionalViolationCategory,
} from '../../types/api.types';
import { formatDate } from '../../utils/formatters';
import { DriverDashboardView } from './components/DriverDashboardView';
import { AssignedStopsView } from './components/AssignedStopsView';
import { InspectionWorkflowModal } from './components/InspectionWorkflowModal';
import { InspectionHistoryView } from './components/InspectionHistoryView';
import { DriverEnforcementCenter } from './components/DriverEnforcementCenter';
import { DriverFinesJournalView } from './components/DriverFinesJournalView';

export const DriverPortal: React.FC = () => {
  const { user, activeTenant, token } = useAuth();
  const [activeTab, setActiveTab] = useState<'stops' | 'dashboard' | 'compliance-history' | 'profile' | 'assignments' | 'history' | 'accounts' | 'fines-journal'>('stops');
  const [driverProfile, setDriverProfile] = useState<DriverProfileDetail | null>(null);
  const [stops, setStops] = useState<DriverAssignedStop[]>([]);
  const [selectedStop, setSelectedStop] = useState<DriverAssignedStop | null>(null);
  const [selectedOutcome, setSelectedOutcome] = useState<CollectionOutcome>('COLLECTED');
  const [selectedReason, setSelectedReason] = useState<StopExceptionReason | ''>('');
  const [stopNotes, setStopNotes] = useState<string>('');
  const [isSubmittingStop, setIsSubmittingStop] = useState<boolean>(false);
  const [stopError, setStopError] = useState<string | null>(null);

  // Compliance Inspection Modal & State
  const [complianceStopToInspect, setComplianceStopToInspect] = useState<DriverAssignedStop | null>(null);
  const [inspectionRefreshTrigger, setInspectionRefreshTrigger] = useState<number>(0);
  const [complianceInspections, setComplianceInspections] = useState<ComplianceInspectionRecord[]>([]);
  const [provisionalCategories, setProvisionalCategories] = useState<ProvisionalViolationCategory[]>([]);
  const [complianceStats, setComplianceStats] = useState({
    total: 0,
    mixedWaste: 0,
    safetyRefusals: 0,
  });

  // Connectivity & Sync Status
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [lastSyncTime, setLastSyncTime] = useState<string>(
    new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  const [assignments, setAssignments] = useState<DriverAssignedCollection[]>([]);
  const [collections, setCollections] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<DriverReceivingAccount[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Cash Modal State
  const [selectedBill, setSelectedBill] = useState<DriverAssignedCollection | null>(null);
  const [cashAmount, setCashAmount] = useState<string>('150');
  const [cashNotes, setCashNotes] = useState<string>('');
  const [verificationMethod, setVerificationMethod] = useState<'CITIZEN_OTP' | 'SUPERVISOR_PHYSICAL_STUB'>('CITIZEN_OTP');
  const [issuedChallenge, setIssuedChallenge] = useState<{ ref: string; otp: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  // Keyboard navigation: Escape key closes modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedBill) {
          setSelectedBill(null);
          setModalError(null);
        }
        if (selectedStop) {
          setSelectedStop(null);
          setStopError(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedBill, selectedStop]);

  // Stops API Fetch
  const fetchStops = async () => {
    if (!token || !activeTenant) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDriverAssignedStops();
      setStops(res.data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to fetch assigned collection stops.');
    } finally {
      setIsLoading(false);
    }
  };

  // OTP Modal State
  const [otpVerifyRef, setOtpVerifyRef] = useState<string>('');
  const [inputOtp, setInputOtp] = useState<string>('');
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);

  // Account Submission State
  const [newAcctType, setNewAcctType] = useState<'UPI_VPA' | 'BANK_ACCOUNT'>('UPI_VPA');
  const [newAcctIdentifier, setNewAcctIdentifier] = useState('');
  const [newAcctHolder, setNewAcctHolder] = useState(user?.fullName || '');
  const [newAcctIfsc, setNewAcctIfsc] = useState('');
  const [isSubmittingAcct, setIsSubmittingAcct] = useState(false);

  const fetchAssignments = async () => {
    if (!token || !activeTenant) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDriverAssignments();
      setAssignments(res.data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to fetch driver assignments.');
    } finally {
      setIsLoading(false);
    }
  };

  const fetchCollections = async () => {
    if (!token || !activeTenant) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDriverCollections();
      setCollections(res.data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to fetch collection history.');
    } finally {
      setIsLoading(false);
    }
  };

  const fetchAccounts = async () => {
    if (!token || !activeTenant) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDriverReceivingAccounts();
      setAccounts(res.data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to fetch receiving accounts.');
    } finally {
      setIsLoading(false);
    }
  };

  const fetchComplianceStats = async () => {
    if (!token || !activeTenant) return;
    try {
      const res = await apiClient.getDriverComplianceInspections({ limit: 100 });
      const records = res.data || [];
      setComplianceInspections(records);
      setComplianceStats({
        total: records.length,
        mixedWaste: records.filter((r) => r.inspectionOutcome === 'MIXED_WASTE').length,
        safetyRefusals: records.filter((r) => r.inspectionOutcome === 'UNSAFE_HAZARDOUS').length,
      });

      if (provisionalCategories.length === 0) {
        const catRes = await apiClient.getComplianceCategories();
        setProvisionalCategories(catRes.data || []);
      }

      setLastSyncTime(
        new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    } catch {
      // Non-fatal
    }
  };

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setLastSyncTime(
        new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const fetchDriverProfile = async () => {
    if (!token || !activeTenant) return;
    try {
      const res = await apiClient.getDriverSelfProfile();
      setDriverProfile(res.data);
    } catch {
      // Non-fatal profile load failure
    }
  };

  useEffect(() => {
    fetchDriverProfile();
    fetchComplianceStats();
  }, [activeTenant, token]);

  useEffect(() => {
    if (activeTab === 'profile') fetchDriverProfile();
    if (activeTab === 'stops') fetchStops();
    if (activeTab === 'dashboard') {
      fetchStops();
      fetchComplianceStats();
    }
    if (activeTab === 'assignments') fetchAssignments();
    if (activeTab === 'history') fetchCollections();
    if (activeTab === 'accounts') fetchAccounts();
    if (activeTab === 'compliance-history') fetchComplianceStats();
  }, [activeTab, activeTenant, token]);

  // Handle Stop Outcome Recording
  const handleRecordStopOutcome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStop) return;
    setIsSubmittingStop(true);
    setStopError(null);
    try {
      await apiClient.recordStopOutcome({
        propertyId: selectedStop.propertyId,
        collectionOutcome: selectedOutcome,
        wasteCategory: selectedStop.wasteCategory,
        exceptionReason: selectedReason || undefined,
        notes: stopNotes.trim() || undefined,
      });
      setSuccessMessage(`Stop outcome recorded: ${selectedStop.propertyIdentifier} (${selectedOutcome})`);
      setSelectedStop(null);
      fetchStops();
    } catch (err: any) {
      const code = err.code || err.status || '';
      setStopError(`[${code}] ${err.message || 'Failed to record stop outcome.'}`);
    } finally {
      setIsSubmittingStop(false);
    }
  };

  const handleRecordCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBill || !token || !activeTenant) return;
    setIsLoading(true);
    setError(null);
    setModalError(null);
    setSuccessMessage(null);

    const amountMinor = Math.round(parseFloat(cashAmount) * 100);

    try {
      const res = await apiClient.recordDriverCash({
        billId: selectedBill.bill_id,
        amountMinorUnits: amountMinor,
        verificationMethod,
        notes: cashNotes || 'Doorstep cash handover recorded by collection driver',
      });
      setSuccessMessage(`Cash collection recorded: ${res.data.collectionReference}`);
      setIssuedChallenge({
        ref: res.data.collectionReference,
        otp: res.data.challengeOtp || '',
      });
      setOtpVerifyRef(res.data.collectionReference);
      fetchAssignments();
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to record cash collection.';
      setError(errMsg);
      setModalError(errMsg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpVerifyRef || !inputOtp || !token || !activeTenant) return;
    setIsVerifyingOtp(true);
    setError(null);
    setModalError(null);
    setSuccessMessage(null);

    try {
      const res = await apiClient.verifyDriverCashOtp({
        collectionReference: otpVerifyRef,
        otp: inputOtp.trim(),
      });
      setSuccessMessage(`Payment confirmed! Bill settled. Receipt: ${res.data.receiptNumber}`);
      setIssuedChallenge(null);
      setSelectedBill(null);
      setInputOtp('');
      setOtpVerifyRef('');
      setModalError(null);
      fetchAssignments();
    } catch (err: any) {
      const errMsg = err?.message || 'OTP verification failed.';
      setError(errMsg);
      setModalError(errMsg);
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const handleSubmitAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !activeTenant) return;
    setIsSubmittingAcct(true);
    setError(null);
    setSuccessMessage(null);

    try {
      await apiClient.submitDriverReceivingAccount({
        accountType: newAcctType,
        accountIdentifier: newAcctIdentifier.trim(),
        accountHolderName: newAcctHolder.trim(),
        bankIfsc: newAcctType === 'BANK_ACCOUNT' ? newAcctIfsc.trim().toUpperCase() : undefined,
      });
      setSuccessMessage('Receiving account submitted. Awaiting municipal authority verification.');
      setNewAcctIdentifier('');
      setNewAcctIfsc('');
      fetchAccounts();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit account.');
    } finally {
      setIsSubmittingAcct(false);
    }
  };

  return (
    <div className="container" style={{ padding: '2rem 1rem', maxWidth: '1200px' }}>
      {/* Simulation Badge */}
      <div
        style={{
          background: 'rgba(59, 130, 246, 0.1)',
          border: '1px solid rgba(59, 130, 246, 0.3)',
          borderRadius: '8px',
          padding: '0.85rem 1.25rem',
          marginBottom: '1.5rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontSize: '1.5rem' }}>🚛</span>
          <div>
            <div style={{ fontWeight: 600, color: 'var(--brand-primary)', fontSize: '0.95rem' }}>
              Collection Driver Portal • Direct-to-Driver Operations
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Logged in as: <strong>{user?.fullName}</strong> ({user?.mobileNumber}) • Tenant: <strong>{activeTenant?.tenantName}</strong>
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <span
            className="badge"
            style={{
              backgroundColor: isOnline ? '#10b981' : '#ef4444',
              color: '#fff',
              fontWeight: 600,
              fontSize: '0.8rem',
            }}
          >
            {isOnline ? '🟢 Online' : '🔴 Offline'}
          </span>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            Synced: {lastSyncTime}
          </span>
          <span className="badge badge-info" style={{ fontWeight: 700 }}>
            SIMULATED — NO REAL MONEY
          </span>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" style={{ marginBottom: '1.5rem' }}>
          ⚠️ {error}
        </div>
      )}

      {successMessage && (
        <div className="alert alert-success" style={{ marginBottom: '1.5rem' }}>
          ✅ {successMessage}
        </div>
      )}

      {/* Driver Operational Assignment Banner */}
      {driverProfile?.currentShift ? (
        <div
          className="card"
          style={{
            padding: '1.25rem',
            marginBottom: '1.5rem',
            borderLeft: '4px solid var(--brand-primary)',
            background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.08), rgba(16, 185, 129, 0.05))',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                <span style={{ fontSize: '1.25rem' }}>🚛</span>
                <h3 style={{ margin: 0, fontSize: '1.1rem' }}>Today's Assigned Vehicle & Route</h3>
                <span className={`badge ${driverProfile.currentShift.shiftStatus === 'ACTIVE' ? 'badge-paid' : 'badge-partial'}`}>
                  {driverProfile.currentShift.shiftStatus}
                </span>
              </div>
              <p style={{ margin: '0.25rem 0', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Vehicle: <strong>{driverProfile.currentShift.vehicleRegistration}</strong> ({driverProfile.currentShift.vehicleLabel}) • Locality: <strong>{driverProfile.currentShift.localityName}</strong>
              </p>
            </div>

            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Today's Stop Progress</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--brand-primary)' }}>
                {driverProfile.collectionSummary.collectedCount} / {driverProfile.collectionSummary.assignedStopsCount || driverProfile.collectionSummary.recordedStopsCount} stops
              </div>
            </div>
          </div>

          {/* Supervisor Feedback / Notice */}
          {driverProfile.recentStopLogs?.some((l: any) => l.supervisorNotes) && (
            <div
              style={{
                marginTop: '1rem',
                padding: '0.75rem 1rem',
                backgroundColor: 'rgba(59, 130, 246, 0.08)',
                borderRadius: '6px',
                border: '1px solid rgba(59, 130, 246, 0.2)',
                fontSize: '0.85rem',
              }}
            >
              <strong>📢 Supervisor Review Notes:</strong> Feedback was recorded on your recent stop logs. Review feedback in your collection logs.
            </div>
          )}
        </div>
      ) : null}

      {/* DRIVER STATUTORY ENFORCEMENT & SEGREGATION CONTROL CENTER */}
      <DriverEnforcementCenter
        stops={stops}
        onFineIssued={() => {
          fetchStops();
          setInspectionRefreshTrigger((k) => k + 1);
        }}
      />

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border-subtle)', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${activeTab === 'stops' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('stops')}
        >
          🚛 Collection Stops ({stops.length})
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'fines-journal' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('fines-journal')}
          style={{ borderColor: '#ef4444', color: activeTab === 'fines-journal' ? '#fff' : '#ef4444', fontWeight: 700 }}
        >
          ⚖️ Fines Journal
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'dashboard' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('dashboard')}
        >
          📊 Shift Overview
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'compliance-history' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('compliance-history')}
        >
          📋 Inspection Logs ({complianceStats.total})
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'profile' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('profile')}
        >
          👤 My Shift & Profile
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'assignments' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('assignments')}
        >
          📋 Assigned Bills ({assignments.length})
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'history' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('history')}
        >
          📜 Cash History ({collections.length})
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'accounts' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('accounts')}
        >
          💳 Receiving Accounts ({accounts.length})
        </button>
      </div>

      {/* TAB: Driver Fines & Penalties Journal */}
      {activeTab === 'fines-journal' && (
        <DriverFinesJournalView refreshKey={inspectionRefreshTrigger} />
      )}

      {/* TAB: My Profile & Operational Shift */}
      {activeTab === 'profile' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {/* Profile Card */}
          <div className="card" style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                <div
                  style={{
                    width: '54px',
                    height: '54px',
                    borderRadius: '50%',
                    backgroundColor: 'var(--brand-primary)',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '1.5rem',
                    fontWeight: 700,
                  }}
                >
                  {user?.fullName?.charAt(0).toUpperCase() || 'D'}
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.25rem' }}>{user?.fullName}</h3>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                    Staff ID: <code>{user?.id.slice(0, 8)}</code> • Role: Collection Driver • Municipality: {activeTenant?.tenantName}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <span className="badge badge-paid">Active Staff</span>
                <span className={`badge ${driverProfile?.profile.hasVerifiedAccount ? 'badge-paid' : 'badge-secondary'}`}>
                  {driverProfile?.profile.hasVerifiedAccount ? 'Verified Payout Account' : 'Account Pending'}
                </span>
              </div>
            </div>

            <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border-subtle)', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Registered Mobile: <strong style={{ fontFamily: 'monospace' }}>{user?.mobileNumber}</strong> • Direct Doorstep Staff
            </div>
          </div>

          {/* Today's Operational Assignment */}
          <div className="card" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 1rem 0', fontSize: '1.1rem' }}>🚛 Current Operational Assignment</h4>
            {driverProfile?.currentShift ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
                <div style={{ padding: '0.75rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px' }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Assigned Vehicle</div>
                  <div style={{ fontWeight: 600, marginTop: '0.2rem' }}>{driverProfile.currentShift.vehicleRegistration}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{driverProfile.currentShift.vehicleLabel}</div>
                </div>
                <div style={{ padding: '0.75rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px' }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Operating Locality</div>
                  <div style={{ fontWeight: 600, marginTop: '0.2rem' }}>{driverProfile.currentShift.localityName}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Ward {driverProfile.currentShift.wardNumber || 'General'}</div>
                </div>
                <div style={{ padding: '0.75rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px' }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Shift Date & Status</div>
                  <div style={{ fontWeight: 600, marginTop: '0.2rem' }}>{formatDate(driverProfile.currentShift.shiftDate)}</div>
                  <span className={`badge ${driverProfile.currentShift.shiftStatus === 'ACTIVE' ? 'badge-paid' : 'badge-partial'}`} style={{ marginTop: '0.2rem' }}>
                    {driverProfile.currentShift.shiftStatus}
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-secondary)' }}>
                No active operational vehicle shift assigned for today. Contact your field supervisor.
              </div>
            )}
          </div>

          {/* Assigned Recurring Routes */}
          {driverProfile?.recurringSchedules && driverProfile.recurringSchedules.length > 0 && (
            <div className="card" style={{ padding: '1.5rem' }}>
              <h4 style={{ margin: '0 0 1rem 0', fontSize: '1.1rem' }}>📅 Assigned Weekly Routes</h4>
              <div className="table-responsive">
                <table className="table" style={{ width: '100%', fontSize: '0.85rem' }}>
                  <thead>
                    <tr>
                      <th>Day of Week</th>
                      <th>Route Name</th>
                      <th>Locality</th>
                      <th>Waste Stream</th>
                      <th>Window</th>
                      <th>Vehicle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {driverProfile.recurringSchedules.map((sc) => (
                      <tr key={sc.scheduleId}>
                        <td><strong>{sc.dayOfWeek}</strong></td>
                        <td>{sc.routeName || 'Standard Route'}</td>
                        <td>{sc.localityName}</td>
                        <td><span className="badge badge-secondary">{sc.wasteCategory}</span></td>
                        <td>{sc.startTime.slice(0, 5)} - {sc.endTime.slice(0, 5)}</td>
                        <td>{sc.vehicleRegistration || 'Assigned per shift'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: Collection & Compliance Stops */}
      {activeTab === 'stops' && (
        <AssignedStopsView
          stops={stops}
          isLoading={isLoading}
          onRefresh={fetchStops}
          onInspectStop={(stop) => setComplianceStopToInspect(stop)}
        />
      )}

      {/* TAB: Shift Overview & KPIs */}
      {activeTab === 'dashboard' && (
        <DriverDashboardView
          driverProfile={driverProfile}
          stops={stops}
          inspections={complianceInspections}
          isOnline={isOnline}
          lastSyncTime={lastSyncTime}
          onRefresh={() => {
            fetchStops();
            fetchComplianceStats();
          }}
          onNavigateToStops={() => setActiveTab('stops')}
          onNavigateToHistory={() => setActiveTab('compliance-history')}
        />
      )}

      {/* TAB: Compliance Inspection History */}
      {activeTab === 'compliance-history' && (
        <InspectionHistoryView onRefreshTrigger={inspectionRefreshTrigger} />
      )}

      {/* TAB 1: Assigned Properties & Collections */}
      {activeTab === 'assignments' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div>
              <h2 style={{ fontSize: '1.25rem', margin: 0 }}>Doorstep Route Assignments</h2>
              <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Properties and monthly bills authorized for your collection shift in {activeTenant?.tenantName}.
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={fetchAssignments} disabled={isLoading}>
              🔄 Refresh
            </button>
          </div>

          {assignments.length === 0 ? (
            <div className="card text-center" style={{ padding: '3rem 1rem' }}>
              <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>🏡</div>
              <h3>No Active Collection Assignments</h3>
              <p style={{ color: 'var(--text-secondary)', maxWidth: '400px', margin: '0 auto' }}>
                You do not currently have any properties assigned for waste collection under this municipality shift.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '1rem' }}>
              {assignments.map((item) => {
                const duePaise = parseInt(item.amount_due_minor_units || '0', 10);
                const paidPaise = parseInt(item.amount_paid_minor_units || '0', 10);
                const balanceRupees = ((duePaise - paidPaise) / 100).toFixed(2);
                const isPaid = item.bill_status === 'PAID';

                return (
                  <div key={item.bill_id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '1rem' }}>{item.property_identifier}</div>
                        <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{item.address_line}</div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          Ward {item.ward_number} • {item.locality_name}
                        </div>
                      </div>
                      <span className={`badge ${isPaid ? 'badge-success' : 'badge-warning'}`}>
                        {item.bill_status}
                      </span>
                    </div>

                    <div style={{ padding: '0.75rem', background: 'var(--bg-secondary)', borderRadius: '6px', fontSize: '0.85rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                        <span>Citizen:</span>
                        <strong>{item.citizen_name} ({item.citizen_mobile})</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                        <span>Bill Number:</span>
                        <code>{item.bill_number}</code>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                        <span>Billing Period:</span>
                        <span>{item.billing_period}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginTop: '0.5rem', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.5rem' }}>
                        <span>Outstanding:</span>
                        <span style={{ color: isPaid ? 'var(--status-success-text)' : 'var(--status-danger-text)' }}>
                          ₹{balanceRupees}
                        </span>
                      </div>
                    </div>

                    {/* Pending Cash Status Alert */}
                    {item.active_cash_status === 'REPORTED_PENDING_ACK' && (
                      <div style={{ background: 'rgba(234, 179, 8, 0.1)', border: '1px solid rgba(234, 179, 8, 0.3)', padding: '0.5rem', borderRadius: '4px', fontSize: '0.8rem' }}>
                        ⏳ <strong>Cash Recorded</strong> ({item.active_cash_collection_ref}). Awaiting Citizen OTP verification.
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: 'auto' }}>
                      {!isPaid && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ flex: 1 }}
                          onClick={() => {
                            setSelectedBill(item);
                            setCashAmount(balanceRupees);
                            setIssuedChallenge(null);
                            setModalError(null);
                          }}
                        >
                          💵 Record Cash
                        </button>
                      )}
                      {item.active_cash_status === 'REPORTED_PENDING_ACK' && (
                        <button
                          type="button"
                          className="btn btn-warning btn-sm"
                          onClick={() => {
                            setOtpVerifyRef(item.active_cash_collection_ref || '');
                            setInputOtp('');
                          }}
                        >
                          🔑 Enter OTP
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Collection History */}
      {activeTab === 'history' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div>
              <h2 style={{ fontSize: '1.25rem', margin: 0 }}>My Recorded Collections</h2>
              <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Immutable historical log of all doorstep cash payments recorded under your staff ID.
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={fetchCollections} disabled={isLoading}>
              🔄 Refresh
            </button>
          </div>

          {collections.length === 0 ? (
            <div className="card text-center" style={{ padding: '3rem 1rem' }}>
              <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>🧾</div>
              <h3>No Collections Recorded Yet</h3>
              <p style={{ color: 'var(--text-secondary)' }}>You have not recorded any cash collections for this tenant yet.</p>
            </div>
          ) : (
            <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-secondary)' }}>
                    <th style={{ padding: '0.75rem 1rem' }}>Reference</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Date</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Property & Citizen</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Amount</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Verification Method</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {collections.map((c) => (
                    <tr key={c.acknowledgement_id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <code>{c.collection_reference}</code>
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        {new Date(c.created_at).toLocaleDateString()} {new Date(c.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <strong>{c.property_identifier}</strong>
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>{c.citizen_name}</div>
                      </td>
                      <td style={{ padding: '0.75rem 1rem', fontWeight: 700 }}>
                        ₹{(parseInt(c.amount_minor_units || '0', 10) / 100).toFixed(2)}
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <span style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem', background: 'var(--bg-secondary)', borderRadius: '4px' }}>
                          {c.verification_method}
                        </span>
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <span
                          className={`badge ${
                            c.verification_status === 'ACKNOWLEDGED_BY_CITIZEN' || c.verification_status === 'SUPERVISOR_VERIFIED'
                              ? 'badge-success'
                              : c.verification_status === 'CASH_DISPUTED' || c.verification_status === 'REVERSED'
                              ? 'badge-danger'
                              : 'badge-warning'
                          }`}
                        >
                          {c.verification_status}
                        </span>
                        {c.dispute_reason && (
                          <div style={{ color: 'var(--status-danger-text)', fontSize: '0.75rem', marginTop: '0.25rem' }}>
                            Dispute: {c.dispute_reason}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Receiving Accounts (Digital Payments) */}
      {activeTab === 'accounts' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '1.5rem' }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>Registered Receiving Accounts</h2>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
              Citizens paying digitally transfer funds directly to your active verified account.
            </p>

            {accounts.length === 0 ? (
              <div className="card text-center" style={{ padding: '2rem' }}>
                <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>💳</div>
                <h4>No Receiving Accounts Registered</h4>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                  Register your UPI ID or Bank Account to accept direct digital payments from citizens.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {accounts.map((acct) => (
                  <div key={acct.id} className="card" style={{ borderLeft: acct.verification_status === 'VERIFIED' ? '4px solid var(--status-success-border)' : '4px solid var(--status-warning-border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--brand-primary)' }}>
                          {acct.account_type === 'UPI_VPA' ? '📱 UPI VPA' : '🏦 BANK ACCOUNT'}
                        </span>
                        <div style={{ fontSize: '1.1rem', fontWeight: 700, fontFamily: 'monospace', margin: '0.25rem 0' }}>
                          {acct.account_identifier_masked}
                        </div>
                        <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                          Holder: <strong>{acct.account_holder_name}</strong>
                          {acct.bank_ifsc && <span> • IFSC: {acct.bank_ifsc}</span>}
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          acct.verification_status === 'VERIFIED'
                            ? 'badge-success'
                            : acct.verification_status === 'PENDING_VERIFICATION'
                            ? 'badge-warning'
                            : 'badge-danger'
                        }`}
                      >
                        {acct.verification_status}
                      </span>
                    </div>

                    {acct.verification_status === 'VERIFIED' && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--status-success-text)', marginTop: '0.5rem' }}>
                        ✅ Verified by Municipal Authority on {new Date(acct.verified_at || '').toLocaleDateString()}
                      </div>
                    )}

                    {acct.verification_status === 'REJECTED' && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--status-danger-text)', marginTop: '0.5rem' }}>
                        ❌ Rejected: {acct.rejection_reason}
                      </div>
                    )}

                    {acct.verification_status === 'REVOKED' && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--status-danger-text)', marginTop: '0.5rem' }}>
                        ⚠️ Revoked: {acct.revocation_reason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Form to submit new receiving account */}
          <div className="card" style={{ height: 'fit-content' }}>
            <h3 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>Register Receiving Account</h3>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
              Submitted accounts must be verified by a municipal accountant or administrator before receiving direct digital disbursements.
            </p>

            <form onSubmit={handleSubmitAccount}>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Account Type
                </label>
                <div style={{ display: 'flex', gap: '1rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="acctType"
                      checked={newAcctType === 'UPI_VPA'}
                      onChange={() => setNewAcctType('UPI_VPA')}
                    />
                    UPI ID / VPA
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="acctType"
                      checked={newAcctType === 'BANK_ACCOUNT'}
                      onChange={() => setNewAcctType('BANK_ACCOUNT')}
                    />
                    Bank Account
                  </label>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  {newAcctType === 'UPI_VPA' ? 'UPI Virtual Payment Address (e.g. name@okhdfcbank)' : 'Bank Account Number'}
                </label>
                <input
                  type="text"
                  className="form-control"
                  placeholder={newAcctType === 'UPI_VPA' ? 'ramesh.kumar@oksbi' : '012345678901'}
                  value={newAcctIdentifier}
                  onChange={(e) => setNewAcctIdentifier(e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Account Holder Full Name
                </label>
                <input
                  type="text"
                  className="form-control"
                  value={newAcctHolder}
                  onChange={(e) => setNewAcctHolder(e.target.value)}
                  required
                />
              </div>

              {newAcctType === 'BANK_ACCOUNT' && (
                <div className="form-group" style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Bank IFSC Code
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="SBIN0001234"
                    maxLength={11}
                    value={newAcctIfsc}
                    onChange={(e) => setNewAcctIfsc(e.target.value)}
                    required
                  />
                </div>
              )}

              <div style={{ background: 'var(--bg-secondary)', padding: '0.75rem', borderRadius: '4px', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
                🔒 <strong>Municipal Data Protection:</strong> Account numbers and UPI handles are hashed and masked in database storage.
              </div>

              <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={isSubmittingAcct}>
                {isSubmittingAcct ? 'Submitting...' : 'Submit for Verification'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Record Cash Collection */}
      {selectedBill && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="driver-cash-modal-title"
        >
          <div className="card" style={{ maxWidth: '480px', width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 id="driver-cash-modal-title" style={{ margin: 0, fontSize: '1.2rem' }}>💵 Record Doorstep Cash</h3>
              <button
                type="button"
                style={{ background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer', color: 'var(--text-muted)' }}
                onClick={() => {
                  setSelectedBill(null);
                  setModalError(null);
                }}
                aria-label="Close dialog"
              >
                ✕
              </button>
            </div>

            {modalError && (
              <div className="alert alert-danger" style={{ marginBottom: '1rem' }} role="alert">
                <span>⚠️</span>
                <div>
                  <div>{modalError}</div>
                  {modalError.includes('FEATURE_DISABLED') && (
                    <div style={{ marginTop: '0.35rem', fontSize: '0.8rem', opacity: 0.9 }}>
                      <strong>Municipal Policy Guidance:</strong> Doorstep cash collection is deactivated in the current municipality policy configuration (<code>DOORSTEP_CASH_ENABLED=false</code>). Pending cash collections can still be verified below.
                    </div>
                  )}
                </div>
              </div>
            )}

            {!issuedChallenge ? (
              <form onSubmit={handleRecordCash}>
                <div style={{ padding: '0.75rem', background: 'var(--bg-secondary)', borderRadius: '6px', marginBottom: '1rem', fontSize: '0.85rem' }}>
                  <div>Property: <strong>{selectedBill.property_identifier}</strong></div>
                  <div>Citizen: <strong>{selectedBill.citizen_name} ({selectedBill.citizen_mobile})</strong></div>
                  <div>Bill: <code>{selectedBill.bill_number}</code> ({selectedBill.billing_period})</div>
                </div>

                <div className="form-group" style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Cash Amount Handed Over (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    className="form-control"
                    value={cashAmount}
                    onChange={(e) => setCashAmount(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Verification Method
                  </label>
                  <select
                    className="form-control"
                    value={verificationMethod}
                    onChange={(e) => setVerificationMethod(e.target.value as any)}
                  >
                    <option value="CITIZEN_OTP">Citizen OTP Challenge (Recommended)</option>
                    <option value="SUPERVISOR_PHYSICAL_STUB">Supervisor Physical Stub Fallback</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Staff Operational Notes
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Received exact cash at Flat 402 doorstep"
                    value={cashNotes}
                    onChange={(e) => setCashNotes(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setSelectedBill(null);
                      setModalError(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={isLoading}>
                    {isLoading ? 'Issuing...' : 'Generate Citizen OTP'}
                  </button>
                </div>
              </form>
            ) : (
              <div>
                <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                  <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📱</div>
                  <h4>Citizen OTP Challenge Issued</h4>
                  {issuedChallenge.otp ? (
                    <>
                      <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                        <strong>Direct Citizen Verification OTP:</strong> Citizen must enter or confirm this OTP on doorstep receipt:
                      </p>

                      <div
                        style={{
                          background: 'var(--bg-secondary)',
                          padding: '1rem',
                          borderRadius: '8px',
                          fontSize: '1.8rem',
                          fontWeight: 700,
                          letterSpacing: '0.35rem',
                          fontFamily: 'monospace',
                          color: 'var(--brand-primary)',
                          margin: '1rem 0',
                        }}
                      >
                        {issuedChallenge.otp}
                      </div>
                    </>
                  ) : (
                    <div className="alert alert-info" style={{ margin: '1rem 0', fontSize: '0.85rem', textAlign: 'left' }}>
                      <span>📱</span>
                      <div>
                        <strong>Production SMS Dispatch:</strong> Challenge OTP has been dispatched to citizen's registered mobile number. Ask citizen to provide the OTP received.
                      </div>
                    </div>
                  )}

                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    Reference: <code>{issuedChallenge.ref}</code> (Valid for 15 minutes)
                  </div>
                </div>

                <form onSubmit={handleVerifyOtp} style={{ marginTop: '1rem' }}>
                  <div className="form-group" style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                      Enter Citizen's 6-Digit OTP to Confirm
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      className="form-control text-center"
                      style={{ fontSize: '1.25rem', letterSpacing: '0.2rem', fontFamily: 'monospace' }}
                      placeholder="••••••"
                      maxLength={6}
                      value={inputOtp}
                      onChange={(e) => setInputOtp(e.target.value.replace(/\D/g, ''))}
                      autoFocus
                      required
                    />
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                      Valid for 15 minutes • 3 verification attempts maximum before invalidation
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        setSelectedBill(null);
                        setModalError(null);
                      }}
                    >
                      Close
                    </button>
                    <button type="submit" className="btn btn-success" disabled={isVerifyingOtp}>
                      {isVerifyingOtp ? 'Verifying...' : '✅ Confirm & Settle Payment'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Quick OTP Verification for pending cash */}
      {otpVerifyRef && !selectedBill && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
        >
          <div className="card" style={{ maxWidth: '420px', width: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem' }}>🔑 Enter Citizen OTP</h3>
              <button
                type="button"
                style={{ background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer', color: 'var(--text-muted)' }}
                onClick={() => setOtpVerifyRef('')}
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
              Confirm collection for Reference: <code>{otpVerifyRef}</code>
            </p>

            {(modalError || error) && (
              <div className="alert alert-danger" style={{ marginBottom: '1rem', fontSize: '0.85rem' }} role="alert">
                <span>⚠️</span>
                <div>{modalError || error}</div>
              </div>
            )}

            <form onSubmit={handleVerifyOtp}>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  6-Digit OTP Provided by Citizen
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  className="form-control text-center"
                  style={{ fontSize: '1.25rem', letterSpacing: '0.2rem', fontFamily: 'monospace' }}
                  placeholder="••••••"
                  maxLength={6}
                  value={inputOtp}
                  onChange={(e) => setInputOtp(e.target.value.replace(/\D/g, ''))}
                  autoFocus
                  required
                />
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                  Valid for 15 minutes • 3 verification attempts maximum before invalidation
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setOtpVerifyRef('');
                    setModalError(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-success" disabled={isVerifyingOtp || inputOtp.length !== 6}>
                  {isVerifyingOtp ? 'Verifying...' : 'Confirm Cash'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Record Collection Stop Outcome */}
      {selectedStop && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
        >
          <div className="card" style={{ maxWidth: '520px', width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                🚛 Log Stop Outcome
              </h3>
              <button
                type="button"
                style={{ background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer', color: 'var(--text-muted)' }}
                onClick={() => {
                  setSelectedStop(null);
                  setStopError(null);
                }}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: '0.75rem', background: 'var(--bg-secondary)', borderRadius: '6px', marginBottom: '1.25rem', fontSize: '0.85rem' }}>
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                {selectedStop.propertyIdentifier}
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>{selectedStop.addressLine}</div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginTop: '0.25rem' }}>
                Ward {selectedStop.wardNumber} • {selectedStop.localityName} • Category: <strong>{selectedStop.wasteCategory}</strong>
              </div>
            </div>

            {stopError && (
              <div className="alert alert-danger" style={{ marginBottom: '1rem', fontSize: '0.85rem' }}>
                ⚠️ {stopError}
              </div>
            )}

            <form onSubmit={handleRecordStopOutcome}>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                  Collection Outcome <span style={{ color: 'var(--status-danger-border)' }}>*</span>
                </label>
                <select
                  className="form-control"
                  value={selectedOutcome}
                  onChange={(e) => setSelectedOutcome(e.target.value as CollectionOutcome)}
                  disabled={isSubmittingStop}
                  required
                >
                  <option value="COLLECTED">✅ Collected (Clean / Normal pickup)</option>
                  <option value="PARTIALLY_COLLECTED">⚠️ Partially Collected</option>
                  <option value="INACCESSIBLE">🚫 Inaccessible (Road / Gate blocked)</option>
                  <option value="NOT_COLLECTED">❌ Not Collected (Bin missing / Not out)</option>
                  <option value="SKIPPED">⏭️ Skipped</option>
                </select>
              </div>

              {selectedOutcome !== 'COLLECTED' && (
                <div className="form-group" style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Exception Reason
                  </label>
                  <select
                    className="form-control"
                    value={selectedReason}
                    onChange={(e) => setSelectedReason(e.target.value as StopExceptionReason)}
                    disabled={isSubmittingStop}
                  >
                    <option value="">-- Select Reason --</option>
                    <option value="CONTAINER_NOT_OUT">Container / Bin Not Out</option>
                    <option value="GATE_LOCKED">Gate / Perimeter Locked</option>
                    <option value="ROAD_BLOCKED">Road Blocked / Inaccessible</option>
                    <option value="OVERSIZED_CONTAMINATED">Oversized / Contaminated Waste</option>
                    <option value="HAZARDOUS_CONDITION">Hazardous / Unsafe Site</option>
                    <option value="SEVERE_WEATHER">Severe Weather Disruption</option>
                    <option value="VEHICLE_BREAKDOWN">Vehicle / Equipment Breakdown</option>
                    <option value="TIME_CONSTRAINTS">Shift Time Constraints</option>
                    <option value="OTHER">Other Operational Reason</option>
                  </select>
                </div>
              )}

              <div className="form-group" style={{ marginBottom: '1.25rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>
                    Operational Note (Optional)
                  </label>
                  <span style={{ fontSize: '0.75rem', color: stopNotes.length > 450 ? 'var(--status-danger-border)' : 'var(--text-muted)' }}>
                    {stopNotes.length}/500
                  </span>
                </div>
                <textarea
                  className="form-control"
                  rows={3}
                  maxLength={500}
                  placeholder="Optional field notes for supervisor (e.g. resident informed bin was behind gate)..."
                  value={stopNotes}
                  onChange={(e) => setStopNotes(e.target.value)}
                  disabled={isSubmittingStop}
                />
              </div>

              <div style={{ padding: '0.6rem 0.75rem', background: 'rgba(0,0,0,0.03)', borderRadius: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '1.25rem' }}>
                🔒 <strong>Auditable Record:</strong> Stop logs are immutable once submitted by drivers. Outcomes and timestamps are recorded directly to the municipal audit trail.
              </div>

              <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setSelectedStop(null);
                    setStopError(null);
                  }}
                  disabled={isSubmittingStop}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSubmittingStop}>
                  {isSubmittingStop ? 'Recording...' : '✅ Save Stop Outcome'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Compliance Inspection Modal */}
      {complianceStopToInspect && (
        <InspectionWorkflowModal
          stop={complianceStopToInspect}
          categories={provisionalCategories}
          onClose={() => setComplianceStopToInspect(null)}
          onSuccess={() => {
            setComplianceStopToInspect(null);
            setSuccessMessage('Compliance inspection recorded successfully.');
            fetchStops();
            fetchComplianceStats();
            setInspectionRefreshTrigger((prev) => prev + 1);
          }}
        />
      )}
    </div>
  );
};
export default DriverPortal;
