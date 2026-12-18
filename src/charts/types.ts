/** Chart types, as plugins contribute them (`chartTypes`): typed parameters, and how a chart is made from them. */
import type { StepParam } from '../model/document';
import type { ParamSpec } from '../modifiers/steps';
import type { ViewerContext } from '../plugins/types';

/** What a chart shows: a Vega-Lite spec, an SVG picture, or why there is nothing to show. */
export type ChartOutput = { kind: 'vega-lite'; spec: Record<string, unknown> } | { kind: 'svg'; svg: string } | { kind: 'message'; message: string };

export interface ChartEnv {
  /** Runs a chart script (it sets `chart`), loading Python first if need be. */
  python(code: string): Promise<{ output: ChartOutput; printed: string[] }>;
}

export interface ChartType {
  /** Lower case letters, digits and -. */
  id: string;
  title: string;
  description: string;
  params: readonly ParamSpec[];
  /** Parameters a new chart starts with, from what is loaded; the parameters' defaults otherwise. */
  start?(ctx: ViewerContext): Record<string, StepParam>;
  /** Whether it is made again by a Run button (scripts), rather than whenever its parameters change. */
  manual?: boolean;
  render(params: Readonly<Record<string, StepParam>>, env: ChartEnv): Promise<{ output: ChartOutput; printed?: string[] }>;
}
