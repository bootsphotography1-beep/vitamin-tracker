import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { FoodTile } from "./FoodTile";
import { useT } from "../../i18n";

/** A favourite: 62 pt tile, a 22 pt + / check badge at its corner, the name under. */
export function FavoriteTile({ name, id, added, onToggle }: { name: string; id?: string; added?: boolean; onToggle?: () => void }) {
  const t = useT();
  return (
    <button type="button" className="v7-fav" onClick={onToggle} aria-pressed={added ?? false} aria-label={added ? t("Remove {name}", { name }) : t("Add {name}", { name })}>
      <span className="v7-fav-art">
        <FoodTile name={name} id={id} size={62} radius={20} fluid />
        <span className="v7-fav-badge"><Icon name={added ? "check" : "plus"} size={16} /></span>
      </span>
      <span className="v7-fav-label">{name}</span>
    </button>
  );
}
