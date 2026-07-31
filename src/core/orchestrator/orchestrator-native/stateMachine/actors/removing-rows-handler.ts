import type { IPersistenceModule } from "@/core/persistence/i-persistence-module";
import { fromPromise } from "xstate";

export type RemovingRowsHandlerInput = {
  rowId: number;
  persistenceModule: IPersistenceModule;
};

export const removingRowsHandler = fromPromise<Map<string, number>, RemovingRowsHandlerInput>(
  async ({ input }) => {
    const { rowId, persistenceModule } = input;

    // Get the row before deleting to check if it has any errors
    const row = await persistenceModule.getRowById(rowId);

    const errorMap = new Map<string, number>();

    // If the row has an error, extract the validation code and add it to the map with value -1
    // __isError format is "headerKey:validationCode", we only need the validationCode
    if (row && row.__isError) {
      const errorCode = row.__isError.split(":")[1] || row.__isError;
      errorMap.set(errorCode, -1);
    }

    await persistenceModule.deleteRow(rowId);

    return errorMap;
  }
);
