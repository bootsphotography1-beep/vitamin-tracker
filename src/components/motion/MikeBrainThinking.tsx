import { useId, useState } from "react";

export function MikeBrainIcon({ size = 28 }: { size?: number }) {
  return (
    <svg
      data-testid="mike-brain-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--mike-focus)"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 6.5a3 3 0 0 0-5.8-1.1A3.5 3.5 0 0 0 4 10.6a3.1 3.1 0 0 0 .8 5.5A3.8 3.8 0 0 0 12 18a3.8 3.8 0 0 0 7.2-1.9 3.1 3.1 0 0 0 .8-5.5 3.5 3.5 0 0 0-2.2-5.2A3 3 0 0 0 12 6.5V18" />
      <path d="M7 9a3 3 0 0 0 2.8 3M17 9a3 3 0 0 1-2.8 3M7.2 16.2a2 2 0 0 1 2-1.8m7.6 1.8a2 2 0 0 0-2-1.8"
        stroke="var(--mike-success)" />
    </svg>
  );
}

export function MikeBrainThinking({
  thoughts,
  onCancel,
}: {
  thoughts: string[];
  onCancel: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const latest = thoughts[thoughts.length - 1] ?? "Thinking…";

  return (
    <div className="mike-brain-popup mike-ask-thinking" data-testid="mike-brain-thinking">
      <div className="mike-brain-popup-inner">
        <span className="sr-only">Thinking</span>
        <div className="mike-brain-thought-row">
          <span className="mike-brain-rings" aria-hidden="true">
            <span className="mike-brain-ring mike-brain-ring--outer" />
            <span className="mike-brain-ring mike-brain-ring--inner" />
            <span className="mike-brain-pulse">
              <MikeBrainIcon />
            </span>
          </span>
          <button
            type="button"
            className="mike-brain-thoughts-toggle"
            data-testid="mike-brain-thoughts-toggle"
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            onClick={() => setExpanded((previous) => !previous)}
          >
            <span
              key={thoughts.length}
              className="mike-brain-thought-latest mike-brain-thought-enter"
            >
              {latest}
            </span>
            {thoughts.length > 1 ? (
              <span className="mike-brain-thought-count" aria-hidden="true">{thoughts.length}</span>
            ) : null}
            <span className="mike-brain-thought-chevron" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="mike-ask-cancel"
            data-testid="ask-mike-cancel"
            onClick={onCancel}
          >
            Stop
          </button>
        </div>
        {expanded ? (
          <ul className="mike-brain-thoughts-all" id={listId} aria-label="Mike’s progress" tabIndex={0}>
            {thoughts.map((thought, i) => (
              <li key={i}>{thought}</li>
            ))}
          </ul>
        ) : null}
        <span className="sr-only" aria-live="polite" aria-atomic="true">{latest}</span>
      </div>
    </div>
  );
}
