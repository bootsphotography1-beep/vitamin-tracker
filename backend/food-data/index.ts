// Barrel for the food-data contract scaffold.
//
// These modules are TYPES + PURE LOGIC + INTERFACES. They are not a hosted
// server API: nothing here starts a server, holds a key or talks to a
// provider unless the caller passes a `fetch` and a key explicitly.

export * from "./gtin";
export * from "./lookup";
export * from "./providers";
export * from "./resolver";
