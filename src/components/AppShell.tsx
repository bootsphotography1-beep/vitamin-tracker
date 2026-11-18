import type { ReactNode } from "react";
import { useAppState, type View } from "../state/AppStateContext";
import { NAV_ITEMS, type NavItem } from "./navItems";
import { ThemedIcon } from "./ui/ThemedIcon";
import { DiaryActions, QuickLogActions } from "./StickyActions";

const v4 = (name: string) => `/design-assets/v4/${name}`;

/** v4 header: a centred lowercase wordmark on the page canvas. Nothing else
 *  — no leaf, no preview badge, no filled panel, no divider. */
export function AppHeader() {
  return (
    <header className="app-header">
      <p className="app-title">Mike</p>
    </header>
  );
}

/** v4 bottom navigation: a floating glass capsule with five labelled
 *  targets. The centre Add food action is 32px but its whole item is the
 *  target. */
export function BottomNav() {
  const { state, dispatch } = useAppState();
  return (
    <nav className="bottom-nav" aria-label="Main">
      {NAV_ITEMS.map((item) =>
        item.id === "add" ? (
          <NavAdd key={item.id} item={item} dispatch={dispatch} />
        ) : (
          <NavTab key={item.id} item={item} active={isActive(item, state.view)} dispatch={dispatch} />
        ),
      )}
    </nav>
  );
}

/** The v5 screens live under the two existing tabs: the day plan and the
 *  food idea under "Eat better", the rhythm, reminders and education under
 *  "You". No new dock target is introduced. */
function isActive(item: NavItem, view: View): boolean {
  if (item.view === view) return true;
  if (item.id === "eat") return view === "dailyPlan" || view === "mealIdea";
  if (item.id === "you") return view === "rhythm" || view === "reminders" || view === "timing";
  return false;
}

function NavTab({
  item,
  active,
  dispatch,
}: {
  item: NavItem;
  active: boolean;
  dispatch: ReturnType<typeof useAppState>["dispatch"];
}) {
  return (
    <button
      type="button"
      className={`nav-item${active ? " nav-item-active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={() => item.view && dispatch({ type: "navigate", view: item.view })}
    >
      <span className={`nav-icon ${item.iconClass}`} aria-hidden="true" />
      <span className="nav-label">{item.label}</span>
    </button>
  );
}

function NavAdd({
  item,
  dispatch,
}: {
  item: NavItem;
  dispatch: ReturnType<typeof useAppState>["dispatch"];
}) {
  return (
    <button
      type="button"
      className="nav-item"
      aria-label="Add food"
      onClick={() => dispatch({ type: "openSearch" })}
    >
      <span className="nav-add-circle">
        <ThemedIcon light={v4("80571.svg")} dark={v4("93775.svg")} width={24} height={24} />
      </span>
      <span className="nav-label">{item.label}</span>
    </button>
  );
}

/** The sticky action layer above the dock. It is mounted once for the whole
 *  phone shell, so there is never a duplicate action bar when a screen
 *  re-renders or the keyboard opens. Each action keeps its own component
 *  instance (and therefore its own duplicate-commit gate). */
export function BottomActionLayer() {
  const { state } = useAppState();
  if (state.search.open || state.portion != null || state.customOpen) return null;
  if (state.quickLog.open) {
    return (
      <div className="sticky-actions">
        <QuickLogActions />
      </div>
    );
  }
  if (state.view !== "diary") return null;
  return (
    <div className="sticky-actions">
      <DiaryActions />
    </div>
  );
}

/** Phone frame content area: header + scroll viewport + bottom nav. */
export function PhoneShell({ children }: { children: ReactNode }) {
  return (
    <div className="phone-shell">
      <AppHeader />
      <div className="scroll-viewport">
        <div className="page-content">{children}</div>
      </div>
      <BottomNav />
    </div>
  );
}
