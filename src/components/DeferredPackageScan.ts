import { deferredScreen } from "./DeferredScreen";

export const PackageScan = deferredScreen(async () => (await import("./PackageScan")).PackageScan);
