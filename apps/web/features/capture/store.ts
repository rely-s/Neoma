import Dexie, { type Table } from "dexie";
export const limit = 104857600;
export const maxMs = 7200000;
export const notice = "pilot-3";
export type Draft = {
  local_id: string;
  owner_id: string;
  workspace_id: string;
  source: "record" | "upload";
  consent_notice_version: string;
  retention_days?: 30 | 90;
  expires_at?: string;
  consent_attested_at: string;
  state:
    | "recording"
    | "paused"
    | "local_ready"
    | "interrupted"
    | "uploading"
    | "uploaded"
    | "waiting_network"
    | "retryable_error";
  mime: string;
  ext: string;
  created_at: string;
  duration_ms: number;
  committed_seq: number;
  bytes: number;
  server_meeting_id?: string;
  server_deleted?: boolean;
  consent_id?: string;
  upload_id?: string;
  committed_bytes: number;
};
type Chunk = { draft_id: string; seq: number; blob: Blob };
export class LocalStore extends Dexie {
  drafts!: Table<Draft, string>;
  chunks!: Table<Chunk, [string, number]>;
  constructor(
    readonly owner: string,
    readonly workspace: string,
  ) {
    super("neoma-" + owner + "-" + workspace);
    this.version(1).stores({
      drafts: "local_id,created_at",
      chunks: "[draft_id+seq],draft_id",
    });
  }
  async create(
    mime: string,
    ext: string,
    source: Draft["source"],
    at: string,
    retention_days: 30 | 90,
  ) {
    const d: Draft = {
      owner_id: this.owner,
      workspace_id: this.workspace,
      local_id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      consent_attested_at: at,
      consent_notice_version: notice,
      retention_days,
      source,
      mime,
      ext,
      state: "recording",
      bytes: 0,
      committed_seq: -1,
      committed_bytes: 0,
      duration_ms: 0,
    };
    await this.drafts.add(d);
    return d;
  }
  async append(id: string, blob: Blob, duration_ms: number) {
    await this.transaction("rw", this.drafts, this.chunks, async () => {
      const d = await this.drafts.get(id);
      if (!d || d.bytes + blob.size > limit) throw Error("size");
      const seq = d.committed_seq + 1;
      await this.chunks.add({ draft_id: id, seq, blob });
      await this.drafts.update(id, {
        bytes: d.bytes + blob.size,
        committed_seq: seq,
        duration_ms,
      });
    });
  }
  async read(d: Draft) {
    const chunks = await this.chunks
      .where("draft_id")
      .equals(d.local_id)
      .sortBy("seq");
    const file = new Blob(
      chunks.map((c) => c.blob),
      { type: d.mime },
    );
    if (
      !file.size ||
      file.size !== d.bytes ||
      chunks.some((c, i) => c.seq !== i)
    )
      throw Error("incomplete");
    return file;
  }
  async remove(id: string) {
    await this.transaction("rw", this.chunks, this.drafts, async () => {
      await this.chunks.where("draft_id").equals(id).delete();
      await this.drafts.delete(id);
    });
  }
  async recover() {
    await this.drafts.toCollection().modify((d) => {
      if (["recording", "paused"].includes(d.state)) d.state = "interrupted";
      if (d.state === "uploading")
        d.state =
          d.source === "record" && d.consent_notice_version === notice
            ? "waiting_network"
            : "retryable_error";
    });
  }
}
