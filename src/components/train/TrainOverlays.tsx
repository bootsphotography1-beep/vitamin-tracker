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
import { coachEnabled, quickLogEnabled } from "../../lib/mikeFeatures";

export function TrainOverlays() {
  const {data,page,show,premium,sheet,present}=useTraining();
  const {state}=useAppState();
  useEffect(()=>{
    const shell=document.querySelector<HTMLElement>(".phone-shell");
    if(!shell || (!page && !sheet)) return;
    shell.inert=true;
    const escape=(e:KeyboardEvent)=>{
      if(e.key==="Escape" && !document.querySelector(".tr-sheet[data-state=open]")) show(null);
    };
    document.addEventListener("keydown",escape);
    return ()=>{shell.inert=false;document.removeEventListener("keydown",escape);};
  },[page,sheet,show]);
  const coachOn=coachEnabled();
  const quickLogOn=quickLogEnabled();
  return createPortal(<>
    {(page==="mealEntry" || page==="workoutEntry") && <LocalLog workout={page==="workoutEntry"}/>}
    {data.draft && !state.quickLog.open && !state.portion && <Workout draft={data.draft}/>}
    {(page==="summary" || page==="records") && <Completion/>}
    {page==="quick"
      ? (quickLogOn ? (premium ? <PremiumDraft quick/> : <Offer/>) : <UnderConstruction source="quick"/>)
      : (page==="intro" || page==="reward" || page==="offer" || page==="chat")
        ? (coachOn
          ? ((page==="intro" || page==="reward") ? <Introduction/> : (page==="offer" || !premium) ? <Offer/> : <PremiumDraft quick={false}/>)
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
