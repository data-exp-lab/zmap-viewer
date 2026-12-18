import { ref } from 'vue';

/** The chart picked in the Charts panel, and whether its settings show: how the person left the panel, not part of the document. */
export const pickedChart = ref<string | null>(null);
export const settingsOpen = ref(false);
