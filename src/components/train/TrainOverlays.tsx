import { LocalLog } from "./LocalLog";
import { useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useAppState } from "../../state/AppStateContext";
import { usePremiumOptional } from "../../state/PremiumContext";
import { MikeProPaywall } from "../premium/MikeProPaywall";
import { useTraining } from "./TrainingContext";
import { Workout } from "./Workout";
import { Completion } from "./Completion";
import { PremiumDraft, UnderConstruction } from "./CoachScreens";
import { coachChatEnabled, coachEnabled, quickLogEnabled } from "../../lib/mikeFeatures";
import { gatewayUrl } from "../../lib/llmGateway";
import { CoachChat } from "./CoachChat";

export function TrainOverlays() {
  const {data,page,show,premium}=useTraining();
  const {state, dispatch}=useAppState();
  const completing = page === "summary" || page === "records";
  // Prepare the destination under the modal, even for a logger resumed from Today.
  useLayoutEffect(() => {
    if (completing) dispatch({ type: "navigate", view: "recommendations", immediate: true });
  }, [completing, dispatch]);
  useEffect(()=>{
    const shell=document.querySelector<HTMLElement>(".phone-shell");
    if(!shell || !page) return;
    shell.inert=true;
    const escape=(e:KeyboardEvent)=>{
      if(e.key!=="Escape" || completing) return;
      // A mounted sheet (pre/open/closing) or an open dialog such as Mike Pro is the
      // topmost layer and handles Escape itself; the page behind stays put.
      if(document.querySelector(".tr-sheet,dialog[open]")) return;
      show(null);
    };
    document.addEventListener("keydown",escape);
    return ()=>{shell.inert=false;document.removeEventListener("keydown",escape);};
  },[page,show,completing]);
  const coachOn=coachEnabled() && coachChatEnabled();
  const quickLogOn=quickLogEnabled();
  // Quick Log and Coach are Premium (mike_pro or grandfathered). With upgrades off sale
  // (paywall_enabled off) everyone else gets a calm "not available" screen, never a paywall.
  const sell=Boolean(usePremiumOptional()?.paywallEnabled);
  // Coach chat runs through Mike's LLM gateway once it is configured.
  const chatLive=gatewayUrl()!==null;
  return createPortal(<>
    {(page==="mealEntry" || page==="workoutEntry") && <LocalLog workout={page==="workoutEntry"}/>}
    {data.draft && !state.quickLog.open && !state.portion && <Workout draft={data.draft}/>}
    {completing && <Completion/>}
    {page==="quick" && (
      !quickLogOn ? <UnderConstruction source="quick"/> :
      premium ? <LocalLog workout={false}/> :
      sell ? <MikeProPaywall placement="offer" source="quick_log" onClose={() => show(null)} /> :
      <UnderConstruction source="quick" reason="unavailable"/>
    )}
    {page==="chat" && (
      !coachOn ? <UnderConstruction source="coach"/> :
      premium ? (chatLive ? <CoachChat/> : <PremiumDraft/>) :
      sell ? <MikeProPaywall placement="coach" onClose={() => show(null)} /> :
      <UnderConstruction source="coach" reason="unavailable"/>
    )}
  </>,document.body);
}
