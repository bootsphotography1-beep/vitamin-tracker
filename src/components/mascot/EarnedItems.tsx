import { useEffect, useLayoutEffect, useRef } from "react";
import { useBuddyPrefs } from "../../state/buddyStore";
import { Icon } from "../ui/Icon";
import { useReducedMotion } from "../motion/useReducedMotion";
import { buddyById } from "../v7/buddies";
import { allStickerIds, cosmeticName, COSMETIC_LADDER, GROUP_LABEL, ladderHint, TRICK_LADDER } from "./catalog";
import { trackMascot } from "./mascotAnalytics";
import { useLoggingDays } from "./mascotRewards";
import { equipItem, getLedger, updateLedger, useLedger } from "./rewardLedger";
import { accessorySvg, COSMETICS, stickerSvg, type StickerGroup } from "./renderers/svg/accessories";
import { SvgRenderer } from "./renderers/svg/SvgRenderer";
import { buddyHaptic } from "./useMascotController";
import { useT } from "../../i18n";

export function EarnedItems({ onBack }: { onBack: () => void }) {
  const t = useT();
  const ledger = useLedger();
  const logging = useLoggingDays();
  const buddy = buddyById(useBuddyPrefs().buddy);
  const reduced = useReducedMotion();
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<SvgRenderer>();
  const seen = useRef(new Set<string>());
  ledger.unseen.forEach((id) => seen.current.add(id));
  useEffect(() => {
    trackMascot("mascot_cap_tab_opened", {});
    const items = seen.current;
    return () => {
      if (getLedger().unseen.some((id) => items.has(id))) {
        updateLedger((l) => ({ ...l, unseen: l.unseen.filter((id) => !items.has(id)) }));
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!host.current || !buddy) return;
    const r = new SvgRenderer(host.current, { body: true });
    renderer.current = r;
    r.setQuiet(true);
    return () => { r.destroy(); renderer.current = undefined; };
  }, [buddy]);
  useLayoutEffect(() => {
    if (buddy) renderer.current?.setBuddy(buddy.id, document.documentElement.dataset.theme === "dark" ||
      (document.documentElement.dataset.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light");
  }, [buddy]);
  useLayoutEffect(() => { renderer.current?.setReducedMotion(reduced); }, [reduced, buddy]);
  useLayoutEffect(() => { renderer.current?.equip(ledger.equipped); }, [ledger.equipped, buddy]);

  const newDot = (id: string) => ledger.unseen.includes(id) && <span className="mk-unseen" aria-label={t("New")} />;
  return (
    <div className="v7 mk-items" data-testid="buddy-earned-items">
      <header className="mk-items-head">
        <button type="button" className="v7-back" aria-label={t("Back")} onClick={onBack}><Icon name="chevronLeft" size={20} /></button>
        <h1 className="v7-title" tabIndex={-1}>{buddy ? t("{name} items", { name: buddy.name }) : t("Buddy items")}</h1>
        {buddy && <div className="mk-items-preview mk-buddy" aria-hidden="true" ref={host} />}
      </header>
      <p className="mk-items-count">{t("{logging, plural, one {# day} other {# days}} logged · {goals, plural, one {# goal day} other {# goal days}}", { logging, goals: ledger.counters.goalDays })}</p>
      <section aria-labelledby="mk-items-wardrobe">
        <h2 id="mk-items-wardrobe">{t("Wardrobe")}</h2>
        <ul className="mk-item-grid">
          {COSMETICS.map(({ id, slot }) => {
            const award = COSMETIC_LADDER.find((a) => a.id === id);
            const owned = ledger.owned.includes(id);
            const equipped = ledger.equipped[slot] === id;
            const name = cosmeticName(id);
            const illustration = <span aria-hidden="true" className={owned ? "mk-item-art" : "mk-item-art is-locked"}
              dangerouslySetInnerHTML={{ __html: accessorySvg(id, 36) }} />;
            return (
              <li key={id}>
                {owned ? (
                  <button type="button" aria-pressed={equipped} data-haptic="off" aria-label={equipped ? t("Remove {name}", { name }) : t("Equip {name}", { name })}
                    onClick={() => {
                      updateLedger((l) => equipItem(l, equipped ? null : id, slot));
                      if (!equipped) trackMascot("mascot_item_equipped", { slot, item_id: id });
                      buddyHaptic("selection");
                    }}>
                    {newDot(`cosmetic:${id}`)}{illustration}<span>{name}</span>{equipped && <small>{t("Equipped")}</small>}
                  </button>
                ) : <>{illustration}<span>{name}</span>{award && <small>{ladderHint(award)}</small>}</>}
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="mk-items-stickers">
        <h2 id="mk-items-stickers">{t.rich("Stickers <count>{earned} of {total}</count>", { count: (s) => <small>{s}</small> }, { earned: ledger.stickers.length, total: allStickerIds().length })}</h2>
        <ul className="mk-item-grid mk-sticker-grid">
          {allStickerIds().map((id) => {
            const [group, tier] = id.split(":") as [StickerGroup, string];
            const earned = ledger.stickers.some((s) => s.id === id);
            const label = group === "full" ? t("Full score") : group === "macros" ? t("Macros") : GROUP_LABEL[group];
            return (
              <li key={id} aria-label={earned ? t("{label} sticker {tier}, earned", { label, tier }) : t("{label} sticker {tier}, locked", { label, tier })}>
                {newDot(`sticker:${id}`)}
                <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: stickerSvg(group, Number(tier), 34, !earned) }} />
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="mk-items-tricks">
        <h2 id="mk-items-tricks">{t("Tricks")}</h2>
        <ul className="mk-item-grid">
          {TRICK_LADDER.map(({ id, at, name }) => (
            <li key={id}>
              {ledger.tricks.includes(id) ? (
                <button type="button" data-haptic="off" aria-label={t("Preview {name}", { name: name.toLowerCase() })} onClick={() => {
                  renderer.current?.setQuiet(false);
                  void renderer.current?.play("trick", { trick: id }).then(() => renderer.current?.setQuiet(true));
                }}>{newDot(`trick:${id}`)}{name}</button>
              ) : <><span>{name}</span><small>{t("Earned by {at} goal days", { at })}</small></>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
