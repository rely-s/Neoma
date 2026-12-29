import { useEffect, useState, useCallback } from "react";
import { AudioLines, Play, Flag, ListChecks } from "lucide-react";
import type { Meeting, Segment } from "./contracts";
export const time = (ms: number) =>
  [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
export const date = (m: Meeting) =>
  new Date(m.meeting_at).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export function Wave() {
  return (
    <svg
      className="wave"
      viewBox="0 0 360 54"
      preserveAspectRatio="none"
      aria-hidden
    >
      {Array.from({ length: 90 }, (_, i) => {
        const h =
          2 +
          Math.abs(Math.sin(i * 0.19) * Math.cos(i * 3.5) * Math.sin(i * 1.6)) *
            24;
        return (
          <path
            key={i}
            stroke={i < 34 ? "#242620" : "#777B70"}
            strokeWidth="2.3"
            strokeLinecap="round"
            d={`M${i * 4 + 2} ${27 - Math.round(h)}v${2 * Math.round(h)}`}
          />
        );
      })}
    </svg>
  );
}
export function Review({
  meeting: m,
  compact = false,
}: {
  meeting: Meeting;
  compact?: boolean;
}) {
  const [tab, set] = useState(0),
    [active, mark] = useState(""),
    [q, search] = useState(""),
    [approved, approve] = useState(false);
  const filtered = m.segments.filter((s) =>
    s.text.toLowerCase().includes(q.toLowerCase()),
  );
  const jump = useCallback(
    (s: Segment) => {
      mark(s.segment_id);
      set(!compact && matchMedia("(min-width:1100px)").matches ? 0 : 1);
      search("");
      requestAnimationFrame(() => {
        for (const prefix of ["desk", ""]) {
          const el = document.getElementById(prefix + s.segment_id);
          if (el?.offsetWidth) el.focus();
        }
      });
    },
    [compact],
  );
  const transcript = (prefix: string) => (
    <div className="trans">
      {!compact && (
        <input
          placeholder="Cari dalam transkrip"
          aria-label="Cari dalam transkrip"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {filtered.map((s) => (
        <p
          key={s.segment_id}
          id={prefix + s.segment_id}
          tabIndex={-1}
          className={active === s.segment_id ? "highlight" : ""}
        >
          <small>{time(s.start_ms)}</small> {s.text}
        </p>
      ))}
      {!filtered.length && <p>Tidak ada kutipan.</p>}
    </div>
  );
  useEffect(() => {
    const wide = matchMedia("(min-width:1100px)");
    const resize = () => {
      if (!compact && wide.matches)
        set((current) => (current === 1 ? 0 : current));
    };
    wide.addEventListener("change", resize);
    const key = location.hash.slice(5);
    const source = m.segments.find((s) => s.segment_id === key);
    if (source) requestAnimationFrame(() => jump(source));
    return () => wide.removeEventListener("change", resize);
  }, [m, jump, compact]);
  return (
    <div className={compact ? "preview" : "detail"}>
      <div className="row between">
        <small className="row">
          <AudioLines /> {compact ? "Demo" : "Demo · Cuplikan transkrip"}
        </small>
        <small>{date(m)}</small>
      </div>
      {compact ? <h2>{m.title}</h2> : <h1>{m.title}</h1>}
      <div className="player row">
        <button aria-label="Putar (audio tidak tersedia)" disabled>
          <Play fill="currentColor" />
        </button>
        <Wave />
        <small>{time(m.duration_ms)}</small>
      </div>
      <small>Gelombang contoh · Tanpa audio</small>
      <div className="split">
        <section>
          <h2>Transkrip</h2>
          {transcript("desk")}
        </section>
        <div>
          <div className="tabs" role="tablist" aria-label="Tinjauan rapat">
            {["Ringkasan", "Transkrip", "Topik"].map((t, i) => (
              <button
                key={t}
                role="tab"
                id={"tab" + i}
                aria-controls="review-panel"
                aria-selected={tab === i}
                tabIndex={tab === i ? 0 : -1}
                onKeyDown={(e) => {
                  if (
                    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
                  )
                    return;
                  e.preventDefault();
                  const buttons = Array.from(
                    e.currentTarget.parentElement!.querySelectorAll("button"),
                  ).filter((b) => b.offsetWidth);
                  const next =
                    e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? buttons.length - 1
                        : (buttons.indexOf(e.currentTarget) +
                            (e.key === "ArrowRight" ? 1 : -1) +
                            buttons.length) %
                          buttons.length;
                  buttons[next].click();
                  buttons[next].focus();
                }}
                onClick={() => set(i)}
              >
                {t}
              </button>
            ))}
          </div>
          <div id="review-panel" role="tabpanel" aria-labelledby={"tab" + tab}>
            {tab === 1 && (
              <div className="mobileTranscript">{transcript("")}</div>
            )}
            {tab !== 1 && (
              <>
                {tab === 2 && m.status === "partial" ? (
                  <p>Belum cukup data untuk menemukan topik.</p>
                ) : (
                  m.segments.slice(0, tab === 0 ? 2 : 3).map((s, i) => (
                    <div className="evidence" key={s.segment_id}>
                      <strong>
                        {i === 0 ? <Flag /> : <ListChecks />}
                        {tab === 2
                          ? s.topic
                          : i
                            ? "Tindak lanjut"
                            : "Keputusan"}
                      </strong>
                      <button
                        onClick={() => jump(s)}
                        aria-label={"Sumber " + time(s.start_ms)}
                      >
                        <span>{time(s.start_ms)}</span>
                      </button>
                      <p>{s.text}</p>
                    </div>
                  ))
                )}
                {tab === 0 && (
                  <div className="row between">
                    <small>
                      {approved
                        ? "Ditinjau · sesi ini"
                        : "Draf AI · Belum ditinjau"}
                    </small>
                    {!compact && (
                      <button
                        className="btn"
                        onClick={() => approve(!approved)}
                      >
                        {approved ? "Buka kembali" : "Tandai ditinjau"}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
