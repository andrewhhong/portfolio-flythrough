/**
 * EXAMPLE journey (template): a fictional person, "Alex Example", with two procedural locales and one globe
 * hop. Everything here is fake and safe to publish. Copy this folder to src/packs/<you>/, replace the data,
 * then point src/pack/active.ts (+ scenes.tsx, builds.ts) at it. See docs/open-source/BUILD_A_PLACE.md.
 *
 * Content rules worth keeping (lessons from the original project): captions carry ROLES only (who / what),
 * never place-name call-outs; one contact link; no facts the person hasn't approved.
 */
import type { BeatScript, JourneyConfig } from "../../pack/types";
import type { InfoContact, InfoItem } from "../../story/info";
import type { LifeMoment } from "../../story/moments";
import type { LatLng } from "../../story/project";

/** Real-world anchors (lat, lng). The scenes are procedural, so any coordinates work; the globe turns to these. */
export const PLACES = {
  harbor: [38.7075, -9.1364], // "Example Harbor": a waterfront grid (procedural)
  campus: [59.3293, 18.0686], // "Example Campus": a quad of low brick halls (procedural)
} as const satisfies Record<string, LatLng>;

const MOMENTS: LifeMoment[] = [
  { id: "trip-north", place: "A northern trip", latlng: [64.9, -18.6], type: "vacation" },
  { id: "trip-south", place: "A southern trip", latlng: [-33.9, 18.4], type: "vacation", labelOffset: [-4, 4] },
  { id: "conference", place: "Conference city", latlng: [52.52, 13.4], type: "worktrip", toPlace: "Example Harbor", toLatlng: PLACES.harbor, repetitions: 6, caption: "Example Co. offsites" },
];

export const CONTACT: InfoContact = { label: "Website", text: "example.com/alex", href: "https://example.com/alex" };

const INFO: InfoItem[] = [
  {
    kind: "card",
    id: "hello",
    beat: "campus-sunset",
    at: [0.3, 1],
    kicker: "Thanks for visiting",
    title: "Say hello",
    caption: CONTACT.text,
    ctas: [{ label: "Visit my site", href: CONTACT.href, external: true }],
  },
];

/** The script in canonical PATH order (present -> past): the opening scene first. */
const BEATS: BeatScript[] = [
  { id: "harbor-street", block: "harbor", locale: "harbor", travel: 0, hold: 1.0, caption: { tier: "landing", title: "Software Engineer, Example Co.", lines: ["2024 – Present"] } },
  { id: "harbor-aerial", block: "harbor", locale: "harbor", travel: 1.2, hold: 1.0 },
  { id: "globe-harbor-campus", block: "globe", locale: "globe", travel: 1.3, hold: 1.1, globeMoment: true },
  { id: "campus-quad", block: "campus", locale: "campus", travel: 1.4, hold: 1.2, caption: { tier: "landing", kicker: "Studies", title: "Example University" } },
  { id: "campus-sunset", block: "campus", locale: "campus", travel: 0.8, hold: 1.2 },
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
    harbor: { anchor: PLACES.harbor, label: "Example Harbor (procedural)" },
    campus: { anchor: PLACES.campus, label: "Example Campus (procedural)" },
  },
  blocks: { harbor: "Example Harbor", globe: "Globe", campus: "Example Campus" },
  beats: BEATS,
  moments: MOMENTS,
  info: INFO,
  contact: CONTACT,
  credits: [],
  // `/?at=<anchor>` deep links: e.g. /?at=campus opens the flight at the campus beat
  anchors: { work: "harbor-street", campus: "campus-quad" },
  loading: { opening: "harbor", order: [{ place: "campus" }], files: {} },
} satisfies JourneyConfig;
