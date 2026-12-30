import { useEffectEvent, useEffect, useRef, useState } from "react";
import { time } from "../review";
import { Pause, Play } from "lucide-react";
import { origin, type Session } from "./api";
import { type LocalStore, type Draft } from "./store";

type Props = {
  duration: number;
  session: Session;
  mid?: string;
  local?: { db: LocalStore; draft: Draft };
};

export default function Playback({ session, mid, local, duration }: Props) {
  const [peaks, draw] = useState<number[]>([]);
  const [position, seek] = useState(0);
  const [paused, pause] = useState(true);
  async function waveform(blob: Blob, signal: AbortSignal) {
    if (
      duration > 600000 ||
      blob.size > 20000000 ||
      signal.aborted ||
      !window.OfflineAudioContext
    )
      return;
    const ctx = new OfflineAudioContext(1, 1, 16000);
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (signal.aborted) return;
    const samples = buffer.getChannelData(0);
    const bins = Array.from({ length: 96 }, (_, i) => {
      let peak = 0;
      for (
        let j = Math.floor((i * samples.length) / 96);
        j < Math.floor(((i + 1) * samples.length) / 96);
        j++
      )
        peak = Math.max(peak, Math.abs(samples[j]));
      return peak;
    });
    const max = Math.max(0.001, ...bins);
    draw(bins.map((n) => n / max));
  }
  const preview = useEffectEvent(async (signal: AbortSignal) => {
    if (local && duration <= 600000 && local.draft.bytes <= 20000000)
      await waveform(await local.db.read(local.draft), signal);
  });
  const localId = local?.draft.local_id;
  useEffect(() => {
    if (!localId) return;
    const controller = new AbortController();
    const frame = requestAnimationFrame(() => {
      void preview(controller.signal).catch(() => {});
    });
    return () => {
      cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [localId]);
  const player = useRef<HTMLAudioElement>(null);
  const attempt = useRef<AbortController | null>(null);
  const [phase, set] = useState<
    "idle" | "loading" | "playing" | "ended" | "error"
  >("idle");
  const [message, say] = useState("");
  useEffect(() => {
    const audio = player.current;
    return () => {
      attempt.current?.abort();
      if (!audio) return;
      audio.pause();
      if (audio.src) URL.revokeObjectURL(audio.src);
      audio.removeAttribute("src");
      audio.load();
    };
  }, []);
  async function play(server = false) {
    const audio = player.current;
    if (!audio) return;
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    const signal = controller.signal;
    set("loading");
    say(
      server ? "Menyiapkan audio dari server lokal..." : "Membuka rekaman...",
    );
    audio.pause();
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.removeAttribute("src");
    audio.load();
    function failed(reason: string) {
      if (signal.aborted) return;
      controller.abort();
      if (!server && mid && navigator.onLine) {
        void play(true);
        return;
      }
      say(reason);
      set("error");
    }
    try {
      let blob: Blob;
      if (server && mid) {
        const r = await fetch(
          origin +
            "/workspaces/" +
            session.workspace_id +
            "/meetings/" +
            mid +
            "/playback",
          {
            headers: { Authorization: "Bearer " + session.access_token },
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
          },
        );
        if (!r.ok) {
          failed(
            r.status === 401
              ? "Sesi berakhir. Masuk kembali."
              : r.status === 404
                ? "Audio tidak tersedia. Periksa arsip atau mulai ulang API lokal."
                : r.status === 415
                  ? "Server tidak dapat membaca format audio ini."
                  : "Server lokal sedang sibuk. Coba lagi.",
          );
          return;
        }
        blob = await r.blob();
      } else if (local) {
        const raw = await local.db.read(local.draft);
        blob = raw.slice(0, raw.size, raw.type.split(";")[0]);
      } else return;
      if (signal.aborted) return;
      audio.addEventListener(
        "error",
        () =>
          failed(
            "Browser tidak dapat memutar format ini. Coba buka di Edge atau Chrome.",
          ),
        { signal, once: true },
      );
      audio.src = URL.createObjectURL(blob);
      set("playing");
      say("");
      await audio.play();
      if (!peaks.length && server) void waveform(blob, signal).catch(() => {});
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        say("Tekan putar pada kontrol audio untuk mulai.");
      } else if (!(err instanceof DOMException && err.name === "AbortError")) {
        failed(
          server
            ? "Tidak dapat memuat audio. Periksa koneksi ke server lokal."
            : "Salinan perangkat tidak dapat dibaca. Periksa koneksi atau ekspor salinannya.",
        );
      }
    }
  }
  return (
    <>
      <div className="live-player">
        <button
          className="live-play"
          disabled={phase === "loading" || local?.draft.bytes === 0}
          aria-label={
            phase === "ended"
              ? "Putar ulang"
              : phase === "error"
                ? "Coba putar lagi"
                : paused
                  ? "Putar"
                  : "Jeda audio"
          }
          onClick={() => {
            const audio = player.current;
            if (!audio || phase !== "playing") {
              void play(!local);
              return;
            }
            if (!audio.paused) audio.pause();
            else void audio.play().catch(() => say("Coba putar lagi."));
          }}
        >
          {paused ? (
            <Play size={18} fill="currentColor" />
          ) : (
            <Pause size={18} />
          )}
        </button>
        <div className="live-wave">
          <svg
            aria-hidden="true"
            viewBox="0 0 384 44"
            preserveAspectRatio="none"
          >
            {peaks.length ? (
              peaks.map((n, i) => (
                <rect
                  key={i}
                  x={i * 4}
                  width="2.5"
                  rx="1"
                  y={21 - 20 * n}
                  height={2 + 40 * n}
                  fill={
                    (i * duration) / 96 < position
                      ? "var(--foreground)"
                      : "var(--control-border)"
                  }
                />
              ))
            ) : (
              <>
                <rect y="21" width="384" height="2" fill="var(--brand-linen)" />
                <rect
                  y="20"
                  width={(384 * position) / Math.max(duration, 1)}
                  height="4"
                  fill="currentColor"
                />
              </>
            )}
          </svg>
          <input
            type="range"
            aria-label="Posisi audio"
            min={0}
            max={duration}
            step={100}
            value={Math.min(position, duration)}
            disabled={phase !== "playing"}
            onChange={(e) => {
              if (player.current)
                player.current.currentTime = Number(e.target.value) / 1000;
            }}
          />
        </div>
        <small>{time(phase === "playing" ? position : duration)}</small>
      </div>
      <audio
        ref={player}
        hidden
        onPlay={() => pause(false)}
        onPause={() => pause(true)}
        onTimeUpdate={(e) =>
          seek(Math.round(e.currentTarget.currentTime * 1000))
        }
        aria-label="Putar rekaman"
        onEnded={() => {
          say("");
          set("ended");
        }}
      />
      {message && (
        <span role={phase === "error" ? "alert" : "status"}>{message}</span>
      )}
    </>
  );
}
