import { useT } from "../../i18n";
import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import "./detail.css";

const DATASET_URL = "https://github.com/laurentwu/open-exercises-dataset";
const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

export function AcknowledgementsPage() {
  const t = useT();
  const nav = useTrainNav();
  return <div className="tr tr-page tr-detail-page">
    <button type="button" className="tr-detail-back" onClick={() => nav.back()}>
      <Icon name="chevronLeft" size={20} /> {t("Back")}
    </button>
    <header className="tr-detail-head">
      <h1>{t("Acknowledgements")}</h1>
      <p className="tr-detail-sub">{t("Open-source datasets and licenses used in Mike.")}</p>
    </header>
    <div className="tr-scroll">
      <section className="tr-card tr-ack-card" aria-label={t("Exercise steps")}>
        <small className="tr-ack-eyebrow">{t("Exercise steps")}</small>
        <div className="tr-ack-titleline">
          <h2>Open Exercises Dataset</h2>
          <span className="tr-ack-licence-green">CC BY 4.0</span>
        </div>
        {/* CC BY 4.0 attribution (title, author, licence, links) as linked text, then the two links as short rows (frame 20). */}
        <p className="tr-ack-body tr-ack-credit">
          {t.rich("<dataset>Open Exercises Dataset</dataset> by Laurent Wu, licensed under <license>CC BY 4.0</license>.", {
            dataset: (s) => <a href={DATASET_URL} target="_blank" rel="noopener noreferrer">{s}</a>,
            license: (s) => <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">{s}</a>,
          })}
        </p>
        <div className="tr-ack-links">
          <a href={DATASET_URL} target="_blank" rel="noopener noreferrer"><span>{t("View the dataset on GitHub")}</span><Icon name="external" size={16} /></a>
          <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer"><span>{t("Read the CC BY 4.0 license")}</span><Icon name="external" size={16} /></a>
        </div>
        <p className="tr-ack-changes">{t("Changes made: steps formatted for display.")}</p>
      </section>

      <section className="tr-card tr-ack-card" aria-label={t("Instruction text fallback")}>
        <small className="tr-ack-eyebrow">{t("Instruction text fallback")}</small>
        <div className="tr-ack-titleline">
          <h2>exercises-dataset</h2>
          <span className="tr-ack-licence">MIT License</span>
        </div>
        <p className="tr-ack-body">Copyright (c) 2026 Hasan Emir Yıldırım. {t("Used only as MIT-licensed instruction text fallback where needed. No third-party media from that repo is bundled.")}</p>
      </section>

      {/* The full licence texts ship next to the 3D files, the icons and the loops, in THIRD-PARTY-NOTICES.txt. */}
      <section className="tr-card tr-ack-card" aria-label={t("3D pictures, animations and tutorials")}>
        <small className="tr-ack-eyebrow">{t("3D pictures, animations and tutorials")}</small>
        <div className="tr-ack-titleline">
          <h2>{t("3D bodies, movements and equipment")}</h2>
          <span className="tr-ack-licence">MIT License</span>
        </div>
        <p className="tr-ack-body">Copyright (c) 2026 Mustafa Cihat Aykaş<br />gym3d: Copyright (c) 2026 devteamdrew</p>
        <p className="tr-ack-changes">{t("Changes made: only the movements Mike needs are kept, some movements and equipment adapted or combined, small gaps closed, new materials, lighting and camera, and saved as pictures and clips.")}</p>
      </section>
    </div>
  </div>;
}
