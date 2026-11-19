import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BookOpen, Eye, EyeOff, KeyRound, LockKeyhole, LogIn, ShieldCheck, UserRound } from "lucide-react";

export interface UploadLimitsMb {
  photo: number;
  file: number;
  video: number;
  backup: number;
}

const defaultUploadLimitsMb: UploadLimitsMb = { photo: 5, file: 10, video: 250, backup: 1024 };

interface AuthContextValue {
  username: string;
  sessionLifetimeDays: number;
  uploadLimitsMb: UploadLimitsMb;
  updateSessionLifetime: (days: number) => Promise<void>;
  updateUploadLimits: (limits: UploadLimitsMb) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  username: "",
  sessionLifetimeDays: 30,
  uploadLimitsMb: defaultUploadLimitsMb,
  updateSessionLifetime: async () => undefined,
  updateUploadLimits: async () => undefined,
  logout: async () => undefined
});
export const useAuth = () => useContext(AuthContext);

type AuthStatus = "loading" | "setup" | "login" | "authenticated" | "unavailable";

export function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(import.meta.env.DEV ? "authenticated" : "loading");
  const [username, setUsername] = useState(import.meta.env.DEV ? "Local development" : "");
  const [sessionLifetimeDays, setSessionLifetimeDays] = useState(30);
  const [uploadLimitsMb, setUploadLimitsMb] = useState<UploadLimitsMb>(defaultUploadLimitsMb);
  const [error, setError] = useState("");

  useEffect(() => {
    if (import.meta.env.DEV) return;
    fetch("/api/auth/status", { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(async response => {
        if (!response.ok) throw new Error("Authentication service is unavailable.");
        return response.json() as Promise<{ configured: boolean; authenticated: boolean; username?: string; sessionLifetimeDays?: number; uploadLimitsMb?: UploadLimitsMb }>;
      })
      .then(result => {
        if (result.authenticated) {
          setUsername(result.username ?? "");
          setSessionLifetimeDays(result.sessionLifetimeDays ?? 30);
          setUploadLimitsMb(result.uploadLimitsMb ?? defaultUploadLimitsMb);
          setStatus("authenticated");
        }
        else setStatus(result.configured ? "login" : "setup");
      })
      .catch(() => setStatus("unavailable"));
  }, []);

  const authenticate = async (mode: "setup" | "login", candidate: string, password: string) => {
    setError("");
    const response = await fetch(`/api/auth/${mode}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ username: candidate, password })
    });
    const result = await response.json().catch(() => ({})) as { error?: string; username?: string; sessionLifetimeDays?: number; uploadLimitsMb?: UploadLimitsMb };
    if (!response.ok) throw new Error(result.error || "Authentication failed.");
    setUsername(result.username ?? candidate);
    setSessionLifetimeDays(result.sessionLifetimeDays ?? 30);
    setUploadLimitsMb(result.uploadLimitsMb ?? defaultUploadLimitsMb);
    setStatus("authenticated");
  };

  const updateSessionLifetime = async (days: number) => {
    if (import.meta.env.DEV) { setSessionLifetimeDays(days); return; }
    const response = await fetch("/api/auth/settings", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sessionLifetimeDays: days })
    });
    const result = await response.json().catch(() => ({})) as { error?: string; sessionLifetimeDays?: number };
    if (!response.ok) throw new Error(result.error || "Authentication settings could not be saved.");
    setSessionLifetimeDays(result.sessionLifetimeDays ?? days);
  };

  const updateUploadLimits = async (limits: UploadLimitsMb) => {
    if (import.meta.env.DEV) { setUploadLimitsMb(limits); return; }
    const response = await fetch("/api/auth/settings", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ uploadLimitsMb: limits })
    });
    const result = await response.json().catch(() => ({})) as { error?: string; uploadLimitsMb?: UploadLimitsMb };
    if (!response.ok) throw new Error(result.error || "Upload limits could not be saved.");
    setUploadLimitsMb(result.uploadLimitsMb ?? limits);
  };

  const logout = async () => {
    if (import.meta.env.DEV) return;
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" } });
    setUsername("");
    setStatus("login");
  };

  if (status === "loading") return <div className="auth-loading"><span /><p>Opening Workbench…</p></div>;
  if (status === "unavailable") return <AuthUnavailable retry={() => window.location.reload()} />;
  if (status === "setup" || status === "login") return <AuthForm mode={status} error={error} submit={async (candidate, password) => {
    try { await authenticate(status, candidate, password); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Authentication failed."); }
  }} />;
  return <AuthContext.Provider value={{ username, sessionLifetimeDays, uploadLimitsMb, updateSessionLifetime, updateUploadLimits, logout }}>{children}</AuthContext.Provider>;
}

function AuthForm({ mode, error, submit }: { mode: "setup" | "login"; error: string; submit: (username: string, password: string) => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const firstRun = mode === "setup";
  const visibleError = localError || error;
  const handle = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError("");
    if (firstRun && password !== confirmation) { setLocalError("Passwords do not match."); return; }
    if (firstRun && password.length < 12) { setLocalError("Use at least 12 characters for your password."); return; }
    setSubmitting(true);
    try { await submit(username.trim(), password); }
    finally { setSubmitting(false); }
  };
  return <main className="auth-page">
    <section className="auth-card">
      <aside className="auth-showcase">
        <div className="auth-brand"><span><BookOpen /></span><strong>Workbench</strong></div>
        <div className="auth-showcase-copy">
          <div className="auth-symbol">{firstRun ? <KeyRound /> : <ShieldCheck />}</div>
          <h2>{firstRun ? "Set up your private workspace" : "Your work stays yours"}</h2>
          <p>Notebooks, sessions, decisions, and files—kept together on your own server.</p>
        </div>
        <small>Single-user · Self-hosted</small>
      </aside>
      <div className="auth-panel">
        <p className="auth-eyebrow">{firstRun ? "First-time setup" : "Private notebook"}</p>
        <h1>{firstRun ? "Create your account" : "Welcome back"}</h1>
        <p className="auth-intro">{firstRun ? "Choose the credentials you’ll use to unlock this Workbench." : "Sign in to continue to your notebooks."}</p>
        <form onSubmit={handle}>
          <label><span>Username</span><div className="auth-input"><UserRound /><input autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="Your username" value={username} onChange={event => setUsername(event.target.value)} required minLength={3} maxLength={64} aria-invalid={Boolean(visibleError)} /></div></label>
          <label><span>Password</span><div className="auth-input"><LockKeyhole /><input type={showPassword ? "text" : "password"} autoComplete={firstRun ? "new-password" : "current-password"} placeholder={firstRun ? "At least 12 characters" : "Your password"} value={password} onChange={event => setPassword(event.target.value)} required minLength={firstRun ? 12 : undefined} aria-invalid={Boolean(visibleError)} /><button type="button" className="auth-reveal" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff /> : <Eye />}</button></div></label>
          {firstRun && <label><span>Confirm password</span><div className="auth-input"><LockKeyhole /><input type={showPassword ? "text" : "password"} autoComplete="new-password" placeholder="Repeat your password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required minLength={12} aria-invalid={Boolean(visibleError)} /></div></label>}
          {visibleError && <div className="auth-error" role="alert">{visibleError}</div>}
          <button className="auth-submit" disabled={submitting}>{submitting ? <><span className="auth-button-spinner" /> Please wait…</> : firstRun ? <><KeyRound /> Create account</> : <><LogIn /> Sign in</>}</button>
        </form>
        <p className="auth-footnote">{firstRun ? "Your password is hashed before it is stored." : "Protected by your Workbench server account."}</p>
      </div>
    </section>
  </main>;
}

function AuthUnavailable({ retry }: { retry: () => void }) {
  return <main className="auth-page"><section className="auth-card auth-card-compact"><div className="auth-panel"><div className="auth-brand"><span><BookOpen /></span><strong>Workbench</strong></div><div className="auth-symbol"><LockKeyhole /></div><h1>Could not reach the lock</h1><p className="auth-intro">The authentication service is not responding. Check the server and try again.</p><button className="auth-submit" onClick={retry}>Try again</button></div></section></main>;
}
