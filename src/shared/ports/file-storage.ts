export interface FileStorage {
  put(data: Buffer): Promise<string>;

  get(storagePath: string): Promise<Buffer | null>;

  delete(storagePath: string): Promise<void>;
}

export const FILE_STORAGE = Symbol("FILE_STORAGE");
