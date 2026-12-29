export type Segment = {
  segment_id: string;
  start_ms: number;
  text: string;
  topic: string;
};
export type Meeting = {
  id: string;
  title: string;
  meeting_at: string;
  duration_ms: number;
  status: "ready" | "partial";
  segments: Segment[];
};
export interface Repository {
  list(
    workspace_id: string,
    filters: {
      query?: string;
      status?: Meeting["status"];
      from?: string;
      to?: string;
      cursor?: string;
    },
  ): Promise<{ items: Meeting[]; next_cursor: string | null }>;
}
export interface DraftStore {
  append(local_id: string, seq: number, chunk: Blob): Promise<void>;
}
export interface TusUpload {
  resume(
    upload_id: string,
    local_id: string,
  ): Promise<{ committed_bytes: number }>;
}
