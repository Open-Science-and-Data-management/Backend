export interface Embedding {
  readonly model: string;

  readonly dims: number;

  embedPassages(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export const EMBEDDING = Symbol("EMBEDDING");
