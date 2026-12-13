import { describe, expect, it } from "vitest";
import * as shadow from "../src/lib/shadowFoods";
import * as sync from "../src/lib/sync";
import * as hook from "../src/state/useShadowFoods";

/* S3 · the public surface: one import place for the module, the hook exported from the state layer, and the sync
 * package's existing exports still there (the seam only ADDS options and a table constant). */

describe("shadow foods · re-export surface", () => {
  it("exposes the types' runtime helpers, the store, the service and the runtime from one place", () => {
    expect(typeof shadow.shadowFoodFromRow).toBe("function");
    expect(typeof shadow.isShadowFoodMeal).toBe("function");
    expect(typeof shadow.createShadowFoodStore).toBe("function");
    expect(typeof shadow.selectShadowFoodsForDay).toBe("function");
    expect(typeof shadow.createShadowFoodService).toBe("function");
    expect(typeof shadow.pullPendingSuggestions).toBe("function");
    expect(typeof shadow.suggestionWindow).toBe("function");
    expect(typeof shadow.attachShadowFoods).toBe("function");
    expect(typeof shadow.detachShadowFoods).toBe("function");
    expect(typeof shadow.getShadowFoodService).toBe("function");
    expect(shadow.shadowFoodStore).toBeDefined();
    expect(shadow.SHADOW_FOOD_TABLE).toBe("food_suggestions");
    expect(shadow.SHADOW_FOOD_SOURCE).toBe("blood-buddy");
    expect(shadow.SHADOW_FOOD_MEALS).toEqual(["breakfast", "lunch", "dinner", "snacks"]);
    expect(shadow.SHADOW_FOOD_STATUSES).toEqual(["pending", "added", "dismissed"]);
    expect(shadow.SHADOW_FOOD_REALTIME_TABLES).toEqual(["food_suggestions"]);
  });

  it("exposes the hook from the state layer", () => {
    expect(typeof hook.useShadowFoods).toBe("function");
  });

  it("keeps the sync package's existing exports", () => {
    for (const name of ["createSyncClient", "createSyncController", "createSyncEngine", "createRealtimeSync", "REALTIME_TABLES", "isUuid", "SyncError"]) {
      expect(sync).toHaveProperty(name);
    }
    expect(sync.REALTIME_TABLES).toEqual(["diary_entries", "diary_days", "custom_foods", "account_documents"]);
  });
});
