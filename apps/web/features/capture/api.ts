import { type Draft, type LocalStore } from "./store";
export type Session = {
  user_id: string;
  workspace_id: string;
  access_token: string;
  expires_at: number;
};
export const origin = "http://127.0.0.1:8011/api/v1";
export async function login(password: string): Promise<Session> {
  const auth = btoa(
    Array.from(new TextEncoder().encode("pilot:" + password), (b) =>
      String.fromCharCode(b),
    ).join(""),
  );
  const r = await fetch(origin + "/me", {
    headers: { Authorization: "Basic " + auth },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
export async function send(
  d: Draft,
  db: LocalStore,
  session: Session,
  onChange: () => Promise<void>,
) {
  const key = d.local_id;
  const scope = origin + "/workspaces/" + session.workspace_id;
  async function request(
    path: string,
    method: string,
    data?: object,
    offset?: number,
  ) {
    const r = await fetch(scope + path, {
      method,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(60000),
      headers: {
        Authorization: "Bearer " + session.access_token,
        ...(offset !== undefined
          ? {
              "Upload-Offset": String(offset),
              "Content-Type": "application/offset+octet-stream",
            }
          : data
            ? { "Content-Type": "application/json", "Idempotency-Key": key }
            : {}),
        "Tus-Resumable": "1.0.0",
      },
      body:
        data instanceof Blob ? data : data ? JSON.stringify(data) : undefined,
    });
    if (!r.ok) throw Error(String(r.status));
    return r;
  }
  async function save(changes: Partial<Draft>) {
    await db.drafts.update(key, changes);
    await onChange();
  }
  const file = await db.read(d);
  await save({ state: "uploading" });
  const consent_id =
    d.consent_id ??
    (
      await (
        await request("/consents", "POST", {
          notice_version: d.consent_notice_version,
          retention_days: d.retention_days,
          source: d.source,
          attested: true,
          attested_at: d.consent_attested_at,
          provider_opt_in: false,
          research_opt_in: false,
        })
      ).json()
    ).id;
  await save({ consent_id });
  const mid =
    d.server_meeting_id ??
    (
      await (
        await request("/meetings", "POST", {
          title: "Rapat " + d.created_at,
          meeting_at: d.created_at,
          consent_id,
          client_idempotency_key: key,
        })
      ).json()
    ).id;
  await save({ server_meeting_id: mid });
  const base = "/meetings/" + mid + "/uploads";
  const uid =
    d.upload_id ??
    (
      await (
        await request(base, "POST", {
          declared_bytes: file.size,
          mime: d.mime,
          filename: key + "." + d.ext,
        })
      ).json()
    ).upload_id;
  await save({ upload_id: uid });
  const path = base + "/" + uid;
  const head = await request(path, "HEAD");
  if (
    !head.headers.has("Upload-Offset") ||
    Number(head.headers.get("Upload-Length")) !== file.size
  )
    throw Error("offset");
  let n = Number(head.headers.get("Upload-Offset"));
  if (!Number.isSafeInteger(n) || n < 0 || n > file.size) throw Error("offset");
  await save({ committed_bytes: n });
  while (n < file.size) {
    const part = file.slice(n, n + 1024 * 1024);
    const r = await request(path, "PATCH", part, n);
    if (Number(r.headers.get("Upload-Offset")) !== n + part.size)
      throw Error("offset");
    n += part.size;
    await save({ committed_bytes: n });
  }
  const receipt = await (await request(path + "/complete", "POST", {})).json();
  if (
    receipt.bytes !== file.size ||
    receipt.upload_id !== uid ||
    !receipt.verified
  )
    throw Error("receipt");
  await save({ state: "uploaded", expires_at: receipt.expires_at });
}
