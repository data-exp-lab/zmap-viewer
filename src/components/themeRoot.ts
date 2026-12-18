import { onMounted, ref, type Ref } from 'vue';

/**
 * The element carrying the theme (the scene's root), for portals: menus portalled to it keep the
 * theme's colours, which a portal to the page's body would lose. Undefined until mounted, which
 * a portal takes as the body.
 */
export function useThemeRoot(anchor: Ref<HTMLElement | null>): Ref<HTMLElement | undefined> {
  const root = ref<HTMLElement>();
  onMounted(() => {
    root.value = anchor.value?.closest<HTMLElement>('[data-theme]') ?? undefined;
  });
  return root;
}
