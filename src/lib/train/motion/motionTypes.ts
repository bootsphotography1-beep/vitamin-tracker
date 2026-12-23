/** Motion-assisted set logging. See docs/research/wearable-motion-logging.md.
 * Raw samples never leave the device that measured them: only the events below
 * cross to the app, and nothing is logged until the person confirms it. */

export type MotionSourceId = "apple-watch" | "iphone" | "airpods" | "polar";

/** What a source can give Mike during a workout Mike runs. */
export interface MotionSource {
  id: MotionSourceId;
  accelerometer: boolean;
  gyroscope: boolean;
  /** Highest sample rate the vendor documents. */
  maxHz: number;
}

export const MOTION_SOURCES: Record<MotionSourceId, MotionSource> = {
  // CMBatchedSensorManager (Series 8 / Ultra, watchOS 10+). Older watches: 100 Hz.
  "apple-watch": { id: "apple-watch", accelerometer: true, gyroscope: true, maxHz: 800 },
  iphone: { id: "iphone", accelerometer: true, gyroscope: true, maxHz: 100 },
  // CMHeadphoneMotionManager publishes no rate; 25 Hz is what is commonly observed.
  airpods: { id: "airpods", accelerometer: true, gyroscope: true, maxHz: 25 },
  // Verity Sense in SDK mode. The H10 has no gyroscope.
  polar: { id: "polar", accelerometer: true, gyroscope: true, maxHz: 416 },
};

/** One reading. Acceleration is the total in g, gravity included (for Core
 * Motion device motion: userAcceleration + gravity). Rotation is in rad/s. */
export interface MotionSample {
  /** Epoch milliseconds. */
  t: number;
  ax: number;
  ay: number;
  az: number;
  gx?: number;
  gy?: number;
  gz?: number;
}

export interface SetMotionEvent {
  kind: "set-start" | "set-end" | "rep";
  /** Reps counted so far; on set-end, the final count. */
  reps?: number;
  /** 0 to 1. */
  confidence: number;
  source: MotionSourceId;
  /** Epoch milliseconds of the movement, not of delivery. */
  at: number;
}
