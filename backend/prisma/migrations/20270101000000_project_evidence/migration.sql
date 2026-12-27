-- Additive only: one new table. Project facts read from repository files (not just the README).
CREATE TABLE "ProjectEvidence" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "repoUrl" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "language" TEXT,
    "technologies" TEXT[],
    "features" TEXT[],
    "signals" TEXT[],
    "filesRead" TEXT[],
    "defaultBranch" TEXT,
    "analyzedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProjectEvidence_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProjectEvidence_userId_repoUrl_key" ON "ProjectEvidence"("userId", "repoUrl");
CREATE INDEX "ProjectEvidence_userId_idx" ON "ProjectEvidence"("userId");
ALTER TABLE "ProjectEvidence" ADD CONSTRAINT "ProjectEvidence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
