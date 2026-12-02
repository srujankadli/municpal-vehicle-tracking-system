import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';

interface LoginScreenProps {
  initialMode?: 'LOGIN' | 'REGISTER';
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ initialMode = 'LOGIN' }) => {
  const { login, register, isLoading, error, clearError } = useAuth();
  const [activeMode, setActiveMode] = useState<'LOGIN' | 'REGISTER'>(initialMode);

  // Login form state
  const [mobileNumber, setMobileNumber] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Register form state
  const [regFullName, setRegFullName] = useState<string>('');
  const [regMobile, setRegMobile] = useState<string>('+91');
  const [regPassword, setRegPassword] = useState<string>('');
  const [regPropertyType, setRegPropertyType] = useState<string>('RESIDENTIAL');
  const [regAddress, setRegAddress] = useState<string>('');
  const [regSuccessMsg, setRegSuccessMsg] = useState<string | null>(null);

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLocalError(null);

    const cleanMobile = mobileNumber.trim();
    if (!cleanMobile) {
      setLocalError('Please enter your registered mobile number.');
      return;
    }

    if (!password) {
      setLocalError('Please enter your account password.');
      return;
    }

    try {
      await login(cleanMobile, password);
    } catch {
      // Error handled in AuthContext
    }
  };

  const handleSubmitRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLocalError(null);
    setRegSuccessMsg(null);

    if (!regFullName.trim()) {
      setLocalError('Full name of property occupant is required.');
      return;
    }
    if (!regMobile.trim() || regMobile.trim() === '+91') {
      setLocalError('Valid mobile number with country code is required (e.g. +919876543299).');
      return;
    }
    if (!regPassword || regPassword.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }
    if (!regAddress.trim()) {
      setLocalError('Premises street address is required.');
      return;
    }

    try {
      const res = await register({
        fullName: regFullName.trim(),
        mobileNumber: regMobile.trim(),
        password: regPassword,
        addressLine: regAddress.trim(),
        propertyType: regPropertyType,
      });
      setRegSuccessMsg(`Registration successful! Generated Property Identifier: ${res.property?.property_identifier}. Redirecting to Citizen Portal...`);
    } catch {
      // Error handled in AuthContext
    }
  };

  const fillDemoAccount = (mobile: string) => {
    clearError();
    setLocalError(null);
    setMobileNumber(mobile);
    setPassword('DemoPass@2026!');
    setActiveMode('LOGIN');
  };

  const activeError = localError || error;

  return (
    <div style={{ maxWidth: '520px', margin: '2rem auto 3rem auto', width: '100%' }}>
      {/* Statutory Mandate Banner */}
      <div
        style={{
          background: 'rgba(16, 185, 129, 0.08)',
          border: '1px solid #10b981',
          borderRadius: '8px',
          padding: '0.875rem 1.125rem',
          marginBottom: '1.25rem',
          display: 'flex',
          gap: '0.75rem',
          alignItems: 'flex-start',
        }}
      >
        <span style={{ fontSize: '1.5rem', flexShrink: 0 }}>🛡️</span>
        <div style={{ fontSize: '0.8125rem', color: 'var(--text-primary)', lineHeight: 1.45 }}>
          <strong style={{ color: '#10b981', display: 'block', marginBottom: '0.2rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Statutory Citizen Registration Mandate
          </strong>
          Under Greater Bengaluru Municipal Solid Waste Management Bylaws, registration is <strong>compulsory</strong> for all property occupants to receive door-to-door waste collection services, comply with weekly waste segregation schedules, and avoid non-compliance fines.
        </div>
      </div>

      <div className="card">
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <div className="navbar-brand-emblem" style={{ margin: '0 auto 0.75rem auto', width: '48px', height: '48px', fontSize: '1.5rem' }}>
            🚛
          </div>
          <h2 style={{ fontSize: '1.35rem', margin: '0 0 0.25rem 0' }}>Municipal Solid Waste Gateway</h2>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
            Bengaluru Central & East City Corporations
          </p>
        </div>

        {/* Tab Switcher */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid var(--border-subtle)',
            marginBottom: '1.25rem',
            gap: '0.5rem',
          }}
        >
          <button
            type="button"
            className={`btn btn-sm ${activeMode === 'LOGIN' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1, minHeight: '38px', fontWeight: 600 }}
            onClick={() => {
              setActiveMode('LOGIN');
              clearError();
              setLocalError(null);
            }}
          >
            🔐 Sign In to Portal
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeMode === 'REGISTER' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1, minHeight: '38px', fontWeight: 600, borderColor: '#10b981' }}
            onClick={() => {
              setActiveMode('REGISTER');
              clearError();
              setLocalError(null);
            }}
          >
            📝 Register Property (Compulsory)
          </button>
        </div>

        {activeError && (
          <div className="alert alert-danger" role="alert" style={{ marginBottom: '1.25rem' }}>
            <span>⚠️</span>
            <div>{activeError}</div>
          </div>
        )}

        {regSuccessMsg && (
          <div className="alert alert-success" role="alert" style={{ marginBottom: '1.25rem' }}>
            <span>✅</span>
            <div>{regSuccessMsg}</div>
          </div>
        )}

        {/* TAB 1: LOGIN */}
        {activeMode === 'LOGIN' && (
          <form onSubmit={handleSubmitLogin} noValidate>
            <div className="form-group">
              <label htmlFor="mobile-input" className="form-label">
                Mobile Number
              </label>
              <input
                id="mobile-input"
                type="tel"
                className="form-control"
                placeholder="+919876543213"
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                autoComplete="tel"
                required
              />
              <div className="form-hint">E.164 format with country code (e.g. +919876543210)</div>
            </div>

            <div className="form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label htmlFor="password-input" className="form-label">
                  Password
                </label>
                <button
                  type="button"
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--brand-primary)',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password text' : 'Show password text'}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              <input
                id="password-input"
                type={showPassword ? 'text' : 'password'}
                className="form-control"
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%', marginTop: '0.5rem', minHeight: '42px', fontWeight: 700 }}
              disabled={isLoading}
            >
              {isLoading ? 'Verifying Credentials...' : 'Sign In to Portal'}
            </button>
          </form>
        )}

        {/* TAB 2: COMPULSORY PROPERTY REGISTRATION */}
        {activeMode === 'REGISTER' && (
          <form onSubmit={handleSubmitRegister} noValidate>
            <div className="form-group">
              <label htmlFor="reg-name" className="form-label">
                Primary Resident / Occupant Full Name *
              </label>
              <input
                id="reg-name"
                type="text"
                className="form-control"
                placeholder="e.g. Srujan Kumar"
                value={regFullName}
                onChange={(e) => setRegFullName(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="reg-mobile" className="form-label">
                Mobile Number (Username) *
              </label>
              <input
                id="reg-mobile"
                type="tel"
                className="form-control"
                placeholder="+919876543299"
                value={regMobile}
                onChange={(e) => setRegMobile(e.target.value)}
                required
              />
              <div className="form-hint">Used for SMS alerts and doorstep verification</div>
            </div>

            <div className="form-group">
              <label htmlFor="reg-password" className="form-label">
                Set Account Password *
              </label>
              <input
                id="reg-password"
                type="password"
                className="form-control"
                placeholder="••••••••••••"
                value={regPassword}
                onChange={(e) => setRegPassword(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="reg-type" className="form-label">
                Property Occupancy Category
              </label>
              <select
                id="reg-type"
                className="form-control"
                value={regPropertyType}
                onChange={(e) => setRegPropertyType(e.target.value)}
              >
                <option value="RESIDENTIAL">Residential (Independent House / Villa)</option>
                <option value="APARTMENT_UNIT">Apartment Flat / Multi-Dwelling Unit</option>
                <option value="COMMERCIAL">Commercial Establishment / Shop</option>
                <option value="INSTITUTIONAL">Institutional / Office Premises</option>
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="reg-address" className="form-label">
                Physical Street Address *
              </label>
              <textarea
                id="reg-address"
                className="form-control"
                rows={2}
                placeholder="Flat / House No., 2nd Main, Kasturi Nagar, Bengaluru"
                value={regAddress}
                onChange={(e) => setRegAddress(e.target.value)}
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%', marginTop: '0.5rem', minHeight: '44px', fontWeight: 700, backgroundColor: '#10b981', borderColor: '#10b981' }}
              disabled={isLoading}
            >
              {isLoading ? 'Registering Premises...' : '✓ Complete Compulsory Registration'}
            </button>
          </form>
        )}

        {/* Verified Municipal Account Presets */}
        <div style={{ marginTop: '1.5rem', paddingTop: '1.25rem', borderTop: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            ⚡ One-Click Verified Portals:
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ justifyContent: 'space-between', border: '1px solid var(--brand-primary)', background: 'rgba(59, 130, 246, 0.08)' }}
              onClick={() => fillDemoAccount('+919876543212')}
            >
              <span>🚛 <strong>Ramesh Kumar</strong> (BBMP Fleet Driver — Ward 12 Route)</span>
              <span className="badge badge-paid" style={{ fontSize: '0.65rem' }}>Driver Enforcement Authority</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ justifyContent: 'space-between' }}
              onClick={() => fillDemoAccount('+919876543213')}
            >
              <span>👤 <strong>Sunita Rao</strong> (Citizen — Kasturi Nagar, Bengaluru Central)</span>
              <span className="badge badge-paid" style={{ fontSize: '0.65rem' }}>BCCC Citizen</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ justifyContent: 'space-between' }}
              onClick={() => fillDemoAccount('+919876543214')}
            >
              <span>👤 <strong>Ananya Hegde</strong> (Citizen — Ramamurthy Nagar, Bengaluru East)</span>
              <span className="badge badge-paid" style={{ fontSize: '0.65rem' }}>BECC Citizen</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ justifyContent: 'space-between' }}
              onClick={() => fillDemoAccount('+919876543210')}
            >
              <span>🏛️ <strong>Aarav Sharma</strong> (BCCC Municipal Admin)</span>
              <span className="badge badge-partially-paid" style={{ fontSize: '0.65rem' }}>Admin</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ justifyContent: 'space-between' }}
              onClick={() => fillDemoAccount('+919876543211')}
            >
              <span>🔍 <strong>Vikram Gowda</strong> (Ward 12 Field Supervisor)</span>
              <span className="badge badge-stale" style={{ fontSize: '0.65rem' }}>Supervisor</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
