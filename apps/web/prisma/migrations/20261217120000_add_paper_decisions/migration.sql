CREATE TABLE "PaperDecision" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "analysisId" TEXT NOT NULL,
    "pane" TEXT,
    "company" TEXT NOT NULL,
    "expiryDate" TEXT NOT NULL,
    "view" TEXT NOT NULL,
    "selectedKey" TEXT,
    "quantKey" TEXT,
    "noTradeReason" TEXT,
    "scoredAt" TIMESTAMP(3) NOT NULL,
    "frozenDecision" JSONB NOT NULL,
    "analysisSnapshot" JSONB NOT NULL,
    "chainSnapshot" JSONB NOT NULL,
    "settledAt" TIMESTAMP(3),
    "settlementPrice" DOUBLE PRECISION,
    "outcome" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaperDecision_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PaperDecision_userId_scoredAt_idx" ON "PaperDecision"("userId", "scoredAt");
CREATE INDEX "PaperDecision_userId_analysisId_idx" ON "PaperDecision"("userId", "analysisId");
CREATE INDEX "PaperDecision_settledAt_expiryDate_idx" ON "PaperDecision"("settledAt", "expiryDate");
