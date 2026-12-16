import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import "./detail.css";

export function AcknowledgementsPage() {
  const nav = useTrainNav();
  return <div className="tr tr-full tr-detail-page">
    <button type="button" className="tr-detail-back" onClick={() => nav.back()}>
      <Icon name="chevronLeft" size={20} /> Train settings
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
        <p className="tr-ack-body">Open Exercises Dataset (<a href="https://github.com/laurentwu/open-exercises-dataset" target="_blank" rel="noopener noreferrer">https://github.com/laurentwu/open-exercises-dataset<Icon name="external" size={16} /></a>) by Laurent Wu, licensed under CC BY 4.0 (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">https://creativecommons.org/licenses/by/4.0/<Icon name="external" size={16} /></a>)</p>
        <p className="tr-ack-changes">Changes made: animations resized and re-encoded for mobile, white backgrounds made transparent for dark mode, frame 1 extracted as thumbnails, and steps formatted for display.</p>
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
