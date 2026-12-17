/** The Undo action for a saved meal. It acts at once: Mike asks no question before undoing a log.
 *  `meal`, `entries`, `title` and `confirmLabel` are kept so existing callers still compile; they are unused now. */
export function UndoSavedMeal({
  onUndo,
  label,
  className,
  testId,
}: {
  meal: string | null;
  entries: readonly { name: string; grams: number }[];
  onUndo: () => void;
  label: string;
  className: string;
  testId?: string;
  title?: string;
  confirmLabel?: string;
}) {
  return (
    <button type="button" className={className} data-testid={testId} onClick={onUndo}>
      {label}
    </button>
  );
}
