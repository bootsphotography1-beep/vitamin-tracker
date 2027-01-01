import { useEffect, useRef, useState, type ReactNode } from "react";
import { trackEvent } from "../../lib/analytics";
import { foundingMemberSince, noticeState, rememberNotice, syncNotice } from "../../lib/foundingNotice";
import { sendFoundingNotice } from "../../lib/nativeNotifications";
import { useAuthOptional } from "../../state/AuthContext";
import { FoundingNoticeContext } from "../../state/FoundingNoticeContext";
import { usePremium } from "../../state/PremiumContext";
import { useTraining } from "../train/TrainingContext";
import { PaywallClaimedScreen } from "./PaywallClaimedScreen";

export function FoundingNoticeProvider({ children, suspended }: { children: ReactNode; suspended: boolean }) {
  const auth = useAuthOptional();
  const { foundingGrant } = usePremium();
  const { data, page } = useTraining();
  const user = auth?.status === "authenticated" ? auth.user : null;
  const since = user && foundingMemberSince(user, foundingGrant);
  const [request, setRequest] = useState<string | null>(null);
  const reopen = user && since ? () => setRequest(user.id) : null;
  useEffect(() => setRequest(null), [user?.id]);
  return (
    <FoundingNoticeContext.Provider value={reopen}>
      {children}
      {user && since && (
        <MemberNotice key={user.id} id={user.id} since={since} seen={!!user.foundingNoticeSeen}
          requested={request === user.id} clearRequest={() => setRequest(null)}
          blocked={suspended || !!data.draft || page === "summary" || page === "records"} />
      )}
    </FoundingNoticeContext.Provider>
  );
}

function MemberNotice({ id, since, seen, blocked, requested, clearRequest }: {
  id: string; since: string; seen: boolean; blocked: boolean; requested: boolean; clearRequest: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const [covered, setCovered] = useState(true);
  const notifying = useRef(false);
  const state = noticeState(id);
  const pending = !seen && (state === null || state === "notified");

  useEffect(() => {
    if (seen) rememberNotice(id, "synced");
    else if (noticeState(id) === "shown") void syncNotice(id);
  }, [id, seen]);

  useEffect(() => {
    if (!pending && !requested) return;
    setHidden(document.hidden);
    const visibility = () => setHidden(document.hidden);
    const lifecycle = (event: Event) => setHidden((event as CustomEvent).detail?.state === "background");
    const check = () => setCovered(!!document.querySelector(
      '[data-testid="cold-start-splash"], [aria-modal="true"], dialog[open]',
    ));
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "aria-modal"] });
    check();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("mike:app-lifecycle", lifecycle);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("mike:app-lifecycle", lifecycle);
    };
  }, [pending, requested]);

  useEffect(() => {
    if (blocked || open || (!pending && !requested)) return;
    if (hidden) {
      if (pending && !notifying.current && !noticeState(id)) {
        notifying.current = true;
        void sendFoundingNotice().then(sent => {
          if (sent && !noticeState(id)) rememberNotice(id, "notified");
        });
      }
      return;
    }
    if (!requested && covered) return;
    if (document.hidden) return;
    if (pending) {
      rememberNotice(id, "shown");
      void syncNotice(id);
    }
    trackEvent("founding_notice_shown");
    clearRequest();
    setOpen(true);
  }, [blocked, covered, hidden, id, open, pending, requested]);

  function dismiss() {
    trackEvent("founding_notice_dismissed");
    setOpen(false);
  }

  if (blocked) return null;
  return <PaywallClaimedScreen open={open} claimedAt={since} onDone={dismiss} />;
}
