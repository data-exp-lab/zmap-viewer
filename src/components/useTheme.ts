import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';
import { hostPrefersLight, resolveTheme, type Theme, type ThemeChoice } from '../theme';

/** The theme to show for `choice`, following the host page's and the system's theme as they change. */
export function useTheme(choice: () => ThemeChoice): ComputedRef<Theme> {
  const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const read = () => ({ hostLight: hostPrefersLight(document.body), systemDark: media?.matches ?? true });
  const env = shallowRef(read());
  const refresh = () => (env.value = read());
  media?.addEventListener('change', refresh);
  const observer = new MutationObserver(refresh);
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-jp-theme-light', 'class'] });
  onScopeDispose(() => {
    media?.removeEventListener('change', refresh);
    observer.disconnect();
  });
  return computed(() => resolveTheme(choice(), env.value.hostLight, env.value.systemDark));
}
