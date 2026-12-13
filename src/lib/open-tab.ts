/**
 * Opens a tab from anywhere on the page, such as "View stock" in Issue from stock (client 11 Dec, item 2.5): the
 * page listens and moves there as if its button were tapped.
 */
export const OPEN_TAB_EVENT = 'siteprocure:open-tab';

export function openTab(tab: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<string>(OPEN_TAB_EVENT, { detail: tab }));
}
