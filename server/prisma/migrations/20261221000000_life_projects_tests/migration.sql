-- New ledger entry types
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'PROJECT_BONUS';
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'EVENT_REWARD';

-- Test options
ALTER TABLE "Quiz" ADD COLUMN "timeLimitMin" INTEGER;
ALTER TABLE "Quiz" ADD COLUMN "shuffle" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "QuizAttempt" (
    "assignmentId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuizAttempt_pkey" PRIMARY KEY ("assignmentId","studentId")
);
ALTER TABLE "QuizAttempt" ADD CONSTRAINT "QuizAttempt_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "QuizAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuizAttempt" ADD CONSTRAINT "QuizAttempt_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Group project
CREATE TABLE "ClassProject" (
    "classId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL DEFAULT 'ala_too',
    "points" INTEGER NOT NULL DEFAULT 0,
    "stage" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "ClassProject_pkey" PRIMARY KEY ("classId")
);
ALTER TABLE "ClassProject" ADD CONSTRAINT "ClassProject_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProjectContribution" (
    "classId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ProjectContribution_pkey" PRIMARY KEY ("classId","studentId")
);
ALTER TABLE "ProjectContribution" ADD CONSTRAINT "ProjectContribution_classId_fkey" FOREIGN KEY ("classId") REFERENCES "ClassProject"("classId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectContribution" ADD CONSTRAINT "ProjectContribution_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- City events
CREATE TABLE "CityEvent" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "required" INTEGER NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "reward" INTEGER NOT NULL,
    "penalty" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "CityEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CityEvent_studentId_createdAt_idx" ON "CityEvent"("studentId", "createdAt");
ALTER TABLE "CityEvent" ADD CONSTRAINT "CityEvent_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
