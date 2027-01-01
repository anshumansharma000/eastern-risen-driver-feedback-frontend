"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DriverSyncContext, useDriverSync } from "./sync-summary";
import { recordUxEvent } from "@/lib/ux-metrics";
import { Brand } from "./brand";
import { AdminNavIcon } from "./admin-nav-icon";
import { apiRequest, errorPresentation, getData, type ApiErrorPresentation } from "@/lib/api";
import { ErrorAlert } from "./ui";
import type { Principal } from "@/lib/contracts";

const driverNav = [
  ["/driver", "Passenger feedback"],
  ["/driver/bookings", "Trip updates"],
  ["/driver/performance", "Performance"],
  ["/driver/pending-sync", "Sync status"],
  ["/driver/profile", "Profile"],
] as const;
const driverPrimaryNav = [
  ["/driver", "Feedback", "journeys"],
  ["/driver/bookings", "Trip updates", "updates"],
  ["/driver/performance", "Performance", "performance"],
  ["/driver/pending-sync", "Sync", "sync"],
] as const;
const adminNav = [
  ["/admin", "Overview"],
  ["/admin/bookings", "Bookings", "Operations"],
  ["/admin/trips", "Trips"],
  ["/admin/drivers", "Drivers"],
  ["/admin/vehicles", "Vehicles"],
  ["/admin/vendors", "Vendors"],
  ["/admin/feedback", "Feedback", "Feedback"],
  ["/admin/questionnaires", "Questionnaires"],
  ["/admin/consent", "Consent"],
  ["/admin/settings", "Settings", "Account"],
  ["/admin/profile", "Profile"],
] as const;

export function AppShell({
  role,
  children,
}: {
  role: "driver" | "admin";
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const nav = role === "driver" ? driverNav : adminNav;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [principal, setPrincipal] = useState<Principal | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionError,setSessionError]=useState<ApiErrorPresentation|null>(null);
  const sync = useDriverSync(role === "driver" && !sessionError ? principal?.driverId ?? null : null);
  const syncBadge = sync.count > 0 ? ` (${sync.count > 99 ? "99+" : sync.count})` : "";
  const mobileMenuButton = useRef<HTMLButtonElement>(null);
  const mobileMenuPanel = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const refreshIdentity = useCallback(async () => {
    try {
      const result = await getData<{ user: Principal }>("/api/v1/auth/me");
      if (result.user.role !== role.toUpperCase()) {
        setSessionError({message:"Your account cannot open this workspace."});
        return;
      }
      setPrincipal(result.user);
    } catch (cause) {
      setSessionError(errorPresentation(cause));
    } finally {
      setCheckingSession(false);
    }
  }, [role]);
  useEffect(() => {
    queueMicrotask(() => void refreshIdentity());
    window.addEventListener("identity-refresh", refreshIdentity);
    return () =>
      window.removeEventListener("identity-refresh", refreshIdentity);
  }, [refreshIdentity]);
  useEffect(() => {
    if (!profileMenuOpen) return;
    const close = (event: PointerEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node))
        setProfileMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setProfileMenuOpen(false);
        profileMenuRef.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [profileMenuOpen]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    function close(event: PointerEvent) {
      const target = event.target as Node;
      if (!mobileMenuPanel.current?.contains(target) && !mobileMenuButton.current?.contains(target)) {
        setMobileNavOpen(false);
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
        mobileMenuButton.current?.focus();
      }
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [mobileNavOpen]);
  const bookingListStarted = useRef<number | null>(null);
  useEffect(() => {
    const path = normalizePath(pathname);
    if (role !== "admin" || !principal) return;
    if (path === "/admin/bookings") {
      bookingListStarted.current = performance.now();
    } else {
      if (path === "/admin/bookings/detail" && bookingListStarted.current !== null) {
        recordUxEvent("booking_opened", performance.now() - bookingListStarted.current);
      }
      bookingListStarted.current = null;
    }
  }, [pathname, role, principal]);

  async function logout() {
    setProfileMenuOpen(false);
    try {
      await apiRequest("/api/v1/auth/logout", { method: "POST" });
    } finally {
      router.replace(`/${role}/login`);
    }
  }
  const navigation = (label: string) => (
    <nav className="side-nav" aria-label={label}>
      {nav.map(([href, itemLabel, heading]) => {
        const active = navigationActive(pathname, href, role);
        return (
          <Fragment key={href}>
          {heading && <h2 className="nav-group-title">{heading}</h2>}
          <Link
            onClick={() => setMobileNavOpen(false)}
            href={href}
            data-active={active}
            aria-current={active ? "page" : undefined}
          >
            {role === "admin" && <AdminNavIcon href={href} />}
            {itemLabel}{href === "/driver/pending-sync" && syncBadge}
          </Link>
          </Fragment>
        );
      })}
    </nav>
  );
  if (checkingSession)
    return (
      <main className="page" aria-busy="true">
        <p>Checking your secure session…</p>
      </main>
    );
  if(sessionError)return <main className="page"><div className="page-header"><div><p className="eyebrow">Workspace access</p><h1>{sessionError.kind === "transport" || sessionError.kind === "server" ? "Unable to connect" : "Workspace unavailable"}</h1><p>{sessionError.kind === "transport" || sessionError.kind === "server" ? "Check your connection and try again." : "Check your account access or return to sign in."}</p></div></div><ErrorAlert {...sessionError}/><div className="trip-actions"><button className="button" onClick={() => { setSessionError(null); setCheckingSession(true); void refreshIdentity(); }}>Try again</button><Link className="button button-secondary" href={`/${role}/login`}>Return to sign in</Link></div></main>;
  const currentPath = normalizePath(pathname);
  const driverContextScreen =
    role === "driver" &&
    (currentPath === "/driver/profile" ||
      currentPath.startsWith("/driver/trips/"));
  const initials = accountInitials(principal?.displayName, role);
  return (
    <div
      className={`app-layout ${role === "driver" ? "driver-shell" : "admin-shell"}`}
    >
      <aside className="sidebar">
        <Brand href={`/${role}`} />
        {navigation(`${role} navigation`)}
        <div className="side-footer">
          <p>Eastern Risen Expedition Pvt. Ltd.</p>
          <button
            type="button"
            onClick={logout}
            className="button button-secondary button-block"
          >
            Sign out
          </button>
        </div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <span className="mobile-brand">
            {driverContextScreen ? (
              <Link
                className="mobile-back"
                href="/driver"
                aria-label="Back to passenger feedback"
              >
                <span aria-hidden="true">←</span>
                <strong>Feedback</strong>
              </Link>
            ) : (
              <Brand compact href={`/${role}`} />
            )}
          </span>
          <span className="eyebrow workspace-label">
            {role === "driver" ? "Driver workspace" : "Operations workspace"}
          </span>
          <div className="topbar-actions">
            <span className="account">
              {principal?.displayName && <strong>{principal.displayName}</strong>}
              <span className="status status-success">Secure session</span>
            </span>
            <div
              className="profile-menu"
              ref={profileMenuRef}
            >
              <button
                className="profile-menu-button"
                type="button"
                aria-label="Open account menu"
                aria-haspopup="dialog"
                aria-expanded={profileMenuOpen}
                aria-controls={`${role}-account-menu`}
                onClick={() => { setMobileNavOpen(false); setProfileMenuOpen((current) => !current); }}
              >
                {initials}
              </button>
              {profileMenuOpen && (
                <div
                  className="profile-menu-popover"
                  id={`${role}-account-menu`}
                  role="dialog"
                  aria-label={`${role === "admin" ? "Administrator" : "Driver"} account`}
                >
                  <div className="profile-menu-summary">
                    <span className="profile-menu-avatar" aria-hidden="true">
                      {initials}
                    </span>
                    <span>
                      <strong>
                        {principal?.displayName ||
                          (role === "admin" ? "Administrator" : "Driver account")}
                      </strong>
                      <small>
                        Secure {role === "admin" ? "admin" : "driver"} session
                      </small>
                    </span>
                  </div>
                  <Link
                    href={`/${role}/profile`}
                    onClick={() => setProfileMenuOpen(false)}
                  >
                    Profile
                  </Link>
                  {role === "admin" && (
                    <Link
                      href="/admin/settings"
                      onClick={() => setProfileMenuOpen(false)}
                    >
                      Settings
                    </Link>
                  )}
                  <button type="button" onClick={logout}>
                    Sign out
                  </button>
                </div>
              )}
            </div>
            {role === "admin" && (
              <button
                className="mobile-menu-button"
                ref={mobileMenuButton}
                type="button"
                aria-expanded={mobileNavOpen}
                aria-controls="mobile-navigation"
                onClick={() => { setProfileMenuOpen(false); setMobileNavOpen((current) => !current); }}
              >
                {mobileNavOpen ? "Close" : "Menu"}
              </button>
            )}
          </div>
        </header>
        {mobileNavOpen && (
          <div className="mobile-nav-panel" id="mobile-navigation" ref={mobileMenuPanel}>
            {navigation(`${role} mobile navigation`)}
            <button
              type="button"
              onClick={logout}
              className="button button-secondary button-block"
            >
              Sign out
            </button>
          </div>
        )}
        <DriverSyncContext.Provider value={sync}>{children}</DriverSyncContext.Provider>
      </div>
      {role === "driver" && (
        <nav
          className="driver-bottom-nav"
          aria-label="Driver primary navigation"
        >
          {driverPrimaryNav.map(([href, label, icon]) => {
            const active = driverPrimaryActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                data-active={active}
                aria-current={active ? "page" : undefined}
              >
                <DriverNavIcon name={icon} />
                <span>{label}{href === "/driver/pending-sync" && syncBadge}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}

function driverPrimaryActive(pathname: string, href: string) {
  const current = normalizePath(pathname);
  if (href === "/driver")
    return (
      current === "/driver" ||
      current === "/driver/trips" ||
      current.startsWith("/driver/trips/")
    );
  return current === href || current.startsWith(`${href}/`);
}

function navigationActive(
  pathname: string,
  href: string,
  role: "driver" | "admin",
) {
  const current = normalizePath(pathname);
  if (href === "/admin") return current === "/admin";
  if (role === "driver" && href === "/driver")
    return (
      current === "/driver" ||
      current === "/driver/trips" ||
      current.startsWith("/driver/trips/")
    );
  return current === href || current.startsWith(`${href}/`);
}

function normalizePath(pathname: string) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function accountInitials(name: string | undefined, role: "driver" | "admin") {
  if (!name?.trim()) return role === "admin" ? "AD" : "DR";
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function DriverNavIcon({ name }: { name: string }) {
  return (
    <span
      className={`driver-nav-icon driver-nav-icon-${name}`}
      aria-hidden="true"
    >
      <i />
      <i />
      <i />
    </span>
  );
}
