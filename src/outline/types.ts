/** One outline entry: a declaration, its 1-based inclusive line range, and (for classes) its members. */
export interface Item {
  start: number;
  end: number;
  text: string;
  children?: Item[];
}
