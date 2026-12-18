import { ref } from 'vue';

/**
 * The table picked in the layer tree, when one is: tables are not layers, so the document's layer
 * selection does not hold them. Picking a layer drops it.
 */
export const selectedTable = ref<string | null>(null);
