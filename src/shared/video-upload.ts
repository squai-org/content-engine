export type VideoLimits = { requestBytes: number; videoBytes: number };

export type VideoTarget =
  | { target: 'attachment' }
  | { target: 'new-piece' }
  | { target: 'footage'; item: string }
  | { target: 'asset'; item: string };

export type VideoUploadState = {
  partBytes: number;
  /** SHA-256 de cada parte confirmada, en orden. */
  parts: string[];
  complete: boolean;
};

export const isVideoFile = (name: string): boolean => /\.(mp4|m4v|mov|webm)$/i.test(name);
