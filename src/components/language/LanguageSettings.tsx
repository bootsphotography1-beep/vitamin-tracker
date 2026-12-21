/* Settings › Language: follow the phone's language, or pick one. The row on
 * the Profile page shows the current language in its own name. Both hide on
 * the desktop/tablet shell, which stays in English for now. */

import { localeInfo, useLanguageChoiceAvailable, useLocale, useT } from "../../i18n";
import { MoCard, MoPageHead, MoRow, MoSection } from "../more/MoreUi";
import { LanguageList } from "./LanguageList";
import "../../styles/language.css";

export function LanguageSettings({ onBack }: { onBack: () => void }) {
  const t = useT();
  return (
    <div className="mo-page lang-page" data-testid="language-settings">
      <MoPageHead title={t("Language")} onBack={onBack} focusOnMount />
      <MoSection
        label={t("App language")}
        note={t("Changes apply right away. Food names from the food database stay as they are.")}
      >
        <MoCard>
          <LanguageList withDevice />
        </MoCard>
      </MoSection>
    </div>
  );
}

export function LanguageSettingsRow({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const locale = useLocale();
  const available = useLanguageChoiceAvailable();
  if (!available) return null;
  const info = localeInfo(locale);
  return (
    <MoRow
      icon="globe"
      title={t("Language")}
      value={<span lang={info.code}>{info.nativeName}</span>}
      arrow
      testId="open-language"
      onClick={onOpen}
    />
  );
}
