"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="prose">
      <h1>Tampilan gagal dimuat</h1>
      <button className="btn" onClick={reset}>
        Coba lagi
      </button>
    </main>
  );
}
