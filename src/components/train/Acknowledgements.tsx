import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import "./detail.css";

const DATASET_URL = "https://github.com/laurentwu/open-exercises-dataset";
const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

export function AcknowledgementsPage() {
  const nav = useTrainNav();
  return <div className="tr tr-page tr-detail-page">
    <button type="button" className="tr-detail-back" onClick={() => nav.back()}>
      <Icon name="chevronLeft" size={20} /> Back
    </button>
    <header className="tr-detail-head">
      <h1>Acknowledgements</h1>
      <p className="tr-detail-sub">Open-source datasets and licenses used in Mike.</p>
    </header>
    <div className="tr-scroll">
      <section className="tr-card tr-ack-card" aria-label="Exercise animations and steps">
        <small className="tr-ack-eyebrow">Exercise animations & steps</small>
        <div className="tr-ack-titleline">
          <h2>Open Exercises Dataset</h2>
          <span className="tr-ack-licence-green">CC BY 4.0</span>
        </div>
        {/* CC BY 4.0 attribution (title, author, licence, links) as linked text, then the two links as short rows (frame 20). */}
        <p className="tr-ack-body tr-ack-credit">
          <a href={DATASET_URL} target="_blank" rel="noopener noreferrer">Open Exercises Dataset</a> by Laurent Wu, licensed under{" "}
          <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">CC BY 4.0</a>.
        </p>
        <div className="tr-ack-links">
          <a href={DATASET_URL} target="_blank" rel="noopener noreferrer"><span>github.com/laurentwu/open-exercises-dataset</span><Icon name="external" size={16} /></a>
          <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer"><span>creativecommons.org/licenses/by/4.0/</span><Icon name="external" size={16} /></a>
        </div>
        <p className="tr-ack-changes">Changes made: animations resized and re-encoded for mobile, white backgrounds made transparent for dark mode, dark equipment lightened for dark mode, frame 1 extracted as thumbnails, and steps formatted for display.</p>
      </section>

      <section className="tr-card tr-ack-card" aria-label="Instruction text fallback">
        <small className="tr-ack-eyebrow">Instruction text fallback</small>
        <div className="tr-ack-titleline">
          <h2>exercises-dataset</h2>
          <span className="tr-ack-licence">MIT License</span>
        </div>
        <p className="tr-ack-body">Copyright (c) 2026 Hasan Emir Yıldırım. Used only as MIT-licensed instruction text fallback where needed. No third-party media from that repo is bundled.</p>
      </section>
    </div>
  </div>;
}
