import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { PROFILE_STORAGE_KEY, loadProfile } from "../src/lib/nutrientReference";
import { useNutritionProfile, type NutritionProfileApi } from "../src/components/reference/useNutritionProfile";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* The profile hook has to stay honest with more than one consumer: two
 * independent instances watch the same stored profile, a save in this tab
 * reaches the other instance, a save in another tab reaches this one, and
 * a write that fails changes nothing anywhere. */

interface Mounted {
  first: () => NutritionProfileApi;
  second: () => NutritionProfileApi;
  unmount: () => void;
}

function mountPair(): Mounted {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let first: NutritionProfileApi | undefined;
  let second: NutritionProfileApi | undefined;

  function A() {
    first = useNutritionProfile();
    return null;
  }
  function B() {
    second = useNutritionProfile();
    return null;
  }

  act(() => {
    root.render(createElement(Fragment, null, createElement(A), createElement(B)));
  });

  return {
    first: () => {
      if (!first) throw new Error("the first hook did not mount");
      return first;
    },
    second: () => {
      if (!second) throw new Error("the second hook did not mount");
      return second;
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

/** A storage event as another tab delivers it. */
function fireStorageEvent(key: string, newValue: string | null): void {
  const shaped = (): Event => {
    const event = new Event("storage");
    Object.defineProperty(event, "key", { value: key });
    Object.defineProperty(event, "newValue", { value: newValue });
    return event;
  };
  let event: Event = shaped();
  try {
    const real = new StorageEvent("storage", { key, newValue });
    if (real.key === key) event = real;
  } catch {
    event = shaped();
  }
  window.dispatchEvent(event);
}

describe("the profile hook", () => {
  it("reads the stored profile on mount", () => {
    window.localStorage.setItem(
      PROFILE_STORAGE_KEY,
      JSON.stringify({ version: 1, sex: "female", ageBand: "51-70" }),
    );
    const mounted = mountPair();
    expect(mounted.first().loaded).toBe(true);
    expect(mounted.first().profile).toEqual({ sex: "female", ageBand: "51-70" });
    expect(mounted.second().profile).toEqual({ sex: "female", ageBand: "51-70" });
    mounted.unmount();
  });

  it("lets an independent instance observe a save made in the same tab", () => {
    const mounted = mountPair();
    const results: (string | null)[] = [];

    act(() => {
      results.push(mounted.first().update({ sex: "female", age: 35 }));
    });

    expect(results[0]).toBeNull();
    expect(mounted.second().profile).toEqual({ sex: "female", age: 35, ageBand: "31-50" });
    expect(mounted.first().profile).toEqual({ sex: "female", age: 35, ageBand: "31-50" });
    mounted.unmount();
  });

  it("lets every instance observe a change made in another tab", () => {
    const mounted = mountPair();
    const stored = JSON.stringify({ version: 1, sex: "male", age: 60 });
    window.localStorage.setItem(PROFILE_STORAGE_KEY, stored);

    act(() => {
      fireStorageEvent(PROFILE_STORAGE_KEY, stored);
    });

    expect(mounted.first().profile).toEqual({ sex: "male", age: 60, ageBand: "51-70" });
    expect(mounted.second().profile).toEqual({ sex: "male", age: 60, ageBand: "51-70" });
    mounted.unmount();
  });

  it("ignores a storage event for another key", () => {
    const mounted = mountPair();
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ version: 1, sex: "male" }));

    act(() => {
      fireStorageEvent("bloom:v1", "[]");
    });

    expect(mounted.first().profile).toEqual({});
    mounted.unmount();
  });

  it("changes nothing and claims nothing when the write fails", () => {
    const mounted = mountPair();
    act(() => {
      mounted.first().update({ sex: "female", age: 35 });
    });

    const w = window as unknown as { localStorage: Storage };
    const original = w.localStorage.setItem.bind(w.localStorage);
    w.localStorage.setItem = () => {
      throw new Error("quota exceeded");
    };
    const results: (string | null)[] = [];
    act(() => {
      results.push(mounted.first().update({ sex: "male", age: 60 }));
    });
    w.localStorage.setItem = original;

    expect(results[0]).toBeTypeOf("string");
    expect(mounted.first().profile).toEqual({ sex: "female", age: 35, ageBand: "31-50" });
    // The other instance never saw a change that did not happen.
    expect(mounted.second().profile).toEqual({ sex: "female", age: 35, ageBand: "31-50" });
    expect(loadProfile().profile).toEqual({ sex: "female", age: 35, ageBand: "31-50" });
    mounted.unmount();
  });

  it("rejects a value outside its bounds before anything is written", () => {
    const mounted = mountPair();
    const results: (string | null)[] = [];

    act(() => {
      results.push(mounted.first().update({ sex: "male", age: 15 }));
    });

    expect(results[0]).toBeTypeOf("string");
    expect(results[0]).toContain("18");
    expect(window.localStorage.getItem(PROFILE_STORAGE_KEY)).toBeNull();
    expect(mounted.first().profile).toEqual({});
    expect(mounted.second().profile).toEqual({});
    mounted.unmount();
  });

  it("persists only cleaned data", () => {
    const mounted = mountPair();
    act(() => {
      mounted.first().update({ sex: "female", age: 35, evil: "x" } as never);
    });

    const stored = JSON.parse(window.localStorage.getItem(PROFILE_STORAGE_KEY) as string);
    expect(stored).toEqual({ version: 1, sex: "female", age: 35, ageBand: "31-50" });
    mounted.unmount();
  });

  it("derives the maintenance suggestion from the stored profile", () => {
    const mounted = mountPair();
    act(() => {
      mounted.first().update({ sex: "male", age: 35, heightCm: 180, weightKg: 80, activity: "moderate" });
    });

    expect(mounted.first().targets?.energy).toBe(2700);
    expect(mounted.second().targets?.energy).toBe(2700);
    mounted.unmount();
  });

  it("has no suggestion until the profile is complete", () => {
    const mounted = mountPair();
    expect(mounted.first().targets).toBeNull();
    act(() => {
      mounted.first().update({ sex: "male", age: 35 });
    });
    expect(mounted.first().targets).toBeNull();
    mounted.unmount();
  });

  it("clears the profile for every instance", () => {
    const mounted = mountPair();
    act(() => {
      mounted.first().update({ sex: "female", age: 35 });
    });

    const results: (string | null)[] = [];
    act(() => {
      results.push(mounted.first().reset());
    });

    expect(results[0]).toBeNull();
    expect(mounted.first().profile).toEqual({});
    expect(mounted.second().profile).toEqual({});
    expect(window.localStorage.getItem(PROFILE_STORAGE_KEY)).toBeNull();
    mounted.unmount();
  });
});
