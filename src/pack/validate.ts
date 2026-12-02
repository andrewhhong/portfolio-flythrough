/**
 * Structural checks for a journey pack (engine). Returns human-readable problems (empty = OK). Run by each
 * pack's test (src/packs/<name>/*.test.ts) so a typo in the data fails CI instead of the flight.
 */
import type { JourneyPack } from "./types";

const finite = (v: readonly number[]) => v.every(Number.isFinite);
const okLatLng = (ll: readonly number[]) => ll.length === 2 && finite(ll) && Math.abs(ll[0]) <= 90 && Math.abs(ll[1]) <= 180;

export function validateJourney(pack: JourneyPack): string[] {
  const p: string[] = [];
  const { config: c, beats } = pack;
  const locales = new Set(Object.keys(c.locales));
  const ids = new Set<string>();
  if (!c.person?.name) p.push("person.name is empty");
  for (const [k, ll] of Object.entries(c.places)) if (!okLatLng(ll)) p.push(`places.${k}: not a [lat, lng]`);
  for (const [k, l] of Object.entries(c.locales)) if (!okLatLng(l.anchor)) p.push(`locales.${k}.anchor: not a [lat, lng]`);
  if (!beats.length) p.push("no beats");
  beats.forEach((b, i) => {
    const at = `beat ${i} (${b.id})`;
    if (ids.has(b.id)) p.push(`${at}: duplicate id`);
    ids.add(b.id);
    if (b.locale !== "globe" && !locales.has(b.locale)) p.push(`${at}: unknown locale "${b.locale}"`);
    if (!(b.block in c.blocks)) p.push(`${at}: block "${b.block}" has no label in config.blocks`);
    if (i === 0 && b.locale === "globe") p.push(`${at}: the opening beat must be in a locale, not on the globe`);
    if (i === 0 && b.travel !== 0) p.push(`${at}: the first beat's travel must be 0`);
    if (i > 0 && !(b.travel > 0)) p.push(`${at}: travel must be > 0`);
    if (!(b.hold > 0)) p.push(`${at}: hold must be > 0`);
    if (!b.keys || b.keys.length < 2) p.push(`${at}: needs >= 2 camera keys`);
    for (const k of [...(b.keys ?? []), ...(b.via ?? [])]) if (!finite(k.pos) || !finite(k.look) || (k.fov != null && !(k.fov > 5 && k.fov < 120))) p.push(`${at}: bad camera key`);
    if (b.locale === "globe" && i > 0 && i < beats.length - 1) {
      const prev = beats.slice(0, i).reverse().find((x) => x.locale !== "globe"), next = beats.slice(i + 1).find((x) => x.locale !== "globe");
      if (!prev || !next) p.push(`${at}: a globe hop needs a locale before and after it`);
    }
    const cap = b.caption;
    if (cap && (cap.title?.length ?? 0) > 70) p.push(`${at}: caption title over 70 characters`);
  });
  const globeMomentBeats = new Set(beats.filter((b) => b.globeMoment).map((b) => b.id));
  for (const m of c.moments) {
    if (!okLatLng(m.latlng) || (m.toLatlng && !okLatLng(m.toLatlng))) p.push(`moment ${m.id}: bad lat/lng`);
    for (const id of m.at ?? []) if (!globeMomentBeats.has(id)) p.push(`moment ${m.id}: at "${id}" is not a globeMoment beat`);
  }
  for (const item of c.info) if (!ids.has(item.beat)) p.push(`info ${item.id}: unknown beat "${item.beat}"`);
  if (beats[0] && beats[0].locale !== c.loading.opening) p.push(`loading.opening "${c.loading.opening}" is not the first beat's locale "${beats[0].locale}"`);
  const ordered = new Set([c.loading.opening, ...c.loading.order.map((o) => o.place)]);
  for (const l of locales) if (!ordered.has(l)) p.push(`locale "${l}" is missing from loading.opening / loading.order`);
  for (const o of c.loading.order) if (!locales.has(o.place)) p.push(`loading.order: unknown locale "${o.place}"`);
  if (!/^https:\/\//.test(c.contact.href)) p.push("contact.href must be an https URL");
  return p;
}
