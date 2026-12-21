import { Component, createElement, lazy, Suspense, useEffect, useState, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { reportCrash } from "../lib/crashReporting";
import { t, useT } from "../i18n";

export function deferredScreen<Props extends object>(load: () => Promise<(props: Props) => ReactNode>) {
  let pending: Promise<{ default: (props: Props) => ReactNode }> | undefined;
  let loaded: ComponentType<Props> | undefined;
  const get = () => pending ??= load().then((component) => {
    loaded = component as ComponentType<Props>;
    return { default: component };
  }, (error: unknown) => {
    pending = undefined;
    throw error;
  });
  const Lazy = lazy(get) as unknown as ComponentType<Props>;
  /* A screen whose code is already loaded (the tabs are preloaded at idle) renders
   * in the same commit instead of suspending once through React.lazy. That one
   * suspended frame let a swiped page snap back to rest before its transition
   * started. The choice is made once per mount so a screen never remounts. */
  function Deferred(props: Props) {
    const [Direct] = useState(() => loaded);
    return createElement(Direct ?? Lazy, props);
  }
  return Object.assign(Deferred, { preload: () => { void get().catch(() => {}); } });
}

function ScreenLoading() {
  const t = useT();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 160);
    return () => window.clearTimeout(timer);
  }, []);
  return <div className="mike-route-status" role="status">{visible ? t("Opening screen…") : null}</div>;
}

class ScreenLoadError extends Component<{ children: ReactNode; onError?: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info?: ErrorInfo) {
    // A failed lazy chunk (offline, or an old build after an update) or a render crash in the
    // screen: report it, scrubbed, before showing the reload button.
    const message = error instanceof Error ? error.message : "";
    reportCrash({
      error,
      source: "screen_load",
      severity: "error",
      componentStack: info?.componentStack ?? null,
      context: {
        boundary: "deferred_screen",
        handled: true,
        chunk: /dynamically imported module|Importing a module script failed|Loading chunk|Failed to fetch/i.test(message),
      },
    });
    this.props.onError?.();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mike-route-status">
        <p role="alert">{t("This screen couldn’t open.")}</p>
        <button type="button" className="mike-button mike-button-quiet" onClick={() => window.location.reload()}>
          {t("Reload Mike")}
        </button>
      </div>
    );
  }
}

export function DeferredScreen({ children, onError }: { children: ReactNode; onError?: () => void }) {
  return (
    <ScreenLoadError onError={onError}>
      <Suspense fallback={<ScreenLoading />}>{children}</Suspense>
    </ScreenLoadError>
  );
}
