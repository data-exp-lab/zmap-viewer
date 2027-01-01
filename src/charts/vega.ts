import type { View } from 'vega';

type Vega = { vega: typeof import('vega'); vl: typeof import('vega-lite'); expr: typeof import('vega-interpreter').expressionInterpreter };
let libs: Promise<Vega> | null = null;

/** Vega and Vega-Lite, loaded the first time a chart needs them. */
export const loadVega = (): Promise<Vega> =>
  (libs ??= Promise.all([import('vega'), import('vega-lite'), import('vega-interpreter')]).then(([vega, vl, interp]) => ({ vega, vl, expr: interp.expressionInterpreter })));

/**
 * A view of a Vega-Lite spec in `container`. It reads no URLs or files: a chart's data is in its
 * spec, and a spec written in a chart script must not reach out of the page. Expressions are
 * interpreted, not compiled to JavaScript, so a Content-Security-Policy need not allow eval.
 */
export async function vegaLiteView(spec: object, container: HTMLElement, renderer: 'svg' | 'canvas'): Promise<View> {
  const { vega, vl, expr } = await loadVega();
  const loader = vega.loader();
  const refuse = (): Promise<never> => Promise.reject(new Error('charts read no URLs or files: put the data in the chart'));
  loader.load = refuse;
  loader.sanitize = refuse;
  return new vega.View(vega.parse(vl.compile(spec as never).spec, undefined, { ast: true }), { renderer, container, hover: true, loader, expr });
}
