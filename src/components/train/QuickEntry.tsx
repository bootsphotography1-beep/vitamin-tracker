import { useTrainingOptional } from "./TrainingContext";
import { quickLogEnabled } from "../../lib/mikeFeatures";
import { Icon } from "../ui/Icon";

export function QuickEntry({date}:{date:string}) {
  const training=useTrainingOptional();
  if(!training || training.today!==date) return null;
  const {show}=training;
  const enabled=quickLogEnabled();
  // Quick Log is free for everyone (Fin, 2026-12-20). Only its photo button is Premium.
  return <button className="tr tr-card tr-line tr-quick" onClick={()=>show(enabled?"quick":"mealEntry")}>
    <span className="tr-tile tr-green"><Icon name="edit"/></span>
    <span>Quick log<small>{!enabled?"Type a meal or add a photo":"Type or say what you ate"}</small></span>
    {enabled ? <span className="tr-tile"><Icon name="mic"/></span> : <Icon name="chevronRight"/>}
  </button>;
}
