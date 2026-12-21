import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportCrash } from "../lib/crashReporting";
import { t } from "../i18n";

interface AppErrorBoundaryState {
  failed: boolean;
}

/**
 * The app-root error boundary (Build 162). A render crash anywhere below it is sent, scrubbed,
 * to crash reporting (Supabase `crash_reports` + PostHog), and Mike shows a calm way back
 * instead of a blank screen. The diary is saved on the device, so reloading loses nothing.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportCrash({
      error,
      source: "error_boundary",
      severity: "fatal",
      componentStack: info?.componentStack ?? null,
      context: { boundary: "app_root", handled: true },
    });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mike-route-status mike-app-crash" data-testid="app-error-boundary">
        <p role="alert">{t("Mike hit a problem and needs to reload. Your diary is safe, and reloading won't lose anything.")}</p>
        <button type="button" className="mike-button mike-button-quiet" onClick={() => window.location.reload()}>
          {t("Reload Mike")}
        </button>
      </div>
    );
  }
}
