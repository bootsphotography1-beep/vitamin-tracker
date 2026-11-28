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
  return (
    <div className="mike-brain-popup mike-ask-thinking" data-testid="mike-brain-thinking">
      <div className="mike-brain-popup-inner">
        <span className="mike-brain-rings" aria-hidden="true">
          <span className="mike-brain-ring mike-brain-ring--outer" />
          <span className="mike-brain-ring mike-brain-ring--inner" />
          <span className="mike-brain-pulse">
            <MikeBrainIcon size={28} />
          </span>
        </span>
        <ul className="mike-brain-thoughts" aria-label="Mike’s progress" aria-live="polite" aria-relevant="additions">
          {thoughts.length === 0 ? <li>Thinking…</li> : <li className="sr-only">Thinking</li>}
          {thoughts.map((thought, i) => (
            <li key={`${i}:${thought}`}>{thought}</li>
          ))}
        </ul>
        <button
          type="button"
          className="mike-ask-cancel"
          data-testid="ask-mike-cancel"
          onClick={onCancel}
        >
          Stop
        </button>
      </div>
    </div>
  );
}
