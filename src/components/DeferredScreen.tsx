import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";

export function deferredScreen<Props extends object>(load: () => Promise<(props: Props) => ReactNode>) {
  let pending: Promise<{ default: (props: Props) => ReactNode }> | undefined;
  const get = () => pending ??= load().then((component) => {
    return { default: component };
  }, (error: unknown) => {
    pending = undefined;
    throw error;
  });
  return Object.assign(lazy(get), { preload: () => { void get().catch(() => {}); } });
}

function ScreenLoading() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 160);
    return () => window.clearTimeout(timer);
  }, []);
  return <div className="mike-route-status" role="status">{visible ? "Opening screen…" : null}</div>;
}

class ScreenLoadError extends Component<{ children: ReactNode; onError?: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError?.();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mike-route-status">
        <p role="alert">This screen couldn’t open.</p>
        <button type="button" className="mike-button mike-button-quiet" onClick={() => window.location.reload()}>
          Reload Mike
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
