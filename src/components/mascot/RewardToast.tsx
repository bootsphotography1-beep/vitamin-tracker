import type { CSSProperties } from "react";
import { spring } from "./motionTiming";
import { stickerSvg, type StickerGroup } from "./renderers/svg/accessories";
import type { ToastData } from "./useMascotController";
import { useT } from "../../i18n";

export function RewardToast({ data, openItems }: { data: ToastData; openItems: () => void }) {
  const t = useT();
  const [group, tier] = (data.sticker ?? "full:1").split(":");
  const style = { "--mk-toast-spring": spring(.35, .85, 240) } as CSSProperties;
  return (
    <div className="mk-message mk-toast" style={style} data-testid="buddy-reward-toast">
      <div className="mk-toast-icon" aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: stickerSvg(group as StickerGroup, Number(tier), 32) }} />
      <div role="status"><strong>{data.text}</strong>{data.item && <span>{data.item}</span>}</div>
      <button type="button" data-haptic="off" aria-label={t("Open earned items")} onClick={openItems} className="mk-message-link" />
    </div>
  );
}
