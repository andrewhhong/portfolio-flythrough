/**
 * EXAMPLE journey (template): a fictional person, "Alex Example", flying through three real places built from
 * OpenStreetMap (scripts/osm/build-area.mjs -> public/data/example/<id>-area.json) with globe hops between them.
 * Everything personal here is fake and safe to publish. Copy this folder to src/packs/<you>/, replace the data,
 * then point src/pack/active.ts (+ scenes.tsx, builds.ts) at it. See docs/open-source/BUILD_A_PLACE.md.
 *
 * Content rules worth keeping (lessons from the original project): captions carry ROLES only (who / what),
 * never place-name call-outs; one contact link; no facts the person hasn't approved.
 */
import type { BeatScript, JourneyConfig } from "../../pack/types";
import type { InfoContact, InfoItem } from "../../story/info";
import type { LifeMoment } from "../../story/moments";
import type { LatLng } from "../../story/project";

/** Real-world anchors (lat, lng) = the anchors build-area.mjs printed (each area's bbox centre); the globe turns to these. */
export const PLACES = {
  harbor: [38.7075, -9.1364],
  quay: [-33.861, 151.211],
  oldtown: [55.95, -3.193],
} as const satisfies Record<string, LatLng>;

const MOMENTS: LifeMoment[] = [
  { id: "conference", place: "Conference city", latlng: [52.52, 13.4], type: "worktrip", toPlace: "harbor", toLatlng: PLACES.harbor, repetitions: 6, caption: "Example Co. offsites" },
];

export const CONTACT: InfoContact = { label: "Website", text: "example.com/alex", href: "https://example.com/alex" };

const INFO: InfoItem[] = [
  {
    kind: "card",
    id: "hello",
    beat: "oldtown-sunset",
    at: [0.3, 1],
    kicker: "Thanks for visiting.",
    title: "Alex Example",
    // the closing profile card (ui/InfoLayer.tsx ProfileCard): optional cover image and photo (initials without
    // one), headline, place, detail rows (icon "work" | "school") and ctas[0] as the primary button (it carries the
    // LinkedIn mark when it links to linkedin.com); any further ctas sit underneath as plain links
    profile: {
      name: "Alex Example",
      role: "Software Engineer at Example Co.",
      place: "Example City",
      url: CONTACT.href,
      details: [
        { icon: "work", title: "Example Co.", sub: "Software Engineer · 2024 – Present" },
        { icon: "school", title: "Example University", sub: "B.S. Computer Science · 2017 – 2021" },
      ],
    },
    ctas: [{ label: "Visit my site", href: CONTACT.href, external: true }],
  },
];

/** The script in canonical PATH order (present -> past): the opening scene first. */
const BEATS: BeatScript[] = [
  { id: "harbor-street", block: "harbor", locale: "harbor", travel: 0, hold: 1.0, caption: { tier: "landing", title: "Software Engineer, Example Co.", lines: ["2024 – Present"] } },
  { id: "harbor-aerial", block: "harbor", locale: "harbor", travel: 1.2, hold: 1.0 },
  { id: "globe-harbor-quay", block: "globe", locale: "globe", travel: 1.3, hold: 1.1, globeMoment: true, globe: { spin: 0, turn: [0.05, 0.6] } },
  { id: "quay-street", block: "quay", locale: "quay", travel: 1.4, hold: 1.0, caption: { tier: "landing", kicker: "Before that", title: "Developer, Example Labs", lines: ["2021 – 2024"] } },
  { id: "quay-aerial", block: "quay", locale: "quay", travel: 1.2, hold: 1.0 },
  { id: "globe-quay-oldtown", block: "globe", locale: "globe", travel: 1.3, hold: 1.1, globeMoment: true, globe: { spin: 0, turn: [0.05, 0.6] } },
  { id: "oldtown-street", block: "oldtown", locale: "oldtown", travel: 1.4, hold: 1.1, caption: { tier: "landing", kicker: "Studies", title: "Example University", lines: ["2017 – 2021"] } },
  { id: "oldtown-sunset", block: "oldtown", locale: "oldtown", travel: 1.0, hold: 1.2 },
];

export const JOURNEY = {
  id: "example",
  person: {
    name: "Alex Example",
    story: {
      rewind: "A scroll through Alex Example's life, from now back to university",
      forward: "A scroll through Alex Example's life, from university to now",
    },
  },
  places: PLACES,
  locales: {
    harbor: { anchor: PLACES.harbor, label: "harbor (OSM area)" },
    quay: { anchor: PLACES.quay, label: "quay (OSM area)" },
    oldtown: { anchor: PLACES.oldtown, label: "oldtown (OSM area)" },
  },
  blocks: { harbor: "Harbor", globe: "Globe", quay: "Quay", oldtown: "Old town" },
  beats: BEATS,
  moments: MOMENTS,
  info: INFO,
  contact: CONTACT,
  trips: "data/example/vacations.json",
  credits: ["Trip photos: Wikimedia Commons contributors (CC0), credited on each photo"],
  // `/?at=<anchor>` deep links: e.g. /?at=studies opens the flight at the university beat
  anchors: { work: "harbor-street", labs: "quay-street", studies: "oldtown-street" },
  loading: { opening: "harbor", order: [{ place: "quay" }, { place: "oldtown" }], files: { quay: /data\/example\/quay-area\.json$/, oldtown: /data\/example\/oldtown-area\.json$/ } },
} satisfies JourneyConfig;
