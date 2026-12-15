import { useTrainingOptional } from "./TrainingContext";
import { Icon } from "../ui/Icon";

export function QuickEntry({date}:{date:string}) {
  const training=useTrainingOptional();
  if(!training || training.today!==date) return null;
  const {premium,show}=training;
  return <button className="tr tr-card tr-line tr-quick" onClick={()=>show(premium?"quick":"offer")}>
    <span className="tr-tile tr-green"><Icon name="edit"/></span>
    <span>Quick Log<small>{premium?"Type or say what you ate":"Unlock with Premium"}</small></span>
    <span className="tr-tile"><Icon name={premium?"mic":"lock"}/></span>
  </button>;
}
