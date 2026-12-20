import { useTrainingOptional } from "./TrainingContext";
import { quickLogEnabled } from "../../lib/mikeFeatures";
import { Icon } from "../ui/Icon";
import { usePremiumOptional } from "../../state/PremiumContext";

export function QuickEntry({date}:{date:string}) {
  const training=useTrainingOptional();
  const sell=Boolean(usePremiumOptional()?.paywallEnabled);
  if(!training || training.today!==date) return null;
  const {premium,show}=training;
  const enabled=quickLogEnabled();
  // Quick Log is Premium (mike_pro or grandfathered). While upgrades are off sale there is
  // nothing to offer, so the card is simply not shown to everyone else.
  if(enabled && !premium && !sell) return null;
  return <button className="tr tr-card tr-line tr-quick" onClick={()=>show(enabled?(premium?"quick":"offer"):"quick")}>
    <span className="tr-tile tr-green"><Icon name="edit"/></span>
    <span>Quick Log<small>{!enabled?"Under construction":premium?"Type or say what you ate":"Unlock with Premium"}</small></span>
    {enabled ? <span className="tr-tile"><Icon name={premium?"mic":"lock"}/></span> : <Icon name="chevronRight"/>}
  </button>;
}
