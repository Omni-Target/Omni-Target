/** What a form holds before it is saved, kept while the merchant looks at another page of the app. Gone with the tab, and with the session. */
const drafts = new Map<string, unknown>();
export const readDraft = <T>(key: string) => drafts.get(key) as T | undefined;
export const keepDraft = (key: string, value: unknown) => void drafts.set(key, value);
export const dropDraft = (key: string) => void drafts.delete(key);
export const dropAllDrafts = () => drafts.clear();
