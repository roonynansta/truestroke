import type {
  ArtLook,
  ExtractParams,
  Extraction,
  GapCandidate,
  PaperDetection,
  Raster,
  Refinement,
  RefineParams,
  ScanGeometry,
  ToneParams,
  VectorObject,
} from '@truestroke/core';

export interface EncodedImage {
  bitmap: ImageBitmap;
  blob: Blob;
}

/** Every job the engine worker can do, with its input and result. */
export interface Jobs {
  /** Decodes an upload and keeps it under `key` for later jobs. */
  open: {
    in: { key: string; blob: Blob; maxPixels: number };
    out: { width: number; height: number; fullWidth: number; fullHeight: number; paper: PaperDetection | null; art: ArtLook };
  };
  /** Fast, reduced preview for slider movement. */
  preview: { in: { key: string; geometry: ScanGeometry; tone: ToneParams; maxSide: number }; out: { bitmap: ImageBitmap } };
  prepare: {
    in: { key: string; geometry: ScanGeometry; tone: ToneParams; maxSide: number };
    out: { prepared: EncodedImage; straight: EncodedImage; width: number; height: number };
  };
  extract: { in: { scan: Blob | Raster; params: ExtractParams; lightOnDark: boolean }; out: Extraction };
  refine: { in: { extracted: VectorObject[]; gaps: GapCandidate[]; params: RefineParams; unit: number; previous: VectorObject[] | null }; out: Refinement };
}

export type JobName = keyof Jobs;
export interface Request<J extends JobName = JobName> {
  id: number;
  job: J;
  payload: Jobs[J]['in'];
}
export type Reply =
  | { id: number; type: 'progress'; stage: string; fraction: number }
  | { id: number; type: 'done'; result: unknown; ms: number }
  | { id: number; type: 'error'; message: string; missing?: boolean };
