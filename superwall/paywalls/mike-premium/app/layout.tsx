import React from "react";
import "./theme.css";

/**
 * Mike Premium layout: just the shell. The header (close, title, Restore),
 * the Ask Mike example, the plans and the sticky actions all live in the
 * index route, because the header's Restore shares state with it.
 */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <div className="shell">{children}</div>;
}
