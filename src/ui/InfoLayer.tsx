/**
 * Renders the INFO data layer over the flight: temporary cards (top right) and
 * a rolling credits column, both driven by scroll (reading order). DOM text,
 * written per frame without React re-renders.
 */
import { useEffect, useRef } from "react";
import { journey, timeline } from "../journey";
import { cardOpacity, creditRows, holdProgress, visibleInfo, type InfoCta, type InfoItem } from "../story/info";

export function InfoLayer() {
  const items = visibleInfo();
  const refs = useRef(new Map<string, HTMLElement>());
  const layer = useRef<HTMLDivElement>(null);
  // element / layer heights, cached by a ResizeObserver: the frame loop below only WRITES styles (it used to read
  // offsetHeight right after writing other cards' transforms: a forced synchronous layout every frame)
  const heights = useRef(new Map<Element, number>());
  useEffect(() => {
    const ro = new ResizeObserver((es) => {
      for (const e of es) heights.current.set(e.target, (e.target as HTMLElement).offsetHeight);
    });
    if (layer.current) ro.observe(layer.current);
    for (const el of refs.current.values()) ro.observe(el);
    return () => ro.disconnect();
  }, [items]);
  // where the sticky stage lets go (the credits footer scrolling in): cached, read on resize only
  const stickyEnd = useRef(Infinity);
  useEffect(() => {
    const flight = layer.current?.closest<HTMLElement>(".flight");
    if (!flight) return;
    const measure = () => {
      stickyEnd.current = flight.offsetTop + flight.offsetHeight - window.innerHeight;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(flight);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  useEffect(() => {
    const fn = (s: typeof journey.sample) => {
      // past the sticky end the stage scrolls up and a top-anchored card would slide under the site bar:
      // fade cards out over the first 96 px of the footer instead (the footer and the bar keep the exits)
      const leave = Math.max(0, Math.min(1, 1 - (window.scrollY - stickyEnd.current) / 96));
      for (const item of items) {
        const el = refs.current.get(item.id);
        if (!el) continue;
        const t = holdProgress(timeline, item.beat, s, journey.direction);
        if (item.kind === "card") {
          const o = cardOpacity(item, t) * leave;
          el.style.opacity = o.toFixed(3);
          // the ending card rises into place (a short, eased lift + settle); the others drift down 8 px
          if (item.profile) {
            const e = 1 - (1 - o) * (1 - o);
            el.style.transform = `translateY(${((1 - e) * 16).toFixed(1)}px) scale(${(0.985 + 0.015 * e).toFixed(4)})`;
          } else el.style.transform = `translateY(${((1 - o) * -8).toFixed(1)}px)`;
          el.style.visibility = o > 0 ? "visible" : "hidden";
        } else {
          const on = t > -0.05 && t < 1.05;
          el.style.visibility = on ? "visible" : "hidden";
          if (!on) continue;
          // roll from below the fold to above it across the hold
          const h = heights.current.get(el) ?? el.offsetHeight;
          const vh = (layer.current && heights.current.get(layer.current)) || window.innerHeight; // the HUD box (small viewport)
          const y = vh * 0.85 - Math.min(1, Math.max(0, t)) * (h + vh * 0.7);
          el.style.transform = `translateY(${y.toFixed(1)}px)`;
          el.style.opacity = Math.min(1, Math.min(t + 0.05, 1.05 - t) * 8).toFixed(3);
        }
      }
    };
    journey.listeners.add(fn);
    return () => void journey.listeners.delete(fn);
  }, [items]);

  const bind = (id: string) => (el: HTMLElement | null) => {
    if (el) refs.current.set(id, el);
    else refs.current.delete(id);
  };
  return (
    <div className="info-layer" ref={layer}>
      {items.map((item) => (item.kind === "card" ? <Card key={item.id} item={item} ref={bind(item.id)} /> : <Credits key={item.id} item={item} ref={bind(item.id)} />))}
    </div>
  );
}

function Card({ item, ref }: { item: Extract<InfoItem, { kind: "card" }>; ref: (el: HTMLElement | null) => void }) {
  if (item.profile)
    return (
      <aside ref={ref} className="info-card profile-card" style={{ opacity: 0, visibility: "hidden" }}>
        <ProfileCard item={item} />
      </aside>
    );
  return (
    <aside ref={ref} className={`info-card${item.draft ? " draft" : ""}`} style={{ opacity: 0, visibility: "hidden" }}>
      {item.kicker && <p className="kicker">{item.kicker}</p>}
      <h4>{item.title}</h4>
      {item.lines?.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
      {item.ctas && <CardCtas ctas={item.ctas} />}
      {item.caption && <p className="info-caption">{item.caption}</p>}
      {item.draft && <span className="draft-tag">draft copy</span>}
    </aside>
  );
}

/** The LinkedIn mark (the "in" bug), drawn inline: identifies the Connect button's destination. */
function LinkedInMark({ size = 18 }: { size?: number }) {
  return (
    <svg className="li-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect width="24" height="24" rx="4" fill="#0a66c2" />
      <path fill="#fff" d="M7.1 9.5h-2.6V19h2.6V9.5zM5.8 5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM19.5 13.6c0-2.6-1.4-4.3-3.6-4.3-1.3 0-2.2.7-2.6 1.4V9.5h-2.5V19h2.6v-4.9c0-1.3.6-2.2 1.7-2.2 1 0 1.6.8 1.6 2.2V19h2.8v-5.4z" />
    </svg>
  );
}

/** Neutral detail-row icons (no company / university logos: none are licensed for reuse). */
function DetailIcon({ kind }: { kind: "work" | "school" }) {
  return (
    <span className="pc-icon" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        {kind === "work" ? (
          <>
            <rect x="3" y="7" width="18" height="13" rx="2" />
            <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 12.5h18" />
          </>
        ) : (
          <>
            <path d="M2.5 9.5 12 5l9.5 4.5L12 14z" />
            <path d="M6.5 11.5v4.2c1.4 1.3 3.3 2 5.5 2s4.1-.7 5.5-2v-4.2M21.5 9.5v5" />
          </>
        )}
      </svg>
    </span>
  );
}

/**
 * The ending, a LinkedIn-style profile card (round 2; polished in round 3, the client Dec 14): a cover frame of the tour,
 * the round portrait overlapping it (initials if the photo isn't shipped), name in the serif, headline, place, the
 * current role and education rows (true facts only, as the site's timeline states them), the Connect button
 * (ctas[0], carrying the LinkedIn mark: no separate badge, no URL line) and the way back into the site.
 */
function ProfileCard({ item }: { item: Extract<InfoItem, { kind: "card" }> }) {
  const p = item.profile!;
  const [connect, ...rest] = item.ctas ?? [];
  const initials = p.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2);
  return (
    <>
      <div className="pc-banner" aria-hidden="true">
        {p.cover && <img src={p.cover} alt="" width={680} height={180} decoding="async" onError={(e) => ((e.currentTarget.style.display = "none"))} />}
      </div>
      <div className="pc-body">
        <div className="pc-photo">
          {p.photo ? <img src={p.photo} alt="" width={84} height={84} onError={(e) => ((e.currentTarget.style.display = "none"))} /> : null}
          <span aria-hidden="true">{initials}</span>
        </div>
        <h4>{p.name}</h4>
        <p className="pc-role">{p.role}</p>
        <p className="pc-place">{p.place}</p>
        {p.details && p.details.length > 0 && (
          <ul className="pc-details">
            {p.details.map((d) => (
              <li key={d.title}>
                <DetailIcon kind={d.icon} />
                <span>
                  <strong>{d.title}</strong>
                  <small>{d.sub}</small>
                </span>
              </li>
            ))}
          </ul>
        )}
        {connect && (
          <a className="pc-connect" href={connect.href} target="_blank" rel="noopener noreferrer" aria-label={`${connect.label} (opens in a new tab)`}>
            {/linkedin\.com\//i.test(connect.href) && <LinkedInMark size={18} />}
            {connect.label}
          </a>
        )}
        {rest.length > 0 && (
          <p className="pc-links">
            {rest.map((c) => (
              <a key={c.href} className="info-cta" href={c.href}>
                {c.label}
              </a>
            ))}
          </p>
        )}
        {item.kicker && <p className="pc-signoff">{item.kicker}</p>}
      </div>
    </>
  );
}

/** A card's calls to action (the ending's exits into the portfolio, #87). Plain links. */
export function CardCtas({ ctas }: { ctas: InfoCta[] }) {
  return (
    <p className="info-ctas">
      {ctas.map((c, i) => (
        <a
          key={c.href}
          className={`info-cta${i === 0 ? " primary" : ""}`}
          href={c.href}
          {...(c.external ? { target: "_blank", rel: "noopener noreferrer", "aria-label": `${c.label} (opens in a new tab)` } : {})}
        >
          {c.label}
          {c.external && <span aria-hidden="true"> ↗</span>}
        </a>
      ))}
    </p>
  );
}

function Credits({ item, ref }: { item: Extract<InfoItem, { kind: "credits" }>; ref: (el: HTMLElement | null) => void }) {
  return (
    <section ref={ref} className="info-credits" style={{ visibility: "hidden" }}>
      {item.heading && <h4>{item.heading}</h4>}
      <dl>
        {creditRows(item, journey.direction).map((r, i) => (
          <div key={i} className={r.draft ? "draft" : undefined}>
            <dt>{r.label}</dt>
            {r.detail && <dd>{r.detail}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Static rendering for reduced motion / no WebGL. */
export function StaticInfo({ beat }: { beat: string }) {
  const items = visibleInfo().filter((i) => i.beat === beat);
  if (!items.length) return null;
  return (
    <div className="static-info">
      {items.map((item) =>
        item.kind === "card" && item.profile ? (
          <div key={item.id} className="info-card static profile-card">
            <ProfileCard item={item} />
          </div>
        ) : item.kind === "card" ? (
          <div key={item.id} className={`info-card static${item.draft ? " draft" : ""}`}>
            {item.kicker && <p className="kicker">{item.kicker}</p>}
            <h4>{item.title}</h4>
            {item.lines?.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
            {item.ctas && <CardCtas ctas={item.ctas} />}
            {item.caption && <p className="info-caption">{item.caption}</p>}
            {item.draft && <span className="draft-tag">draft copy</span>}
          </div>
        ) : (
          <section key={item.id} className="info-credits static">
            {item.heading && <h4>{item.heading}</h4>}
            <dl>
              {creditRows(item, journey.direction).map((r, i) => (
                <div key={i}>
                  <dt>{r.label}</dt>
                  {r.detail && (
                    <dd>
                      {r.href ? (
                        <a href={r.href} rel="noopener" target="_blank">
                          {r.detail}
                        </a>
                      ) : (
                        r.detail
                      )}
                    </dd>
                  )}
                </div>
              ))}
            </dl>
          </section>
        ),
      )}
    </div>
  );
}
