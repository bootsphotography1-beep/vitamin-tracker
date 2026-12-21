import "../../styles/v7/v7.css";
import "../../styles/nudges.css";
import { MikePillMark } from "../v7/MikePillMark";
import { useT } from "../../i18n";

/** Small line icons drawn for the nudge screens (stroke follows currentColor). */
export function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </svg>
  );
}

export function BellOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.2 5.6A6 6 0 0 1 18 11v4.2M6 9.6V16.5l-1.5 2h12.8" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
      <path d="M4 4l16 16" />
    </svg>
  );
}

export function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />
    </svg>
  );
}

export function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.6" />
      <path d="M10.5 18.5h3" />
    </svg>
  );
}

export function ChevronRightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.5 6l6 6-6 6" />
    </svg>
  );
}

export function ChevronLeftIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.5 6l-6 6 6 6" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** An iOS-style notification, as the Lock Screen would show it. */
export function NudgePreview({ title, body, time, testId }: { title: string; body: string; time: string; testId?: string }) {
  const t = useT();
  return (
    <div className="nn-preview-frame" data-testid={testId}>
      <div className="nn-notif" role="img" aria-label={t("Notification preview. {title}. {body}", { title, body })}>
        <span className="nn-notif-icon" aria-hidden="true"><MikePillMark size={26} /></span>
        <span className="nn-notif-text" aria-hidden="true">
          <span className="nn-notif-top">
            <span className="nn-notif-title">{title}</span>
            <span className="nn-notif-time">{time}</span>
          </span>
          <span className="nn-notif-body" style={{ display: "block" }}>{body}</span>
        </span>
      </div>
    </div>
  );
}
