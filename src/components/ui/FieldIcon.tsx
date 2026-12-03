import { Icon, type IconName } from "./Icon";

/** Backwards-compatible name for screens not yet migrated to Icon directly. */
export function FieldIcon({ name, size = 20, filled: _filled }: { name: IconName; size?: number; filled?: boolean }) {
  return <Icon name={name} size={size} />;
}
