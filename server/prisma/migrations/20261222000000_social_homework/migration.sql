ALTER TYPE "TransactionType" ADD VALUE 'TRADE';

-- City policy, question topics, shared tests, trading, reactions, homework
ALTER TABLE "City" ADD COLUMN "taxRate" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "Question" ADD COLUMN "topic" TEXT;
ALTER TABLE "Quiz" ADD COLUMN "shareCode" TEXT;
CREATE UNIQUE INDEX "Quiz_shareCode_key" ON "Quiz"("shareCode");

CREATE TYPE "TradeStatus" AS ENUM ('OPEN', 'DONE', 'CANCELLED');
CREATE TABLE "TradeOffer" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT,
    "giveGold" INTEGER NOT NULL DEFAULT 0,
    "giveResearch" INTEGER NOT NULL DEFAULT 0,
    "wantGold" INTEGER NOT NULL DEFAULT 0,
    "wantResearch" INTEGER NOT NULL DEFAULT 0,
    "status" "TradeStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneAt" TIMESTAMP(3),
    CONSTRAINT "TradeOffer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TradeOffer_classId_status_idx" ON "TradeOffer"("classId", "status");
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_toId_fkey" FOREIGN KEY ("toId") REFERENCES "StudentProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CityReaction" (
    "id" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CityReaction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CityReaction_cityId_fromId_key" ON "CityReaction"("cityId", "fromId");
ALTER TABLE "CityReaction" ADD CONSTRAINT "CityReaction_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CityReaction" ADD CONSTRAINT "CityReaction_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Homework" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "dueAt" TIMESTAMP(3),
    "maxGold" INTEGER NOT NULL DEFAULT 50,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Homework_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Homework_classId_idx" ON "Homework"("classId");
CREATE INDEX "Homework_teacherId_idx" ON "Homework"("teacherId");
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "HomeworkSubmission" (
    "id" TEXT NOT NULL,
    "homeworkId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "imageUrl" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grade" INTEGER,
    "feedback" TEXT,
    "gradedAt" TIMESTAMP(3),
    CONSTRAINT "HomeworkSubmission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HomeworkSubmission_homeworkId_studentId_key" ON "HomeworkSubmission"("homeworkId", "studentId");
ALTER TABLE "HomeworkSubmission" ADD CONSTRAINT "HomeworkSubmission_homeworkId_fkey" FOREIGN KEY ("homeworkId") REFERENCES "Homework"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HomeworkSubmission" ADD CONSTRAINT "HomeworkSubmission_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
