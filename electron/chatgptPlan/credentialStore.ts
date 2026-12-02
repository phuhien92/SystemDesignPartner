import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export type StoredCredentials = {
  email?: string;
  issuer: string;
  subject: string;
  client_id: string;
  ext_agent_host_id: string;
  id_token: string;
  access_token: string;
  refresh_token: string;
  token_type: string;
  scopes: string[];
  /** Epoch milliseconds when the access token stops being valid. */
  expires_at: number;
  saved_at: string;
};

export type StoredRegistration = {
  clientId: string;
  subject: string;
  email?: string;
  /** The last sign-in lacked plan permission, so the next one must show the consent screen. */
  needsConsent?: boolean;
};

export type StoredState = {
  version: 1;
  /** Opaque per-installation id, created before the first sign-in and kept after sign-out. */
  hostId: string;
  /** Account-to-client mapping kept after sign-out so later sign-ins reuse the issued client. */
  registration?: StoredRegistration;
  credentials?: StoredCredentials;
  noticeAcknowledged: boolean;
};

// Lives in the main process only: the renderer gets status and model output, never tokens.
export class CredentialStore {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  load(): Promise<StoredState> {
    return this.enqueue(() => this.readOrCreate());
  }

  update(change: (state: StoredState) => StoredState): Promise<StoredState> {
    return this.enqueue(async () => {
      const next = change(await this.readOrCreate());
      await this.save(next);
      return next;
    });
  }

  // Reads and writes share one queue so the first-run host id is created exactly once.
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(job);
    this.writeQueue = run.catch(() => undefined);
    return run;
  }

  private async readOrCreate(): Promise<StoredState> {
    let existing: Partial<StoredState> = {};
    try {
      existing = JSON.parse(await readFile(this.filePath, "utf8")) as Partial<StoredState>;
    } catch {
      existing = {};
    }
    if (existing.hostId) {
      return { ...existing, version: 1, hostId: existing.hostId, noticeAcknowledged: Boolean(existing.noticeAcknowledged) };
    }
    const created: StoredState = {
      version: 1,
      hostId: `urn:uuid:${randomUUID()}`,
      noticeAcknowledged: false,
      registration: existing.registration,
      credentials: existing.credentials,
    };
    await this.save(created);
    return created;
  }

  private async save(state: StoredState): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, this.filePath);
  }
}
