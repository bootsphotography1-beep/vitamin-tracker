import { useTrainingOptional } from "./TrainingContext";
import { quickLogEnabled } from "../../lib/mikeFeatures";
import { Icon } from "../ui/Icon";

export function QuickEntry({date}:{date:string}) {
  const training=useTrainingOptional();
  if(!training || training.today!==date) return null;
  const {premium,show}=training;
  const enabled=quickLogEnabled();
  return <button className="tr tr-card tr-line tr-quick" onClick={()=>show(enabled?(premium?"quick":"offer"):"mealEntry")}>
    <span className="tr-tile tr-green"><Icon name="edit"/></span>
    <span>Quick log<small>{!enabled?"Type a meal or add a photo":premium?"Type or say what you ate":"Unlock with Premium"}</small></span>
    {enabled ? <span className="tr-tile"><Icon name={premium?"mic":"lock"}/></span> : <Icon name="chevronRight"/>}
  </button>;
}
