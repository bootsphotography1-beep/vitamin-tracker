import { takeVoiceSlot, VOICE_LIMIT_MESSAGE } from "../../lib/voiceQuota";
import { startTransition, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { useAppState } from "../../state/AppStateContext";
import { useQuickLogGate } from "../../lib/useQuickLogGate";
import { UNAVAILABLE_MESSAGES } from "../../lib/premiumGate";
import { SearchScreen } from "../SearchScreen";
import { PortionScreen } from "../PortionScreen";
import { QuickLogScreen } from "../QuickLogScreen";
import { DesktopQuickLogActions } from "../StickyActions";
import { CustomFoodScreen } from "../CustomFoodScreen";
import { Icon } from "../ui/Icon";
import "../../styles/desktop-add.css";

export type DesktopAddFoodMode = "Search" | "Barcode" | "Voice" | "Quick log" | "Custom";

const ADD_MODES = [
  { label: "Search", icon: "search" },
  { label: "Barcode", icon: "barcode" },
  { label: "Voice", icon: "mic" },
  { label: "Quick log", icon: "quickLog" },
  { label: "Custom", icon: "custom" },
] as const;

/** One compact WAI-ARIA menu button that switches the Add food method (desktop dialog only). */
function AddModeMenu({ current, dialogOpen, triggerRef, onSelect }: { current: DesktopAddFoodMode; dialogOpen: boolean; triggerRef: RefObject<HTMLButtonElement>; onSelect: (mode: DesktopAddFoodMode) => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingIndex = useRef<number | null>(null);
  const menuOpenRef = useRef(false);
  const menuId = useId();
  const currentIndex = Math.max(0, ADD_MODES.findIndex((mode) => mode.label === current));
  const currentMode = ADD_MODES[currentIndex];
  const count = ADD_MODES.length;

  const focusItem = (index: number) => itemRefs.current[(index + count) % count]?.focus({ preventScroll: true });

  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);

  useEffect(() => {
    if (!dialogOpen) setMenuOpen(false);
  }, [dialogOpen]);

  // Focus moves into the menu when it opens: the current method, or first/last for arrow keys.
  useEffect(() => {
    if (!menuOpen) return;
    const index = pendingIndex.current ?? currentIndex;
    pendingIndex.current = null;
    itemRefs.current[index]?.focus({ preventScroll: true });
  }, [menuOpen, currentIndex]);

  // Click or tap anywhere outside the control closes the menu without moving focus.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);

  const choose = (mode: DesktopAddFoodMode) => {
    setMenuOpen(false);
    menuOpenRef.current = false;
    onSelect(mode);
    const returnFocus = () => {
      // Never pull focus out of a menu the user has already reopened.
      if (!menuOpenRef.current) triggerRef.current?.focus({ preventScroll: true });
    };
    returnFocus();
    // The chosen panel moves focus to its own heading as it mounts; hand focus back to the button after that settles.
    // (An open Barcode or Photo modal makes the button inert, so focus stays in that modal instead.)
    window.requestAnimationFrame(() => window.requestAnimationFrame(returnFocus));
  };

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      pendingIndex.current = event.key === "ArrowDown" ? 0 : count - 1;
      setMenuOpen(true);
    }
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLUListElement>) => {
    const index = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement);
    switch (event.key) {
      case "ArrowDown": event.preventDefault(); focusItem(index + 1); break;
      case "ArrowUp": event.preventDefault(); focusItem(index - 1); break;
      case "Home": event.preventDefault(); focusItem(0); break;
      case "End": event.preventDefault(); focusItem(count - 1); break;
      case "Escape":
        // Escape closes the menu only; the dialog stays open.
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
        break;
      case "Tab": setMenuOpen(false); break;
    }
  };

  return (
    <div ref={wrapRef} className="desktop-add-mode-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="desktop-add-mode-trigger"
        data-testid="desktop-add-mode-trigger"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        onKeyDown={onTriggerKeyDown}
        onClick={() => {
          if (menuOpen) { setMenuOpen(false); return; }
          pendingIndex.current = null;
          setMenuOpen(true);
        }}
      >
        <Icon name={currentMode.icon} size={16} />
        <span>{currentMode.label}</span>
        <Icon name="chevronDown" size={16} className={menuOpen ? "desktop-add-mode-chevron is-open" : "desktop-add-mode-chevron"} />
      </button>
      {menuOpen ? (
        <ul id={menuId} role="menu" aria-label="Add food method" className="desktop-add-mode-menu" onKeyDown={onMenuKeyDown}>
          {ADD_MODES.map(({ label, icon }, index) => {
            const checked = label === current;
            return (
              <li key={label} role="none">
                <button
                  ref={(element) => { itemRefs.current[index] = element; }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  tabIndex={-1}
                  className={checked ? "is-current" : ""}
                  onClick={() => choose(label)}
                >
                  <Icon name={icon} size={16} />
                  <span>{label}</span>
                  {checked ? <Icon name="check" size={16} className="desktop-add-mode-check" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export interface DesktopAddFoodProps {
  open: boolean;
  onClose: () => void;
  /** The shell captures the invoking meal-row control and passes it here for reliable focus return. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/** Desktop composition of the existing search and portion flows inside one native modal dialog. */
export function DesktopAddFood({ open, onClose, returnFocusRef }: DesktopAddFoodProps) {
  const { state, dispatch } = useAppState();
  // Quick Log is Premium-only (quick_log gate). This is a modal <dialog>, so the app toast sits
  // behind it: show the gate's message inline instead.
  const gateQuickLog = useQuickLogGate();
  const [quickLogNotice, setQuickLogNotice] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const openingControl = useRef<HTMLElement | null>(null);
  const modeTriggerRef = useRef<HTMLButtonElement>(null);
  const modeFocusPending = useRef(false);
  const nestedCancel = useRef(false);
  // Set on each Escape keydown: true when a nested modal (Barcode, Photo) was open, so that Escape belongs to it.
  const escapeOverNested = useRef(false);
  // Barcode or Photo was picked and no nested close has happened since. Its modal opens a few effects later, so an
  // Escape in that gap must still count as the nested modal's.
  const nestedModeArmed = useRef(false);
  // Set on each Escape keydown: Barcode or Photo was picked but its modal is not open yet (the scanner loads lazily).
  // That Escape cancels the pick and returns the method to Search, so no scanner can open behind a Barcode label.
  const escapeCancelsPick = useRef(false);
  const [mode, setMode] = useState<DesktopAddFoodMode>("Search");
  const [voiceText, setVoiceText] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [voiceListening, setVoiceListening] = useState(false);
  // The one live recognition session. Tracked so a second tap, a mode switch or a close can
  // cancel it instead of leaving the microphone running, and so a late result from an
  // abandoned session can never write into Search.
  const voiceSessionRef = useRef<{ recognition: any; cancelled: boolean } | null>(null);
  const cancelVoice = useCallback(() => {
    const session = voiceSessionRef.current;
    voiceSessionRef.current = null;
    setVoiceListening(false);
    if (!session) return;
    session.cancelled = true;
    // Detach the handlers before aborting: a result or error that arrives late from the
    // abandoned session must not touch state.
    session.recognition.onresult = null;
    session.recognition.onerror = null;
    session.recognition.onend = null;
    try { session.recognition.abort(); } catch { /* already ended */ }
  }, []);
  const activeMode = state.customOpen ? "Custom"
    : state.quickLog.open && !state.search.open && !state.portion ? "Quick log"
    : mode;
  const restoreFocus = () => {
    const origin = openingControl.current;
    window.setTimeout(() => {
      const target = origin?.isConnected
        ? origin
        : null;
      if (target) {
        target.focus({ preventScroll: true });
        return;
      }
      const table = document.querySelector<HTMLElement>('[data-testid="today-meals"]');
      if (table) {
        if (!table.hasAttribute("tabindex")) table.tabIndex = -1;
        table.focus({ preventScroll: true });
        return;
      }
      document.querySelector<HTMLElement>('button[aria-label="Add food"]')?.focus({ preventScroll: true });
    }, 0);
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      openingControl.current = returnFocusRef?.current ?? null;
      dialog.showModal();
      requestAnimationFrame(() => {
        if (!dialog.open) return;
        const target = dialog.querySelector<HTMLInputElement>('[type="search"]') ?? titleRef.current;
        target?.focus({ preventScroll: true });
      });
    } else if (!open) {
      if (dialog.open) {
        dialog.close();
        restoreFocus();
      }
      // Closing releases the microphone and clears the voice transcript and error.
      cancelVoice();
      setVoiceText("");
      setVoiceError("");
      setMode("Search");
    }
  }, [open, returnFocusRef, cancelVoice]);

  // Switching away from Voice entry releases the microphone: the live session is cancelled so
  // no late result can write into Search, and the transcript does not follow the person into
  // the next method.
  useEffect(() => {
    if (activeMode !== "Voice") {
      cancelVoice();
      setVoiceText("");
      setVoiceError("");
    }
  }, [activeMode, cancelVoice]);

  // Unmounting (the shell removes the dialog) must not leave the microphone running either.
  useEffect(() => () => cancelVoice(), [cancelVoice]);

  // A nested modal (Barcode, Photo) returns focus to the mode menu button when it closes, unless focus already
  // landed inside Add food (for example on a food picked from the scanner).
  useEffect(() => {
    if (!open) return;
    const restoreModeFocus = () => {
      const dialog = dialogRef.current;
      if (!dialog?.open) return;
      const active = document.activeElement;
      if (active && dialog.contains(active)) return;
      modeTriggerRef.current?.focus({ preventScroll: true });
    };
    // One Escape can cancel the nested modal and then Add food; the parent must ignore that second cancel.
    const onNestedCancel = (event: Event) => {
      if (event.target === dialogRef.current) return;
      // Escape on the open scanner returns the method to Search, so the trigger never names Barcode with no scanner.
      // The scanner's Close button is not Escape and keeps Barcode selected, as the existing Close contract expects.
      if ((event.target as Element).classList.contains("barcode-dialog")) setMode((current) => (current === "Barcode" ? "Search" : current));
      nestedCancel.current = true;
      window.setTimeout(() => { nestedCancel.current = false; }, 0);
    };
    const onNestedClose = (event: Event) => {
      const dialog = dialogRef.current;
      if (event.target !== dialog) nestedModeArmed.current = false;
      if (!dialog?.open || event.target === dialog) return;
      window.requestAnimationFrame(() => window.requestAnimationFrame(restoreModeFocus));
    };
    // A keydown runs before the cancel it causes. A nested modal is open exactly when more than one dialog is, so
    // this records whether the Escape being pressed belongs to it, and the parent's cancel then ignores it.
    const onEscapeKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const nestedOpen = document.querySelectorAll("dialog[open]").length > 1;
      escapeOverNested.current = nestedModeArmed.current || nestedOpen;
      escapeCancelsPick.current = nestedModeArmed.current && !nestedOpen;
    };
    document.addEventListener("cancel", onNestedCancel, true);
    document.addEventListener("close", onNestedClose, true);
    document.addEventListener("keydown", onEscapeKeydown, true);
    return () => {
      document.removeEventListener("cancel", onNestedCancel, true);
      document.removeEventListener("close", onNestedClose, true);
      document.removeEventListener("keydown", onEscapeKeydown, true);
    };
  }, [open]);

  // After a method change, the new panel may move focus to its own heading on mount, and a closed Photo sheet
  // unmounts without a close event: either way the mode button gets focus back unless focus is already inside Add food.
  useEffect(() => {
    const active = document.activeElement;
    const lost = !active || active === document.body;
    if (!modeFocusPending.current && !lost) return;
    modeFocusPending.current = false;
    if (!lost && !dialogRef.current?.contains(active)) return;
    modeTriggerRef.current?.focus({ preventScroll: true });
  }, [activeMode]);

  useEffect(() => {
    nestedModeArmed.current = activeMode === "Barcode";
  }, [activeMode]);

  const logRewardRef = useRef(state.logReward);
  useEffect(() => {
    const completedAdd = state.logReward?.kind === "regular" && state.logReward !== logRewardRef.current && !state.portion;
    logRewardRef.current = state.logReward;
    if (completedAdd && open) close();
  }, [state.logReward, state.portion, open]);

  const close = () => {
    cancelVoice();
    setVoiceText("");
    setVoiceError("");
    if (state.search.open) dispatch({ type: "closeSearch" });
    if (state.portion) dispatch({ type: "closePortion" });
    setQuickLogNotice(null);
    if (state.quickLog.open) dispatch({ type: "closeQuickLog" });
    if (state.customOpen) dispatch({ type: "closeCustom" });
    dialogRef.current?.close();
    onClose();
    restoreFocus();
  };

  const selectMode = (next: DesktopAddFoodMode) => {
    if (next === activeMode) return;
    setQuickLogNotice(null);
    if (next === "Quick log") {
      void gateQuickLog({ feedback: "caller" }).then(({ allowed, result }) => {
        if (allowed) switchToMode(next);
        else if (!result.allowed) setQuickLogNotice(result.webMessage ?? UNAVAILABLE_MESSAGES.quick_log);
      });
      return;
    }
    switchToMode(next);
  };

  const switchToMode = (next: DesktopAddFoodMode) => {
    const switchInput = () => {
      if (state.quickLog.open) dispatch({ type: "closeQuickLog" });
      if (state.customOpen) dispatch({ type: "closeCustom" });
      if (next === "Quick log") dispatch({ type: "openQuickLog", meal: state.search.meal });
      else if (next === "Custom") dispatch({ type: "openCustom" });
      else if (!state.search.open) dispatch({ type: "openSearch", meal: state.search.meal });
    };
    modeFocusPending.current = next !== "Barcode";
    nestedModeArmed.current = next === "Barcode";
    // Batch route changes so the Add food dialog stays open.
    startTransition(switchInput);
    setMode(next === "Quick log" || next === "Custom" ? "Search" : next);
  };

  const beginVoice = () => {
    setVoiceError("");
    // One session at a time: a tap while listening stops it instead of stacking a second
    // recognizer on the microphone.
    if (voiceSessionRef.current) { cancelVoice(); return; }
    const speech = window as Window & { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any };
    const Recognition = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
    if (!Recognition) { setVoiceError("Voice entry isn’t supported in this browser. Type your food in Search."); return; }
    if (!takeVoiceSlot("capture")) { setVoiceError(VOICE_LIMIT_MESSAGE); return; }
    const recognition = new Recognition();
    const session = { recognition, cancelled: false };
    voiceSessionRef.current = session;
    recognition.lang = navigator.language || "en-US";
    recognition.onresult = (event: any) => {
      // A cancelled or replaced session must never write into Search.
      if (session.cancelled || voiceSessionRef.current !== session) return;
      const text = String(event.results?.[0]?.[0]?.transcript ?? "").trim();
      setVoiceText(text);
      if (!text) return;
      // The words move to Search, so this session is done: release the microphone now.
      cancelVoice();
      dispatch({ type: "setSearchQuery", query: text });
      setMode("Search");
    };
    recognition.onerror = () => {
      if (session.cancelled || voiceSessionRef.current !== session) return;
      cancelVoice();
      setVoiceError("We couldn’t hear that. Try again or search by typing.");
    };
    recognition.onend = () => {
      if (voiceSessionRef.current !== session) return;
      voiceSessionRef.current = null;
      setVoiceListening(false);
    };
    try {
      recognition.start();
      setVoiceListening(true);
    } catch {
      voiceSessionRef.current = null;
      setVoiceListening(false);
      setVoiceError("Voice entry couldn’t start. Try again or search by typing.");
    }
  };

  return (
    <dialog ref={dialogRef} className="desktop-add-dialog" aria-labelledby="desktop-add-title" onCancel={(event) => {
        event.preventDefault();
        const nested = nestedCancel.current || escapeOverNested.current;
        const cancelsPick = escapeCancelsPick.current;
        escapeOverNested.current = false;
        escapeCancelsPick.current = false;
        if (cancelsPick) {
          nestedModeArmed.current = false;
          setMode("Search");
          return;
        }
        if (!nested) close();
      }}>
      <div className="desktop-add-food" data-testid="desktop-add-food">
        <header className="desktop-add-header">
          <div><h1 id="desktop-add-title" ref={titleRef} tabIndex={-1}>Add food</h1><p>Saved here · no account required</p></div>
          <div className="desktop-add-header-actions">
            <AddModeMenu current={activeMode} dialogOpen={open} triggerRef={modeTriggerRef} onSelect={selectMode} />
            <button type="button" className="mike-close-btn" aria-label="Close Add food" onClick={close}><Icon name="close" size={20} /></button>
          </div>
        </header>
        {quickLogNotice ? <p className="desktop-add-voice-status" role="status" data-testid="desktop-quick-log-notice">{quickLogNotice}</p> : null}
        {activeMode === "Search" || activeMode === "Barcode" ? <div className="desktop-add-grid">
          <section className="desktop-add-results" aria-label="Search and results"><SearchScreen key={activeMode === "Barcode" ? "barcode" : "search"} desktop startInBarcode={activeMode === "Barcode"} /></section>
          <aside className="desktop-add-context" role="complementary" aria-label="Portion details" tabIndex={0}>{state.portion ? <PortionScreen desktop /> : <div className="desktop-add-empty"><h2>Choose a food</h2><p>Its portion and day total will appear here.</p></div>}</aside>
        </div> : null}
        {activeMode === "Voice" ? <section className="desktop-add-mode-panel"><h2>Voice entry</h2><p>Say a food and amount. We’ll put the words into Search so you can choose the matching food and check its portion.</p><button className="mike-button" type="button" onClick={beginVoice}>{voiceListening ? "Stop listening" : "Start voice entry"}</button>{voiceListening ? <p role="status" className="desktop-add-voice-status">Listening…</p> : null}{voiceText ? <p role="status">Heard: {voiceText}</p> : null}{voiceError ? <p role="alert">{voiceError}</p> : null}</section> : null}
        {activeMode === "Quick log" ? <section className="desktop-add-mode-panel"><QuickLogScreen onSelectMode={selectMode} />{state.quickLog.open && !state.quickLog.reviewingMeal ? <DesktopQuickLogActions /> : null}</section> : null}
        {activeMode === "Custom" ? <section className="desktop-add-mode-panel"><CustomFoodScreen /></section> : null}
      </div>
    </dialog>
  );
}
