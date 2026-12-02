import React, { useState, useEffect, Suspense, lazy } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DemoBanner } from './components/DemoBanner';
import { Navbar } from './components/Navbar';
import { DiscoveryScreen } from './screens/DiscoveryScreen';
import { LoginScreen } from './screens/LoginScreen';

// Lazy-loaded route-level screens for bundle size optimization and code splitting (GAP-07)
const CitizenDashboard = lazy(() => import('./screens/citizen/CitizenDashboard').then(m => ({ default: m.CitizenDashboard })));
const CitizenProperties = lazy(() => import('./screens/citizen/CitizenProperties').then(m => ({ default: m.CitizenProperties })));
const CitizenBills = lazy(() => import('./screens/citizen/CitizenBills').then(m => ({ default: m.CitizenBills })));
const PaymentHistory = lazy(() => import('./screens/citizen/PaymentHistory').then(m => ({ default: m.PaymentHistory })));
const CitizenTracking = lazy(() => import('./screens/citizen/CitizenTracking').then(m => ({ default: m.CitizenTracking })));
const CitizenComplaints = lazy(() => import('./screens/citizen/CitizenComplaints').then(m => ({ default: m.CitizenComplaints })));
const CitizenTimetable = lazy(() => import('./screens/citizen/CitizenTimetable').then(m => ({ default: m.CitizenTimetable })));

const AdminOverview = lazy(() => import('./screens/admin/AdminOverview').then(m => ({ default: m.AdminOverview })));
const AdminProperties = lazy(() => import('./screens/admin/AdminProperties').then(m => ({ default: m.AdminProperties })));
const AdminAccounting = lazy(() => import('./screens/admin/AdminAccounting').then(m => ({ default: m.AdminAccounting })));
const AdminMasterData = lazy(() => import('./screens/admin/AdminMasterData').then(m => ({ default: m.AdminMasterData })));
const AdminTracking = lazy(() => import('./screens/admin/AdminTracking').then(m => ({ default: m.AdminTracking })));
const AdminComplaints = lazy(() => import('./screens/admin/AdminComplaints').then(m => ({ default: m.AdminComplaints })));
const AdminSchedules = lazy(() => import('./screens/admin/AdminSchedules').then(m => ({ default: m.AdminSchedules })));
const AdminStopReviews = lazy(() => import('./screens/admin/AdminStopReviews').then(m => ({ default: m.AdminStopReviews })));
const AdminDrivers = lazy(() => import('./screens/admin/AdminDrivers').then(m => ({ default: m.AdminDrivers })));

const DriverPortal = lazy(() => import('./screens/driver/DriverPortal').then(m => ({ default: m.DriverPortal })));
const MunicipalReferenceScreen = lazy(() => import('./screens/MunicipalReferenceScreen').then(m => ({ default: m.MunicipalReferenceScreen })));

const ScreenFallback: React.FC = () => (
  <div className="loading-container" style={{ minHeight: '300px' }} role="status" aria-live="polite">
    <div className="spinner" aria-hidden="true" />
    <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Loading screen...</span>
  </div>
);

const MainApp: React.FC = () => {
  const { isAuthenticated, activeRole } = useAuth();
  const [currentTab, setCurrentTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search).get('tab');
      if (p) return p;
    }
    return 'discovery';
  });
  const [selectedDriverId, setSelectedDriverId] = useState<string | undefined>(undefined);
  const [targetBillingPeriod, setTargetBillingPeriod] = useState<string | undefined>(undefined);
  const [targetBillIdToPay, setTargetBillIdToPay] = useState<string | undefined>(undefined);
  const [loginMode, setLoginMode] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const handleNavigate = (tab: string, params?: { billingPeriod?: string; billIdToPay?: string }) => {
    if (params?.billingPeriod !== undefined) {
      setTargetBillingPeriod(params.billingPeriod);
    }
    if (params?.billIdToPay !== undefined) {
      setTargetBillIdToPay(params.billIdToPay);
    }
    if (tab === 'register' || tab === 'login-register') {
      setLoginMode('REGISTER');
      setCurrentTab('login');
      return;
    }
    if (tab === 'login') {
      setLoginMode('LOGIN');
    }
    setCurrentTab(tab);
  };

  // Load theme preference
  useEffect(() => {
    const savedTheme = localStorage.getItem('waste_platform_theme') as 'dark' | 'light' | null;
    if (savedTheme) {
      setTheme(savedTheme);
      document.documentElement.setAttribute('data-theme', savedTheme);
    } else {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  }, []);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('waste_platform_theme', nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
  };

  // Switch default tab on authentication change
  useEffect(() => {
    if (isAuthenticated) {
      const p = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
      if (p && ['bengaluru-reference', 'citizen-dashboard', 'citizen-tracking', 'admin-tracking', 'admin-overview'].includes(p)) {
        setCurrentTab(p);
      } else if (activeRole === 'CITIZEN') {
        setCurrentTab('citizen-dashboard');
      } else if (activeRole === 'COLLECTION_STAFF' || activeRole === 'DRIVER') {
        setCurrentTab('driver-portal');
      } else {
        setCurrentTab('admin-overview');
      }
    } else {
      const p = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
      if (p) {
        setCurrentTab(p);
      } else {
        setCurrentTab('discovery');
      }
    }
  }, [isAuthenticated, activeRole]);

  return (
    <div className="app-layout">
      <DemoBanner />
      <Navbar
        currentTab={currentTab}
        onSelectTab={handleNavigate}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main className="main-content">
        <Suspense fallback={<ScreenFallback />}>
          {/* Municipal Reference Screen (Accessible to all) */}
          {currentTab === 'bengaluru-reference' && (
            <MunicipalReferenceScreen
              onBackToDiscovery={() =>
                setCurrentTab(
                  isAuthenticated
                    ? activeRole === 'CITIZEN'
                      ? 'citizen-dashboard'
                      : activeRole === 'COLLECTION_STAFF' || activeRole === 'DRIVER'
                      ? 'driver-portal'
                      : 'admin-overview'
                    : 'discovery'
                )
              }
            />
          )}

          {/* Unauthenticated Screens */}
          {!isAuthenticated && currentTab === 'discovery' && (
            <DiscoveryScreen
              onGoToLogin={(mode?: 'LOGIN' | 'REGISTER') => {
                setLoginMode(mode || 'LOGIN');
                setCurrentTab('login');
              }}
              onGoToBengaluruReference={() => setCurrentTab('bengaluru-reference')}
            />
          )}
          {!isAuthenticated && currentTab === 'login' && <LoginScreen key={loginMode} initialMode={loginMode} />}

        {/* Citizen Portal Screens */}
        {isAuthenticated && activeRole === 'CITIZEN' && (
          <>
            {currentTab === 'citizen-dashboard' && (
              <CitizenDashboard onNavigate={handleNavigate} />
            )}
            {currentTab === 'citizen-properties' && <CitizenProperties />}
            {currentTab === 'citizen-bills' && (
              <CitizenBills
                initialBillingPeriod={targetBillingPeriod}
                initialBillIdToPay={targetBillIdToPay}
                onClearTargets={() => {
                  setTargetBillingPeriod(undefined);
                  setTargetBillIdToPay(undefined);
                }}
              />
            )}
            {currentTab === 'citizen-history' && <PaymentHistory />}
            {currentTab === 'citizen-tracking' && <CitizenTracking />}
            {currentTab === 'citizen-timetable' && <CitizenTimetable />}
            {currentTab === 'citizen-complaints' && <CitizenComplaints />}
            {![
              'citizen-dashboard',
              'citizen-properties',
              'citizen-bills',
              'citizen-history',
              'citizen-tracking',
              'citizen-timetable',
              'citizen-complaints',
            ].includes(currentTab) && (
              <div className="card" style={{ borderLeft: '4px solid var(--status-danger-border)', margin: '2rem auto', maxWidth: '800px' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
                  <span style={{ fontSize: '2rem' }}>⛔</span>
                  <div>
                    <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
                      Access Forbidden (HTTP 403) — Administrative Screen Prohibited
                    </h3>
                    <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
                      Citizens are restricted to personal municipal assessment bills, registered property records, and public vehicle tracking feeds.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Driver & Collection Staff Screens */}
        {isAuthenticated && (activeRole === 'COLLECTION_STAFF' || activeRole === 'DRIVER') && (
          <>
            {currentTab === 'driver-portal' && <DriverPortal />}
            {currentTab !== 'driver-portal' && (
              <div className="card" style={{ borderLeft: '4px solid var(--status-danger-border)', margin: '2rem auto', maxWidth: '800px' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
                  <span style={{ fontSize: '2rem' }}>⛔</span>
                  <div>
                    <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
                      Access Forbidden (HTTP 403) — Municipal Console Prohibited
                    </h3>
                    <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
                      Drivers and collection staff are strictly restricted to assigned route collections and personal receiving accounts. Municipal accounting, fleet telemetry dashboards, and master data are prohibited.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Municipal Staff / Authority Screens */}
        {isAuthenticated && activeRole !== 'CITIZEN' && activeRole !== 'COLLECTION_STAFF' && activeRole !== 'DRIVER' && (
          <>
            {currentTab === 'admin-overview' && (
              <AdminOverview onNavigate={(tab) => setCurrentTab(tab)} />
            )}
            {currentTab === 'admin-tracking' && (
              ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'].includes(activeRole || '') ? (
                <AdminTracking />
              ) : (
                <div className="card" style={{ borderColor: 'var(--status-danger-border)', background: 'var(--status-danger-bg)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
                    <span style={{ fontSize: '2rem' }}>⛔</span>
                    <div>
                      <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
                        Access Forbidden (HTTP 403) — Fleet Tracking Dashboard Prohibited
                      </h3>
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
                        <strong>Drivers and collection staff are strictly prohibited</strong> from accessing municipal fleet
                        monitoring dashboards, authority tracking APIs, and live telemetry feeds of other vehicles.
                      </p>
                    </div>
                  </div>
                </div>
              )
            )}
            {currentTab === 'admin-properties' && <AdminProperties />}
            {currentTab === 'admin-complaints' && (
              ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'].includes(activeRole || '') ? (
                <AdminComplaints />
              ) : (
                <div className="card" style={{ borderColor: 'var(--status-danger-border)', background: 'var(--status-danger-bg)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
                    <span style={{ fontSize: '2rem' }}>⛔</span>
                    <div>
                      <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
                        Access Forbidden (HTTP 403) — Grievance Triage Prohibited
                      </h3>
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
                        Only authorized municipal administrators and field supervisors can access the citizen grievance queue.
                      </p>
                    </div>
                  </div>
                </div>
              )
            )}
            {currentTab === 'admin-schedules' && (
              ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN', 'OFFICER'].includes(activeRole || '') ? (
                <AdminSchedules
                  onSelectDriver={(driverId) => {
                    setSelectedDriverId(driverId);
                    setCurrentTab('admin-drivers');
                  }}
                />
              ) : (
                <div className="card" style={{ borderColor: 'var(--status-danger-border)', background: 'var(--status-danger-bg)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
                    <span style={{ fontSize: '2rem' }}>⛔</span>
                    <div>
                      <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
                        Access Forbidden (HTTP 403) — Schedule Management Prohibited
                      </h3>
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
                        Only authorized municipal administrators and supervisors can access waste collection schedules.
                      </p>
                    </div>
                  </div>
                </div>
              )
            )}
            {currentTab === 'admin-stop-reviews' && (
              ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN', 'OFFICER'].includes(activeRole || '') ? (
                <AdminStopReviews
                  onSelectDriver={(driverId) => {
                    setSelectedDriverId(driverId);
                    setCurrentTab('admin-drivers');
                  }}
                />
              ) : (
                <div className="card" style={{ borderColor: 'var(--status-danger-border)', background: 'var(--status-danger-bg)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
                    <span style={{ fontSize: '2rem' }}>⛔</span>
                    <div>
                      <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
                        Access Forbidden (HTTP 403) — Stop Log Audit Prohibited
                      </h3>
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
                        Only authorized municipal administrators and supervisors can review collection stop logs and exceptions.
                      </p>
                    </div>
                  </div>
                </div>
              )
            )}
            {currentTab === 'admin-drivers' && (
              ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN', 'OFFICER'].includes(activeRole || '') ? (
                <AdminDrivers initialSelectedDriverId={selectedDriverId} />
              ) : (
                <div className="card" style={{ borderColor: 'var(--status-danger-border)', background: 'var(--status-danger-bg)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
                    <span style={{ fontSize: '2rem' }}>⛔</span>
                    <div>
                      <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
                        Access Forbidden (HTTP 403) — Driver Workforce Directory Prohibited
                      </h3>
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
                        Only authorized municipal administrators and field supervisors are permitted to access the driver workforce directory and operational profiles.
                      </p>
                    </div>
                  </div>
                </div>
              )
            )}
              {currentTab === 'admin-accounting' && ['MUNICIPAL_ADMIN', 'ACCOUNTANT', 'SUPER_ADMIN'].includes(activeRole || '') && <AdminAccounting />}
              {currentTab === 'admin-master' && <AdminMasterData />}
            </>
          )}
        </Suspense>
      </main>

      <footer
        style={{
          borderTop: '1px solid var(--border-subtle)',
          padding: '1.5rem',
          textAlign: 'center',
          fontSize: '0.825rem',
          color: 'var(--text-muted)',
          backgroundColor: 'var(--bg-secondary)',
          marginTop: 'auto',
        }}
      >
        <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            🏛️ <strong>Bengaluru Solid Waste Management Platform</strong> • Greater Bengaluru Authority (GBA)
          </div>
          <div>
            Solid Waste Management Rules 2016 Compliant • Double-Entry General Ledger Backed
          </div>
        </div>
      </footer>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
};

export default App;
