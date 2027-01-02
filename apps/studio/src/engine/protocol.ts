import type {
  ArtLook,
  ExtractParams,
  Extraction,
  GapCandidate,
  LightState,
  LineEnd,
  PaperDetection,
  Raster,
  Rect,
  Refinement,
  Regions,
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
    out: { width: number; height: number; fullWidth: number; fullHeight: number; paper: PaperDetection | null; art: ArtLook; cutOut: boolean };
  };
  /** Fast, reduced preview for slider movement. */
  preview: { in: { key: string; geometry: ScanGeometry; tone: ToneParams; maxSide: number }; out: { bitmap: ImageBitmap } };
  prepare: {
    in: { key: string; geometry: ScanGeometry; tone: ToneParams; maxSide: number };
    out: { prepared: EncodedImage; straight: EncodedImage; width: number; height: number };
  };
  extract: { in: { scan: Blob | Raster; params: ExtractParams; lightOnDark: boolean }; out: Extraction };
  /** Cuts a line drawing into the areas the bucket fills. */
  areas: { in: { ink: Uint8Array; width: number; height: number; ends: LineEnd[]; gap: number }; out: Regions };
  /** One coloured area as a picture. `key` names its shape and paint, so that only the light is worked out again. */
  paint: {
    in: { key: string; object: VectorObject; light: LightState | null; page: { width: number; height: number }; k: number };
    out: { bitmap: ImageBitmap; box: Rect };
  };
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
