import type { IPersistenceModule } from "@/core/persistence";
import type { IRecoverModule } from "@/core/recover/i-recover-module";
import type { IViewerModule } from "@/core/viewer";
import type { FileMetrics, LayoutBase, ValidationError } from "@/shared";
import type { RecoverPoint } from "@/shared/schemes/recover-point";
import { fromPromise } from "xstate";

export type RecoverPointUpdatingHandlerInput = {
  recoverModule: IRecoverModule;
  persistenceModule: IPersistenceModule;
  metrics: FileMetrics;
  layout: LayoutBase;
};

export const recoverPointUpdatingHandler = fromPromise<
  RecoverPoint,
  RecoverPointUpdatingHandlerInput
>(async ({ input }) => {
  const { recoverModule, persistenceModule, metrics, layout } = input;
  const restorePointToUpdate = {
    ...metrics,
    lastUpdatedAt: Date.now(),
    layoutId: layout.id,
  };
  await recoverModule.setRecoveryPoint(restorePointToUpdate, persistenceModule);
  return restorePointToUpdate;
});

export type RecoverPointHandlerInput = {
  recoverModule: IRecoverModule;
  persistenceModule: IPersistenceModule;
  viewerModule: IViewerModule;
  recoveryPoint: RecoverPoint;
};

export type RecoverPointHandlerOutput = {
  totalPages: number;
  metrics: FileMetrics;
  layout: LayoutBase;
  file: File;
  errorsMap: Map<string, number>;
};

export const recoverPointHandler = fromPromise<RecoverPointHandlerOutput, RecoverPointHandlerInput>(
  async ({ input }) => {
    const { recoverModule, persistenceModule, viewerModule, recoveryPoint } = input;

    await persistenceModule.updateMetrics(recoveryPoint.fileName);

    const metrics = await persistenceModule.getMetrics(recoveryPoint.fileName);
    const layout = recoverModule.availableLayouts.find(
      (layout) => layout.id === recoveryPoint.layoutId
    );

    if (!metrics) {
      throw new Error("Metrics not found");
    }
    if (!layout) {
      throw new Error("Layout not found");
    }

    const totalPages = viewerModule.getTotalPages(metrics.totalRows);

    const errorsStream = persistenceModule.getErrorsStream({}).getReader();
    const errorsMap = new Map<string, number>();
    try {
      while (true) {
        const { done, value } = await errorsStream.read();
        if (done) {
          break;
        }
        const errors = value.errors as ValidationError[];
        errors.forEach((error) => {
          errorsMap.set(error.validationCode, (errorsMap.get(error.validationCode) ?? 0) + 1);
        });
      }
    } finally {
      errorsStream.releaseLock();
    }

    return {
      metrics,
      layout,
      totalPages,
      errorsMap,
      file: {
        name: recoveryPoint.fileName,
        size: recoveryPoint.fileSize,
      } as File,
    };
  }
);

export type LoadRecoveryPointInput = {
  recoverModule: IRecoverModule;
  persistenceModule: IPersistenceModule;
};

export const loadRecoverPointHandler = fromPromise<RecoverPoint | null, LoadRecoveryPointInput>(
  async ({ input }) => {
    const { recoverModule, persistenceModule } = input;

    const recoverPoint = await recoverModule.getRecoveryPoint(persistenceModule);
    return recoverPoint ?? null;
  }
);
