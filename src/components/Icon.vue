<script setup lang="ts">
/** Line icons on a 24-unit grid, drawn with the current text color. Unknown names draw a dot. */
import { computed } from 'vue';

const props = defineProps<{ name: string; size?: number }>();

const PATHS: Record<string, string> = {
  layers: 'M12 3 L21 8 L12 13 L3 8 Z M3 12 L12 17 L21 12 M3 16 L12 21 L21 16',
  scene: 'M4 6 H20 M4 12 H20 M4 18 H20 M9 4 V8 M15 10 V14 M7 16 V20',
  logs: 'M5 4 V20 M10 4 V20 M15 4 V20 M20 4 V20 M5 9 H10 M10 13 H15 M15 7 H20',
  python: 'M4 5 H20 V19 H4 Z M7 10 L10 12.5 L7 15 M12 15 H16',
  command: 'M9 6 A3 3 0 1 0 6 9 H18 A3 3 0 1 0 15 6 V18 A3 3 0 1 0 18 15 H6 A3 3 0 1 0 9 18 Z',
  database: 'M5 6 A7 2.5 0 1 0 19 6 A7 2.5 0 1 0 5 6 M5 6 V18 A7 2.5 0 0 0 19 18 V6 M5 12 A7 2.5 0 0 0 19 12',
  share: 'M17 5 A2 2 0 1 0 17 5.01 M6 12 A2 2 0 1 0 6 12.01 M17 19 A2 2 0 1 0 17 19.01 M8 11 L15 6.5 M8 13 L15 17.5',
  settings:
    'M12 9 A3 3 0 1 0 12.01 9 M12 2.5 V5 M12 19 V21.5 M2.5 12 H5 M19 12 H21.5 M5.3 5.3 L7 7 M17 17 L18.7 18.7 M5.3 18.7 L7 17 M17 7 L18.7 5.3',
  folder: 'M3 6 H9 L11 8 H21 V19 H3 Z',
  open: 'M4 4 H14 L20 10 V20 H4 Z M14 4 V10 H20 M12 17 V12 M9.5 14.5 L12 12 L14.5 14.5',
  save: 'M5 4 H17 L20 7 V20 H5 Z M8 4 V9 H16 V4 M8 20 V14 H17 V20',
  link: 'M10 14 L14 10 M8.5 11.5 L6.5 13.5 A3.5 3.5 0 0 0 10.5 17.5 L12.5 15.5 M11.5 8.5 L13.5 6.5 A3.5 3.5 0 0 1 17.5 10.5 L15.5 12.5',
  home: 'M4 11 L12 4 L20 11 M6 9.5 V20 H18 V9.5 M10 20 V14 H14 V20',
  frame: 'M4 9 V4 H9 M15 4 H20 V9 M20 15 V20 H15 M9 20 H4 V15 M12 10 A2 2 0 1 0 12 14 A2 2 0 1 0 12 10',
  down: 'M12 4 V16 M7 11 L12 16 L17 11 M5 20 H19',
  north: 'M12 3 L16 19 L12 15.5 L8 19 Z',
  close: 'M6 6 L18 18 M18 6 L6 18',
  info: 'M12 3 A9 9 0 1 0 12.01 3 M12 11 V17 M12 7.5 V8',
  plugin: 'M9 4 H15 V8 A2 2 0 1 1 15 10 V14 H11 A2 2 0 1 0 9 14 H5 V8 H9 Z',
  map: 'M3 6 L9 4 L15 6 L21 4 V18 L15 20 L9 18 L3 20 Z M9 4 V18 M15 6 V20',
  modifiers: 'M4 7 H14 M18 7 H20 M16 5 V9 M4 17 H8 M12 17 H20 M10 15 V19 M4 12 H20',
  assistant: 'M4 5 H20 V16 H11 L7 20 V16 H4 Z M8 9.5 H16 M8 12.5 H13',
  undo: 'M9 14 L4 9 L9 4 M4 9 H14 A6 6 0 0 1 14 21 H9',
  redo: 'M15 14 L20 9 L15 4 M20 9 H10 A6 6 0 0 0 10 21 H15',
  sparkle: 'M12 3 L13.8 9.2 L20 11 L13.8 12.8 L12 19 L10.2 12.8 L4 11 L10.2 9.2 Z M18 3 V7 M16 5 H20',
  chart: 'M4 4 V20 H20 M8 16 V11 M12 16 V7 M16 16 V10',
  table: 'M4 5 H20 V19 H4 Z M4 10 H20 M4 14.5 H20 M10 5 V19',
  files: 'M7 3 H15 L19 7 V17 H7 Z M15 3 V7 H19 M4 7 V21 H15',
  help: 'M12 3 A9 9 0 1 0 12.01 3 M9.5 9.5 A2.5 2.5 0 1 1 12 12 V13.5 M12 17 V17.5',
  ruler: 'M8 3 V21 M8 21 H21 M8 7 H11 M8 11 H11 M8 15 H11 M12 21 V18 M16 21 V18',
  measure: 'M5 19 L19 5 M3 17 L7 21 M17 3 L21 7 M9 15 L10.5 16.5 M12 12 L13.5 13.5 M15 9 L16.5 10.5',
  chevronLeft: 'M15 5 L8 12 L15 19',
  chevronDown: 'M5 9 L12 16 L19 9',
};

const d = computed(() => PATHS[props.name] ?? 'M12 11 A1 1 0 1 0 12.01 11');
</script>

<template>
  <svg
    class="icon"
    :width="size ?? 18"
    :height="size ?? 18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="d" />
  </svg>
</template>

<style scoped>
.icon {
  display: block;
  flex: none;
}
</style>
