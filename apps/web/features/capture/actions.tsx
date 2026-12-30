import { useState } from "react";
import { origin, type Session } from "./api";
import { time } from "../review";

type Task = {
  id: string | null;
  summary_id: string;
  summary_version: number;
  item_no: number;
  version: number;
  meeting_id: string;
  title: string;
  status: string | null;
  owner: string | null;
  due_date: string | null;
  sources: string[];
};
type Source = { segment_id: string; text: string; start_ms: number };

export default function Actions({ session }: { session: Session }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [sources, show] = useState<Source[]>([]);
  const [msg, say] = useState("");
  const [busy, work] = useState(false);
  const base = origin + "/workspaces/" + session.workspace_id;
  async function request(path: string, method = "GET", data?: object) {
    const r = await fetch(base + path, {
      method,
      body: data ? JSON.stringify(data) : undefined,
      headers: {
        Authorization: "Bearer " + session.access_token,
        ...(data ? { "Content-Type": "application/json" } : {}),
      },
      redirect: "error",
      cache: "no-store",
    });
    if (!r.ok) throw Error();
    return r.json();
  }
  async function load(task?: Task, form?: FormData) {
    work(true);
    say("");
    show([]);
    try {
      if (task && form) {
        const data = {
          version: task.version,
          status: form.get("status"),
          owner: String(form.get("owner")).trim() || null,
          due_date: form.get("due") || null,
        };
        if (task.id) await request("/actions/" + task.id, "PATCH", data);
        else
          await request("/actions", "POST", {
            ...data,
            summary_id: task.summary_id,
            summary_version: task.summary_version,
            item_no: task.item_no,
          });
      }
      const rows: Task[] = await request("/actions");
      setTasks(rows);
      if (!rows.length)
        say(
          "Belum ada tugas. Tandai butir catatan sebagai Tugas lalu setujui catatan.",
        );
      else if (task) say("Tugas tersimpan.");
    } catch {
      say("Data tidak tersedia atau sudah berubah. Muat ulang daftar tugas.");
    } finally {
      work(false);
    }
  }
  return (
    <details
      id="tasks"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>Tindak lanjut rapat</summary>
      <button className="btn" disabled={busy} onClick={() => load()}>
        Muat ulang tugas
      </button>
      <p role="status">{msg}</p>
      {tasks.map((t) => (
        <form
          key={t.summary_id + ":" + t.item_no + ":" + t.version}
          onSubmit={(e) => {
            e.preventDefault();
            void load(t, new FormData(e.currentTarget));
          }}
        >
          <fieldset disabled={busy} className="task-fields">
            <legend>{t.title}</legend>
            <label>
              Penanggung jawab
              <input
                name="owner"
                maxLength={100}
                defaultValue={t.owner ?? ""}
              />
            </label>
            <label>
              Tenggat
              <input type="date" name="due" defaultValue={t.due_date ?? ""} />
            </label>
            <label>
              Status tugas
              <select name="status" required defaultValue={t.status ?? ""}>
                <option value="" disabled>
                  Pilih status
                </option>
                <option value="todo">Belum mulai</option>
                <option value="in_progress">Dikerjakan</option>
                <option value="done">Selesai</option>
                <option value="dismissed">Dikesampingkan</option>
              </select>
            </label>
            <div className="row flex-wrap">
              <button
                className="btn"
                type="button"
                onClick={async () => {
                  work(true);
                  say("");
                  try {
                    const data = await request(
                      "/meetings/" + t.meeting_id + "/transcript",
                    );
                    show(
                      data.segments.filter((s: Source) =>
                        t.sources.includes(s.segment_id),
                      ),
                    );
                  } catch {
                    say("Sumber tidak tersedia.");
                  } finally {
                    work(false);
                  }
                }}
              >
                Lihat bukti
              </button>
              <button className="btn primary">Simpan tugas</button>
            </div>
            {sources
              .filter((s) => t.sources.includes(s.segment_id))
              .map((s) => (
                <p key={s.segment_id}>
                  {time(s.start_ms)} · {s.text}
                </p>
              ))}
          </fieldset>
        </form>
      ))}
    </details>
  );
}
