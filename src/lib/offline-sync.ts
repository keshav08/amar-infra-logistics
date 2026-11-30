import { OfflineAction } from '@/types';
import { flushOfflineMediaUploads } from './upload-helper';

const QUEUE_STORAGE_KEY = 'siteprocure_offline_queue';

type QueueProcessor = (action: OfflineAction) => Promise<boolean>;

class OfflineSyncManager {
  private listeners: ((online: boolean) => void)[] = [];
  private queueListeners: ((queue: OfflineAction[]) => void)[] = [];
  private isOnlineStatus: boolean = true;
  private isReplaying: boolean = false;
  private processor: QueueProcessor | null = null;
  private offlineCheckTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.isOnlineStatus = true;
      if (typeof window.addEventListener === 'function') {
        window.addEventListener('online', this.handleOnline.bind(this));
        window.addEventListener('offline', this.handleOffline.bind(this));
        window.addEventListener('focus', () => void this.verifyConnectivity());
      }
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void this.verifyConnectivity();
          }
        });
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        void this.verifyConnectivity();
      }
    }
  }

  public isOnline(): boolean {
    if (typeof window === 'undefined') return true;
    if (typeof navigator !== 'undefined' && navigator.onLine) return true;
    return this.isOnlineStatus;
  }

  public async verifyConnectivity(): Promise<boolean> {
    if (typeof window === 'undefined') return true;
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      this.handleOnline();
      return true;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${window.location.origin}/manifest.json?ping=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok || res.type === 'opaque') {
        this.handleOnline();
        return true;
      }
    } catch {
      // Network is genuinely unreachable
    }
    if (this.isOnlineStatus) {
      this.isOnlineStatus = false;
      this.notify();
    }
    return false;
  }

  public registerProcessor(processor: QueueProcessor) {
    this.processor = processor;
    if (this.isOnline() && this.getQueue().length > 0) {
      void this.replayQueue();
    }
  }

  public subscribe(callback: (online: boolean) => void): () => void {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== callback);
    };
  }

  public subscribeQueue(callback: (queue: OfflineAction[]) => void): () => void {
    this.queueListeners.push(callback);
    callback(this.getQueue());
    return () => {
      this.queueListeners = this.queueListeners.filter((l) => l !== callback);
    };
  }

  private handleOnline() {
    if (this.offlineCheckTimer) {
      clearInterval(this.offlineCheckTimer);
      this.offlineCheckTimer = null;
    }
    const changed = !this.isOnlineStatus;
    this.isOnlineStatus = true;
    if (changed) {
      this.notify();
    }
    void this.replayQueue();
  }

  private handleOffline() {
    void this.verifyConnectivity();
    if (!this.offlineCheckTimer && typeof window !== 'undefined') {
      this.offlineCheckTimer = setInterval(() => {
        void this.verifyConnectivity();
      }, 15000);
    }
  }

  private notify() {
    this.listeners.forEach((cb) => cb(this.isOnlineStatus));
  }

  private notifyQueue() {
    const current = this.getQueue();
    this.queueListeners.forEach((cb) => cb(current));
  }

  public getQueue(): OfflineAction[] {
    if (typeof window === 'undefined') return [];
    try {
      const data = localStorage.getItem(QUEUE_STORAGE_KEY);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  public enqueue(
    actionType:
      | 'CREATE_REQUIREMENT'
      | 'CREATE_GRN'
      | 'CREATE_CHALLAN'
      | 'CREATE_DIESEL_LOG'
      | 'CREATE_STOCK_ISSUE',
    payload: unknown
  ): OfflineAction {
    const action: OfflineAction = {
      id: `off-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
      action_type: actionType,
      payload,
      created_at: new Date().toISOString(),
    };

    const queue = this.getQueue();
    queue.push(action);
    if (typeof window !== 'undefined') {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    }
    this.notifyQueue();
    return action;
  }

  public clearQueue() {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(QUEUE_STORAGE_KEY);
    }
    this.notifyQueue();
  }

  public removeAction(id: string) {
    const queue = this.getQueue().filter((item) => item.id !== id);
    if (typeof window !== 'undefined') {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    }
    this.notifyQueue();
  }

  public async replayQueue(customProcessor?: QueueProcessor): Promise<{
    processed: number;
    remaining: number;
  }> {
    const activeProcessor = customProcessor || this.processor;
    if (!activeProcessor || this.isReplaying || !this.isOnline()) {
      return { processed: 0, remaining: this.getQueue().length };
    }

    const queue = this.getQueue();
    if (queue.length === 0) {
      return { processed: 0, remaining: 0 };
    }

    this.isReplaying = true;
    let processed = 0;

    try {
      await flushOfflineMediaUploads();
      for (const action of queue) {
        try {
          const ok = await activeProcessor(action);
          if (ok) {
            this.removeAction(action.id);
            processed++;
          }
        } catch {
          // Retain action for next retry attempt
        }
      }
    } finally {
      this.isReplaying = false;
      this.notifyQueue();
    }

    return { processed, remaining: this.getQueue().length };
  }
}

export const offlineSyncManager = new OfflineSyncManager();
