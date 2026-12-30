import { useT } from "../../i18n";
import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import "./detail.css";

const DATASET_URL = "https://github.com/laurentwu/open-exercises-dataset";
const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
const RECORDINGS = [
  { title: "Evaluating 3D Human Motion Capture using Apple ARKit against the Vicon System", by: "Lara Marie Reimer, Maximilian Kapsecker, Takashi Fukushima, Stephan M. Jonas", url: "https://zenodo.org/records/6527283" },
  { title: "Motion capture, ground reaction forces and knee extension strength during repeated dumbbell squats to fatigue", by: "Florian Michaud et al.", url: "https://zenodo.org/records/23979972" },
];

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

      {/* Where the timing and posture of the 3D lifts were measured. See native/ios/Exercise3D/Tools/motion/SOURCES.md. */}
      <section className="tr-card tr-ack-card" aria-label={t("Movement recordings")}>
        <small className="tr-ack-eyebrow">{t("Movement recordings")}</small>
        {RECORDINGS.map(({ title, by, url }) => <div className="tr-ack-source" key={url}>
          <div className="tr-ack-titleline">
            <h2>{title}</h2>
            <a className="tr-ack-licence-green" href={LICENSE_URL} target="_blank" rel="noopener noreferrer">CC BY 4.0</a>
          </div>
          <p className="tr-ack-body tr-ack-credit">{by}<br /><a href={url} target="_blank" rel="noopener noreferrer">{url.replace("https://", "")}</a></p>
        </div>)}
        <div className="tr-ack-source">
          <div className="tr-ack-titleline">
            <h2>CMU Graphics Lab Motion Capture Database</h2>
          </div>
          {/* The wording the database asks for. */}
          <p className="tr-ack-body tr-ack-credit">The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.</p>
        </div>
        <p className="tr-ack-changes">{t("Changes made: the recordings were cut into single repetitions, averaged and moved onto our own 3D body.")}</p>
      </section>
    </div>
  </div>;
}
