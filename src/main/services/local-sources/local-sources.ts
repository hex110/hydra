import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { db, downloadSourcesSublevel, levelKeys } from "@main/level";
import { logger } from "@main/services/logger";
import { SystemPath } from "@main/services/system-path";
import { getSourceSession } from "./source-session";
import { verifySourceInBrowser } from "./source-verification";
import { refreshByHost } from "./refresh-by-host";
import { AnkerGamesCatalogue } from "@main/services/ankergames/catalogue";
import {
  buildSourceIndex,
  parseSourceDocument,
  sourceMatchKey,
  toLocalRepack,
  type SourceDownload,
  type SourceIndex,
} from "@shared";
import type {
  DownloadSource,
  GameRepack,
  LocalSourceStatus,
  UserPreferences,
} from "@types";

const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_DOCUMENT_BYTES = 200 * 1024 * 1024;

interface CachedSource {
  url: string;
  fetchedAt: number;
  downloads: SourceDownload[];
}

const getCacheDirectory = () =>
  path.join(SystemPath.getPath("userData"), "download-sources");
const getCachePath = (sourceId: string) =>
  path.join(getCacheDirectory(), `${encodeURIComponent(sourceId)}.json`);
const getStatusPath = () => path.join(getCacheDirectory(), "status.json");

const readJson = async <T>(filePath: string): Promise<T | null> => {
  try {
    return JSON.parse(await fs.promises.readFile(filePath, "utf8")) as T;
  } catch {
    return null;
  }
};

const writeJson = async (filePath: string, value: unknown) => {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  await fs.promises.writeFile(temporaryPath, JSON.stringify(value));
  await fs.promises.rename(temporaryPath, filePath);
};

const CHALLENGE_MESSAGE = "Blocked by a Cloudflare challenge";

const isCloudflareChallenge = (response: Response, body: string) =>
  response.headers.get("cf-mitigated") === "challenge" ||
  body.includes("<title>Just a moment...</title>");

/**
 * Keeps Hydra's own copy of every download source and matches games against
 * it by title, so a game shows downloads even when the server's matching
 * missed them.
 */
export class LocalSources {
  private static readonly indexes = new Map<string, SourceIndex>();
  private static readonly refreshes = new Map<string, Promise<void>>();
  private static statuses: Promise<Record<string, LocalSourceStatus>> | null =
    null;
  private static statusWrites: Promise<void> = Promise.resolve();

  public static async isEnabled() {
    const preferences = await db
      .get<string, UserPreferences | null>(levelKeys.userPreferences, {
        valueEncoding: "json",
      })
      .catch(() => null);
    return preferences?.matchDownloadSourcesLocally !== false;
  }

  // Holds the promise, so sources refreshed side by side share one record.
  private static loadStatuses() {
    this.statuses ??= readJson<Record<string, LocalSourceStatus>>(
      getStatusPath()
    ).then((statuses) => statuses ?? {});
    return this.statuses;
  }

  /** Writes one at a time, so an older snapshot can't land last. */
  private static saveStatuses() {
    const write = this.statusWrites.then(async () =>
      writeJson(getStatusPath(), await this.loadStatuses())
    );
    this.statusWrites = write.catch(() => undefined);
    return write;
  }

  public static async getStatuses(): Promise<LocalSourceStatus[]> {
    return Object.values(await this.loadStatuses());
  }

  private static async setStatus(status: LocalSourceStatus) {
    const statuses = await this.loadStatuses();
    statuses[status.sourceId] = status;
    await this.saveStatuses();
  }

  /** Downloads a source again when its copy is missing, stale or `force` is set. */
  public static refresh(source: DownloadSource, force = false): Promise<void> {
    const running = this.refreshes.get(source.id);
    if (running) return running;

    const refresh = this.runRefresh(source, force).finally(() =>
      this.refreshes.delete(source.id)
    );
    this.refreshes.set(source.id, refresh);
    return refresh;
  }

  private static async runRefresh(source: DownloadSource, force: boolean) {
    const cached = await readJson<CachedSource>(getCachePath(source.id));
    if (
      !force &&
      cached?.url === source.url &&
      Date.now() - cached.fetchedAt < REFRESH_INTERVAL_MS
    ) {
      return;
    }

    try {
      const response = await getSourceSession().fetch(source.url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { Accept: "application/json" },
      });
      const body = await response.text();

      if (isCloudflareChallenge(response, body)) {
        throw new Error(CHALLENGE_MESSAGE);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (body.length > MAX_DOCUMENT_BYTES) {
        throw new Error("The source is too large");
      }

      let document: unknown;
      try {
        document = JSON.parse(body);
      } catch {
        throw new Error("The source did not return JSON");
      }

      const parsed = parseSourceDocument(document);
      if (!parsed) throw new Error("Not a download source");

      const fetchedAt = Date.now();
      await writeJson(getCachePath(source.id), {
        url: source.url,
        fetchedAt,
        downloads: parsed.downloads,
      } satisfies CachedSource);
      this.indexes.set(source.id, buildSourceIndex(parsed.downloads));

      await this.setStatus({
        sourceId: source.id,
        state: "ready",
        entries: parsed.downloads.length,
        fetchedAt: new Date(fetchedAt).toISOString(),
        error: null,
        needsVerification: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn("[LocalSources] Could not download source", {
        name: source.name,
        url: source.url,
        error: message,
      });

      // The previous copy is still better than nothing.
      await this.setStatus({
        sourceId: source.id,
        state: "failed",
        entries: cached?.downloads.length ?? 0,
        fetchedAt: cached ? new Date(cached.fetchedAt).toISOString() : null,
        error: message,
        needsVerification: message === CHALLENGE_MESSAGE,
      });
    }
  }

  /** Lets the person pass the host's challenge in a browser window, then downloads the source again. */
  public static async verify(sourceId: string) {
    const source = await downloadSourcesSublevel
      .get(sourceId)
      .catch(() => null);
    if (!source) return;

    await verifySourceInBrowser(source.url, source.name);
    await this.refresh(source, true);
  }

  public static async refreshAll(force = false) {
    await Promise.all([
      this.refreshAnkerGames(force),
      this.refreshSources(force),
    ]);
  }

  private static async refreshAnkerGames(force: boolean) {
    if (await AnkerGamesCatalogue.isEnabled()) {
      await AnkerGamesCatalogue.refresh(force);
    }
  }

  private static async refreshSources(force: boolean) {
    if (!(await this.isEnabled())) return;
    await refreshByHost(
      await downloadSourcesSublevel.values().all(),
      (source) => this.refresh(source, force),
      (source, error) =>
        logger.error("[LocalSources] Could not store source", {
          name: source.name,
          error,
        })
    );
  }

  public static async forget(sourceId: string) {
    this.indexes.delete(sourceId);
    await fs.promises.rm(getCachePath(sourceId), { force: true });
    const statuses = await this.loadStatuses();
    if (sourceId in statuses) {
      delete statuses[sourceId];
      await this.saveStatuses();
    }
  }

  private static async getIndex(sourceId: string) {
    const loaded = this.indexes.get(sourceId);
    if (loaded) return loaded;

    const cached = await readJson<CachedSource>(getCachePath(sourceId));
    if (!cached) return null;

    const index = buildSourceIndex(cached.downloads);
    this.indexes.set(sourceId, index);
    return index;
  }

  /**
   * Whether AnkerGames or a local source has the game, from their indexes
   * only (no network per game), for marking catalogue results.
   */
  public static async hasRepacks(title: string): Promise<boolean> {
    if (await AnkerGamesCatalogue.lists(title).catch(() => false)) return true;
    const key = sourceMatchKey(title);
    if (!key || !(await this.isEnabled())) return false;
    for (const source of await downloadSourcesSublevel.values().all()) {
      if ((await this.getIndex(source.id))?.get(key)?.length) return true;
    }
    return false;
  }

  /** Downloads from AnkerGames and every source whose release title names this game. */
  public static async findRepacks(title: string): Promise<GameRepack[]> {
    const ankerGames = await AnkerGamesCatalogue.findRepacks(title).catch(
      (error: unknown) => {
        logger.warn("[AnkerGames] Lookup failed", error);
        return [] as GameRepack[];
      }
    );

    const key = sourceMatchKey(title);
    if (!key || !(await this.isEnabled())) return ankerGames;

    const sources = await downloadSourcesSublevel.values().all();
    const repacks: GameRepack[] = [...ankerGames];

    for (const source of sources) {
      const index = await this.getIndex(source.id);
      for (const download of index?.get(key) ?? []) {
        repacks.push(toLocalRepack(download, source));
      }
    }

    return repacks;
  }
}
