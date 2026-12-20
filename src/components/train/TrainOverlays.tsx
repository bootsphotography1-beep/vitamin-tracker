import { LocalLog } from "./LocalLog";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useAppState } from "../../state/AppStateContext";
import { Icon } from "../ui/Icon";
import { useTraining } from "./TrainingContext";
import { Sheet, Progress } from "./shared";
import { Workout } from "./Workout";
import { Completion } from "./Completion";
import { Introduction, Offer, PremiumDraft, UnderConstruction } from "./CoachScreens";
import { coachEnabled, coachPreviewEnabled, quickLogEnabled } from "../../lib/mikeFeatures";
import { gatewayUrl } from "../../lib/llmGateway";
import { CoachChat } from "./CoachChat";

export function TrainOverlays() {
  const {data,page,show,premium,sheet,present}=useTraining();
  const {state}=useAppState();
  useEffect(()=>{
    const shell=document.querySelector<HTMLElement>(".phone-shell");
    if(!shell || (!page && !sheet)) return;
    shell.inert=true;
    const escape=(e:KeyboardEvent)=>{
      if(e.key!=="Escape") return;
      // A mounted sheet (pre/open/closing) is the topmost layer. MotionSheet
      // handles Escape itself when focus is inside its panel; close it from
      // here only when focus is elsewhere so the page behind stays put.
      const sheetEl=document.querySelector<HTMLElement>(".tr-sheet");
      if(sheetEl) {
        if(!sheetEl.contains(document.activeElement)) present(null);
        return;
      }
      show(null);
    };
    document.addEventListener("keydown",escape);
    return ()=>{shell.inert=false;document.removeEventListener("keydown",escape);};
  },[page,sheet,show,present]);
  const coachOn=coachEnabled();
  const quickLogOn=quickLogEnabled();
  // Coach chat runs through Mike's LLM gateway once it is configured.
  const chatLive=gatewayUrl()!==null;
  // Preview only bypasses the paywall when Coach itself is enabled and a
  // gateway is configured; a disabled Coach always shows Under construction.
  const preview=chatLive && coachPreviewEnabled() && coachOn;
  return createPortal(<>
    {(page==="mealEntry" || page==="workoutEntry") && <LocalLog workout={page==="workoutEntry"}/>}
    {data.draft && !state.quickLog.open && !state.portion && <Workout draft={data.draft}/>}
    {(page==="summary" || page==="records") && <Completion/>}
    {page==="quick"
      ? (quickLogOn ? (premium ? <LocalLog workout={false}/> : <Offer source="quick"/>) : <UnderConstruction source="quick"/>)
      : (page==="chat" && preview) ? <CoachChat/>
      : (page==="intro" || page==="reward" || page==="offer" || page==="chat")
        ? (coachOn
          ? ((page==="intro" || page==="reward") ? <Introduction/> : (page==="offer" || !premium) ? <Offer source="coach"/> : chatLive ? <CoachChat/> : <PremiumDraft/>)
          : <UnderConstruction source="coach"/>)
        : null}
    <Sheet open={sheet==="progress"} close={()=>present(null)} label="Reward progress">
      {<>
        <span className="tr-green tr-tile"><Icon name="gift"/></span>
        <h2>Earn a free week of Premium</h2>
        <p>Work out 8 times and log food on 10 days in the last 14 days. One food counts for the day. You can earn this again.</p>
        <Progress/>
        <small>Last 14 days · Updates daily</small>
        <small>Unlocked in Mike with no App Store charge. You can’t earn a week during a trial. If you already subscribe, your plan stays the same.</small>
        <button className="tr-primary" onClick={()=>present(null)}>Got it</button>
      </>}
    </Sheet>
  </>,document.body);
}
