export type ParamValue = number | string | boolean;
export type Params = Record<string, ParamValue>;

export interface Item {
  id: string;
  kind: string;
  name: string;
  /** Metres. Relative to the parent when there is one. */
  x: number;
  z: number;
  /** Degrees, relative to the parent when there is one. */
  yaw: number;
  /** Metres above the floor or the surface it stands on. */
  lift: number;
  parent: string | null;
  /** Which of the parent's surfaces it stands on. */
  surface: number;
  params: Params;
  model?: string;
}

/** Metres. */
export interface Room { w: number; d: number; h: number }
export interface Layout { id: string; name: string; room: Room; items: Item[] }
export interface State { version: 1; active: string; layouts: Layout[] }

export const uid = () => Math.random().toString(36).slice(2, 10);
