import { OfflineAction } from '@/types';

const QUEUE_STORAGE_KEY = 'siteprocure_offline_queue';

class OfflineSyncManager {
  private listeners: ((online: boolean) => void)[] = [];
  private isOnlineStatus: boolean = true;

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

  public subscribe(callback: (online: boolean) => void): () => void {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== callback);
    };
  }

  private handleOnline() {
    this.isOnlineStatus = true;
    this.notify();
  }

  private handleOffline() {
    this.isOnlineStatus = false;
    this.notify();
  }

  private notify() {
    this.listeners.forEach((cb) => cb(this.isOnlineStatus));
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

  public enqueue(actionType: 'CREATE_REQUIREMENT' | 'CREATE_GRN', payload: unknown): OfflineAction {
    const action: OfflineAction = {
      id: `off-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      action_type: actionType,
      payload,
      created_at: new Date().toISOString(),
    };

    const queue = this.getQueue();
    queue.push(action);
    if (typeof window !== 'undefined') {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    }
    return action;
  }

  public clearQueue() {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(QUEUE_STORAGE_KEY);
    }
  }

  public removeAction(id: string) {
    const queue = this.getQueue().filter((item) => item.id !== id);
    if (typeof window !== 'undefined') {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    }
  }
}

export const offlineSyncManager = new OfflineSyncManager();

