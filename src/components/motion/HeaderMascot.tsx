import { MikeMascot } from "./MikeMascot";
import "./shell-motion.css";

export function HeaderMascot({ hopId = 0 }: { hopId?: number }) {
  return (
    <div className="ms-header-mascot" data-testid="ms-header-mascot" data-ms-hop={hopId}>
      <div key={hopId} className={hopId ? "ms-header-hop" : undefined}>
        <MikeMascot className="ms-header-art" size={52} shadow={false} />
      </div>
    </div>
  );
}
