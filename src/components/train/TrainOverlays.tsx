import { LocalLog } from "./LocalLog";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useAppState } from "../../state/AppStateContext";
import { MikeProPaywall } from "../premium/MikeProPaywall";
import { useTraining } from "./TrainingContext";
import { Workout } from "./Workout";
import { Completion } from "./Completion";
import { PremiumDraft, UnderConstruction } from "./CoachScreens";
import { coachEnabled, quickLogEnabled } from "../../lib/mikeFeatures";
import { gatewayUrl } from "../../lib/llmGateway";
import { CoachChat } from "./CoachChat";

export function TrainOverlays() {
  const {data,page,show,premium}=useTraining();
  const {state}=useAppState();
  useEffect(()=>{
    const shell=document.querySelector<HTMLElement>(".phone-shell");
    if(!shell || !page) return;
    shell.inert=true;
    const escape=(e:KeyboardEvent)=>{
      if(e.key!=="Escape") return;
      // A mounted sheet (pre/open/closing) or an open dialog such as Mike Pro is the
      // topmost layer and handles Escape itself; the page behind stays put.
      if(document.querySelector(".tr-sheet,dialog[open]")) return;
      show(null);
    };
    document.addEventListener("keydown",escape);
    return ()=>{shell.inert=false;document.removeEventListener("keydown",escape);};
  },[page,show]);
  const coachOn=coachEnabled();
  const quickLogOn=quickLogEnabled();
  // Coach chat runs through Mike's LLM gateway once it is configured.
  const chatLive=gatewayUrl()!==null;
  return createPortal(<>
    {(page==="mealEntry" || page==="workoutEntry") && <LocalLog workout={page==="workoutEntry"}/>}
    {data.draft && !state.quickLog.open && !state.portion && <Workout draft={data.draft}/>}
    {(page==="summary" || page==="records") && <Completion/>}
    {page==="quick" && (quickLogOn ? <LocalLog workout={false}/> : <UnderConstruction source="quick"/>)}
    {page==="chat" && (
      !coachOn ? <UnderConstruction source="coach"/> :
      !premium ? <MikeProPaywall placement="coach" onClose={() => show(null)} /> :
      chatLive ? <CoachChat/> : <PremiumDraft/>
    )}
  </>,document.body);
}
