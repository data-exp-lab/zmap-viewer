/**
 * The model a person picked for the assistant's endpoint, remembered on this computer: not a
 * secret. A personal API key is not kept here or anywhere else: it stays in the panel's memory and
 * goes when the page does, out of reach of storage that other code on the page can read.
 */
type ModelStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const modelName = (url: string): string => `zv-assistant-model:${url}`;

function local(): ModelStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function savedModel(url: string, storage: ModelStorage | null = local()): string {
  return storage?.getItem(modelName(url)) ?? '';
}

export function keepModel(url: string, model: string, storage: ModelStorage | null = local()): void {
  if (model) storage?.setItem(modelName(url), model);
  else storage?.removeItem(modelName(url));
}
