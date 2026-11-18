// Barrel for the meal-reminder contract scaffold.
//
// These modules are TYPES + PURE LOGIC. Nothing here starts a server, reads a
// key, schedules a job or talks to a device. The database side lives in
// supabase/migrations/202611160005_meal_reminders.sql; the transactional
// outbox interface is described in backend/reminders/outbox.ts and must be
// implemented server-side with service_role.

export * from "./hash";
export * from "./local-time";
export * from "./occurrence-key";
export * from "./suppression";
export * from "./types";
export * from "./validation";
export * from "./planner";
export * from "./outbox";
export * from "./education-registry";
export * from "./export";
