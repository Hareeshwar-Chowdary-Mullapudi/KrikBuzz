-- Rename the terminal match status: a finished match is COMPLETED.
-- RENAME VALUE keeps existing rows valid without a table rewrite.
ALTER TYPE "MatchStatus" RENAME VALUE 'FINISHED' TO 'COMPLETED';

-- Human-readable result string, set when the match completes and
-- cleared when a new demo cycle begins.
ALTER TABLE "Match" ADD COLUMN "result" TEXT;
