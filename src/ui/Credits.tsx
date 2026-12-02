/**
 * Credits footer (all modes). Required attribution for open data (OSM is ODbL)
 * plus the active pack's data credits (JourneyConfig.credits) and the engine's own assets. One contact link.
 */
import { PACK } from "../pack/active";
import { CONTACT } from "../story/info";

export function Credits() {
  return (
    <footer className="credits">
      <p className="credits-contact">
        <a href={CONTACT.href} rel="noopener" target="_blank">
          {CONTACT.text}
        </a>
      </p>
      <p className="credits-data">
        Map data ©{" "}
        <a href="https://www.openstreetmap.org/copyright" rel="noopener" target="_blank">
          OpenStreetMap contributors
        </a>{" "}
        (ODbL).{" "}
        {PACK.config.credits.map((c) => `${c} `).join("")}
        Globe: Natural Earth. Textures and HDRIs: ambientCG and Poly Haven (CC0). Vehicle figurines: Kenney Car Kit (CC0). Built with three.js and React Three Fiber.
      </p>
    </footer>
  );
}
