-- Predictions belong to one demo cycle, so an over can be predicted again
-- after the demo match restarts.
ALTER TABLE "Prediction" ADD COLUMN "cycle" INTEGER NOT NULL DEFAULT 1;

-- Rows made since the current cycle began belong to that cycle.
UPDATE "Prediction" p
SET "cycle" = s."cycle"
FROM "SimulatorState" s
WHERE s."matchId" = p."matchId"
  AND s."startedAt" IS NOT NULL
  AND p."createdAt" >= s."startedAt";

DROP INDEX "Prediction_userId_matchId_inningsNumber_overNumber_key";
DROP INDEX "Prediction_matchId_inningsNumber_overNumber_idx";

CREATE UNIQUE INDEX "Prediction_userId_matchId_cycle_inningsNumber_overNumber_key"
  ON "Prediction"("userId", "matchId", "cycle", "inningsNumber", "overNumber");
CREATE INDEX "Prediction_matchId_cycle_inningsNumber_overNumber_idx"
  ON "Prediction"("matchId", "cycle", "inningsNumber", "overNumber");
