/**
 * UniverseLAN only finishes the Galaxy sign-in, and so only lets a game
 * report achievements, once its server accepted the game. That holds for
 * single-player games too. Hydra runs one server while at least one game that
 * uses UniverseLAN runs, and stops it when the last of them ends. Servers of
 * different SDK versions are not compatible and share one port, so a server
 * another running game uses is never swapped for another.
 */

export interface ServerHandle {
  isAlive(): boolean;
  stop(): Promise<void>;
}

export interface ServerLaunch {
  /** Equal ids are the same server: the same build and the same key. */
  id: string;
  start(): Promise<ServerHandle>;
}

export type AcquireResult = "started" | "shared" | "busy";

export class UniverseLanServerManager {
  private running: { id: string; handle: ServerHandle } | null = null;
  private readonly holders = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  get holderKeys() {
    return [...this.holders];
  }

  get runningId() {
    return this.running?.id ?? null;
  }

  acquire(holderKey: string, launch: ServerLaunch): Promise<AcquireResult> {
    return this.serialize(async () => {
      if (this.running && !this.running.handle.isAlive()) this.running = null;

      if (this.running && this.running.id !== launch.id) {
        const usedByAnother = [...this.holders].some(
          (key) => key !== holderKey
        );
        if (usedByAnother) return "busy";
        await this.stopRunning();
      }

      this.holders.add(holderKey);
      if (this.running) return "shared";

      try {
        this.running = { id: launch.id, handle: await launch.start() };
      } catch (error) {
        this.holders.delete(holderKey);
        throw error;
      }
      return "started";
    });
  }

  release(holderKey: string): Promise<void> {
    return this.serialize(async () => {
      if (!this.holders.delete(holderKey)) return;
      if (this.holders.size === 0) await this.stopRunning();
    });
  }

  stopAll(): Promise<void> {
    return this.serialize(async () => {
      this.holders.clear();
      await this.stopRunning();
    });
  }

  private async stopRunning() {
    const running = this.running;
    this.running = null;
    if (running) await running.handle.stop();
  }
}
