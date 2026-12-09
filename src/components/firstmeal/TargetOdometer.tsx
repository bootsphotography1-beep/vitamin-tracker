/** Each reel ends on the final digit and moves as a single CSS layer. */
export function TargetOdometer({ value, still }: { value: number; still: boolean }) {
  const formatted = Math.round(value).toLocaleString("en-US");

  return (
    <span className="fm-target-odometer" aria-hidden="true">
      {[...formatted].map((character, index) => {
        if (still || character === ",") return <span key={index}>{character}</span>;
        const digit = Number(character);
        return (
          <span className="fm-target-digit" key={index}>
            <span className="fm-target-reel">
              {[3, 2, 1, 0].map((offset) => <span key={offset}>{(digit + 10 - offset) % 10}</span>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}
