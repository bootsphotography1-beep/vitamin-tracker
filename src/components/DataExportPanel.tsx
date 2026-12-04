import { useId, useRef, useState } from "react";
import {
  loadDayContextMap,
  loadManualWeightLog,
  replaceDayContextMap,
  replaceManualWeightLog,
  type DayContextTag,
} from "../lib/bodyMetrics";
import {
  buildBackupJson,
  buildDiaryCsv,
  parseBackupJson,
  type BackupCounts,
  type MikeBackupPayload,
} from "../lib/dataExport";
import { getDayCutoffHour, setDayCutoffHour, todayKey } from "../lib/dates";
import { useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { exportTextFile } from "../lib/nativeShare";
import type { NutritionProfile } from "../lib/nutrientReference";
import { useAppState } from "../state/AppStateContext";
import { useSyncStatus } from "../state/SyncContext";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";

export interface DataExportPanelProps {
  profile: NutritionProfile;
  onUpdateProfile: (profile: NutritionProfile) => void;
  onBack: () => void;
}

export function DataExportPanel({ profile, onUpdateProfile, onBack }: DataExportPanelProps) {
  // R6-V3-2: for a syncing account, Replace removes the missing items from the account too, so every
  // signed-in device loses them. The confirmation must say so, not just "this device".
  const syncsToAccount = useSyncStatus().phase !== "disabled";
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogTitleId = useId();
  const dialogDescId = useId();

  const [range, setRange] = useState<"30d" | "all">("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{
    backup: MikeBackupPayload;
    counts: BackupCounts;
  } | null>(null);
  const [confirmReplaceStep, setConfirmReplaceStep] = useState(false);

  const exportCsv = async () => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const today = todayKey();
      const csv = buildDiaryCsv(state.diary, getFood, { range, today });
      const filename = range === "30d" ? `mike-diary-last-30d-${today}.csv` : `mike-diary-all-${today}.csv`;
      await exportTextFile(filename, "text/csv;charset=utf-8", csv);
      haptic("success");
      setStatusMessage("Diary CSV ready.");
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError("Couldn’t export your CSV right now. Try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const exportJson = async () => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const today = todayKey();
      const json = buildBackupJson(
        {
          version: 1,
          diary: state.diary,
          customFoods: state.customFoods,
          customRecipes: state.customRecipes,
          preferences: state.preferences,
          demo: state.demo,
          savedPortions: state.savedPortions,
          completedDays: state.completedDays,
        },
        profile,
        {
          weightLog: loadManualWeightLog(),
          dayContext: loadDayContextMap(),
          dayCutoffHour: getDayCutoffHour(),
        },
      );
      await exportTextFile(`mike-backup-${today}.json`, "application/json", json);
      haptic("success");
      setStatusMessage("Full backup exported.");
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError("Couldn’t create your backup file right now. Try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    setStatusMessage(null);
    try {
      const rawText = await file.text();
      const outcome = parseBackupJson(rawText);
      if (!outcome.ok) {
        setError(outcome.error);
        return;
      }
      setConfirmReplaceStep(false);
      setPendingRestore({ backup: outcome.backup, counts: outcome.counts });
    } catch {
      setError("Could not read that backup file.");
    }
  };

  const applyRestore = (mode: "merge" | "replace") => {
    if (!pendingRestore) return;
    const { backup } = pendingRestore;
    haptic("success");
    dispatch({ type: "restoreBackup", mode, backupState: backup.state });

    if (mode === "replace") {
      if (backup.profile) onUpdateProfile(backup.profile);
      replaceManualWeightLog(backup.weightLog);
      replaceDayContextMap(backup.dayContext);
      if (backup.dayCutoffHour != null) setDayCutoffHour(backup.dayCutoffHour);
    } else {
      const existingWeights = loadManualWeightLog();
      const seenW = new Set(backup.weightLog.map((w) => w.id));
      replaceManualWeightLog([...existingWeights.filter((w) => !seenW.has(w.id)), ...backup.weightLog]);

      const mergedContext: Record<string, DayContextTag[]> = { ...loadDayContextMap() };
      for (const [d, tags] of Object.entries(backup.dayContext)) {
        mergedContext[d] = [...new Set([...(mergedContext[d] ?? []), ...tags])];
      }
      replaceDayContextMap(mergedContext);
    }

    setPendingRestore(null);
    setConfirmReplaceStep(false);
    setStatusMessage(mode === "merge" ? "Backup merged with your diary." : "Device restored from backup.");
  };

  return (
    <div className="mike-export-subpage" data-testid="data-export-panel">
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>Export &amp; backup data</h1>
        <button type="button" className="text-link" onClick={onBack}>
          Back
        </button>
      </div>
      <p className="screen-sub">Your diary stays yours. Export a clean CSV anytime or keep a full backup.</p>

      <div className="mike-segmented" role="group" aria-label="CSV date range">
        <button
          type="button"
          className={`mike-segmented-btn${range === "30d" ? " is-selected" : ""}`}
          aria-pressed={range === "30d"}
          data-testid="export-range-30d"
          onClick={() => {
            haptic("selection");
            setRange("30d");
          }}
        >
          Last 30 days
        </button>
        <button
          type="button"
          className={`mike-segmented-btn${range === "all" ? " is-selected" : ""}`}
          aria-pressed={range === "all"}
          data-testid="export-range-all"
          onClick={() => {
            haptic("selection");
            setRange("all");
          }}
        >
          All time
        </button>
      </div>

      <section className="mike-more-list-card" aria-label="Export and backup actions">
        <button
          type="button"
          className="settings-row"
          data-testid="export-csv-btn"
          disabled={busy}
          onClick={() => void exportCsv()}
        >
          <span className="settings-row-icon" data-icon="download"><Icon name="download" size={20} /></span>
          <span className="settings-row-copy">
            <strong>Export diary (CSV)</strong>
            <span>A spreadsheet of every meal, macro, vitamin and mineral.</span>
          </span>
          <Icon name="arrow" />
        </button>

        <button
          type="button"
          className="settings-row"
          data-testid="export-json-btn"
          disabled={busy}
          onClick={() => void exportJson()}
        >
          <span className="settings-row-icon" data-icon="download"><Icon name="download" size={20} /></span>
          <span className="settings-row-copy">
            <strong>Export full backup (JSON)</strong>
            <span>Your diary, custom foods, recipes and settings.</span>
          </span>
          <Icon name="arrow" />
        </button>

        <button
          type="button"
          className="settings-row"
          data-testid="import-json-btn"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
        >
          <span className="settings-row-icon" data-icon="upload"><Icon name="upload" size={20} /></span>
          <span className="settings-row-copy">
            <strong>Restore from backup</strong>
            <span>Bring back a backup file.</span>
          </span>
          <Icon name="arrow" />
        </button>
      </section>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        data-testid="restore-file-input"
        onChange={(e) => void handleFileChange(e)}
      />

      {error ? <p className="field-error" role="alert" data-testid="export-error">{error}</p> : null}
      {statusMessage ? <p className="ns-note" role="status" data-testid="export-status">{statusMessage}</p> : null}

      {pendingRestore ? (
        <dialog
          open
          className="mike-confirm-dialog"
          role="alertdialog"
          aria-labelledby={dialogTitleId}
          aria-describedby={dialogDescId}
          data-testid="restore-preview-dialog"
        >
          <h2 id={dialogTitleId}>
            {confirmReplaceStep
              ? syncsToAccount
                ? "Replace everything in your account?"
                : "Replace everything on this device?"
              : "Restore backup?"}
          </h2>
          <p id={dialogDescId}>
            {confirmReplaceStep
              ? syncsToAccount
                ? "Diary entries, custom foods, and recipes not in this backup will be removed from your account and from every device you’re signed in on."
                : "Current diary entries, custom foods, and recipes not in this backup will be removed."
              : `${pendingRestore.counts.diaryEntries} diary entries · ${pendingRestore.counts.customFoods} custom foods · ${pendingRestore.counts.customRecipes} recipes`}
          </p>
          <div className="mike-confirm-dialog-actions">
            {confirmReplaceStep ? (
              <>
                <button
                  type="button"
                  className="mike-button mike-button-danger"
                  data-testid="restore-confirm-replace"
                  onClick={() => applyRestore("replace")}
                >
                  Yes, replace everything
                </button>
                <Button
                  variant="secondary"
                  data-testid="restore-cancel-replace"
                  onClick={() => setConfirmReplaceStep(false)}
                >
                  Go back
                </Button>
              </>
            ) : (
              <>
                <Button
                  data-testid="restore-merge-btn"
                  onClick={() => applyRestore("merge")}
                >
                  Merge
                </Button>
                <button
                  type="button"
                  className="mike-validation-text-btn"
                  data-testid="restore-replace-btn"
                  onClick={() => {
                    haptic("light");
                    setConfirmReplaceStep(true);
                  }}
                >
                  Replace everything
                </button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPendingRestore(null);
                    setConfirmReplaceStep(false);
                  }}
                >
                  Cancel
                </Button>
              </>
            )}
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
