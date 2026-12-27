import { useCallback, useState } from 'react';

export function usePanelPreference(key: string) {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });
  const update = useCallback((next: string | number) => {
    setValue(String(next));
    try {
      localStorage.setItem(key, String(next));
    } catch {
      // Resizing also works when the browser blocks storage.
    }
  }, [key]);
  return [value, update] as const;
}
