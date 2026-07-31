import type { IPersistenceModule } from "@/core/persistence/i-persistence-module";
import type { IGlobalStepsEngineModule } from "@/core/steps-engine/i-global-steps-engine-module";
import type { ILocalStepsEngineModule } from "@/core/steps-engine/i-local-steps-engine-module";
import type { IViewerModule } from "@/core/viewer/i-viewer-module";
import type { LayoutBase, RowObject } from "@/shared";
import { signal } from "@preact/signals-core";
import { fromPromise } from "xstate";

export type EditingRowHandlerInput = {
  rowId: number;
  key: string;
  value: string;
  persistenceModule: IPersistenceModule;
  viewerModule: IViewerModule;
  abortSignal: AbortSignal;
};

export const editingRowHandler = fromPromise<Map<string, number>, EditingRowHandlerInput>(
  async ({ input }) => {
    const { abortSignal, rowId, key, value, viewerModule, persistenceModule } = input;

    const row = await persistenceModule.getRowById(rowId);

    if (!row) {
      throw new Error(`Row ${rowId} not found`);
    }

    // Extract only the validation code (part after ':') from __isError
    // __isError format is "headerKey:validationCode"
    const errorCode = row.__isError ? row.__isError.split(":")[1] || row.__isError : null;

    const errorMap = new Map<string, number>();
    if (errorCode) {
      errorMap.set(errorCode, -1);
    }

    await viewerModule.editRow(
      persistenceModule,
      {
        rowId,
        headerKeyEdited: key,
        newValue: value,
      },
      abortSignal
    );

    return errorMap;
  }
);

export type LocalStepPipeHandlerInput = {
  rowId: number;
  localStepEngineModule: ILocalStepsEngineModule;
  persistenceModule: IPersistenceModule;
  layout: LayoutBase;
  abortSignal: AbortSignal;
};

export const localStepPipeHandler = fromPromise<Map<string, number>, LocalStepPipeHandlerInput>(
  async ({ input }) => {
    const { abortSignal, rowId, localStepEngineModule, persistenceModule, layout } = input;

    // Get the row BEFORE processing to capture its current error state
    const rowBefore = await persistenceModule.getRowById(rowId);
    const errorBefore = rowBefore?.__isError
      ? rowBefore.__isError.split(":")[1] || rowBefore.__isError
      : null;

    const stream = persistenceModule.getRowsStream({ rowIdIn: [rowId] }, abortSignal);

    const resultStream = await localStepEngineModule.handleStream(
      stream,
      layout,
      signal(1),
      abortSignal
    );

    let errorAfter: string | null = null;
    const streamPostErrorMap = resultStream.pipeThrough(
      new TransformStream<{ rows: RowObject[] }>({
        transform: (chunk, controller) => {
          const isError = chunk.rows[0].__isError;
          // Extract only the validation code (part after ':')
          errorAfter = isError ? isError.split(":")[1] || isError : null;
          controller.enqueue(chunk);
        },
      })
    );

    await persistenceModule.saveStream(streamPostErrorMap, signal(1));

    const errorMap = new Map<string, number>();

    // Only report net changes to error state
    // If error existed before but not after → -1
    if (errorBefore && !errorAfter) {
      errorMap.set(errorBefore, -1);
    }
    // If no error before but error after → +1
    else if (!errorBefore && errorAfter) {
      errorMap.set(errorAfter, 1);
    }
    // If different errors → -1 for old, +1 for new
    else if (errorBefore && errorAfter && errorBefore !== errorAfter) {
      errorMap.set(errorBefore, -1);
      errorMap.set(errorAfter, 1);
    }
    // If same error before and after → no net change

    return errorMap;
  }
);

export type GlobalStepPipeHandlerInput = {
  rowId: number;
  globalStepEngineModule: IGlobalStepsEngineModule;
  persistenceModule: IPersistenceModule;
  layout: LayoutBase;
  abortSignal: AbortSignal;
};

export const globalStepPipeHandler = fromPromise<Map<string, number>, GlobalStepPipeHandlerInput>(
  async ({ input }) => {
    const { abortSignal, rowId, globalStepEngineModule, persistenceModule, layout } = input;

    // Capture initial error state
    const rowInitial = await persistenceModule.getRowById(rowId);
    const errorInitial = rowInitial?.__isError
      ? rowInitial.__isError.split(":")[1] || rowInitial.__isError
      : null;

    for (const step of layout.globalSteps) {
      const removedErrorsAcc: string[] = [];
      const rowIds: number[] | undefined =
        step.reprocessAllRowsOnChange == true ? undefined : [rowId];

      const stream = persistenceModule.getRowsStream({ ...step.filter.rows, rowIdIn: rowIds });
      const resultStream = await globalStepEngineModule.handleStep(
        stream,
        step,
        signal(null),
        abortSignal
      );

      const parsedStream = resultStream.pipeThrough(
        new TransformStream({
          transform: async ({ rows, errors, removedErrors }: any, controller) => {
            // Track removed errors to decrement
            if (removedErrors && removedErrors.length > 0) {
              removedErrors.forEach((errorCode: string) => {
                removedErrorsAcc.push(errorCode);
              });
            }

            controller.enqueue({ rows, errorDicc: errors });
          },
        })
      );

      await persistenceModule.saveStream(parsedStream, signal(null));
    }

    // After all steps, check final error state and compute net change
    const rowFinal = await persistenceModule.getRowById(rowId);
    const errorFinal = rowFinal?.__isError
      ? rowFinal.__isError.split(":")[1] || rowFinal.__isError
      : null;

    // Return only the net change from initial to final state
    const resultMap = new Map<string, number>();

    // If error existed initially but not finally → -1
    if (errorInitial && !errorFinal) {
      resultMap.set(errorInitial, -1);
    }
    // If no error initially but error exists finally → +1
    else if (!errorInitial && errorFinal) {
      resultMap.set(errorFinal, 1);
    }
    // If different errors → -1 for old, +1 for new
    else if (errorInitial && errorFinal && errorInitial !== errorFinal) {
      resultMap.set(errorInitial, -1);
      resultMap.set(errorFinal, 1);
    }
    // If same error or both null → no change

    return resultMap;
  }
);
