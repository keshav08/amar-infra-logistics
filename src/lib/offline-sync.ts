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

  constructor() {
    if (typeof window !== 'undefined') {
      this.isOnlineStatus = navigator.onLine;
      window.addEventListener('online', this.handleOnline.bind(this));
      window.addEventListener('offline', this.handleOffline.bind(this));
    }
  }

  public isOnline(): boolean {
    return typeof window !== 'undefined' ? navigator.onLine : true;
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
    this.isOnlineStatus = true;
    this.notify();
    void this.replayQueue();
  }

  private handleOffline() {
    this.isOnlineStatus = false;
    this.notify();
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
