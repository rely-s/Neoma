import { LocalStore, limit, maxMs } from "./store";
export const supported = () =>
  typeof MediaRecorder !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function" &&
  ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((m) =>
    MediaRecorder.isTypeSupported(m),
  );
export async function capture(
  db: LocalStore,
  at: string,
  retention: 30 | 90,
  canvas: HTMLCanvasElement,
  onTick: (ms: number) => void,
  onFinish: (id: string, message: string) => void,
) {
  const mime = supported();
  if (!mime) throw Error("unsupported");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let context: AudioContext | undefined;
  try {
    const recorder = new MediaRecorder(stream, { mimeType: mime });
    const draft = await db.create(
      mime,
      mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm",
      "record",
      at,
      retention,
    );
    const id = draft.local_id;
    let elapsed = 0,
      started = performance.now(),
      failed = false,
      stopping = false,
      bytes = 0,
      animation = 0;
    let writes = Promise.resolve();
    const clock = () =>
      Math.round(
        elapsed +
          (recorder.state === "recording" ? performance.now() - started : 0),
      );
    const stop = (interrupted = false) => {
      if (stopping) return;
      stopping = true;
      failed ||= interrupted;
      elapsed = clock();
      if (recorder.state !== "inactive") recorder.stop();
    };
    const enqueue = (fn: () => Promise<unknown>) => {
      writes = writes
        .then(async () => {
          if (!failed || stopping) await fn();
        })
        .catch(() => {
          failed = true;
          stop(true);
        });
    };
    let lost = false;
    recorder.ondataavailable = (e) => {
      if (!e.data.size) return;
      bytes += e.data.size;
      const duration = clock();
      enqueue(async () => {
        if (lost) return;
        try {
          await db.append(id, e.data, duration);
        } catch (err) {
          lost = true;
          throw err;
        }
      });
      if (bytes >= limit) stop(true);
    };
    recorder.onerror = () => stop(true);
    stream.getTracks().forEach((track) => (track.onended = () => stop(true)));
    const hidden = () => {
      if (document.hidden && recorder.state === "recording") stop(true);
    };
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const interrupt = () => stop(true);
    recorder.onstop = async () => {
      clearInterval(interval);
      cancelAnimationFrame(animation);
      stream.getTracks().forEach((t) => t.stop());
      void context?.close();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", interrupt);
      await writes;
      try {
        await db.drafts.update(id, {
          state: failed || !bytes ? "interrupted" : "waiting_network",
          duration_ms: elapsed,
        });
      } catch {
        failed = true;
      }
      window.removeEventListener("beforeunload", leave);
      onFinish(
        id,
        failed || !bytes
          ? "Rekaman terputus atau ruang habis. Ekspor bagian yang tersedia dan periksa hasilnya."
          : "",
      );
    };
    if (document.hidden) throw Error("hidden");
    started = performance.now();
    recorder.start(3000);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", interrupt);
    window.addEventListener("beforeunload", leave);
    const interval = setInterval(() => {
      const ms = clock();
      onTick(ms);
      if (ms >= maxMs) stop();
    }, 200);
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(512);
      const pen = canvas.getContext("2d")!;
      const draw = () => {
        analyser.getByteTimeDomainData(samples);
        pen.clearRect(0, 0, 512, 96);
        pen.beginPath();
        pen.strokeStyle = "#242620";
        pen.lineWidth = 2;
        samples.forEach((v, i) =>
          pen.lineTo(
            i,
            recorder.state === "paused" ? 48 : 48 + (v - 128) * 0.75,
          ),
        );
        pen.stroke();
        animation = requestAnimationFrame(draw);
      };
      draw();
    } catch {
      canvas.hidden = true;
    }
    return {
      stop,
      pause() {
        if (stopping) return;
        elapsed = clock();
        recorder.pause();
        recorder.requestData();
        enqueue(() => db.drafts.update(id, { state: "paused" }));
      },
      resume() {
        if (stopping) return;
        started = performance.now();
        recorder.resume();
        enqueue(() => db.drafts.update(id, { state: "recording" }));
      },
    };
  } catch (error) {
    stream.getTracks().forEach((t) => t.stop());
    void context?.close();
    throw error;
  }
}
