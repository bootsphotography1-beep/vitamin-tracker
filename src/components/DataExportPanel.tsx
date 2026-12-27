import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { msg, useT } from "../i18n";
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
  DEFAULT_EXPORT_INCLUDE,
  EXPORT_RANGE_PRESETS,
  exportCsvFilename,
  formatExportIncludeCount,
  formatExportRangeLabel,
  parseBackupJson,
  toggleExportInclude,
  type BackupCounts,
  type ExportIncludeId,
  type ExportRangePreset,
  type MikeBackupPayload,
} from "../lib/dataExport";
import { getDayCutoffHour, setDayCutoffHour, todayKey } from "../lib/dates";
import { useHideDock } from "../lib/dockVisibility";
import { useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { exportTextFile } from "../lib/nativeShare";
import type { NutritionProfile } from "../lib/nutrientReference";
import { useAppState } from "../state/AppStateContext";
import { useSyncStatus } from "../state/SyncContext";
import { Button } from "./ui/Button";
import { MoSheet } from "./more/MoSheets";
import { MoCard, MoPageHead, MoRow, MoSection } from "./more/MoreUi";
import "../styles/export-screen.css";

export interface DataExportPanelProps {
  profile: NutritionProfile;
  onUpdateProfile: (profile: NutritionProfile) => void;
  onBack: () => void;
}

const INCLUDE_ROWS: ReadonlyArray<{ id: ExportIncludeId; title: string; detail?: string }> = [
  { id: "food-diary", title: msg("Food diary") },
  { id: "daily-totals", title: msg("Daily totals") },
  { id: "nutrients", title: msg("Nutrients"), detail: msg("Vitamins, minerals and electrolytes") },
  { id: "weight", title: msg("Weight") },
  { id: "meals-and-my-foods", title: msg("Meals and my foods") },
];

export function DataExportPanel({ profile, onUpdateProfile, onBack }: DataExportPanelProps) {
  const t = useT();
  // R6-V3-2: for a syncing account, Replace removes the missing items from the account too, so every
  // signed-in device loses them. The confirmation must say so, not just "this device".
  const syncsToAccount = useSyncStatus().phase !== "disabled";
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  useHideDock();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogTitleId = useId();
  const dialogDescId = useId();

  const today = todayKey();
  const [rangePreset, setRangePreset] = useState<ExportRangePreset>("30d");
  const [rangePickerOpen, setRangePickerOpen] = useState(false);
  const [include, setInclude] = useState<readonly ExportIncludeId[]>(DEFAULT_EXPORT_INCLUDE);
  const [format, setFormat] = useState<"csv" | "backup">("csv");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{
    backup: MikeBackupPayload;
    counts: BackupCounts;
  } | null>(null);
  const [confirmReplaceStep, setConfirmReplaceStep] = useState(false);

  // A full backup is everything, unchanged: Range and Include do not apply to it.
  const isBackup = format === "backup";
  const submitDisabled = busy || (format === "csv" && include.length === 0);

  const exportCsv = async () => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const csv = buildDiaryCsv(state.diary, getFood, {
        rangePreset,
        today,
        include: [...include],
        weightLog: loadManualWeightLog(),
        customFoods: state.customFoods,
        customRecipes: state.customRecipes ?? [],
      });
      await exportTextFile(exportCsvFilename(rangePreset, today), "text/csv;charset=utf-8", csv);
      haptic("success");
      setStatusMessage(t("Spreadsheet ready."));
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError(t("Couldn’t export your spreadsheet right now. Try again."));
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
      const json = buildBackupJson(
        {
          version: 1,
          diary: state.diary,
          customFoods: state.customFoods,
          customRecipes: state.customRecipes,
          preferences: state.preferences,
          demo: state.demo,
          savedPortions: state.savedPortions,
          foodOrders: state.foodOrders,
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
      setStatusMessage(t("Full backup exported."));
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError(t("Couldn’t create your backup file right now. Try again."));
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
      setError(t("Could not read that backup file."));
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
    setStatusMessage(mode === "merge" ? t("Backup merged with your diary.") : t("Restored from backup."));
  };

  return (
    <div className="mo-page export-screen-page" data-testid="data-export-panel">
      <MoPageHead title={t("Export")} onBack={onBack} />

      <MoSection label={t("Range")}>
        <div className={isBackup ? "export-dimmed" : undefined}>
          <MoCard>
            <MoRow
              icon="calendar"
              title={t("Dates")}
              value={formatExportRangeLabel(rangePreset, today)}
              arrow
              disabled={isBackup}
              testId="export-range-row"
              onClick={() => {
                haptic("selection");
                setRangePickerOpen(true);
              }}
            />
          </MoCard>
        </div>
      </MoSection>

      <MoSection label={t("Include")} note={formatExportIncludeCount(include)}>
        <div className={isBackup ? "export-dimmed" : undefined}>
          <MoCard>
            {INCLUDE_ROWS.map((row) => (
              <MoRow
                key={row.id}
                title={t(row.title)}
                detail={row.detail ? t(row.detail) : undefined}
                checked={include.includes(row.id)}
                disabled={isBackup}
                testId={`export-include-${row.id}`}
                onClick={() => {
                  haptic("selection");
                  setInclude((current) => toggleExportInclude(current, row.id));
                }}
              />
            ))}
          </MoCard>
        </div>
      </MoSection>

      <MoSection label={t("Format")}>
        <MoCard>
          <MoRow
            title={t("Spreadsheet (.csv)")}
            detail={t("Opens in Numbers, Excel or Sheets")}
            checked={format === "csv"}
            testId="export-format-csv"
            onClick={() => {
              haptic("selection");
              setFormat("csv");
            }}
          />
          <MoRow
            title={t("Full backup file")}
            detail={t("Restores everything into Mike")}
            checked={format === "backup"}
            testId="export-format-backup"
            onClick={() => {
              haptic("selection");
              setFormat("backup");
            }}
          />
        </MoCard>
        {isBackup ? (
          <p className="mo-footnote">
            {t("A full backup always includes everything, so Range and Include don’t apply.")}
          </p>
        ) : null}
      </MoSection>

      {error ? (
        <p className="export-message export-message-error" role="alert" data-testid="export-error">
          {error}
        </p>
      ) : null}
      {statusMessage ? (
        <p className="export-message" role="status" data-testid="export-status">
          {statusMessage}
        </p>
      ) : null}

      <div className="export-restore">
      <MoSection>
        <MoCard>
          <MoRow
            icon="upload"
            title={t("Restore from backup")}
            detail={t("Bring back a backup file.")}
            arrow
            disabled={busy}
            testId="import-json-btn"
            onClick={() => fileInputRef.current?.click()}
          />
        </MoCard>
      </MoSection>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        data-testid="restore-file-input"
        onChange={(e) => void handleFileChange(e)}
      />

      {/* Portalled to <body>: the slide-in page's transform would otherwise make `position: fixed` hang off
          the page box instead of the screen, lifting the bar above the home indicator. */}
      {createPortal(
        <div className="export-bottom-bar">
          <button
            type="button"
            className="mo-cta"
            data-testid="export-submit"
            disabled={submitDisabled}
            onClick={() => void (format === "csv" ? exportCsv() : exportJson())}
          >
            {busy ? t("Exporting…") : t("Export")}
          </button>
        </div>,
        document.body,
      )}

      {rangePickerOpen ? (
        // The shared sheet portals to <body>, so the slide-in page's transform never clips it.
        <MoSheet title={t("Range")} testId="export-range-picker" onClose={() => setRangePickerOpen(false)}>
          <div className="mo-choice-list">
            <MoCard>
              {EXPORT_RANGE_PRESETS.map((preset) => (
                <MoRow
                  key={preset.id}
                  title={t(preset.label)}
                  detail={
                    preset.id === "all" ? t("Every logged day") : formatExportRangeLabel(preset.id, today)
                  }
                  checked={rangePreset === preset.id}
                  testId={`export-range-option-${preset.id}`}
                  onClick={() => {
                    haptic("selection");
                    setRangePreset(preset.id);
                    setRangePickerOpen(false);
                  }}
                />
              ))}
            </MoCard>
          </div>
        </MoSheet>
      ) : null}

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
                ? t("Replace everything in your account?")
                : t("Replace everything here?")
              : t("Restore backup?")}
          </h2>
          <p id={dialogDescId}>
            {confirmReplaceStep
              ? syncsToAccount
                ? t("Diary entries, custom foods, and recipes not in this backup will be removed from your account and from every device you’re signed in on.")
                : t("Current diary entries, custom foods, and recipes not in this backup will be removed.")
              : t("{entries} diary entries · {foods} custom foods · {recipes} recipes", {
                  entries: pendingRestore.counts.diaryEntries,
                  foods: pendingRestore.counts.customFoods,
                  recipes: pendingRestore.counts.customRecipes,
                })}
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
                  {t("Yes, replace everything")}
                </button>
                <Button
                  variant="secondary"
                  data-testid="restore-cancel-replace"
                  onClick={() => setConfirmReplaceStep(false)}
                >
                  {t("Go back")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  data-testid="restore-merge-btn"
                  onClick={() => applyRestore("merge")}
                >
                  {t("Merge")}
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
                  {t("Replace everything")}
                </button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPendingRestore(null);
                    setConfirmReplaceStep(false);
                  }}
                >
                  {t("Cancel")}
                </Button>
              </>
            )}
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
