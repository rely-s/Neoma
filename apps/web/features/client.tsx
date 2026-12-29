"use client";
import { useEffect, useState } from "react";
export default function Client() {
  const [offline, set] = useState(false);
  useEffect(() => {
    if ("serviceWorker" in navigator)
      navigator.serviceWorker
        .register("/sw.js")
        .catch(() => console.warn("Mode offline tidak tersedia"));
    const update = () => set(!navigator.onLine);
    update();
    addEventListener("online", update);
    addEventListener("offline", update);
    return () => {
      removeEventListener("online", update);
      removeEventListener("offline", update);
    };
  }, []);
  return (
    <>
      <a href="#main" className="skip">
        Ke konten
      </a>
      {offline && (
        <div role="status">Offline • Sinkronisasi tidak tersedia</div>
      )}
    </>
  );
}
