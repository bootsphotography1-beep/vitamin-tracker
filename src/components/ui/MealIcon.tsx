import type { MealSlot } from "../../lib/nutrition";

/** Bespoke unboxed meal & day-part logos sharing one clean geometric language:
 *  - Breakfast: horizon line + rising morning sun + warm rays
 *  - Lunch: pure standalone afternoon sun
 *  - Dinner: sleek night crescent moon + subtle star
 *  - Snacks: matching twin-star sparkle
 *  Never wrapped in a square or circle container box. */
export function MealIcon({ meal, size = 26 }: { meal: MealSlot; size?: number }) {
  return (
    <span className="meal-icon" data-slot={meal} aria-hidden="true">
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        focusable="false"
        aria-hidden="true"
      >
        {meal === "breakfast" ? (
          <>
            {/* Horizon line + rising half-sun + 5 upward morning rays */}
            <path
              d="M7.8 20.5a6.2 6.2 0 0 1 12.4 0Z"
              fill="var(--meal-fill)"
              stroke="currentColor"
              strokeWidth="1.95"
              strokeLinejoin="round"
            />
            <path
              d="M3 20.5h22"
              stroke="currentColor"
              strokeWidth="2.05"
              strokeLinecap="round"
            />
            <path
              d="M14 7.4v3.3M6.6 11.2l2.3 2.3M21.4 11.2l-2.3 2.3M3.6 17.1l2.4 0.8M24.4 17.1l-2.4 0.8"
              stroke="currentColor"
              strokeWidth="1.95"
              strokeLinecap="round"
            />
          </>
        ) : meal === "lunch" ? (
          <>
            {/* Pure standalone radiant afternoon sun */}
            <circle
              cx="14"
              cy="14"
              r="5.4"
              fill="var(--meal-fill)"
              stroke="currentColor"
              strokeWidth="1.95"
            />
            <path
              d="M14 2.6v3.1M14 22.3v3.1M2.6 14h3.1M22.3 14h3.1M6 6l2.2 2.2M22 6l-2.2 2.2M6 22l2.2-2.2M22 22l-2.2-2.2"
              stroke="currentColor"
              strokeWidth="1.95"
              strokeLinecap="round"
            />
          </>
        ) : meal === "dinner" ? (
          <>
            {/* Pure standalone night crescent moon + pinpoint star */}
            <path
              d="M22.2 16.4A8.6 8.6 0 0 1 11.6 5.8a8.6 8.6 0 1 0 10.6 10.6Z"
              fill="var(--meal-fill)"
              stroke="currentColor"
              strokeWidth="1.95"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M19.8 5.2Q20.2 7.5 22.5 7.9Q20.2 8.3 19.8 10.6Q19.4 8.3 17.1 7.9Q19.4 7.5 19.8 5.2Z"
              fill="currentColor"
            />
          </>
        ) : (
          <>
            {/* Unboxed twin-star sparkle matching the celestial meal family */}
            <path
              d="M12.2 5.4Q13.1 13.4 21.1 14.3Q13.1 15.2 12.2 23.2Q11.3 15.2 3.3 14.3Q11.3 13.4 12.2 5.4Z"
              fill="var(--meal-fill)"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path
              d="M21.2 4.2Q21.6 6.6 24 7Q21.6 7.4 21.2 9.8Q20.8 7.4 18.4 7Q20.8 6.6 21.2 4.2Z"
              fill="currentColor"
            />
          </>
        )}
      </svg>
    </span>
  );
}
