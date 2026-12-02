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
  useEffect(() => {
    const fn = (s: typeof journey.sample) => {
      for (const item of items) {
        const el = refs.current.get(item.id);
        if (!el) continue;
        const t = holdProgress(timeline, item.beat, s, journey.direction);
        if (item.kind === "card") {
          const o = cardOpacity(item, t);
          el.style.opacity = o.toFixed(3);
          el.style.transform = `translateY(${((1 - o) * -8).toFixed(1)}px)`;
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
        item.kind === "card" ? (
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
