-- CreateEnum
CREATE TYPE "Role" AS ENUM ('TEACHER', 'STUDENT');
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'ENDED');
CREATE TYPE "LessonStatus" AS ENUM ('DRAFT', 'RUNNING', 'PAUSED', 'ENDED');
CREATE TYPE "LessonMode" AS ENUM ('SAME', 'RANDOM', 'BY_DIFFICULTY');
CREATE TYPE "Subject" AS ENUM ('MATH', 'LOGIC', 'ALGORITHMS', 'CS', 'PROGRAMMING', 'IT');
CREATE TYPE "Difficulty" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT');
CREATE TYPE "QuestionType" AS ENUM ('MULTIPLE_CHOICE', 'TRUE_FALSE', 'NUMERIC', 'SHORT_TEXT', 'CODE_OUTPUT', 'FIND_ERROR', 'ORDERING', 'IMAGE');
CREATE TYPE "BuildingCategory" AS ENUM ('RESIDENTIAL', 'EDUCATION', 'COMMERCIAL', 'INDUSTRIAL', 'PUBLIC', 'PARKS', 'TRANSPORT', 'FUTURISTIC');
CREATE TYPE "TransactionType" AS ENUM ('STARTING_BALANCE', 'QUESTION_REWARD', 'STREAK_BONUS', 'MISSION_REWARD', 'PASSIVE_INCOME', 'PURCHASE', 'UPGRADE', 'REFUND', 'TERRITORY', 'TEACHER_ADJUSTMENT');
CREATE TYPE "MissionType" AS ENUM ('DAILY', 'SPECIAL');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "email" TEXT,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeacherProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'ky',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeacherProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudentProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "avatar" TEXT NOT NULL,
    "currentStreak" INTEGER NOT NULL DEFAULT 0,
    "bestStreak" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Class" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "accessCode" TEXT NOT NULL,
    "economy" JSONB NOT NULL DEFAULT '{}',
    "allowTeacherCityEdits" BOOLEAN NOT NULL DEFAULT false,
    "joinOpen" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Class_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClassMembership" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClassMembership_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClassroomSession" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    CONSTRAINT "ClassroomSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Lesson" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "sessionId" TEXT,
    "quizId" TEXT,
    "title" TEXT NOT NULL,
    "mode" "LessonMode" NOT NULL DEFAULT 'SAME',
    "difficulty" "Difficulty",
    "status" "LessonStatus" NOT NULL DEFAULT 'DRAFT',
    "round" INTEGER NOT NULL DEFAULT 0,
    "currentQuestionId" TEXT,
    "questionStartedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Lesson_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Question" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "type" "QuestionType" NOT NULL,
    "subject" "Subject" NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "prompt" TEXT NOT NULL,
    "codeSnippet" TEXT,
    "imageUrl" TEXT,
    "explanation" TEXT,
    "timeLimitSec" INTEGER,
    "goldReward" INTEGER,
    "answerKey" JSONB NOT NULL DEFAULT '{}',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Question_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuestionOption" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "isCorrect" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "QuestionOption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Quiz" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "classId" TEXT,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Quiz_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuizQuestion" (
    "quizId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "QuizQuestion_pkey" PRIMARY KEY ("quizId","questionId")
);

CREATE TABLE "StudentAnswer" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "lessonId" TEXT,
    "contextKey" TEXT NOT NULL,
    "answer" JSONB NOT NULL,
    "isCorrect" BOOLEAN NOT NULL,
    "goldAwarded" INTEGER NOT NULL DEFAULT 0,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentAnswer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "City" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "lastIncomeAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "City_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Territory" (
    "id" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "cx" INTEGER NOT NULL,
    "cz" INTEGER NOT NULL,
    "unlocked" BOOLEAN NOT NULL DEFAULT false,
    "cost" INTEGER NOT NULL,
    "unlockedAt" TIMESTAMP(3),
    CONSTRAINT "Territory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BuildingDefinition" (
    "id" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "description" JSONB NOT NULL,
    "category" "BuildingCategory" NOT NULL,
    "assetPath" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "footprintW" INTEGER NOT NULL,
    "footprintD" INTEGER NOT NULL,
    "minCityLevel" INTEGER NOT NULL DEFAULT 1,
    "requiredTech" TEXT,
    "maxLevel" INTEGER NOT NULL DEFAULT 3,
    "incomePerHour" INTEGER NOT NULL DEFAULT 0,
    "population" INTEGER NOT NULL DEFAULT 0,
    "researchPerHour" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BuildingDefinition_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudentBuilding" (
    "id" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "x" INTEGER NOT NULL,
    "z" INTEGER NOT NULL,
    "rotation" INTEGER NOT NULL DEFAULT 0,
    "level" INTEGER NOT NULL DEFAULT 1,
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StudentBuilding_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Wallet" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "gold" INTEGER NOT NULL DEFAULT 0,
    "researchPoints" INTEGER NOT NULL DEFAULT 0,
    "totalEarned" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GoldTransaction" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "type" "TransactionType" NOT NULL,
    "reason" TEXT NOT NULL,
    "questionId" TEXT,
    "buildingId" TEXT,
    "definitionId" TEXT,
    "idempotencyKey" TEXT,
    "balanceAfter" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GoldTransaction_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TechnologyDefinition" (
    "id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "tier" INTEGER NOT NULL,
    "name" JSONB NOT NULL,
    "description" JSONB NOT NULL,
    "researchCost" INTEGER NOT NULL,
    "knowledge" JSONB NOT NULL,
    "prerequisites" TEXT[],
    "col" INTEGER NOT NULL,
    "row" INTEGER NOT NULL,
    CONSTRAINT "TechnologyDefinition_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudentTechnology" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "techId" TEXT NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentTechnology_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Mission" (
    "id" TEXT NOT NULL,
    "type" "MissionType" NOT NULL,
    "title" JSONB NOT NULL,
    "description" JSONB NOT NULL,
    "goal" JSONB NOT NULL,
    "reward" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "Mission_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudentMission" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "missionId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "completedAt" TIMESTAMP(3),
    "rewarded" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "StudentMission_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Achievement" (
    "id" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "title" JSONB NOT NULL,
    "description" JSONB NOT NULL,
    CONSTRAINT "Achievement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudentAchievement" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "achievementId" TEXT NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentAchievement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "TeacherProfile_userId_key" ON "TeacherProfile"("userId");
CREATE UNIQUE INDEX "StudentProfile_userId_key" ON "StudentProfile"("userId");
CREATE UNIQUE INDEX "Class_accessCode_key" ON "Class"("accessCode");
CREATE INDEX "Class_teacherId_idx" ON "Class"("teacherId");
CREATE UNIQUE INDEX "ClassMembership_studentId_key" ON "ClassMembership"("studentId");
CREATE INDEX "ClassMembership_classId_idx" ON "ClassMembership"("classId");
CREATE UNIQUE INDEX "ClassMembership_classId_normalizedName_key" ON "ClassMembership"("classId", "normalizedName");
CREATE INDEX "ClassroomSession_classId_status_idx" ON "ClassroomSession"("classId", "status");
CREATE INDEX "Lesson_classId_status_idx" ON "Lesson"("classId", "status");
CREATE INDEX "Question_teacherId_subject_difficulty_idx" ON "Question"("teacherId", "subject", "difficulty");
CREATE INDEX "QuestionOption_questionId_idx" ON "QuestionOption"("questionId");
CREATE INDEX "Quiz_teacherId_idx" ON "Quiz"("teacherId");
CREATE INDEX "StudentAnswer_lessonId_idx" ON "StudentAnswer"("lessonId");
CREATE INDEX "StudentAnswer_studentId_answeredAt_idx" ON "StudentAnswer"("studentId", "answeredAt");
CREATE UNIQUE INDEX "StudentAnswer_studentId_questionId_contextKey_key" ON "StudentAnswer"("studentId", "questionId", "contextKey");
CREATE UNIQUE INDEX "City_studentId_key" ON "City"("studentId");
CREATE UNIQUE INDEX "Territory_cityId_cx_cz_key" ON "Territory"("cityId", "cx", "cz");
CREATE INDEX "StudentBuilding_cityId_idx" ON "StudentBuilding"("cityId");
CREATE UNIQUE INDEX "Wallet_studentId_key" ON "Wallet"("studentId");
CREATE UNIQUE INDEX "GoldTransaction_idempotencyKey_key" ON "GoldTransaction"("idempotencyKey");
CREATE INDEX "GoldTransaction_studentId_createdAt_idx" ON "GoldTransaction"("studentId", "createdAt");
CREATE UNIQUE INDEX "StudentTechnology_studentId_techId_key" ON "StudentTechnology"("studentId", "techId");
CREATE UNIQUE INDEX "StudentMission_studentId_missionId_periodKey_key" ON "StudentMission"("studentId", "missionId", "periodKey");
CREATE UNIQUE INDEX "StudentAchievement_studentId_achievementId_key" ON "StudentAchievement"("studentId", "achievementId");

-- AddForeignKey
ALTER TABLE "TeacherProfile" ADD CONSTRAINT "TeacherProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Class" ADD CONSTRAINT "Class_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassMembership" ADD CONSTRAINT "ClassMembership_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassMembership" ADD CONSTRAINT "ClassMembership_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassroomSession" ADD CONSTRAINT "ClassroomSession_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassroomSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "Quiz"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Question" ADD CONSTRAINT "Question_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuestionOption" ADD CONSTRAINT "QuestionOption_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Quiz" ADD CONSTRAINT "Quiz_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Quiz" ADD CONSTRAINT "Quiz_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "QuizQuestion" ADD CONSTRAINT "QuizQuestion_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "Quiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuizQuestion" ADD CONSTRAINT "QuizQuestion_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentAnswer" ADD CONSTRAINT "StudentAnswer_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentAnswer" ADD CONSTRAINT "StudentAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentAnswer" ADD CONSTRAINT "StudentAnswer_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "City" ADD CONSTRAINT "City_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Territory" ADD CONSTRAINT "Territory_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentBuilding" ADD CONSTRAINT "StudentBuilding_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentBuilding" ADD CONSTRAINT "StudentBuilding_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "BuildingDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoldTransaction" ADD CONSTRAINT "GoldTransaction_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoldTransaction" ADD CONSTRAINT "GoldTransaction_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "StudentBuilding"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StudentTechnology" ADD CONSTRAINT "StudentTechnology_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentTechnology" ADD CONSTRAINT "StudentTechnology_techId_fkey" FOREIGN KEY ("techId") REFERENCES "TechnologyDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentMission" ADD CONSTRAINT "StudentMission_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentMission" ADD CONSTRAINT "StudentMission_missionId_fkey" FOREIGN KEY ("missionId") REFERENCES "Mission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentAchievement" ADD CONSTRAINT "StudentAchievement_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentAchievement" ADD CONSTRAINT "StudentAchievement_achievementId_fkey" FOREIGN KEY ("achievementId") REFERENCES "Achievement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
