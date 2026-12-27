-- Additive only: outcome tracking on Application and brief settings on User.
ALTER TABLE "Application" ADD COLUMN "fitScoreAtApply" INTEGER, ADD COLUMN "fitCategoryAtApply" TEXT, ADD COLUMN "outcomeReason" TEXT, ADD COLUMN "interviewFeedback" TEXT, ADD COLUMN "outcomeAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "briefEnabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "briefChannel" TEXT, ADD COLUMN "telegramChatId" TEXT;
