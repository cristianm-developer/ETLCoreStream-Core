import { assign, raise } from "xstate";
import { stateMachineInitializing } from "./states/state-machine-initializing";
import type { OrchestratorContext } from "./schemes/context";
import { EMPTY_CONTEXT } from "./schemes/context";
import { stateMachineReadingData } from "./states/state-machine-reading-data";
import { stateMachineWaitingInteractions } from "./states/state-machine-waiting-interactions";
import { logEventGen } from "./events/log";
import { STEPS } from "./consts/steps";
import { stateMachineEditing } from "./states/state-machine-editing";
import { stateMachineError } from "./states/state-machine-error";
import { stateMachineResetting } from "./states/state-machine-resetting";
import { defaultState } from "./actions/reset";
import { mainStateMachineSetup } from "./state-machine-setup";

export const mainStateMachine = (orchestratorContext: Partial<OrchestratorContext>) => {
  return mainStateMachineSetup.createMachine({
    id: "root",
    context: {
      ...EMPTY_CONTEXT,
      ...defaultState,
      ...orchestratorContext,
    } as OrchestratorContext,
    initial: "initializing",
    states: {
      initializing: stateMachineInitializing,
      working: {
        type: "parallel",
        states: {
          readingData: stateMachineReadingData,
          waitingInteractions: stateMachineWaitingInteractions,
          editing: stateMachineEditing,
        },
      },
      error: stateMachineError,
      resetting: stateMachineResetting,
    },

    on: {
      LOG: {
        actions: "log",
      },
      ERROR: {
        actions: [
          "registerError",
          raise(({ self, event }) =>
            logEventGen.error(
              self,
              `${event.expected ? "expected" : "unexpected"} error found in step ${event.step}: ${event.error} `,
              STEPS.ERROR_HANDLING
            )
          ),
        ],
        target: "#root.error",
      },
      PROGRESS_UPDATED: {
        actions: "updateProgress",
      },
      FINISHED_READING_DATA: {
        actions: "clearReadingDataActors",
      },
      RESET: {
        target: "#root.resetting",
      },
      ESTIMATED_ROWS_UPDATED: {
        actions: assign(({ event }) => ({ totalEstimatedRows: event.totalEstimatedRows })),
      },
      UPDATE_ERRORS_SET: {
        actions: assign(({ event, context }) => {
          const _context = context as OrchestratorContext;
          const incomingErrorMap = event.errorsMap ?? new Map<string, number>();
          const updatedErrorMap = new Map<string, number>(_context.errorsMap);

          incomingErrorMap.forEach((value, key) => {
            const currentValue = updatedErrorMap.get(key) ?? 0;
            updatedErrorMap.set(key, currentValue + value);
          });

          updatedErrorMap.forEach((v, k) => {
            if (v <= 0) {
              updatedErrorMap.delete(k);
            }
          });

          return {
            errorsMap: updatedErrorMap,
          } as Partial<OrchestratorContext>;
        }),
      },
    },
  }) as any;
};
